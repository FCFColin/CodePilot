// P1-13 测试: MCP OAuth 流程 + Elicitation (-32042) 处理
import { describe, it, expect, afterAll, beforeEach, afterEach } from "bun:test"
import { Cause, Effect, Exit, Layer } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createServer, type Server } from "node:http"
import { randomUUID } from "node:crypto"
import {
  McpOAuthService,
  McpOAuthLive,
  McpOAuthTestLive,
  McpOAuthConfigError,
  McpOAuthTokenError,
  McpOAuthCallbackError,
  McpOAuthTimeoutError,
  McpOAuthInvalidServerNameError,
  generateCodeVerifier,
  computeCodeChallenge,
  generateState,
  buildAuthorizationUrl,
  openBrowser,
  type OAuthConfig,
  type OAuthTokens,
} from "../oauth"
import {
  exchangeCodeForToken,
  refreshAccessToken,
  waitForCallbackCode,
  sanitizeServerName,
  resolveTokenPath,
  storeTokensFile,
  loadTokensFile,
  clearTokensFile,
} from "../oauth-internal"
import {
  ELICITATION_ERROR_CODE,
  McpElicitationService,
  McpElicitationError,
  McpElicitationSilentLive,
  extractElicitationUrl,
  withElicitationRetry,
  type ElicitationUrl,
} from "../elicitation"

// ---------------------------------------------------------------------------
// 工具: 本地 token 端点服务器
// ---------------------------------------------------------------------------

interface FakeTokenServer {
  readonly url: string
  readonly close: () => Promise<void>
  readonly requests: () => Array<{ readonly body: string; readonly headers: Record<string, string> }>
}

async function startFakeTokenServer(
  handler: (body: URLSearchParams) =>
    | { readonly status: number; readonly json: unknown }
    | Promise<{ readonly status: number; readonly json: unknown }>,
): Promise<FakeTokenServer> {
  const reqs: Array<{ body: string; headers: Record<string, string> }> = []
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks).toString("utf-8")
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers[k] = v
      else if (Array.isArray(v)) headers[k] = v.join(",")
    }
    reqs.push({ body, headers })
    const parsed = new URLSearchParams(body)
    const { status, json } = await handler(parsed)
    res.writeHead(status, { "Content-Type": "application/json" })
    res.end(JSON.stringify(json))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const addr = server.address()
  if (!addr || typeof addr === "string") throw new Error("server address failed")
  const port = addr.port
  return {
    url: `http://127.0.0.1:${port}/token`,
    close: () => new Promise<void>((r) => server.close(() => r())),
    requests: () => reqs,
  }
}

async function fetchUntilOk(url: string, attempts = 30): Promise<Response> {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetch(url, { signal: AbortSignal.timeout(500) })
    } catch (e) {
      lastErr = e
      await new Promise((r) => setTimeout(r, 50))
    }
  }
  throw lastErr
}

const runEffect = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff as never) as Promise<A>

/** 从 Exit.Failure 中提取底层错误 (Cause.failureOption 解包)。 */
function extractFailure<E>(exit: Exit.Exit<unknown, E>): E {
  if (exit._tag !== "Failure") throw new Error("Expected Failure exit, got Success")
  const opt = Cause.failureOption(exit.cause)
  if (opt._tag !== "Some") throw new Error("Expected failure in Cause, got: " + JSON.stringify(exit.cause))
  return opt.value
}

// ---------------------------------------------------------------------------
// 临时目录管理
// ---------------------------------------------------------------------------

let tempDir = ""

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "mcp-oauth-test-"))
})
afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
// PKCE
// ---------------------------------------------------------------------------

