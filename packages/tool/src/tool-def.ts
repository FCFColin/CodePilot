/**
 * 工具惰性定义（对齐 OpenCode tool/tool.ts: Info→Def 模式）。
 *
 * 设计要点：
 * - define() 返回 ToolInfo（惰性元数据：name/description/权限，不含 execute 函数）
 * - 每种工具独立 maxResultSizeChars，截断由 truncate.ts 提供
 * - 支持 providerExecuted 标记（LLM 内部执行的工具，如 computer_use）
 *
 * 与现有 ToolDefinition 的关系：
 * - ToolDefinition 是已有的静态工具定义（含 execute）
 * - ToolInfo 是惰性元数据（不含 execute，用于工具发现/列表）
 * - toolDefinitionToInfo 从 ToolDefinition 提取 ToolInfo
 *
 * V2 已是唯一生产路径（codebase-deep-slim-v2 阶段 4 完成）：
 * 引用评估（Task P2-2，2026-07-17；Task 1.10 / codebase-deep-slim-v2，2026-07-18）：
 * - types.ts 中的 ToolDefinition 接口：**保留**——被生产代码引用
 *  （mcp/{mcp-tool,mcp-resources,registry}.ts、tool/{service,registry,executor}.ts、
 *   desktop/sidecar-layer.ts、core/agent/loop.ts），不属于零引用残骸。
 * - 保留的 V1 辅助（生产代码引用，非 test-only）：
 *   ToolInfo 接口、define 函数、toolDefinitionToInfo 函数。
 *   registry.ts 的 ToolRegistryService.listInfo() 实现依赖
 *   toolDefinitionToInfo（→ 内部调用 define），并 import ToolInfo 类型。
 * - 已删除的 V1 辅助（test-only，零生产引用，Task 1.10 删除）：
 *   ToolDef 接口、init 函数、truncateOutput / truncateResult /
 *   TRUNCATION_NOTICE、ToolDefinitionRegistry 类、toolDefinitionToDef 函数。
 *   生产路径用 types.ts 的 ToolDefinition + truncate.ts 的
 *   TruncateService/truncateText；仅 __tests__/tool-def.test.ts 引用上述符号。
 *   注：shared/utils.ts 与 cli/streaming-display.ts 中的 truncateOutput/
 *   truncateResult 为同名不同签名的本地函数，非本文件导出。
 * - V2 路径使用 opaque ToolV2<I, O>（见下方 V2 Opaque Tool Definition），
 *   由 v2-bridge 适配到 ToolRegistryService（V2 已是唯一生产路径）。
 */
import { Effect, JSONSchema, Schema } from 'effect';
import type { ToolDefinition } from './types';
import { TOOL_NAME_PATTERN, ToolError } from './types';

// P1-17.3: 测试从 tool-def 导入此常量，添加 re-export 保持契约
export { DEFAULT_MAX_RESULT_SIZE_CHARS } from './types';

// ============================================================================
// ToolInfo — 惰性工具元数据（对齐 OpenCode tool.ts:Info）
// ============================================================================

/**
 * 工具惰性元数据。
 *
 * 用于工具发现和列表展示，不包含 execute 函数。
 *
 * 注：V1 的 init() / ToolDef 已删除（Task 1.10 / codebase-deep-slim-v2），
 * ToolInfo 不再解析为完整 ToolDef；V2 路径请使用 Tool.make + Tool.info。
 */
export interface ToolInfo {
  /** 工具名（唯一标识）。 */
  readonly name: string;
  /** 工具描述（供 LLM 理解工具用途）。 */
  readonly description: string;
  /** 权限名（用于权限评估，默认与 name 相同）。 */
  readonly permission?: string;
  /** 输出最大字符数（超出则截断，默认 30000）。 */
  readonly maxResultSizeChars?: number;
  /** 是否由 LLM provider 内部执行（如 computer_use）。 */
  readonly providerExecuted?: boolean;
  /** 是否为只读工具（不修改文件系统）。 */
  readonly readonly?: boolean;
  /** 是否并发安全（可与其他并发安全工具并行执行，如 read/glob/grep）。默认 false。 */
  readonly isConcurrencySafe?: boolean;
  /** 工具图标（UI 展示用）。 */
  readonly icon?: string;
  /** 工具标题模板（UI 展示用）。 */
  readonly title?: string;
}

// ============================================================================
// 工具定义辅助函数
// ============================================================================

/**
 * 定义工具（对齐 OpenCode tool.ts:define）。
 *
 * 返回 ToolInfo（惰性元数据），不含 execute 函数。
 *
 * 保留原因（Task 1.10）：被 toolDefinitionToInfo 内部调用，后者被
 * registry.ts 的 ToolRegistryService.listInfo() 用于生产路径。
 *
 * @param info - 工具元数据
 */
