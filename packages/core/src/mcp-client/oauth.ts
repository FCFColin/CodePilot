// MCP OAuth 服务 — Authorization Code + PKCE 流程 (公开 API + Service)
//
// 关键行为:
// 1. PKCE (S256) 防止授权码拦截 (RFC 7636)
// 2. 本地 HTTP 回调服务器 (默认 http://localhost:8765/callback)
// 3. 跨平台浏览器打开 (Windows: cmd /c start; macOS: open; Linux: xdg-open)
// 4. Token 持久化到 ~/.codepilot/mcp-oauth/{serverName}.json (路径遍历防护)
// 5. Refresh token 刷新
//
// 对标 langcli services/mcp/auth.ts。底层实现见 ./oauth-internal.ts (单向依赖)。
import { Context, Effect, Layer } from "effect"
import { spawn } from "node:child_process"
import { randomBytes, createHash } from "node:crypto"
import { homedir } from "node:os"
import { join } from "node:path"

// 从底层模块再导出错误类型 / 配置类型 / 核心函数 (统一对外入口)
export {
  McpOAuthConfigError,
  McpOAuthCallbackError,
  McpOAuthTokenError,
  McpOAuthTimeoutError,
  McpOAuthStorageError,
  McpOAuthInvalidServerNameError,
  type McpOAuthError,
  type OAuthConfig,
  type OAuthTokens,
  exchangeCodeForToken,
  refreshAccessToken,
  waitForCallbackCode,
  sanitizeServerName,
  resolveTokenPath,
  storeTokensFile,
  loadTokensFile,
  clearTokensFile,
} from "./oauth-internal"

import {
  type OAuthConfig,
  type OAuthTokens,
  type McpOAuthError,
  McpOAuthConfigError,
  exchangeCodeForToken,
  refreshAccessToken,
  waitForCallbackCode,
  resolveTokenPath,
  storeTokensFile,
  loadTokensFile,
} from "./oauth-internal"

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const DEFAULT_REDIRECT_URI = "http://localhost:8765/callback"
const DEFAULT_CALLBACK_TIMEOUT_MS = 5 * 60 * 1000 // 5 分钟
const DEFAULT_TOKEN_DIR = join(homedir(), ".codepilot", "mcp-oauth")

// ---------------------------------------------------------------------------
// 跨平台浏览器打开 (不引入新依赖，使用 child_process)
// ---------------------------------------------------------------------------

/**
 * 跨平台打开浏览器到指定 URL。
 * Windows: cmd /c start; macOS: open; Linux: xdg-open。
 * 仅允许 http/https 协议。返回是否成功启动。供 elicitation 模块复用。
 */
export function openBrowser(url: string): Effect.Effect<boolean, never> {
  return Effect.gen(function* () {
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
    } catch {
      return false
    }
    const platform = process.platform
    const cmd = platform === "win32" ? "cmd" : platform === "darwin" ? "open" : "xdg-open"
    const args = platform === "win32" ? ["/c", "start", "", url] : [url]
    return yield* Effect.async<boolean, never>((resume) => {
      let settled = false
      const done = (v: boolean) => {
        if (settled) return
        settled = true
        resume(Effect.succeed(v))
      }
      try {
        const child = spawn(cmd, args, { detached: true, stdio: "ignore" })
        child.on("error", () => done(false))
        child.on("exit", (code) => done(code === 0))
        child.unref()
        // start/open/xdg-open 通常立即返回；兜底 1s 后视为成功
        setTimeout(() => done(true), 1000).unref?.()
      } catch {
        done(false)
      }
    })
  })
}

// ---------------------------------------------------------------------------
// PKCE (RFC 7636) 与 state
// ---------------------------------------------------------------------------

function base64url(buf: Buffer): string {
  return buf.toString("base64url")
}

/** 生成 PKCE code_verifier (43 字符，base64url(32 bytes))。 */
export function generateCodeVerifier(): string {
  return base64url(randomBytes(32))
}

/** 计算 S256 code_challenge: base64url(sha256(verifier))。 */
export function computeCodeChallenge(verifier: string): string {
  return base64url(createHash("sha256").update(verifier).digest())
}

/** 生成随机 state (CSRF 防护)。 */
export function generateState(): string {
  return base64url(randomBytes(32))
}

// ---------------------------------------------------------------------------
// 构造授权 URL
// ---------------------------------------------------------------------------

/**
 * 构造授权 URL，附加 client_id / redirect_uri / response_type=code /
 * scope / state / code_challenge / code_challenge_method=S256。
 */