describe("PKCE", () => {
  it("generateCodeVerifier 产生 43 字符 base64url", () => {
    const v = generateCodeVerifier()
    expect(v.length).toBe(43)
    expect(/^[A-Za-z0-9_-]+$/.test(v)).toBe(true)
  })

  it("computeCodeChallenge 为 S256 派生值 (43 字符)", () => {
    const v = generateCodeVerifier()
    const c = computeCodeChallenge(v)
    expect(c.length).toBe(43)
    expect(c).not.toBe(v)
    // 相同 verifier 产生相同 challenge (确定性)
    expect(computeCodeChallenge(v)).toBe(c)
  })

  it("generateState 产生非空随机串", () => {
    const s = generateState()
    expect(s.length).toBe(43)
    expect(generateState()).not.toBe(s)
  })
})

// ---------------------------------------------------------------------------
// buildAuthorizationUrl
// ---------------------------------------------------------------------------

const baseConfig: OAuthConfig = {
  clientId: "test-client",
  authUrl: "https://auth.example.com/authorize",
  tokenUrl: "https://auth.example.com/token",
  redirectUri: "http://localhost:8765/callback",
  scopes: ["read", "write"],
}

describe("buildAuthorizationUrl", () => {
  it("附加 PKCE / state / scope 参数", async () => {
    const url = await runEffect(
      buildAuthorizationUrl(baseConfig, "ST123", "CHALLENGE456"),
    )
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe("https://auth.example.com/authorize")
    expect(parsed.searchParams.get("response_type")).toBe("code")
    expect(parsed.searchParams.get("client_id")).toBe("test-client")
    expect(parsed.searchParams.get("redirect_uri")).toBe("http://localhost:8765/callback")
    expect(parsed.searchParams.get("scope")).toBe("read write")
    expect(parsed.searchParams.get("state")).toBe("ST123")
    expect(parsed.searchParams.get("code_challenge")).toBe("CHALLENGE456")
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256")
  })

  it("空 scopes 不附加 scope 参数", async () => {
    const url = await runEffect(
      buildAuthorizationUrl({ ...baseConfig, scopes: [] }, "s", "c"),
    )
    expect(new URL(url).searchParams.has("scope")).toBe(false)
  })

  it("非法 authUrl 返回 McpOAuthConfigError", async () => {
    const exit = await Effect.runPromiseExit(
      buildAuthorizationUrl({ ...baseConfig, authUrl: "not-a-url" }, "s", "c"),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthConfigError)
    }
  })

  it("非 http/https 协议返回 McpOAuthConfigError", async () => {
    const exit = await Effect.runPromiseExit(
      buildAuthorizationUrl({ ...baseConfig, authUrl: "ftp://x.example.com/auth" }, "s", "c"),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthConfigError)
    }
  })
})

// ---------------------------------------------------------------------------
// sanitizeServerName / resolveTokenPath (路径遍历防护)
// ---------------------------------------------------------------------------

describe("sanitizeServerName / resolveTokenPath", () => {
  it("保留合法字符，替换其它为下划线", () => {
    expect(sanitizeServerName("my-server.1")).toBe("my-server.1")
    expect(sanitizeServerName("a/b\\c")).toBe("a_b_c")
    expect(sanitizeServerName("a..b")).toBe("a..b")
  })

  it("去除前导点", () => {
    expect(sanitizeServerName(".hidden")).toBe("hidden")
    expect(sanitizeServerName("...x")).toBe("x")
  })

  it("合法 serverName 解析到 tokenDir 内文件", async () => {
    const p = await runEffect(resolveTokenPath("my-server", tempDir))
    expect(p).toBe(join(tempDir, "my-server.json"))
  })

  it("路径遍历 ../ 被 reject (McpOAuthInvalidServerNameError)", async () => {
    const exit = await Effect.runPromiseExit(resolveTokenPath("../../etc/passwd", tempDir))
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthInvalidServerNameError)
    }
  })

  it("绝对路径 serverName 被 sanitize 为安全文件名 (不 reject)", async () => {
    // sanitize 将 / 替换为 _ → /etc/passwd 变为 _etc_passwd，是合法文件名
    // 路径遍历防护由 resolve/relative 检查保证，sanitize 后不构成遍历
    const p = await runEffect(resolveTokenPath("/etc/passwd", tempDir))
    expect(p).toBe(join(tempDir, "_etc_passwd.json"))
  })
})

