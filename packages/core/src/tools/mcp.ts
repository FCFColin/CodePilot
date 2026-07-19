import { Context, Effect, Schema } from "effect"
import { McpClientService, syncMcpToolsToDeferredPool } from "@codepilot/mcp"
import { McpInput } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"
import { ToolSearchService } from "./tool-search"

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
        .callTool(input.toolName ?? "", input.args as Record<string, unknown>)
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

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * 创建 mcp 工具 V2 实例（opaque ToolV2）。
 *
 * 与 legacy makeMcpTool 并行：
 * - legacy makeMcpTool(deps): ToolDefinition，继续通过 ToolRegistryService 注册
 * - V2 makeMcpToolV2(deps): ToolV2，通过 LocationRegistry 注册（Task 14）
 *
 * V2 通过 toolDefinitionToV2 桥接，内部调用 legacy execute（保留业务逻辑）。
 * 未集成 ManagedFiles（mcp output 由远程工具决定，已在 client 层处理）。
 */
export const makeMcpToolV2 = (deps: McpToolDeps): ToolV2<typeof McpInput.Type, unknown> =>
  toolDefinitionToV2(makeMcpTool(deps), McpInput)

// ============================================================================
// Task P1-3: MCP 工具 → ToolSearchService deferred pool 集成
// ============================================================================

/**
 * 把 MCP 工具同步到 ToolSearchService deferred pool（Task P1-3）。
 *
 * 与 `syncMcpToolsToRegistry`（upfront 注册到 ToolRegistryService）互补：
 * - syncMcpToolsToRegistry：MCP 工具 upfront 物化为 ToolDefinition 注册到 V1 registry
 * - syncMcpToolsToToolSearch：MCP 工具仅注册轻量元数据到 deferred pool，
 *   agent 调用 ToolSearchService.searchTools 后才物化执行
 *
 * 触发条件（由调用方决定，本 Effect 仅做同步）：
 * - ENABLE_TOOL_SEARCH=on / auto:0：始终走 deferred pool
 * - ENABLE_TOOL_SEARCH=auto:N：当 deferred tokens > N% context 时走 deferred pool
 * - ENABLE_TOOL_SEARCH=off：不调用本 Effect（走 syncMcpToolsToRegistry）
 *
 * 错误通道映射：ToolSearchService.registerDeferredTool 返回 Effect<_, ToolSearchError>，
 * syncMcpToolsToDeferredPool 期望 Effect<_, ToolError>。此处通过 mapError 把
 * ToolSearchError 映射为 ToolError.execution（保持错误信息透传）。
 *
 * 用法：
 * ```ts
 * // 在 bootstrap 阶段决定走哪条路径
 * const mode = parseToolSearchMode(process.env.ENABLE_TOOL_SEARCH)
 * if (mode !== "standard") {
 *   yield* syncMcpToolsToToolSearch
 * } else {
 *   yield* syncMcpToolsToRegistry
 * }
 * ```
 */
export const syncMcpToolsToToolSearch: Effect.Effect<
  number,
  ToolError,
  McpClientService | ToolSearchService
> = Effect.gen(function* () {
  const search = yield* ToolSearchService
  // 复用 mcp 包的拉取逻辑，通过 register 回调注入 ToolSearchService.registerDeferredTool。
  // 错误通道：ToolSearchError → ToolError.execution（透传 message + cause）
  const count = yield* syncMcpToolsToDeferredPool((deferred) =>
    search
      .registerDeferredTool({
        name: deferred.name,
        description: deferred.description,
        inputSchema: deferred.inputSchema,
        source: "mcp",
        estimatedTokens: deferred.estimatedTokens,
        load: () =>
          deferred.load() as Effect.Effect<ToolDefinition | ToolV2, never>,
      })
      .pipe(
        Effect.mapError((e) =>
          ToolError.execution(
            deferred.name,
            `ToolSearch register failed: ${e.message}`,
            e,
          ),
        ),
      ),
  )
  return count
})
