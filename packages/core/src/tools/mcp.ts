import { Effect, Schema } from 'effect';
import { McpClientService, syncMcpToolsToDeferredPool } from '../mcp-client';
import { McpInput } from '../schema';
import {
  Tool,
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
} from '../tool-framework';
import type { ToolV2 } from '../tool-framework';
import { ToolSearchService } from './tool-search';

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

export const name = 'mcp';

type McpInputType = typeof McpInput.Type;

export const description = `Invoke a Model Context Protocol (MCP) tool registered on a connected MCP server. Tool names use the \`{server}__{tool}\` format (e.g. \`github__create_issue\`). The MCP client must be connected first. Results are merged into a text response. SSRF protection and circuit breaker are handled by the MCP client service.`;

const decodeInput = (raw: unknown): Effect.Effect<McpInputType, ToolError> =>
  Effect.gen(function* () {
    const decoded = yield* Effect.try({
      try: () => Schema.decodeUnknownSync(McpInput)(raw),
      catch: (err) => ToolError.validation(name, `Invalid mcp input: ${String(err)}`),
    });
    // Schema.Unknown 在 Struct 中不强制 key 存在，手动校验 args 必填（audit-v2 #21 / T4.2）
    if (raw === null || typeof raw !== 'object' || !('args' in raw)) {
      return yield* Effect.fail(ToolError.validation(name, 'Invalid mcp input: args is required'));
    }
    return decoded;
  });

export interface McpToolDeps {
  readonly client: typeof McpClientService.Service;
}

/**
 * mcp 工具核心执行逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。
 *
 * @param deps.client McpClientService 实例（来自 Layer 装配）
 * @param input 已解码的工具输入
 */
const runMcp = (
  deps: McpToolDeps,
  input: McpInputType,
): Effect.Effect<ToolResult, ToolError> =>
  Effect.gen(function* () {
    const result = yield* deps.client
      .callTool(input.toolName ?? '', input.args as Record<string, unknown>)
      .pipe(
        Effect.mapError((err) =>
          ToolError.execution(name, `MCP call failed: ${String(err)}`, err),
        ),
      );
    const meta = `Server: ${result.server}\nTool: ${result.tool}\n\n---\n\n`;
    return textResult(meta + result.output, {
      isError: result.isError,
      metadata: {
        server: result.server,
        tool: result.tool,
        isError: result.isError,
      },
    });
  });

/**
 * mcp 工具执行函数（从 V1 factory 提取，供 V2 + 测试共用）。
 *
 * @param deps.client McpClientService 实例（来自 Layer 装配）
 * @param rawInput 工具输入（待解码）
 * @param _ctx 工具上下文
 */
export const executeMcpTool = (
  deps: McpToolDeps,
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> =>
  Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    return yield* runMcp(deps, input);
  });

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * 创建 mcp 工具 V2 实例（opaque ToolV2）。
 *
 * 原生 V2 实现：execute 接收已解码输入（McpInput.Type）+ V2 ToolCallContext，
 * 内部调用 runMcp（保留业务逻辑）。
 * - args 必填校验：audit-v2 #21 / T4.2 要求 args key 必须存在。V2 路径在 execute 内
 *   显式校验 input.args，缺失时返回 validation 错误（与 legacy decodeInput 行为一致）。
 * - 未集成 ManagedFiles（mcp output 由远程工具决定，已在 client 层处理）。
 */
export const makeMcpToolV2 = (deps: McpToolDeps): ToolV2<typeof McpInput.Type, unknown> =>
  Tool.make({
    name,
    description,
    input: McpInput,
    output: Schema.Unknown,
    execute: (input, _ctx) =>
      Effect.gen(function* () {
        // audit-v2 #21 / T4.2: args 必填（Schema.Unknown 在 Struct 中不强制 key 存在）
        if (input.args === undefined || input.args === null) {
          return yield* Effect.fail(ToolError.validation(name, 'Invalid mcp input: args is required'));
        }
        return yield* runMcp(deps, input);
      }),
  });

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
  const search = yield* ToolSearchService;
  // 复用 mcp 包的拉取逻辑，通过 register 回调注入 ToolSearchService.registerDeferredTool。
  // 错误通道：ToolSearchError → ToolError.execution（透传 message + cause）
  const count = yield* syncMcpToolsToDeferredPool((deferred) =>
    search
      .registerDeferredTool({
        name: deferred.name,
        description: deferred.description,
        inputSchema: deferred.inputSchema,
        source: 'mcp',
        estimatedTokens: deferred.estimatedTokens,
        load: () => deferred.load() as Effect.Effect<ToolDefinition | ToolV2, never>,
      })
      .pipe(
        Effect.mapError((e) =>
          ToolError.execution(deferred.name, `ToolSearch register failed: ${e.message}`, e),
        ),
      ),
  );
  return count;
});
