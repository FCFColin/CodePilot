import { Context, Effect, Schema } from "effect"
import { McpClientService } from "../../mcp/client"
import { McpInput } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"

/**
 * mcp tool — 调用 MCP（Model Context Protocol）工具。
 *
 * 对应 Python: codepilot/mcp/_tool_invoker.py + codepilot_tools 中无直接等价
 * （Python 通过 MCPClientManager 调用，TS 通过 McpClientService）。
 *
 * 设计要点（与 Python 版对齐）:
 * - 工具命名规则: `{server}__{tool}`（双下划线，与 Python/McpClientService 一致）
 * - 通过 McpClientService.callTool 执行远程工具
 * - McpClientService 已内置熔断器 + 重试 + SSRF 校验（client.ts）
 * - 工具结果合并 text 项返回（与 Python _call_with_retry 一致）
 *
 * 依赖: McpClientService（必须先 connectAll() 建立连接）
 *
 * 注意: 此工具为 service-dependent，需通过 makeMcpTool(client) 构造。
 */

export const name = "mcp"

type McpInputType = typeof McpInput.Type

export const description = `Invoke a Model Context Protocol (MCP) tool registered on a connected MCP server. Tool names use the \`{server}__{tool}\` format (e.g. \`github__create_issue\`). The MCP client must be connected first. Results are merged into a text response. SSRF protection and circuit breaker are handled by the MCP client service.`

const decodeInput = (raw: unknown): Effect.Effect<McpInputType, ToolError> =>
  Effect.gen(function* () {
    const decoded = yield* Effect.try({
      try: () => Schema.decodeUnknownSync(McpInput)(raw),
      catch: (err) => ToolError.validation(name, `Invalid mcp input: ${String(err)}`),
    })
    // Schema.Unknown 在 Struct 中不强制 key 存在，手动校验 args 必填（audit-v2 #21 / T4.2）
    if (raw === null || typeof raw !== "object" || !("args" in raw)) {
      return yield* Effect.fail(
        ToolError.validation(name, "Invalid mcp input: args is required"),
      )
    }
    return decoded
  })

export interface McpToolDeps {
  readonly client: typeof McpClientService.Service
}

/**
 * 创建 mcp 工具实例。
 *
 * @param deps.client McpClientService 实例（来自 Layer 装配）
 *
 * 用法:
 * ```ts
 * const client = yield* McpClientService
 * const mcpTool = makeMcpTool({ client })
 * yield* registry.register(mcpTool)
 * ```
 */
export const makeMcpTool = (deps: McpToolDeps): ToolDefinition => ({
  name,
  description,
  execute: (rawInput: unknown, _ctx: ToolContext): Effect.Effect<ToolResult, ToolError> =>
    Effect.gen(function* () {
      const input = yield* decodeInput(rawInput)
      const result = yield* deps.client
        .callTool(input.toolName, input.args as Record<string, unknown>)
        .pipe(
          Effect.mapError((err) =>
            ToolError.execution(name, `MCP call failed: ${String(err)}`, err),
          ),
        )
      const meta =
        `Server: ${result.server}\nTool: ${result.tool}\n\n---\n\n`
      return textResult(meta + result.output, {
        isError: result.isError,
        metadata: {
          server: result.server,
          tool: result.tool,
          isError: result.isError,
        },
      })
    }),
})
