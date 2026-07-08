// MCP 工具注册中心 — 桥接 McpClientService 与 ToolRegistryService
// 迁移自 src/codepilot/mcp/plugin.py 的 register(app) 概念
// ADR-024: 全部用 Effect 表达
//
// 工作流:
// 1. connectAll 后从 McpClientService.listAllTools() 获取全部 MCP 工具
// 2. 将每个 McpToolInfo 包装为 ToolDefinition (execute 委托给 McpClientService.callTool)
// 3. 注册到 ToolRegistryService — agent 通过 ToolRegistry 即可发现/调用 MCP 工具
import { Effect, Layer } from "effect"
import { McpClientService } from "./client"
import { ToolRegistryService } from "../tool/service"
import {
  type ToolContext,
  type ToolDefinition,
  ToolError,
  type ToolResult,
} from "../tool/types"
import type { McpToolInfo } from "./types"

// ---------------------------------------------------------------------------
// 工具包装: McpToolInfo → ToolDefinition
// ---------------------------------------------------------------------------

/**
 * 把 MCP 工具包装为 ToolDefinition。
 * execute 会委托给 McpClientService.callTool 并转换结果。
 *
 * 工具命名规则保留: `{server}__{originalName}` (即 McpToolInfo.name)。
 */
export function wrapMcpTool(info: McpToolInfo): ToolDefinition {
  return {
    name: info.name,
    description: info.description || `MCP tool from ${info.server}`,
    execute: (input: unknown, _ctx: ToolContext) =>
      Effect.serviceOption(McpClientService).pipe(
        Effect.flatMap((opt) => {
          if (opt._tag === "None") {
            return Effect.fail(
              ToolError.execution(info.name, "McpClientService not available"),
            )
          }
          const client = opt.value
          const args = (input ?? {}) as Record<string, unknown>
          return client.callTool(info.name, args).pipe(
            Effect.mapError((e) =>
              ToolError.execution(info.name, e.message, e),
            ),
            Effect.map((result) => ({
              output: result.output,
              isError: result.isError,
              metadata: { server: result.server, tool: result.tool },
            } satisfies ToolResult)),
          )
        }),
      ),
  }
}

// ---------------------------------------------------------------------------
// 注册逻辑
// ---------------------------------------------------------------------------

/**
 * 从 McpClientService 拉取所有工具并注册到 ToolRegistryService。
 * 应在 connectAll() 之后调用。
 */
export const syncMcpToolsToRegistry: Effect.Effect<
  number,
  ToolError,
  McpClientService | ToolRegistryService
> = Effect.gen(function* () {
  const client = yield* McpClientService
  const registry = yield* ToolRegistryService
  const tools = yield* client.listAllTools()
  for (const info of tools) {
    yield* registry.register(wrapMcpTool(info))
  }
  return tools.length
})

/**
 * 触发一次完整流程: connectAll → sync to registry。
 * 用于 plugin/bootstrap 场景 (对齐 Python `plugin.register(app)`)。
 */
export const bootstrapMcpTools: Effect.Effect<
  { connected: number; registered: number },
  ToolError,
  McpClientService | ToolRegistryService
> = Effect.gen(function* () {
  const client = yield* McpClientService
  const byServer = yield* client.connectAll().pipe(
    Effect.mapError((e) =>
      ToolError.execution("(mcp)", `connectAll failed: ${e.message}`, e),
    ),
  )
  const connected = Object.keys(byServer).length
  const registered = yield* syncMcpToolsToRegistry
  return { connected, registered }
})

// ---------------------------------------------------------------------------
// Layer: 注册一次性 sync 副作用
// ---------------------------------------------------------------------------

/**
 * Layer 副作用: 在启动时把 MCP 工具同步到 ToolRegistry。
 * 与 `plugin.register(app)` 等价 — 但在 Effect 上下文中执行。
 */
export const McpRegistrySyncLive: Layer.Layer<never, ToolError, McpClientService | ToolRegistryService> =
  Layer.effectDiscard(syncMcpToolsToRegistry)
