// MCP OAuth 底层实现 — token 交换 / 刷新 / 回调服务器 / 持久化
// 被 oauth.ts 导入；不依赖 oauth.ts (单向依赖)。
import { Effect, Schema } from "effect"
import { createServer, type Server } from "node:http"
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises"
import { resolve, relative, isAbsolute } from "node:path"

// ---------------------------------------------------------------------------
// 错误类型 — Schema.TaggedError (项目约定)
// ---------------------------------------------------------------------------

export class McpOAuthConfigError extends Schema.TaggedError<McpOAuthConfigError>()(
  "McpOAuthConfigError",
  { message: Schema.String },
) {}

export class McpOAuthCallbackError extends Schema.TaggedError<McpOAuthCallbackError>()(
  "McpOAuthCallbackError",
  { message: Schema.String },
) {}

export class McpOAuthTokenError extends Schema.TaggedError<McpOAuthTokenError>()(
  "McpOAuthTokenError",
  {
    message: Schema.String,
    errorCode: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Unknown),
  },
) {}

export class McpOAuthTimeoutError extends Schema.TaggedError<McpOAuthTimeoutError>()(
  "McpOAuthTimeoutError",
  { message: Schema.String },
) {}

export class McpOAuthStorageError extends Schema.TaggedError<McpOAuthStorageError>()(
  "McpOAuthStorageError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

export class McpOAuthInvalidServerNameError extends Schema.TaggedError<McpOAuthInvalidServerNameError>()(
  "McpOAuthInvalidServerNameError",
  { serverName: Schema.String },
) {}

export type McpOAuthError =
  | McpOAuthConfigError
  | McpOAuthCallbackError
  | McpOAuthTokenError
  | McpOAuthTimeoutError
  | McpOAuthStorageError
  | McpOAuthInvalidServerNameError

// ---------------------------------------------------------------------------
// 配置 / Token 类型
// ---------------------------------------------------------------------------

export interface OAuthConfig {
  readonly clientId: string
  readonly clientSecret?: string
  readonly authUrl: string
  readonly tokenUrl: string
  readonly redirectUri: string
  readonly scopes: ReadonlyArray<string>
}

export interface OAuthTokens {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly expiresAt: number
}

const TOKEN_REQUEST_TIMEOUT_MS = 30_000

// ---------------------------------------------------------------------------
// Token 交换 / 刷新
// ---------------------------------------------------------------------------

interface TokenResponse {
  readonly access_token?: unknown
  readonly refresh_token?: unknown
  readonly expires_in?: unknown
}

function parseTokenResponse(json: unknown, label: string): Effect.Effect<OAuthTokens, McpOAuthTokenError> {
  return Effect.gen(function* () {
    const j = json as TokenResponse
    if (typeof j.access_token !== "string" || j.access_token.length === 0) {
      return yield* Effect.fail(
        new McpOAuthTokenError({ message: `${label}: response missing access_token` }),
      )
    }
    const expiresIn = typeof j.expires_in === "number" && j.expires_in > 0 ? j.expires_in : 3600
    const refreshToken = typeof j.refresh_token === "string" ? j.refresh_token : undefined
    return {
      accessToken: j.access_token,
      refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
    } satisfies OAuthTokens
  })
}

function postForm(
  url: string,
  body: URLSearchParams,
): Effect.Effect<{ ok: boolean; status: number; text: string }, McpOAuthTokenError> {
  return Effect.tryPromise({
    try: async () => {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
      })
      const text = await response.text().catch(() => "")
      return { ok: response.ok, status: response.status, text }
    },
    catch: (e) =>
      new McpOAuthTokenError({
        message: `Token request failed: ${e instanceof Error ? e.message : String(e)}`,
        cause: e,
      }),
  })
}