export function buildAuthorizationUrl(
  config: OAuthConfig,
  state: string,
  codeChallenge: string,
): Effect.Effect<string, McpOAuthError> {
  return Effect.gen(function* () {
    let authUrl: URL
    try {
      authUrl = new URL(config.authUrl)
    } catch {
      return yield* Effect.fail(
        new McpOAuthConfigError({ message: `Invalid authUrl: ${config.authUrl}` }),
      )
    }
    if (authUrl.protocol !== "http:" && authUrl.protocol !== "https:") {
      return yield* Effect.fail(
        new McpOAuthConfigError({ message: `authUrl must use http/https: ${config.authUrl}` }),
      )
    }
    authUrl.searchParams.set("response_type", "code")
    authUrl.searchParams.set("client_id", config.clientId)
    authUrl.searchParams.set("redirect_uri", config.redirectUri)
    if (config.scopes.length > 0) {
      authUrl.searchParams.set("scope", config.scopes.join(" "))
    }
    authUrl.searchParams.set("state", state)
    authUrl.searchParams.set("code_challenge", codeChallenge)
    authUrl.searchParams.set("code_challenge_method", "S256")
    return authUrl.toString()
  })
}

// ---------------------------------------------------------------------------
// McpOAuthService — Effect Service
// ---------------------------------------------------------------------------

export interface McpOAuthInterface {
  readonly authorize: (config: OAuthConfig) => Effect.Effect<OAuthTokens, McpOAuthError>
  readonly refresh: (refreshToken: string, config: OAuthConfig) => Effect.Effect<OAuthTokens, McpOAuthError>
  readonly storeTokens: (serverName: string, tokens: OAuthTokens) => Effect.Effect<void, McpOAuthError>
  readonly loadTokens: (serverName: string) => Effect.Effect<OAuthTokens | null, McpOAuthError>
}

export class McpOAuthService extends Context.Tag("McpOAuthService")<
  McpOAuthService,
  McpOAuthInterface
>() {}

export interface McpOAuthOptions {
  readonly tokenDir?: string
  readonly callbackTimeoutMs?: number
  readonly browserOpener?: (url: string) => Effect.Effect<boolean, never>
}

/** McpOAuthService Live Layer — 可注入 tokenDir / browserOpener 以便测试。 */
export const McpOAuthLive = (options?: McpOAuthOptions): Layer.Layer<McpOAuthService> =>
  Layer.sync(McpOAuthService, () => {
    const tokenDir = options?.tokenDir ?? DEFAULT_TOKEN_DIR
    const callbackTimeoutMs = options?.callbackTimeoutMs ?? DEFAULT_CALLBACK_TIMEOUT_MS
    const browserOpener = options?.browserOpener ?? openBrowser

    return McpOAuthService.of({
      authorize: (config) =>
        Effect.gen(function* () {
          const redirectUri = config.redirectUri || DEFAULT_REDIRECT_URI
          const effectiveConfig = { ...config, redirectUri }
          const codeVerifier = generateCodeVerifier()
          const codeChallenge = computeCodeChallenge(codeVerifier)
          const state = generateState()
          const authUrl = yield* buildAuthorizationUrl(effectiveConfig, state, codeChallenge)
          // 并行: 打开浏览器 + 等待回调码 (回调服务器 scoped，流程结束自动关闭)
          const [, code] = yield* Effect.all(
            [browserOpener(authUrl), waitForCallbackCode(redirectUri, state, callbackTimeoutMs)],
            { concurrency: "unbounded" },
          )
          return yield* exchangeCodeForToken(effectiveConfig, code, codeVerifier)
        }),

      refresh: (refreshToken, config) => refreshAccessToken(refreshToken, config),

      storeTokens: (serverName, tokens) =>
        Effect.gen(function* () {
          const filePath = yield* resolveTokenPath(serverName, tokenDir)
          yield* storeTokensFile(filePath, tokenDir, tokens)
        }),

      loadTokens: (serverName) =>
        Effect.gen(function* () {
          const filePath = yield* resolveTokenPath(serverName, tokenDir)
          return yield* loadTokensFile(filePath)
        }),
    })
  })

/** 测试用 Layer — 不打开真实浏览器，不写真实 home 目录。 */
export const McpOAuthTestLive = (options: {
  readonly tokenDir: string
  readonly browserOpener?: (url: string) => Effect.Effect<boolean, never>
  readonly callbackTimeoutMs?: number
}): Layer.Layer<McpOAuthService> =>
  McpOAuthLive({
    tokenDir: options.tokenDir,
    callbackTimeoutMs: options.callbackTimeoutMs,
    browserOpener: options.browserOpener ?? (() => Effect.succeed(true)),
  })