export function define(info: ToolInfo): ToolInfo {
  return {
    maxResultSizeChars: 30000,
    ...info,
    permission: info.permission ?? info.name,
  };
}

// ============================================================================
// 新旧模式桥接（ToolDefinition → ToolInfo）
// ============================================================================

/**
 * 从现有 ToolDefinition 提取 ToolInfo（惰性元数据）。
 *
 * 用于将已注册的工具适配到 Info 模式（listInfo 投影）。
 *
 * 保留原因（Task 1.10）：registry.ts 的 ToolRegistryService.listInfo()
 * 调用本函数产出 ToolInfo[] 给消费方（CLI/Desktop UI 列出工具）。
 *
 * @param def - 现有 ToolDefinition
 * @returns 对应的 ToolInfo
 */
export function toolDefinitionToInfo(def: ToolDefinition): ToolInfo {
  return define({
    name: def.name,
    description: def.description,
    maxResultSizeChars: def.maxResultSizeChars,
  });
}

// ============================================================================
// V2 Opaque Tool Definition（Task 13: bridge-benchmark-gaps-v1）
// ============================================================================
//
// 设计要点：
// - opaque ToolV2<I, O> 类型：外部仅暴露 name，内部字段通过 unique symbol brand 隐藏
// - Tool.make 工厂：Schema 驱动的输入/输出编解码
// - settle 流程：decode → execute → encode → toModelOutput 投影
// - withPermission 装饰器：附加权限元数据
// - V2 已是唯一生产路径（v2-bridge 适配 ToolV2 → ToolRegistryService）
//
// 与 legacy 的关系：
// - ToolDefinition（legacy）：静态接口，含 execute/isConcurrencySafe 等字段，保留供 v2-bridge 使用
// - ToolV2（opaque）：Schema 驱动，内部字段私有，只能通过 settle 调用
// - V2 已是唯一生产路径，ToolV2 经 v2-bridge 适配到 ToolRegistryService
//

// ----------------------------------------------------------------------------
// V2 类型定义
// ----------------------------------------------------------------------------

/**
 * 权限元数据（withPermission 装饰器使用）。
 *
 * 与 legacy ToolDefinition 的 isConcurrencySafe/isReadOnly 等字段对应，
 * 但作为独立装饰器层，不耦合到工具定义本身。
 */
export interface ToolPermission {
  /** 是否只读（不修改文件/状态）。 */
  readonly readonly?: boolean;
  /** 是否并发安全。 */
  readonly concurrencySafe?: boolean;
  /** 是否需要用户审批。 */
  readonly requiresApproval?: boolean;
  /** 沙箱级别。 */
  readonly sandboxLevel?: 'none' | 'read' | 'write' | 'execute';
}

/**
 * V2 settle 执行上下文。
 *
 * 与 legacy ToolContext 区分（legacy 含 sessionID/agentID/messageID/toolCallID）。
 * V2 精简为 sessionId/requestId/location 三字段；agentID/messageID/workdir 为
 * 可选透传字段（ADR-009: V1/V2 双轨收敛——修复 v2-bridge 的 "unknown" 占位），
 * 调用方应在已知时填充，v2-bridge 在缺失时回退到 "unknown"/process.cwd() 作为防御性 default。
 */
export interface ToolCallContext {
  readonly sessionId: string;
  readonly requestId: string;
  /** Location-scoped 注册用（预留多工作区支持）。 */
  readonly location?: string;
  /** Agent 标识（透传给 legacy ToolContext.agentID；缺失时 v2-bridge 回退 "unknown"）。 */
  readonly agentID?: string;
  /** 消息标识（透传给 legacy ToolContext.messageID；缺失时 v2-bridge 回退 "unknown"）。 */
  readonly messageID?: string;
  /** 工作目录（透传给 legacy ToolContext.workdir；缺失时 v2-bridge 回退 process.cwd()）。 */
  readonly workdir?: string;
}

/**
 * 用户构造 V2 工具的配置。
 *
 * @template I - 输入类型（Schema 解码后）
 * @template O - 输出类型（execute 返回值）
 */
export interface ToolConfig<I, O> {
  /** 工具名（需匹配 /^[A-Za-z][A-Za-z0-9_-]{0,63}$/）。 */
  readonly name: string;
  /** 工具描述（供 LLM 理解工具用途）。 */
  readonly description: string;
  /** 输入 Schema（decode unknown → I）。 */
  readonly input: Schema.Schema<I, I, never>;
  /** 输出 Schema（encode O → unknown，用于验证 execute 返回值）。 */
  readonly output: Schema.Schema<O, O, never>;
  /** 可选 structured Schema（用于 toStructuredOutput 元数据，预留）。 */
  readonly structured?: Schema.Schema<unknown, unknown, never>;
  /** 执行函数（解码后输入 → 输出）。 */
  readonly execute: (input: I, context: ToolCallContext) => Effect.Effect<O, ToolError, unknown>;
  /** 可选 toModelOutput 投影（默认 identity）。 */
  readonly toModelOutput?: (output: O) => unknown;
  /** 可选 toStructuredOutput（输出 → 结构化 payload）。 */
  readonly toStructuredOutput?: (output: O) => Effect.Effect<unknown, ToolError>;
}

