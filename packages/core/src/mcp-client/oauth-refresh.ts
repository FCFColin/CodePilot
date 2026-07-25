// MCP OAuth token 刷新机制 (P3-B-1)
//
// 关键行为:
// 1. 工具调用返回 401 Unauthorized 时，自动刷新 access_token 并重试
// 2. 刷新使用 exponential backoff (Effect.retry + Schedule.exponential)，最多 3 次尝试
// 3. 刷新成功后将新 token 持久化回 credential store
// 4. 仅当 server 配置了 OAuthConfig 时启用
//
// 依赖方向: oauth-refresh -> oauth-internal (类型) / oauth (服务接口) / types (McpError)，单向。
// 被 client.ts 导入用于 callTool 的 401 重试路径。
import { Effect, Schedule } from 'effect'
import {
  McpOAuthTokenError,
  type OAuthConfig,
  type OAuthTokens,
  type McpOAuthError,
} from './oauth-internal'
import type { McpOAuthInterface } from './oauth'
import { McpError } from './types'

/** Token 刷新最大尝试次数 (含首次)。 */
export const REFRESH_MAX_ATTEMPTS = 3
const REFRESH_BACKOFF_BASE = '1 seconds'
const REFRESH_BACKOFF_MAX = '8 seconds'

/**
 * Token 刷新的 exponential backoff schedule。
 *
 * Schedule.recurs(n) 表示在首次执行之外再重复 n 次，因此 recurs(REFRESH_MAX_ATTEMPTS - 1)
 * 总共产生 REFRESH_MAX_ATTEMPTS 次尝试。与 breaker.ts 的 retrySchedule 约定一致
 * (使用 Effect.retry —— 即失败驱动的 repeat)。
 */
export const refreshSchedule = Schedule.exponential(REFRESH_BACKOFF_BASE).pipe(
  Schedule.upTo(REFRESH_BACKOFF_MAX),
  Schedule.intersect(Schedule.recurs(REFRESH_MAX_ATTEMPTS - 1)),
)

const UNAUTHORIZED_RE = /\b401\b|unauthorized|invalid_token|expired_token/i

/**
 * 判断错误是否为 401 Unauthorized (需刷新 token 后重试)。
 *
 * MCP SDK / 远端服务器返回的 401 通常被包装为 Error.message；此处同时识别
 * 文本特征、结构化 status === 401 以及 OAuth error code (invalid_token / expired_token)。
 */
export function isUnauthorizedError(e: unknown): boolean {
  if (e == null) return false
  const msg = e instanceof Error ? e.message : String(e)
  if (UNAUTHORIZED_RE.test(msg)) return true
  const obj = e as { status?: unknown; errorCode?: unknown }
  if (obj.status === 401) return true
  if (typeof obj.errorCode === 'string' && /invalid_token|expired_token/.test(obj.errorCode)) {
    return true
  }
  return false
}

/**
 * OAuth 刷新所需依赖：OAuth 服务实例 + 按 serverName 索引的 OAuthConfig 映射。
 *
 * McpClientOptions.oauth 字段使用此类型；client.ts 据此判断是否启用 401 刷新路径。
 */
export interface OAuthRefreshDeps {
  readonly oauthService: McpOAuthInterface
  readonly oauthConfigs: Readonly<Record<string, OAuthConfig>>
}

/** 解析 server 对应的 OAuthConfig，未配置返回 undefined。 */
export function getOAuthConfigForServer(
  deps: OAuthRefreshDeps,
  serverName: string,
): OAuthConfig | undefined {
  return deps.oauthConfigs[serverName]
}

/**
 * 刷新 serverName 的 access_token:
 * 1. 从 credential store 加载当前 token (含 refreshToken)
 * 2. 调用 oauthService.refresh 用 refreshToken 换取新 token
 *    - 使用 Effect.retry(refreshSchedule) 在瞬时失败时以 exponential backoff 重试
 *    - 最多 REFRESH_MAX_ATTEMPTS 次尝试
 * 3. 将新 token 写回 credential store
 *
 * 失败场景:
 * - 无存储 token / 无 refreshToken -> McpOAuthTokenError (不重试)
 * - 刷新端点持续失败 -> 重试耗尽后向上抛出 McpOAuthTokenError
 */
export function refreshTokenWithRetry(
  serverName: string,
  config: OAuthConfig,
  oauthService: McpOAuthInterface,
): Effect.Effect<OAuthTokens, McpOAuthError> {
  return Effect.gen(function* () {
    const current = yield* oauthService.loadTokens(serverName)
    if (!current || !current.refreshToken) {
      return yield* Effect.fail(
        new McpOAuthTokenError({
          message: `No refresh token stored for server '${serverName}'`,
        }),
      )
    }
    const refreshed = yield* oauthService
      .refresh(current.refreshToken, config)
      .pipe(Effect.retry(refreshSchedule))
    yield* oauthService.storeTokens(serverName, refreshed)
    return refreshed
  })
}

/**
 * 包装一次工具调用: 失败为 401 时自动刷新 token + 重连 + 重试 (P3-B-1)。
 *
 * 流程 (最多 REFRESH_MAX_ATTEMPTS 次):
 *   调用 callEffect() -> 成功则返回
 *                  -> 401 -> refreshTokenWithRetry + reconnect -> 重试
 *                  -> 非 401 或刷新次数耗尽 -> 抛出原错误
 *
 * `callEffect` 每次调用都重新读取 session，使 reconnect 建立的新 client 生效。
 * `reconnect` 失败被吞掉 (best-effort)：若重连失败，下一次 callEffect 会以原 session
 * 调用并自然抛错，由外层 breaker 处理。
 *
 * @param callEffect  每次尝试的调用工厂 (重新读取 session 以使用重连后的 client)
 * @param reconnect   刷新 token 后强制重连 (使新 Authorization header 生效)
 * @param toolName    用于错误消息的工具全名
 */
export function callWithOAuthRefresh<A>(
  opts: {
    readonly callEffect: () => Effect.Effect<A, McpError>
    readonly oauthConfig: OAuthConfig
    readonly oauthService: McpOAuthInterface
    readonly serverName: string
    readonly reconnect: () => Effect.Effect<void, McpError>
    readonly toolName: string
  },
): Effect.Effect<A, McpError> {
  const { callEffect, oauthConfig, oauthService, serverName, reconnect, toolName } = opts
  const loop = (attempt: number): Effect.Effect<A, McpError> =>
    Effect.gen(function* () {
      const either = yield* Effect.either(callEffect())
      if (either._tag === 'Right') return either.right
      const err = either.left
      if (isUnauthorizedError(err) && attempt < REFRESH_MAX_ATTEMPTS) {
        yield* Effect.log(
          `[McpClient] 401 from '${serverName}', refreshing OAuth token (attempt ${attempt + 1}/${REFRESH_MAX_ATTEMPTS})`,
        )
        yield* refreshTokenWithRetry(serverName, oauthConfig, oauthService).pipe(
          Effect.mapError((e) =>
            McpError.execution(toolName, `OAuth refresh failed: ${e.message}`, e),
          ),
        )
        yield* reconnect().pipe(Effect.catchAll(() => Effect.void))
        return yield* loop(attempt + 1)
      }
      return yield* Effect.fail(err)
    })
  return loop(0)
}
