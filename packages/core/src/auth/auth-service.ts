// @codepilot/core — 统一 Auth Service（P1-5 多源认证最小版）
//
// 三源认证聚合：
//   1. Keychain（macOS Keychain / Windows Credential Manager / Linux 文件）
//   2. OAuth（OAuthClient 管理的 token）
//   3. API Key（环境变量 / 配置文件）
//
// 优先级：Keychain > OAuth > API Key
//
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + Layer.effect + Schema.TaggedError

import { Context, Effect, Layer, Schema } from "effect"
import { KeychainService, KeychainError } from "./keychain"
import { OAuthClient, OAuthError, type OAuthToken } from "./oauth"

// ============================================================================
// AuthError
// ============================================================================

export class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  message: Schema.String,
  provider: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// Credentials 统一模型
// ============================================================================

export type CredentialSource = "keychain" | "oauth" | "api_key"

export interface Credentials {
  readonly provider: string
  readonly source: CredentialSource
  /** API key（source = api_key 时） */
  readonly apiKey?: string
  /** OAuth token（source = oauth 时） */
  readonly oauthToken?: OAuthToken
}

// ============================================================================
// AuthService Service
// ============================================================================

export class AuthService extends Context.Tag("AuthService")<
  AuthService,
  {
    /**
     * 获取指定 provider 的凭据。
     * 优先级：Keychain > OAuth > API Key（环境变量）。
     * 全部缺失时返回 AuthError。
     */
    readonly getCredentials: (
      provider: string,
    ) => Effect.Effect<Credentials, AuthError>
    /** 持久化凭据到 Keychain */
    readonly saveCredentials: (
      provider: string,
      creds: Credentials,
    ) => Effect.Effect<void, AuthError>
    /** 清除指定 provider 在 Keychain 中的凭据 */
    readonly clearCredentials: (
      provider: string,
    ) => Effect.Effect<void, AuthError>
  }
>() {}

// ============================================================================
// 内部辅助：环境变量 API Key 解析
// ============================================================================

/** 环境变量名约定：${PROVIDER}_API_KEY（大写） */
const envVarFor = (provider: string): string =>
  `${provider.toUpperCase().replace(/-/g, "_")}_API_KEY`

const lookupApiKeyFromEnv = (provider: string): string | null => {
  const v = process.env[envVarFor(provider)]
  return v && v.length > 0 ? v : null
}

// ============================================================================
// AuthServiceLive — 生产实现
// ============================================================================

export const AuthServiceLive = Layer.effect(
  AuthService,
  Effect.gen(function* () {
    const keychain = yield* KeychainService
    // OAuthClient 为可选依赖：通过 Effect.serviceOption 容错获取
    const oauthOption = yield* Effect.serviceOption(OAuthClient)

    return AuthService.of({
      getCredentials: (provider) =>
        Effect.gen(function* () {
          // 1. Keychain 优先
          const kcResult = yield* keychain
            .getSecret("codepilot", provider)
            .pipe(Effect.either)
          if (kcResult._tag === "Right" && kcResult.right) {
            const secret = kcResult.right
            // 约定：Keychain 中存储的字符串若以 "oauth:" 前缀，视为 OAuth token JSON
            if (secret.startsWith("oauth:")) {
              const jsonStr = secret.slice("oauth:".length)
              const parsed = yield* Effect.try({
                try: () => JSON.parse(jsonStr) as OAuthToken,
                catch: (e) =>
                  new AuthError({
                    provider,
                    message: `解析 Keychain 中的 OAuth token 失败`,
                    cause: e,
                  }),
              })
              return {
                provider,
                source: "keychain" as const,
                oauthToken: parsed,
              }
            }
            return {
              provider,
              source: "keychain" as const,
              apiKey: secret,
            }
          }

          // 2. OAuth 次之（若 OAuthClient 已注册且 token 仍有效）
          if (oauthOption._tag === "Some") {
            const oauth = oauthOption.value
            // TODO(P1-5): 从 Keychain 读取已存储的 OAuth token 并校验/刷新
            // 当前 stub：跳过 OAuth 路径，进入 API Key 回退
          }

          // 3. API Key 环境变量兜底
          const envKey = lookupApiKeyFromEnv(provider)
          if (envKey) {
            return {
              provider,
              source: "api_key" as const,
              apiKey: envKey,
            }
          }

          return yield* Effect.fail(
            new AuthError({
              provider,
              message: `未找到 provider '${provider}' 的凭据：Keychain / OAuth / 环境变量均未命中`,
            }),
          )
        }),

      saveCredentials: (provider, creds) =>
        Effect.gen(function* () {
          const secret =
            creds.source === "oauth" && creds.oauthToken
              ? `oauth:${JSON.stringify(creds.oauthToken)}`
              : creds.apiKey ?? ""
          if (!secret) {
            return yield* Effect.fail(
              new AuthError({
                provider,
                message: `凭据内容为空，无法保存`,
              }),
            )
          }
          yield* keychain
            .setSecret("codepilot", provider, secret)
            .pipe(
              Effect.mapError(
                (e: KeychainError) =>
                  new AuthError({
                    provider,
                    message: `保存凭据到 Keychain 失败：${e.message}`,
                    cause: e,
                  }),
              ),
            )
        }),

      clearCredentials: (provider) =>
        Effect.gen(function* () {
          yield* keychain
            .deleteSecret("codepilot", provider)
            .pipe(
              Effect.mapError(
                (e: KeychainError) =>
                  new AuthError({
                    provider,
                    message: `清除 Keychain 凭据失败：${e.message}`,
                    cause: e,
                  }),
              ),
            )
        }),
    })
  }),
)

// ============================================================================
// AuthServiceTest — 测试用 stub Layer（不依赖 Keychain/OAuth）
// ============================================================================

export const AuthServiceTest = Layer.succeed(
  AuthService,
  AuthService.of({
    getCredentials: (provider) =>
      Effect.succeed({
        provider,
        source: "api_key" as const,
        apiKey: "test-api-key",
      }),
    saveCredentials: () => Effect.void,
    clearCredentials: () => Effect.void,
  }),
)

// ============================================================================
// 错误类型 re-export（便于外部消费）
// ============================================================================

export type { OAuthError, OAuthToken } from "./oauth"
export type { KeychainError } from "./keychain"