// ----------------------------------------------------------------------------
// Opaque ToolV2 类型（unique symbol brand）
// ----------------------------------------------------------------------------

/** Opaque brand marker（模块私有，外部无法伪造）。 */
// 注意：必须用 `const ... = Symbol(...)` 而非 `declare const`，
// 否则 `_toolV2Brand` 仅在类型层面存在，运行时为 undefined，
// 导致 `[_toolV2Brand]: true` 抛 ReferenceError。
const _toolV2Brand: unique symbol = Symbol('@codepilot/tool/ToolV2Brand');

/**
 * Opaque 工具定义（V2）。
 *
 * 外部仅暴露 `name`（用于注册查找），内部字段（input/output/execute 等）
 * 通过 unique symbol brand 隐藏，只能通过 `Tool.settle` 调用。
 *
 * 无法直接访问 `_input`/`_execute` 等私有字段，保证封装性。
 */
export interface ToolV2<I = unknown, O = unknown> {
  /** 工具名（唯一标识，用于注册）。 */
  readonly name: string;
  /** Opaque brand（外部不可构造）。 */
  readonly [_toolV2Brand]: true;
}

/**
 * 内部实现类型（含私有字段）。
 *
 * 模块私有，不导出。Tool.make 构造，Tool.settle/withPermission 消费。
 */
interface ToolV2Impl<I, O> {
  readonly name: string;
  readonly description: string;
  readonly _input: Schema.Schema<I, I, never>;
  readonly _output: Schema.Schema<O, O, never>;
  readonly _structured?: Schema.Schema<unknown, unknown, never>;
  readonly _execute: (input: I, context: ToolCallContext) => Effect.Effect<O, ToolError, unknown>;
  readonly _toModelOutput?: (output: O) => unknown;
  readonly _toStructuredOutput?: (output: O) => Effect.Effect<unknown, ToolError>;
  readonly _permission?: ToolPermission;
  readonly [_toolV2Brand]: true;
}

// ----------------------------------------------------------------------------
// validateName（SubTask 13.3）
// ----------------------------------------------------------------------------

/**
 * 校验工具名（不符合则抛 ToolRegistrationError）。
 *
 * 规则：`/^[A-Za-z][A-Za-z0-9_-]{0,63}$/`（字母开头，字母数字下划线连字符，1-64 字符）。
 *
 * 与 types.ts 的 validateToolName（返回 boolean）互补：validateName 是断言式，
 * 用于 Tool.make 工厂内部；validateToolName 用于注册表等查询场景。
 *
 * @throws ToolRegistrationError 名字不合法时
 */
export function validateName(name: string): void {
  if (!TOOL_NAME_PATTERN.test(name)) {
    throw ToolError.registration(name, `Invalid tool name: ${name}`);
  }
}

// ----------------------------------------------------------------------------
// Tool 命名空间（make / settle / withPermission）
// ----------------------------------------------------------------------------

/**
 * Tool 命名空间 — V2 工具构造与执行 API。
 *
 * 与 legacy ToolDefinition 的关系：
 * - 现有工具经 v2-bridge 适配到 ToolRegistryService（V2 已是唯一生产路径）
 * - 新工具用 Tool.make 构造，Tool.settle 执行
 * - ToolV2 经 v2-bridge 适配到 ToolRegistryService（无需手工迁移）
 *
 * @example
 * ```ts
 * const readTool = Tool.make({
 *   name: "read",
 *   description: "Read a file",
 *   input: Schema.Struct({ path: Schema.String }),
 *   output: Schema.Struct({ content: Schema.String }),
 *   execute: ({ path }, ctx) => Effect.succeed({ content: "..." }),
 * })
 *
 * const result = yield* Tool.settle(readTool, { input: { path: "/tmp" } }, {
 *   sessionId: "s1", requestId: "r1",
 * })
 * ```
 */