// ---------------------------------------------------------------------------
// Token 持久化
// ---------------------------------------------------------------------------

describe("Token 持久化", () => {
  const sampleTokens: OAuthTokens = {
    accessToken: "access-abc",
    refreshToken: "refresh-xyz",
    expiresAt: 1234567890000,
  }

  it("storeTokensFile + loadTokensFile 往返", async () => {
    const filePath = await runEffect(resolveTokenPath("srv1", tempDir))
    await runEffect(storeTokensFile(filePath, tempDir, sampleTokens))
    const loaded = await runEffect(loadTokensFile(filePath))
    expect(loaded).toEqual(sampleTokens)
  })

  it("loadTokensFile 不存在文件返回 null", async () => {
    const filePath = await runEffect(resolveTokenPath("nonexistent", tempDir))
    const loaded = await runEffect(loadTokensFile(filePath))
    expect(loaded).toBeNull()
  })

  it("loadTokensFile 损坏 JSON 返回 McpOAuthStorageError", async () => {
    const filePath = await runEffect(resolveTokenPath("broken", tempDir))
    await runEffect(storeTokensFile(filePath, tempDir, sampleTokens))
    const { writeFile } = await import("node:fs/promises")
    await writeFile(filePath, "{ not json")
    const err = await Effect.runPromiseExit(loadTokensFile(filePath))
    expect(err._tag).toBe("Failure")
  })

  it("clearTokensFile 删除后 loadTokensFile 返回 null", async () => {
    const filePath = await runEffect(resolveTokenPath("srv2", tempDir))
    await runEffect(storeTokensFile(filePath, tempDir, sampleTokens))
    const deleted = await runEffect(clearTokensFile("srv2", tempDir))
    expect(deleted).toBe(true)
    expect(await runEffect(loadTokensFile(filePath))).toBeNull()
  })

  it("clearTokensFile 不存在文件返回 false", async () => {
    const deleted = await runEffect(clearTokensFile("never", tempDir))
    expect(deleted).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// McpOAuthService (TestLive)
// ---------------------------------------------------------------------------

describe("McpOAuthService (TestLive)", () => {
  it("storeTokens / loadTokens 通过 Service 往返", async () => {
    const layer = McpOAuthTestLive({ tokenDir: tempDir })
    const tokens: OAuthTokens = { accessToken: "a1", refreshToken: "r1", expiresAt: 999 }
    await runEffect(
      Effect.gen(function* () {
        const s = yield* McpOAuthService
        yield* s.storeTokens("prod-server", tokens)
        const loaded = yield* s.loadTokens("prod-server")
        expect(loaded).toEqual(tokens)
      }).pipe(Effect.provide(layer)),
    )
  })

  it("loadTokens 未存储返回 null", async () => {
    const layer = McpOAuthTestLive({ tokenDir: tempDir })
    await runEffect(
      Effect.gen(function* () {
        const s = yield* McpOAuthService
        const loaded = yield* s.loadTokens("missing")
        expect(loaded).toBeNull()
      }).pipe(Effect.provide(layer)),
    )
  })

  it("storeTokens 路径遍历 serverName 失败", async () => {
    const layer = McpOAuthTestLive({ tokenDir: tempDir })
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const s = yield* McpOAuthService
        yield* s.storeTokens("../../escape", { accessToken: "x", expiresAt: 1 })
      }).pipe(Effect.provide(layer)),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthInvalidServerNameError)
    }
  })
})

// ---------------------------------------------------------------------------
// exchangeCodeForToken / refreshAccessToken (本地 fake token 服务器)
// ---------------------------------------------------------------------------