/** 用授权码换取 token (grant_type=authorization_code + PKCE code_verifier)。 */
export function exchangeCodeForToken(
  config: OAuthConfig,
  code: string,
  codeVerifier: string,
): Effect.Effect<OAuthTokens, McpOAuthError> {
  return Effect.gen(function* () {
    const body = new URLSearchParams()
    body.set("grant_type", "authorization_code")
    body.set("code", code)
    body.set("redirect_uri", config.redirectUri)
    body.set("client_id", config.clientId)
    body.set("code_verifier", codeVerifier)
    if (config.clientSecret) body.set("client_secret", config.clientSecret)

    const res = yield* postForm(config.tokenUrl, body)
    if (!res.ok) {
      let errorCode: string | undefined
      let errorDesc = ""
      try {
        const parsed = JSON.parse(res.text) as { error?: unknown; error_description?: unknown }
        if (typeof parsed.error === "string") errorCode = parsed.error
        if (typeof parsed.error_description === "string") errorDesc = parsed.error_description
      } catch {
        /* 非 JSON 错误体 */
      }
      return yield* Effect.fail(
        new McpOAuthTokenError({
          message: `Token endpoint returned ${res.status}: ${errorCode ?? errorDesc ?? res.text.slice(0, 200)}`,
          errorCode,
          cause: res.text,
        }),
      )
    }
    let json: unknown
    try {
      json = JSON.parse(res.text)
    } catch {
      return yield* Effect.fail(
        new McpOAuthTokenError({ message: "Token response is not valid JSON" }),
      )
    }
    return yield* parseTokenResponse(json, "authorization_code")
  })
}

/** 用 refresh_token 刷新 access_token (grant_type=refresh_token)。 */
export function refreshAccessToken(
  refreshToken: string,
  config: OAuthConfig,
): Effect.Effect<OAuthTokens, McpOAuthError> {
  return Effect.gen(function* () {
    if (!refreshToken) {
      return yield* Effect.fail(
        new McpOAuthTokenError({ message: "refreshAccessToken: empty refreshToken" }),
      )
    }
    const body = new URLSearchParams()
    body.set("grant_type", "refresh_token")
    body.set("refresh_token", refreshToken)
    body.set("client_id", config.clientId)
    if (config.clientSecret) body.set("client_secret", config.clientSecret)

    const res = yield* postForm(config.tokenUrl, body)
    if (!res.ok) {
      let errorCode: string | undefined
      try {
        const parsed = JSON.parse(res.text) as { error?: unknown }
        if (typeof parsed.error === "string") errorCode = parsed.error
      } catch {
        /* 非 JSON */
      }
      return yield* Effect.fail(
        new McpOAuthTokenError({
          message: `Refresh endpoint returned ${res.status}: ${errorCode ?? res.text.slice(0, 200)}`,
          errorCode,
          cause: res.text,
        }),
      )
    }
    let json: unknown
    try {
      json = JSON.parse(res.text)
    } catch {
      return yield* Effect.fail(
        new McpOAuthTokenError({ message: "Refresh response is not valid JSON" }),
      )
    }
    // 刷新响应可能不返回 refresh_token，复用原 refreshToken
    return yield* parseTokenResponse(json, "refresh_token").pipe(
      Effect.map((tokens) => (tokens.refreshToken ? tokens : { ...tokens, refreshToken })),
    )
  })
}

// ---------------------------------------------------------------------------
// 本地 HTTP 回调服务器
// ---------------------------------------------------------------------------

type CallbackFailure =
  | { readonly kind: "timeout"; readonly ms: number }
  | { readonly kind: "oauth_error"; readonly code: string; readonly description?: string }
  | { readonly kind: "state_mismatch" }
  | { readonly kind: "server_error"; readonly message: string }

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function mapCallbackFailure(e: unknown): McpOAuthError {
  if (typeof e === "object" && e !== null && "kind" in e) {
    const f = e as CallbackFailure
    switch (f.kind) {
      case "timeout":
        return new McpOAuthTimeoutError({ message: `OAuth callback timed out after ${f.ms}ms` })
      case "oauth_error":
        return new McpOAuthTokenError({
          message: `OAuth provider error: ${f.code}${f.description ? " - " + f.description : ""}`,
          errorCode: f.code,
        })
      case "state_mismatch":
        return new McpOAuthCallbackError({ message: "OAuth state mismatch - possible CSRF attack" })
      case "server_error":
        return new McpOAuthCallbackError({ message: f.message })
    }
  }
  return new McpOAuthCallbackError({
    message: `Callback failed: ${e instanceof Error ? e.message : String(e)}`,
  })
}