export const Tool = {
  /**
   * 工具工厂（SubTask 13.1）。
   *
   * 校验 name → 构造 opaque ToolV2Impl → 返回 ToolV2（brand 隐藏内部字段）。
   *
   * @param config - 工具配置（name/description/input/output/execute 等）
   * @returns opaque ToolV2<I, O>（外部仅暴露 name）
   * @throws ToolRegistrationError name 不合法时
   */
  make<I, O>(config: ToolConfig<I, O>): ToolV2<I, O> {
    validateName(config.name);
    const impl: ToolV2Impl<I, O> = {
      name: config.name,
      description: config.description,
      _input: config.input,
      _output: config.output,
      _structured: config.structured,
      _execute: config.execute,
      _toModelOutput: config.toModelOutput,
      _toStructuredOutput: config.toStructuredOutput,
      [_toolV2Brand]: true,
    };
    return impl;
  },

  /**
   * 执行工具调用（SubTask 13.2）。
   *
   * 流程：
   * 1. Schema.decodeUnknown(input) → I（解码输入，失败→ToolValidationError）
   * 2. execute(input, context) → O（执行工具）
   * 3. Schema.encode(output) → unknown（验证输出符合 schema）
   * 4. 可选 toStructuredOutput(output)（结构化投影，失败则传播）
   * 5. toModelOutput(output)（模型输出投影，默认 identity）
   *
   * @param tool - opaque ToolV2（由 Tool.make 构造）
   * @param call - 调用参数（input 为 unknown，待解码）
   * @param context - 执行上下文（sessionId/requestId/location）
   * @returns Effect<unknown, ToolError, unknown>（toModelOutput 投影结果）
   */
  settle<I, O>(
    tool: ToolV2<I, O>,
    call: { readonly input: unknown },
    context: ToolCallContext,
  ): Effect.Effect<unknown, ToolError, unknown> {
    // 模块内部安全转换：ToolV2 → ToolV2Impl（访问私有字段）
    const impl = tool as unknown as ToolV2Impl<I, O>;
    return Effect.gen(function* () {
      // 1. 解码输入（Schema.decodeUnknown → Effect<I, ParseError>）
      const input = yield* Schema.decodeUnknown(impl._input)(call.input).pipe(
        Effect.mapError((err) => ToolError.validation(impl.name, `Invalid input: ${String(err)}`)),
      );
      // 2. 执行工具
      const output = yield* impl._execute(input, context);
      // 3. 编码输出（Schema.encode → Effect<Encoded, ParseError>，验证 output 符合 schema）
      yield* Schema.encode(impl._output)(output).pipe(
        Effect.mapError((err) => ToolError.validation(impl.name, `Invalid output: ${String(err)}`)),
      );
      // 4. 可选 toStructuredOutput
      if (impl._toStructuredOutput) {
        yield* impl._toStructuredOutput(output);
      }
      // 5. toModelOutput 投影（默认 identity）
      return impl._toModelOutput ? impl._toModelOutput(output) : output;
    });
  },

  /**
   * 权限装饰器（SubTask 13.4）。
   *
   * 返回新的 ToolV2（不可变拷贝），内部附加 _permission 字段。
   * 不改变工具的 name/execute 等核心行为。
   *
   * @param tool - 被装饰的工具
   * @param permission - 权限元数据
   * @returns 新的 ToolV2（带 permission）
   */
  withPermission<I, O>(tool: ToolV2<I, O>, permission: ToolPermission): ToolV2<I, O> {
    const impl = tool as unknown as ToolV2Impl<I, O>;
    const next: ToolV2Impl<I, O> = { ...impl, _permission: permission };
    return next;
  },

  /**
   * 读取 V2 工具的 LLM 元数据（Task 1.7 / codebase-deep-slim-v2）。
   *
   * 暴露 name/description/inputSchema 供 `formatToolsForLLM` 投影使用。
   * inputSchema 通过 `JSONSchema.make(impl._input)` 把 effect Schema 转 JSON Schema。
   *
   * 设计原因：ToolV2 是 opaque 类型，外部仅能拿到 name。但 SessionRunner
   * 在调用 LLM 时需要工具的 description + input_schema 才能生成 tools 数组，
   * 因此需要一个公开 accessor 把私有字段暴露为不可变快照（不暴露 execute）。
   *
   * @param tool - opaque ToolV2（由 Tool.make 构造）
   * @returns LLM 元数据 `{ name, description, inputSchema }`
   */
  info<I, O>(
    tool: ToolV2<I, O>,
  ): {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Record<string, unknown>;
  } {
    const impl = tool as unknown as ToolV2Impl<I, O>;
    // JSONSchema.make 来自 effect（与 packages/tool/src/schema.ts 的 toInputSchema 一致）
    // 失败时回退到 `{ type: "object" }`，保证 LLM 始终收到合法 JSON Schema
    let inputSchema: Record<string, unknown> = { type: 'object' };
    try {
      const raw = JSONSchema.make(
        impl._input as Schema.Schema<unknown, unknown, never>,
      ) as unknown as Record<string, unknown>;
      const { $schema: _s, $defs: _d, ...rest } = raw;
      inputSchema = rest;
    } catch {
      // ignore JSONSchema.make 失败（保留默认 { type: "object" }）
    }
    return {
      name: impl.name,
      description: impl.description,
      inputSchema,
    };
  },
};
