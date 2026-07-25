// @codepilot/core — OAuth 客户端 Service（P1-5 多源认证最小版）
//
// 仅提供接口契约与 buildAuthUrl 的本地构造能力；
// exchangeCodeForToken / refreshToken / validateToken 的网络调用为 stub，
// 留待后续接入 @codepilot/llm 的 HTTP 适配器或 fetch 实现。
//
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + Layer.effect + Schema.TaggedError

import { Context, Effect, Layer, Schema } from "effect"

// ============================================================================
// OAuthError
// ============================================================================

export class OAuthError extends Schema.TaggedError<OAuthError>()("OAuthError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// 配置 & Token 类型
// ============================================================================

export interface OAuthConfig {
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly scopes: ReadonlyArray<string>
  readonly authUrl: string
  readonly tokenUrl: string
}

export interface OAuthToken {
  readonly accessToken: string
  readonly refreshToken: string
  /** Unix 毫秒时间戳 */
  readonly expiresAt: number
  readonly scope: string
}

// ============================================================================
// OAuthClient Service
// ============================================================================

export class OAuthClient extends Context.Tag("OAuthClient")<
  OAuthClient,
  {
    /** 构造授权 URL（PKCE state 由调用方传入） */
    readonly buildAuthUrl: (state: string) => Effect.Effect<string, OAuthError>
    /** 用授权码换取 token（stub：未实现 HTTP 调用） */
    readonly exchangeCodeForToken: (code: string) => Effect.Effect<OAuthToken, OAuthError>
    /** 刷新 token（stub：未实现 HTTP 调用） */
    readonly refreshToken: (token: OAuthToken) => Effect.Effect<OAuthToken, OAuthError>
    /** 校验 token 是否仍有效（过期检查 + 远程校验 stub） */
    readonly validateToken: (token: OAuthToken) => Effect.Effect<boolean, OAuthError>
  }
>() {}

// ============================================================================
// 内部辅助：URL 构造
// ============================================================================

const buildAuthUrlImpl = (config: OAuthConfig, state: string): string => {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scopes.join(" "),
    state,
  })
  return `${config.authUrl}?${params.toString()}`
}

// ============================================================================
// OAuthClientLive — 生产实现（网络调用部分为 stub）
// ============================================================================

export const makeOAuthClientLive = (config: OAuthConfig): Layer.Layer<OAuthClient> =>
  Layer.effect(
    OAuthClient,
    Effect.gen(function* () {
      return OAuthClient.of({
        buildAuthUrl: (state) =>
          Effect.try({
            try: () => buildAuthUrlImpl(config, state),
            catch: (e) =>
              new OAuthError({ message: "构造授权 URL 失败", cause: e }),
          }),

        exchangeCodeForToken: (_code) =>
          // TODO(P1-5): 接入真实 HTTP 调用（POST config.tokenUrl）
          Effect.fail(
            new OAuthError({
              message: "exchangeCodeForToken 尚未实现（stub）",
            }),
          ),

        refreshToken: (_token) =>
          // TODO(P1-5): 接入真实 HTTP 调用（POST config.tokenUrl with grant_type=refresh_token）
          Effect.fail(
            new OAuthError({
              message: "refreshToken 尚未实现（stub）",
            }),
          ),

        validateToken: (token) =>
          Effect.gen(function* () {
            // 本地过期检查先于远程校验
            const now = Date.now()
            if (now >= token.expiresAt) return false
            // TODO(P1-5): 远程 introspection 校验（如 provider 支持）
            return true
          }),
      })
    }),
  )

// ============================================================================
// OAuthClientTest — 测试用 stub Layer
// ============================================================================

export const OAuthClientTest = Layer.succeed(
  OAuthClient,
  OAuthClient.of({
    buildAuthUrl: (state) =>
      Effect.succeed(`https://example.test/oauth/authorize?state=${encodeURIComponent(state)}`),
    exchangeCodeForToken: () =>
      Effect.succeed({
        accessToken: "test-access-token",
        refreshToken: "test-refresh-token",
        expiresAt: Date.now() + 3600_000,
        scope: "test",
      }),
    refreshToken: (token) =>
      Effect.succeed({
        ...token,
        accessToken: "test-access-token-refreshed",
        expiresAt: Date.now() + 3600_000,
      }),
    validateToken: (token) =>
      Effect.succeed(Date.now() < token.expiresAt),
  }),
)