/**
 * 启动本地回调服务器并等待授权码。
 * 使用 Effect.scoped: 服务器在流程结束 (成功/失败) 时自动关闭。
 */
export function waitForCallbackCode(
  redirectUri: string,
  expectedState: string,
  timeoutMs: number,
): Effect.Effect<string, McpOAuthError, never> {
  return Effect.scoped(
    Effect.gen(function* () {
      let url: URL
      try {
        url = new URL(redirectUri)
      } catch {
        return yield* Effect.fail(
          new McpOAuthConfigError({ message: `Invalid redirectUri: ${redirectUri}` }),
        )
      }
      const port = parseInt(url.port, 10)
      if (!Number.isFinite(port) || port <= 0) {
        return yield* Effect.fail(
          new McpOAuthConfigError({ message: `redirectUri must include a port: ${redirectUri}` }),
        )
      }
      if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
        return yield* Effect.fail(
          new McpOAuthConfigError({
            message: `redirectUri must use localhost/127.0.0.1, got: ${url.hostname}`,
          }),
        )
      }
      const callbackPath = url.pathname || "/callback"

      const server: Server = createServer()
      yield* Effect.tryPromise({
        try: () =>
          new Promise<void>((resolve, reject) => {
            server.once("error", reject)
            server.listen(port, "127.0.0.1", () => {
              server.removeListener("error", reject)
              resolve()
            })
          }),
        catch: (e) =>
          new McpOAuthCallbackError({
            message: `Failed to start callback server on port ${port}: ${e instanceof Error ? e.message : String(e)}`,
          }),
      })
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          server.removeAllListeners()
          server.close()
        }),
      )

      const code = yield* Effect.tryPromise({
        try: () =>
          new Promise<string>((resolveP, rejectP) => {
            let settled = false
            const fail = (f: CallbackFailure) => {
              if (settled) return
              settled = true
              rejectP(f)
            }
            const timer = setTimeout(() => fail({ kind: "timeout", ms: timeoutMs }), timeoutMs)
            server.on("request", (req, res) => {
              if (settled) return
              const reqUrl = new URL(req.url || "/", "http://localhost")
              if (reqUrl.pathname !== callbackPath) return
              const codeParam = reqUrl.searchParams.get("code")
              const stateParam = reqUrl.searchParams.get("state")
              const errorParam = reqUrl.searchParams.get("error")
              const errorDesc = reqUrl.searchParams.get("error_description")
              if (errorParam) {
                clearTimeout(timer)
                res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
                res.end(
                  `<h1>Authorization failed</h1><p>${escapeHtml(errorParam)}${
                    errorDesc ? ": " + escapeHtml(errorDesc) : ""
                  }</p><p>You can close this window.</p>`,
                )
                fail({ kind: "oauth_error", code: errorParam, description: errorDesc ?? undefined })
                return
              }
              if (stateParam !== expectedState) {
                clearTimeout(timer)
                res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
                res.end("<h1>State mismatch</h1><p>CSRF check failed. Please try again.</p>")
                fail({ kind: "state_mismatch" })
                return
              }
              if (codeParam) {
                clearTimeout(timer)
                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
                res.end(
                  "<h1>Authorization successful</h1><p>You can close this window and return to CodePilot.</p>",
                )
                resolveP(codeParam)
              }
            })
          }),
        catch: mapCallbackFailure,
      })
      return code
    }),
  )
}

// ---------------------------------------------------------------------------
// Token 持久化 (~/.codepilot/mcp-oauth/{serverName}.json)
// ---------------------------------------------------------------------------

const SERVER_NAME_SAFE_RE = /[^a-zA-Z0-9._-]/g

/** 净化 serverName 为安全文件名片段 (仅字母数字/./_/-，去前导点)。 */
export function sanitizeServerName(name: string): string {
  return name.replace(SERVER_NAME_SAFE_RE, "_").replace(/^\.+/, "")
}

