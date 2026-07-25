// MCP 传输层 — stdio / streamable HTTP 客户端传输封装
// 迁移自 src/codepilot/mcp/client.py 的 _connect_stdio / _connect_http_server
// ADR-025: 对接 @modelcontextprotocol/sdk 客户端传输 API
import { Effect } from "effect"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import {
  McpError,
  type McpHttpServerConfig,
  type McpServerConfig,
  type McpStdioServerConfig,
} from "./types"

// ---------------------------------------------------------------------------
// 环境变量插值 (迁移自 client.py _connect_stdio)
// ---------------------------------------------------------------------------

const ENV_VAR_RE = /\$\{(\w+)\}/g

/**
 * 展开 env 值中的 `${VAR}` 引用 (迁移自 Python 实现)。
 * 未定义的变量保持原样。
 */
export function expandEnvVars(
  env: Readonly<Record<string, string>>,
  processEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string" && value.includes("${")) {
      result[key] = value.replace(ENV_VAR_RE, (match, varName: string) =>
        processEnv[varName] ?? match,
      )
    } else {
      result[key] = value
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// stdio 传输
// ---------------------------------------------------------------------------

/**
 * 构建 stdio 客户端传输 (对应 Python `stdio_client(StdioServerParameters(...))`)。
 * 与 Python 不同：SDK 的 StdioClientTransport 自身负责子进程生命周期，
 * 因此我们直接返回 transport，由 Client 持有。
 */
export function createStdioTransport(
  config: McpStdioServerConfig,
): Effect.Effect<StdioClientTransport, McpError> {
  return Effect.try({
    try: () => {
      // 合并 process.env 与配置 env (展开 ${VAR} 插值)
      const env = config.env
        ? expandEnvVars(config.env)
        : undefined
      return new StdioClientTransport({
        command: config.command,
        args: config.args ? [...config.args] : undefined,
        env,
        cwd: config.cwd,
      })
    },
    catch: (e) =>
      McpError.connection(
        "(stdio)",
        `failed to create stdio transport: ${String(e)}`,
        e,
      ),
  })
}

// ---------------------------------------------------------------------------
// streamable HTTP 传输
// ---------------------------------------------------------------------------

/**
 * HTTP 允许端口 (迁移自 Python `allowed_ports={80,443,3000,8000,8080,8443,8888}`)。
 */
export const MCP_HTTP_ALLOWED_PORTS: ReadonlySet<number> = new Set([
  80, 443, 3000, 8000, 8080, 8443, 8888,
])

/**
 * SSRF 校验器接口 — 解耦于具体 security 实现，方便测试。
 * 对应 Python `validate_url_against_ssrf`。
 */
export interface McpSsrfValidator {
  readonly validateUrl: (
    url: string,
    allowedPorts?: ReadonlySet<number>,
  ) => Effect.Effect<void, unknown>
}

/**
 * 构建 streamable HTTP 客户端传输。
 * 先用注入的 SSRF 校验器验证 URL，再创建 transport。
 */
export function createHttpTransport(
  config: McpHttpServerConfig,
  ssrf: McpSsrfValidator,
): Effect.Effect<StreamableHTTPClientTransport, McpError> {
  return Effect.gen(function* () {
    // SSRF 校验 — 失败时返回 McpSsrfBlockedError
    yield* ssrf
      .validateUrl(config.url, MCP_HTTP_ALLOWED_PORTS)
      .pipe(
        Effect.mapError((e) =>
          McpError.ssrfBlocked("(http)", config.url.slice(0, 200) + ` (${String(e)})`),
        ),
      )
    // 构造 transport
    return yield* Effect.try({
      try: () =>
        new StreamableHTTPClientTransport(new URL(config.url), {
          requestInit: config.headers
            ? { headers: { ...(config.headers as Record<string, string>) } }
            : undefined,
        }),
      catch: (e) =>
        McpError.connection(
          "(http)",
          `failed to create HTTP transport: ${String(e)}`,
          e,
        ),
    })
  })
}

// ---------------------------------------------------------------------------
// 统一传输构造入口
// ---------------------------------------------------------------------------

export type McpClientTransport = StdioClientTransport | StreamableHTTPClientTransport

/**
 * 按 config 类型分发到对应传输构造器。
 * SSRF 校验器仅在 http 模式下使用。
 */
export function createClientTransport(
  config: McpServerConfig,
  ssrf: McpSsrfValidator,
): Effect.Effect<McpClientTransport, McpError> {
  if (config.type === "stdio") {
    return createStdioTransport(config)
  }
  return createHttpTransport(config, ssrf)
}

/** McpServerConfig 的类型守卫 */
export function isStdioConfig(
  c: McpServerConfig,
): c is McpStdioServerConfig {
  return c.type === "stdio"
}

export function isHttpConfig(
  c: McpServerConfig,
): c is McpHttpServerConfig {
  return c.type === "http"
}
