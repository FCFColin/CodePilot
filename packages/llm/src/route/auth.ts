// packages/llm/src/route/auth.ts
// Route 四轴之 Auth：认证抽象
//
// V1/V2 双轨说明（ADR-009 阶段 2）：
// - V1 AuthError：packages/llm/src/types.ts 中的 Schema.TaggedError，字段为
//   {message, retryAfterMs}，被 anthropic.ts / openai-compat.ts / google-ai.ts
//   等 V1 Provider 使用，并通过 `export * from "./types"` 对外导出。承载 V1
//   Provider 层的认证错误（如 401 / 403 响应）。
// - V2 RouteAuthError：此处 Schema.TaggedError，字段为 {message, authType}，
//   专用于 V2 Route 层（Auth.apply 失败时抛出）。authType 字段（"bearer" |
//   "x-api-key" | "custom" | "oauth"）便于按认证类型分类处理。
//
// 关系：RouteAuthError 是 Route 层错误，可通过 mapAuthError（client/client.ts:186）
// 映射为 V2 LLMError（class 形式，message + model + cause）保持 V2 错误通道统一；
// V1 AuthError 由 V1 Provider 抛出，与 RouteAuthError 在不同层并行存在。若未来
// 需要在 V2 路径上保留 V1 的 retryAfterMs 语义，可通过 LLMError.cause 携带原始
// RouteAuthError，或在 RouteAuthError 上扩展 retryAfterMs 字段（不破坏现有 import）。

import { Effect, Schema } from "effect"

// ============================================================================
// RouteAuthError — V2 Route 层专用 Auth 错误（TaggedError）
// ============================================================================

export class RouteAuthError extends Schema.TaggedError<RouteAuthError>()("RouteAuthError", {
  message: Schema.String,
  authType: Schema.String,
}) {}

// ============================================================================
// AuthType — 认证类型
// ============================================================================

export type AuthType = "bearer" | "x-api-key" | "custom" | "oauth"

// ============================================================================
// Auth interface
// ============================================================================

export interface Auth {
  /** 认证类型标识 */
  readonly type: AuthType
  /**
   * 将认证信息应用到 headers 上，返回带认证头的新 headers。
   * 返回 Effect 以支持需要异步获取 token 的场景（如 OAuth token refresh）。
   */
  readonly apply: (
    headers: Record<string, string>,
    opts?: { readonly model?: string },
  ) => Effect.Effect<Record<string, string>, RouteAuthError>
}

// ============================================================================
// 内置 Auth 工厂
// ============================================================================

/**
 * Bearer Token 认证（OpenAI / OpenAI 兼容 provider 通用）。
 * 设置 `Authorization: Bearer <token>` 头。
 */
export const bearerAuth = (token: string): Auth => ({
  type: "bearer",
  apply: (headers) =>
    Effect.sync(() => ({
      ...headers,
      Authorization: `Bearer ${token}`,
    })),
})

/**
 * x-api-key 认证（Anthropic 专用）。
 * 设置 `x-api-key: <key>` 头。
 */
export const xApiKeyAuth = (key: string): Auth => ({
  type: "x-api-key",
  apply: (headers) =>
    Effect.sync(() => ({
      ...headers,
      "x-api-key": key,
    })),
})

// ============================================================================
// AWS SigV4 认证 — 已删除（bedrock 不再支持）
// ============================================================================

/**
 * OAuth 2.0 认证（client_credentials flow，需要 token exchange 的 provider）。
 *
 * 实现（Task 4.6 批次 2）：
 * 1. 内存缓存 token（含过期时间），避免每次 apply 都触发 token exchange
 * 2. token 过期（或距过期 < 60s 安全边际）时重新 POST 到 tokenEndpoint
 * 3. 拿到 token 后注入 `Authorization: Bearer <token>` 头
 * 4. fetch 抛错或响应缺少 access_token 时返回 RouteAuthError
 *
 * 缓存作用域：每个 oauthAuth(config) 调用返回独立 Auth 实例，缓存不共享。
 * 若需跨 Route 共享 token（减少 token endpoint 压力），应在更上层缓存。
 *
 * 配置字段：
 * - tokenEndpoint: OAuth token endpoint URL（如 "https://github.com/login/oauth/access_token"）
 * - clientId / clientSecret: OAuth client credentials
 * - scope?: 请求的权限范围（可选）
 */