/** 计算 serverName 对应的 token 文件绝对路径，含路径遍历防护。 */
export function resolveTokenPath(
  serverName: string,
  tokenDir: string,
): Effect.Effect<string, McpOAuthError> {
  return Effect.gen(function* () {
    const safe = sanitizeServerName(serverName)
    if (!safe || safe.includes("/") || safe.includes("\\") || safe.includes("..")) {
      return yield* Effect.fail(new McpOAuthInvalidServerNameError({ serverName }))
    }
    const resolved = resolve(tokenDir, `${safe}.json`)
    const rel = relative(tokenDir, resolved)
    if (rel.startsWith("..") || isAbsolute(rel)) {
      return yield* Effect.fail(new McpOAuthInvalidServerNameError({ serverName }))
    }
    return resolved
  })
}

interface StoredTokenShape {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly expiresAt: number
}

function isStoredToken(v: unknown): v is StoredTokenShape {
  if (typeof v !== "object" || v === null) return false
  const o = v as Record<string, unknown>
  return (
    typeof o.accessToken === "string" &&
    typeof o.expiresAt === "number" &&
    (o.refreshToken === undefined || typeof o.refreshToken === "string")
  )
}

export function storeTokensFile(
  filePath: string,
  tokenDir: string,
  tokens: OAuthTokens,
): Effect.Effect<void, McpOAuthError> {
  return Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => mkdir(tokenDir, { recursive: true }),
      catch: (e) =>
        new McpOAuthStorageError({
          message: `Failed to create token dir ${tokenDir}: ${e instanceof Error ? e.message : String(e)}`,
          cause: e,
        }),
    })
    const payload: StoredTokenShape = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
    }
    yield* Effect.tryPromise({
      try: () => writeFile(filePath, JSON.stringify(payload, null, 2), { mode: 0o600 }),
      catch: (e) =>
        new McpOAuthStorageError({
          message: `Failed to write token file ${filePath}: ${e instanceof Error ? e.message : String(e)}`,
          cause: e,
        }),
    })
  })
}

export function loadTokensFile(filePath: string): Effect.Effect<OAuthTokens | null, McpOAuthError> {
  return Effect.gen(function* () {
    const text = yield* Effect.tryPromise({
      try: () => readFile(filePath, "utf-8"),
      catch: (e) => e,
    }).pipe(
      Effect.catchAll((e) => {
        const code = (e as NodeJS.ErrnoException).code
        if (code === "ENOENT") return Effect.succeed(null)
        return Effect.fail(
          new McpOAuthStorageError({
            message: `Failed to read token file ${filePath}: ${e instanceof Error ? e.message : String(e)}`,
            cause: e,
          }),
        )
      }),
    )
    if (text === null) return null
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      return yield* Effect.fail(
        new McpOAuthStorageError({ message: `Token file ${filePath} is not valid JSON` }),
      )
    }
    if (!isStoredToken(json)) {
      return yield* Effect.fail(
        new McpOAuthStorageError({ message: `Token file ${filePath} has invalid shape` }),
      )
    }
    return {
      accessToken: json.accessToken,
      refreshToken: json.refreshToken,
      expiresAt: json.expiresAt,
    } satisfies OAuthTokens
  })
}

/** 清除 serverName 对应的 token 文件 (用于重认证前清理)。 */
export function clearTokensFile(
  serverName: string,
  tokenDir: string,
): Effect.Effect<boolean, McpOAuthError> {
  return Effect.gen(function* () {
    const filePath = yield* resolveTokenPath(serverName, tokenDir)
    return yield* Effect.tryPromise({
      try: () =>
        unlink(filePath)
          .then(() => true)
          .catch((e: NodeJS.ErrnoException) => {
            if (e.code === "ENOENT") return false
            throw e
          }),
      catch: (e) =>
        new McpOAuthStorageError({
          message: `Failed to delete token file ${filePath}: ${e instanceof Error ? e.message : String(e)}`,
          cause: e,
        }),
    })
  })
}