describe("exchangeCodeForToken", () => {
  it("成功换取 token (POST authorization_code + code_verifier)", async () => {
    const fake = await startFakeTokenServer((body) => {
      expect(body.get("grant_type")).toBe("authorization_code")
      expect(body.get("code")).toBe("CODE123")
      expect(body.get("code_verifier")).toBe("VERIFIER")
      expect(body.get("client_id")).toBe("test-client")
      expect(body.get("redirect_uri")).toBe("http://localhost:8765/callback")
      return {
        status: 200,
        json: { access_token: "AT", refresh_token: "RT", expires_in: 3600 },
      }
    })
    try {
      const tokens = await runEffect(
        exchangeCodeForToken({ ...baseConfig, tokenUrl: fake.url }, "CODE123", "VERIFIER"),
      )
      expect(tokens.accessToken).toBe("AT")
      expect(tokens.refreshToken).toBe("RT")
      expect(tokens.expiresAt).toBeGreaterThan(Date.now() + 3500 * 1000)
      // 验证请求使用 application/x-www-form-urlencoded
      expect(fake.requests()[0]?.headers["content-type"]).toContain(
        "application/x-www-form-urlencoded",
      )
    } finally {
      await fake.close()
    }
  })

  it("token 端点返回 4xx → McpOAuthTokenError 含 errorCode", async () => {
    const fake = await startFakeTokenServer(() => ({
      status: 400,
      json: { error: "invalid_grant", error_description: "bad code" },
    }))
    try {
      const exit = await Effect.runPromiseExit(
        exchangeCodeForToken({ ...baseConfig, tokenUrl: fake.url }, "bad", "v"),
      )
      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") {
        const e = extractFailure(exit) as McpOAuthTokenError
        expect(e).toBeInstanceOf(McpOAuthTokenError)
        expect(e.errorCode).toBe("invalid_grant")
        expect(e.message).toContain("invalid_grant")
      }
    } finally {
      await fake.close()
    }
  })

  it("响应缺 access_token → McpOAuthTokenError", async () => {
    const fake = await startFakeTokenServer(() => ({ status: 200, json: { foo: "bar" } }))
    try {
      const exit = await Effect.runPromiseExit(
        exchangeCodeForToken({ ...baseConfig, tokenUrl: fake.url }, "c", "v"),
      )
      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") {
        expect(extractFailure(exit)).toBeInstanceOf(McpOAuthTokenError)
      }
    } finally {
      await fake.close()
    }
  })

  it("client_secret 被包含在请求体中", async () => {
    const fake = await startFakeTokenServer((body) => {
      expect(body.get("client_secret")).toBe("SECRET")
      return { status: 200, json: { access_token: "x", expires_in: 60 } }
    })
    try {
      await runEffect(
        exchangeCodeForToken(
          { ...baseConfig, tokenUrl: fake.url, clientSecret: "SECRET" },
          "c",
          "v",
        ),
      )
    } finally {
      await fake.close()
    }
  })
})

describe("refreshAccessToken", () => {
  it("成功刷新且无新 refresh_token 时复用原值", async () => {
    const fake = await startFakeTokenServer((body) => {
      expect(body.get("grant_type")).toBe("refresh_token")
      expect(body.get("refresh_token")).toBe("OLD-RT")
      return { status: 200, json: { access_token: "NEW-AT", expires_in: 7200 } }
    })
    try {
      const tokens = await runEffect(
        refreshAccessToken("OLD-RT", { ...baseConfig, tokenUrl: fake.url }),
      )
      expect(tokens.accessToken).toBe("NEW-AT")
      expect(tokens.refreshToken).toBe("OLD-RT")
    } finally {
      await fake.close()
    }
  })

  it("空 refreshToken → McpOAuthTokenError", async () => {
    const exit = await Effect.runPromiseExit(
      refreshAccessToken("", baseConfig),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthTokenError)
    }
  })

  it("refresh 端点 401 invalid_grant → McpOAuthTokenError", async () => {
    const fake = await startFakeTokenServer(() => ({
      status: 401,
      json: { error: "invalid_grant" },
    }))
    try {
      const exit = await Effect.runPromiseExit(
        refreshAccessToken("stale", { ...baseConfig, tokenUrl: fake.url }),
      )
      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") {
        expect(extractFailure(exit)).toBeInstanceOf(McpOAuthTokenError)
      }
    } finally {
      await fake.close()
    }
  })
})