export const oauthAuth = (opts: {
  tokenEndpoint: string
  clientId: string
  clientSecret: string
  scope?: string
}): Auth => {
  // 内存缓存：{ token, expiresAt }；expiresAt 为绝对时间戳（ms）
  let cachedToken: { token: string; expiresAt: number } | null = null

  // 距过期 < 60s 时视为已过期（避免请求途中 token 失效）
  const EXPIRY_SAFETY_MS = 60_000

  /** 调用 token endpoint 获取新 token，失败返回 RouteAuthError。 */
  const fetchToken = (): Effect.Effect<string, RouteAuthError> =>
    Effect.tryPromise({
      try: async () => {
        const body = new URLSearchParams({
          grant_type: "client_credentials",
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
        })
        if (opts.scope) body.set("scope", opts.scope)

        const resp = await fetch(opts.tokenEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
        })
        const json = (await resp.json()) as { access_token?: string; expires_in?: number }
        if (typeof json.access_token !== "string" || !json.access_token) {
          throw new Error(
            `token endpoint response missing access_token: ${JSON.stringify(json)}`,
          )
        }
        cachedToken = {
          token: json.access_token,
          expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
        }
        return json.access_token
      },
      catch: (e) =>
        new RouteAuthError({
          message: `OAuth token exchange failed: ${e instanceof Error ? e.message : String(e)}`,
          authType: "oauth",
        }),
    })

  /** 返回有效 token：缓存命中则直接用，否则重新 fetch。 */
  const getValidToken = (): Effect.Effect<string, RouteAuthError> => {
    const now = Date.now()
    if (cachedToken && cachedToken.expiresAt > now + EXPIRY_SAFETY_MS) {
      return Effect.succeed(cachedToken.token)
    }
    return fetchToken()
  }

  return {
    type: "oauth",
    apply: (headers) =>
      Effect.gen(function* () {
        const token = yield* getValidToken()
        return { ...headers, Authorization: `Bearer ${token}` }
      }),
  }
}

/**
 * 自定义 Header 认证（Azure OpenAI 的 `api-key` header 等）。
 *
 * 传入一组额外 headers，apply 时合并到现有 headers 上。
 * 用于 Azure OpenAI（`api-key: <key>`）等非标准 Bearer 认证方案。
 */
export const customHeaderAuth = (
  extraHeaders: Readonly<Record<string, string>>,
): Auth => ({
  type: "custom",
  apply: (headers) =>
    Effect.sync(() => ({
      ...headers,
      ...extraHeaders,
    })),
})

/**
 * API Key 认证（Google AI 的 `x-goog-api-key` header）。
 *
 * Google AI Gemini REST API 支持两种认证方式：
 * 1. `?key=API_KEY` query parameter
 * 2. `x-goog-api-key: API_KEY` header（推荐，与 Auth 接口的 header-only 模型一致）
 *
 * 此工厂使用 header 方式，保持 Auth 接口仅操作 headers 的语义。
 */
export const apiKeyAuth = (
  key: string,
  headerName = "x-goog-api-key",
): Auth => ({
  type: "custom",
  apply: (headers) =>
    Effect.sync(() => ({
      ...headers,
      [headerName]: key,
    })),
})

/**
 * 无认证（用于本地 provider 如 Ollama / LM Studio）。
 * 直接透传 headers。
 */
export const noAuth = (): Auth => ({
  type: "custom",
  apply: (headers) => Effect.succeed(headers),
})
