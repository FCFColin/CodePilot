// MCP 工具注册中心 — 桥接 McpClientService 与 ToolRegistryService
// 迁移自 src/codepilot/mcp/plugin.py 的 register(app) 概念
//
// 工作流:
// 1. connectAll 后从 McpClientService.listAllTools() 获取全部 MCP 工具
// 2. 将每个 McpToolInfo 包装为 ToolDefinition (execute 委托给 McpClientService.callTool)
// 3. 注册到 ToolRegistryService — agent 通过 ToolRegistry 即可发现/调用 MCP 工具
//
// Task P1-3: 新增 deferred 路径 — MCP 工具标记为 `defer_loading: true`，
// 注册到 ToolSearchService deferred pool，agent 调用时才物化。
import { Effect, Layer } from 'effect';
import { McpClientService } from './client';
import { ToolRegistryService } from '@codepilot/tool';
import { type ToolContext, type ToolDefinition, ToolError, type ToolResult } from '@codepilot/tool';
import type { McpToolInfo } from './types';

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
          if (opt._tag === 'None') {
            return Effect.fail(ToolError.execution(info.name, 'McpClientService not available'));
          }
          const client = opt.value;
          const args = (input ?? {}) as Record<string, unknown>;
          return client.callTool(info.name, args).pipe(
            Effect.mapError((e) => ToolError.execution(info.name, e.message, e)),
            Effect.map(
              (result) =>
                ({
                  output: result.output,
                  isError: result.isError,
                  metadata: { server: result.server, tool: result.tool },
                }) satisfies ToolResult,
            ),
          );
        }),
      ),
  };
}

// ---------------------------------------------------------------------------
// Task P1-3: Deferred 工具包装 — McpToolInfo → DeferredMcpTool
// ---------------------------------------------------------------------------

/**
 * 简化 token 估算系数（与 core/tool-search.ts CHARS_PER_TOKEN 对齐）。
 *
 * mcp 包不依赖 core，本地复制常量；二者保持同步（更新时同步修改）。
 */
const MCP_CHARS_PER_TOKEN = 2.5;

/**
 * 估算 MCP 工具的 token 数（name + description + inputSchema）。
 *
 * 简化启发式：字符总数 / 2.5。不引入 tiktoken / tokenizer 依赖。
 */
export function estimateMcpToolTokens(info: McpToolInfo): number {
  const schemaChars = info.inputSchema ? JSON.stringify(info.inputSchema).length : 0;
  const descChars = (info.description || '').length;
  const totalChars = info.name.length + descChars + schemaChars;
  return Math.ceil(totalChars / MCP_CHARS_PER_TOKEN);
}

/**
 * MCP deferred 工具描述结构。
 *
 * 与 core/tools/tool-search.ts 的 DeferredTool 接口形状兼容（鸭子类型），
 * 但不显式 import DeferredTool（避免 mcp → core 循环依赖）。
 *
 * `load()` 物化为可执行 ToolDefinition（lazy）：
 * - 未调用时不持有 ToolDefinition 实例
 * - 调用后委托 wrapMcpTool(info) 构造
 *
 * `source: "mcp"` 标识来源，便于 ToolSearchService 调试与按来源过滤。
 */
export interface DeferredMcpTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema?: Record<string, unknown>;
  readonly source: 'mcp';
  readonly estimatedTokens: number;
  readonly load: () => Effect.Effect<ToolDefinition, ToolError>;
}

/**
 * 把 MCP 工具包装为 deferred 描述（不物化为完整 ToolDefinition）。
 *
 * 与 `wrapMcpTool` 互补：
 * - wrapMcpTool：立即物化为完整 ToolDefinition（upfront 注册路径）
 * - wrapMcpToolAsDeferred：仅生成轻量元数据 + lazy load（deferred pool 路径）
 *
 * `load()` 调用时才构造 ToolDefinition，避免预先物化大量 MCP 工具。
 *
 * @param info - MCP 工具元数据（来自 McpClientService.listAllTools）
 */
export function wrapMcpToolAsDeferred(info: McpToolInfo): DeferredMcpTool {
  return {
    name: info.name,
    description: info.description || `MCP tool from ${info.server}`,
    inputSchema: info.inputSchema,
    source: 'mcp',
    estimatedTokens: estimateMcpToolTokens(info),
    load: () => Effect.succeed(wrapMcpTool(info)),
  };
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
  const client = yield* McpClientService;
  const registry = yield* ToolRegistryService;
  const tools = yield* client.listAllTools();
  for (const info of tools) {
    yield* registry.register(wrapMcpTool(info));
  }
  return tools.length;
});

/**
 * Task P1-3: 从 McpClientService 拉取所有工具并注册到 deferred pool。
 *
 * 与 `syncMcpToolsToRegistry` 互补：
 * - syncMcpToolsToRegistry：upfront 物化并注册到 ToolRegistryService（V1 路径）
 * - syncMcpToolsToDeferredPool：仅注册轻量元数据到调用方提供的 register 回调
 *   （deferred 路径，由 core 集成层注入 ToolSearchService.registerDeferredTool）
 *
 * 设计：通过 `register` 回调解耦，避免 mcp 包依赖 ToolSearchService（保持
 * mcp → tool + security 单向依赖）。调用方在 core 集成层注入 register 实现。
 *
 * @param register - 调用方提供的注册回调（通常为 ToolSearchService.registerDeferredTool）
 */
export const syncMcpToolsToDeferredPool = (
  register: (tool: DeferredMcpTool) => Effect.Effect<void, ToolError>,
): Effect.Effect<number, ToolError, McpClientService> =>
  Effect.gen(function* () {
    const client = yield* McpClientService;
    const tools = yield* client.listAllTools();
    for (const info of tools) {
      yield* register(wrapMcpToolAsDeferred(info));
    }
    return tools.length;
  });

/**
 * 触发一次完整流程: connectAll → sync to registry。
 * 用于 plugin/bootstrap 场景 (对齐 Python `plugin.register(app)`)。
 */
export const bootstrapMcpTools: Effect.Effect<
  { connected: number; registered: number },
  ToolError,
  McpClientService | ToolRegistryService
> = Effect.gen(function* () {
  const client = yield* McpClientService;
  const byServer = yield* client
    .connectAll()
    .pipe(
      Effect.mapError((e) => ToolError.execution('(mcp)', `connectAll failed: ${e.message}`, e)),
    );
  const connected = Object.keys(byServer).length;
  const registered = yield* syncMcpToolsToRegistry;
  return { connected, registered };
});

// ---------------------------------------------------------------------------
// Layer: 注册一次性 sync 副作用
// ---------------------------------------------------------------------------

/**
 * Layer 副作用: 在启动时把 MCP 工具同步到 ToolRegistry。
 * 与 `plugin.register(app)` 等价 — 但在 Effect 上下文中执行。
 */
export const McpRegistrySyncLive: Layer.Layer<
  never,
  ToolError,
  McpClientService | ToolRegistryService
> = Layer.effectDiscard(syncMcpToolsToRegistry);