// ---------------------------------------------------------------------------
// waitForCallbackCode (本地回调服务器)
// ---------------------------------------------------------------------------

describe("waitForCallbackCode", () => {
  it("成功接收 code (state 匹配) 并关闭服务器", async () => {
    const redirectUri = "http://localhost:8765/callback"
    const state = "STATE-ABC"
    const trigger = Effect.gen(function* () {
      const res = yield* Effect.tryPromise({
        try: () => fetchUntilOk(`${redirectUri}?code=THE-CODE&state=${state}`),
        catch: (e) => e,
      })
      expect(res.status).toBe(200)
    })
    const code = await runEffect(
      Effect.all([waitForCallbackCode(redirectUri, state, 5000), trigger], {
        concurrency: "unbounded",
      }),
    ).then(([c]) => c)
    expect(code).toBe("THE-CODE")
  })

  it("state 不匹配 → McpOAuthCallbackError", async () => {
    const redirectUri = "http://localhost:8766/callback"
    const trigger = Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () => fetchUntilOk(`${redirectUri}?code=X&state=WRONG`),
        catch: () => null,
      })
    })
    const exit = await Effect.runPromiseExit(
      Effect.all([waitForCallbackCode(redirectUri, "CORRECT", 5000), trigger], {
        concurrency: "unbounded",
      }),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthCallbackError)
    }
  })

  it("provider error 参数 → McpOAuthTokenError", async () => {
    const redirectUri = "http://localhost:8767/callback"
    const trigger = Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () =>
          fetchUntilOk(`${redirectUri}?error=access_denied&error_description=user+said+no`),
        catch: () => null,
      })
    })
    const exit = await Effect.runPromiseExit(
      Effect.all([waitForCallbackCode(redirectUri, "S", 5000), trigger], {
        concurrency: "unbounded",
      }),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      const e = extractFailure(exit) as McpOAuthTokenError
      expect(e).toBeInstanceOf(McpOAuthTokenError)
      expect(e.errorCode).toBe("access_denied")
    }
  })

  it("超时 → McpOAuthTimeoutError", async () => {
    const exit = await Effect.runPromiseExit(
      waitForCallbackCode("http://localhost:8768/callback", "S", 200),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthTimeoutError)
    }
  })

  it("redirectUri 非 localhost → McpOAuthConfigError", async () => {
    const exit = await Effect.runPromiseExit(
      waitForCallbackCode("https://example.com/cb", "S", 1000),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpOAuthConfigError)
    }
  })
})

// ---------------------------------------------------------------------------
// openBrowser (协议校验, 不实际启动)
// ---------------------------------------------------------------------------

describe("openBrowser", () => {
  it("非 http/https URL 返回 false", async () => {
    const ok = await runEffect(openBrowser("file:///etc/passwd"))
    expect(ok).toBe(false)
  })

  it("非法 URL 返回 false", async () => {
    const ok = await runEffect(openBrowser("not-a-url"))
    expect(ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// extractElicitationUrl (-32042 检测)
// ---------------------------------------------------------------------------

describe("extractElicitationUrl", () => {
  it("顶层 code=-32042 + data.url", () => {
    const r = extractElicitationUrl({ code: -32042, data: { url: "https://elicit.example.com/x" } })
    expect(r?.url).toBe("https://elicit.example.com/x")
  })

  it("code=-32042 + data.uri", () => {
    const r = extractElicitationUrl({ code: -32042, data: { uri: "https://elicit.example.com/y" } })
    expect(r?.url).toBe("https://elicit.example.com/y")
  })

  it("code=-32042 + data 为 URL 字符串", () => {
    const r = extractElicitationUrl({ code: -32042, data: "https://elicit.example.com/z" })
    expect(r?.url).toBe("https://elicit.example.com/z")
  })

  it("code=-32042 + data.message 含 URL", () => {
    const r = extractElicitationUrl({
      code: -32042,
      data: { message: "Visit https://elicit.example.com/m to continue" },
    })
    expect(r?.url).toBe("https://elicit.example.com/m")
    expect(r?.message).toContain("Visit")
  })

  it("code=-32042 + data.error_description 作为 message", () => {
    const r = extractElicitationUrl({
      code: -32042,
      data: { url: "https://e.example.com", error_description: "consent needed" },
    })
    expect(r?.url).toBe("https://e.example.com")
    expect(r?.message).toBe("consent needed")
  })

  it("沿 cause 链查找 -32042", () => {
    const inner = { code: -32042, data: { url: "https://deep.example.com" } }
    const r = extractElicitationUrl({ message: "wrapped", cause: inner })
    expect(r?.url).toBe("https://deep.example.com")
  })

  it("字符串 code -32042 也识别", () => {
    const r = extractElicitationUrl({ code: "-32042", data: { url: "https://s.example.com" } })
    expect(r?.url).toBe("https://s.example.com")
  })

  it("非 -32042 错误返回 null", () => {
    expect(extractElicitationUrl({ code: -32603, data: { url: "https://x" } })).toBeNull()
  })

  it("-32042 但无 URL 返回 null", () => {
    expect(extractElicitationUrl({ code: -32042, data: { foo: "bar" } })).toBeNull()
  })

  it("无 code 字段返回 null", () => {
    expect(extractElicitationUrl({ message: "oops" })).toBeNull()
  })

  it("ELICITATION_ERROR_CODE 常量为 -32042", () => {
    expect(ELICITATION_ERROR_CODE).toBe(-32042)
  })
})

// ---------------------------------------------------------------------------
// withElicitationRetry
// ---------------------------------------------------------------------------

describe("withElicitationRetry", () => {
  const elicitationError = { code: -32042, data: { url: "https://elicit.example.com/c" } }

  it("首次成功 → 直接返回，不调用 handler", async () => {
    const seen: ElicitationUrl[] = []
    const layer = McpElicitationSilentLive((req) => seen.push(req))
    let calls = 0
    const result = await runEffect(
      withElicitationRetry(() =>
        Effect.gen(function* () {
          calls++
          return "ok"
        }),
      ).pipe(Effect.provide(layer)),
    )
    expect(result).toBe("ok")
    expect(calls).toBe(1)
    expect(seen.length).toBe(0)
  })

  it("首次 -32042 → 弹窗后重试成功", async () => {
    const seen: ElicitationUrl[] = []
    const layer = McpElicitationSilentLive((req) => seen.push(req))
    let calls = 0
    const result = await runEffect(
      withElicitationRetry(() =>
        Effect.gen(function* () {
          calls++
          if (calls === 1) return yield* Effect.fail(elicitationError)
          return "recovered"
        }),
      ).pipe(Effect.provide(layer)),
    )
    expect(result).toBe("recovered")
    expect(calls).toBe(2)
    expect(seen).toEqual([{ url: "https://elicit.example.com/c" }])
  })

  it("非 -32042 错误原样传播，不重试", async () => {
    const seen: ElicitationUrl[] = []
    const layer = McpElicitationSilentLive((req) => seen.push(req))
    let calls = 0
    const exit = await Effect.runPromiseExit(
      withElicitationRetry(() =>
        Effect.gen(function* () {
          calls++
          return yield* Effect.fail({ code: -32603, message: "internal" })
        }),
      ).pipe(Effect.provide(layer)),
    )
    expect(exit._tag).toBe("Failure")
    expect(calls).toBe(1)
    expect(seen.length).toBe(0)
  })

  it("重试次数耗尽 → McpElicitationError", async () => {
    const seen: ElicitationUrl[] = []
    const layer = McpElicitationSilentLive((req) => seen.push(req))
    let calls = 0
    const exit = await Effect.runPromiseExit(
      withElicitationRetry(
        () =>
          Effect.gen(function* () {
            calls++
            return yield* Effect.fail(elicitationError)
          }),
        { maxRetries: 1 },
      ).pipe(Effect.provide(layer)),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      expect(extractFailure(exit)).toBeInstanceOf(McpElicitationError)
    }
    // 1 次原始 + 1 次重试
    expect(calls).toBe(2)
    expect(seen.length).toBe(1)
  })

  it("-32042 无 URL 不触发弹窗，原样传播", async () => {
    const seen: ElicitationUrl[] = []
    const layer = McpElicitationSilentLive((req) => seen.push(req))
    const noUrlErr = { code: -32042, data: { foo: "bar" } }
    const exit = await Effect.runPromiseExit(
      withElicitationRetry(() => Effect.fail(noUrlErr)).pipe(Effect.provide(layer)),
    )
    expect(exit._tag).toBe("Failure")
    if (exit._tag === "Failure") {
      // 应为原始 noUrlErr 而非 McpElicitationError
      const f = extractFailure(exit)
      expect(f).not.toBeInstanceOf(McpElicitationError)
      expect(f).toBe(noUrlErr)
    }
    expect(seen.length).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 整合: McpOAuthLive authorize 端到端 (mock 浏览器 + fake token 服务器)
// ---------------------------------------------------------------------------

describe("McpOAuthService.authorize 端到端", () => {
  it("PKCE 流程: 浏览器打开 → 回调 → token 交换", async () => {
    // fake token 服务器
    const fake = await startFakeTokenServer((body) => {
      expect(body.get("grant_type")).toBe("authorization_code")
      return {
        status: 200,
        json: { access_token: "FINAL-AT", refresh_token: "FINAL-RT", expires_in: 3600 },
      }
    })
    try {
      // 用一个空闲端口 + 捕获浏览器打开的 authUrl (从中提取 state)
      let capturedAuthUrl = ""
      const browserOpener = (url: string) =>
        Effect.sync(() => {
          capturedAuthUrl = url
          return true
        })
      const redirectUri = "http://localhost:8769/callback"
      const layer = McpOAuthLive({
        tokenDir: tempDir,
        callbackTimeoutMs: 5000,
        browserOpener,
      })
      const config: OAuthConfig = {
        clientId: "e2e-client",
        authUrl: "https://auth.example.com/authorize",
        tokenUrl: fake.url,
        redirectUri,
        scopes: ["scope1"],
      }
      // authorize 会并行: 打开浏览器 (capture URL) + 等待回调
      // 我们需要在 capture URL 后，从 URL 提取 state，然后请求回调
      const authorizeEffect = Effect.gen(function* () {
        const s = yield* McpOAuthService
        return yield* s.authorize(config)
      }).pipe(Effect.provide(layer))
      // 并行触发回调: 等待 capturedAuthUrl 填充后请求回调
      const trigger = Effect.gen(function* () {
        // 轮询等待 capturedAuthUrl
        for (let i = 0; i < 60 && !capturedAuthUrl; i++) {
          yield* Effect.sleep(50)
        }
        const parsed = new URL(capturedAuthUrl)
        const state = parsed.searchParams.get("state")
        expect(state).toBeTruthy()
        yield* Effect.tryPromise({
          try: () => fetchUntilOk(`${redirectUri}?code=E2E-CODE&state=${state}`),
          catch: (e) => e,
        })
      })
      const tokens = await runEffect(
        Effect.all([authorizeEffect, trigger], { concurrency: "unbounded" }),
      ).then(([t]) => t)
      expect(tokens.accessToken).toBe("FINAL-AT")
      expect(tokens.refreshToken).toBe("FINAL-RT")
      expect(tokens.expiresAt).toBeGreaterThan(Date.now())
      // 验证 authUrl 含 PKCE 参数
      const parsed = new URL(capturedAuthUrl)
      expect(parsed.searchParams.get("code_challenge_method")).toBe("S256")
      expect(parsed.searchParams.get("code_challenge")?.length).toBe(43)
    } finally {
      await fake.close()
    }
  })
})
