/**
 * 工具惰性定义（对齐 OpenCode tool/tool.ts: Info→Def 模式）。
 *
 * 设计要点：
 * - `define()` 返回 `ToolInfo`（惰性元数据：name/description/权限，不含 execute 函数）
 * - `init()` 将 `ToolInfo` 解析为完整 `ToolDef`（含 execute 函数、input schema）
 * - 每种工具独立 `maxResultSizeChars`，内置截断逻辑
 * - 支持 providerExecuted 标记（LLM 内部执行的工具，如 computer_use）
 *
 * 与现有 ToolDefinition 的关系：
 * - ToolDefinition 是已有的静态工具定义（含 execute）
 * - ToolInfo 是惰性元数据（不含 execute，用于工具发现/列表）
 * - ToolDef 是完整定义（含 execute，用于实际执行）
 * - ToolInfo → ToolDef 的转换通过 init() 完成
 *
 * @deprecated @v2-bridge 主流程仍用 ToolRegistryService，阶段 5 受阻。
 * 本文件 L1-261 的 ToolDef/ToolInfo/ToolDefinitionRegistry 以及
 * types.ts 中的 ToolDefinition 接口均为 V1 静态工具定义。
 * V2 路径使用 opaque ToolV2<I, O>（见 L263+ V2 Opaque Tool Definition），
 * 但主流程（AgentLoop）仍依赖 ToolRegistryService（V1），未切换到 LocationRegistry。
 * 待主流程切到 LocationRegistry 后删除 V1 ToolDefinition 相关类型。
 */
import { Effect, Schema } from "effect"
import type { ToolContext, ToolResult, ToolDefinition } from "./types"
import { DEFAULT_MAX_RESULT_SIZE_CHARS, TOOL_NAME_PATTERN, ToolError } from "./types"

// ============================================================================
// ToolDef — 完整工具定义（含 execute 函数）
// ============================================================================

/**
 * 完整工具定义，包含 execute 函数和截断配置。
 * 与 ToolDefinition 的区别：ToolDef 额外携带 inputSchema 和截断阈值。
 */
export interface ToolDef {
  /** 工具名。 */
  readonly name: string
  /** 工具描述。 */
  readonly description: string
  /** 输入 JSON Schema。 */
  readonly inputSchema: Record<string, unknown>
  /** 执行函数。 */
  readonly execute: ToolDefinition["execute"]
  /** 输出最大字符数。 */
  readonly maxResultSizeChars?: number
}

// ============================================================================
// ToolInfo — 惰性工具元数据（对齐 OpenCode tool.ts:Info）
// ============================================================================

/**
 * 工具惰性元数据。
 *
 * 用于工具发现和列表展示，不包含 execute 函数。
 * 通过 init() 可解析为完整 ToolDef。
 */
export interface ToolInfo {
  /** 工具名（唯一标识）。 */
  readonly name: string
  /** 工具描述（供 LLM 理解工具用途）。 */
  readonly description: string
  /** 权限名（用于权限评估，默认与 name 相同）。 */
  readonly permission?: string
  /** 输出最大字符数（超出则截断，默认 30000）。 */
  readonly maxResultSizeChars?: number
  /** 是否由 LLM provider 内部执行（如 computer_use）。 */
  readonly providerExecuted?: boolean
  /** 是否为只读工具（不修改文件系统）。 */
  readonly readonly?: boolean
  /** 是否并发安全（可与其他并发安全工具并行执行，如 read/glob/grep）。默认 false。 */
  readonly isConcurrencySafe?: boolean
  /** 工具图标（UI 展示用）。 */
  readonly icon?: string
  /** 工具标题模板（UI 展示用）。 */
  readonly title?: string
}

// ToolDef is now re-exported from types.ts as an alias of ToolDefinition.
// See H-2: tool-def.ts and types.ts now share the ToolDef name.

// ============================================================================
// 工具定义辅助函数
// ============================================================================

/**
 * 定义工具（对齐 OpenCode tool.ts:define）。
 *
 * 返回 ToolInfo（惰性元数据），不含 execute 函数。
 *
 * @param info - 工具元数据
 */
export function define(info: ToolInfo): ToolInfo {
  return {
    maxResultSizeChars: 30000,
    ...info,
    permission: info.permission ?? info.name,
  }
}

/**
 * 初始化工具（对齐 OpenCode tool.ts:init）。
 *
 * 将 ToolInfo 解析为完整 ToolDef，添加 execute 函数和 input schema。
 *
 * @param info - 工具惰性元数据
 * @param impl - 工具实现（execute 函数 + input schema）
 */
export function init(
  info: ToolInfo,
  impl: {
    readonly inputSchema: Record<string, unknown>
    readonly execute: ToolDefinition["execute"]
  },
): ToolDef {
  return {
    ...define(info),
    inputSchema: impl.inputSchema,
    execute: impl.execute,
  }
}

// ============================================================================
// 输出截断（对齐 OpenCode tool/truncate.ts）
// ============================================================================

/** 默认截断阈值（复用 types.ts 的定义）。 */
// export const DEFAULT_MAX_RESULT_SIZE_CHARS = 30000 // 移至 types.ts

/** 截断后追加的提示文本。 */
export const TRUNCATION_NOTICE = "\n\n[Output truncated]"

/**
 * 截断工具输出（对齐 OpenCode Truncate.service）。
 *
 * @param output - 原始输出
 * @param maxChars - 最大字符数（默认 30000）
 * @returns 截断后的输出（超出则尾部加 TRUNCATION_NOTICE）
 */
export function truncateOutput(
  output: string,
  maxChars: number = DEFAULT_MAX_RESULT_SIZE_CHARS,
): string {
  if (output.length <= maxChars) return output
  return output.slice(0, maxChars) + TRUNCATION_NOTICE
}

/**
 * 截断 ToolResult 的 output 字段。
 *
 * @param result - 工具执行结果
 * @param maxChars - 最大字符数
 */
export function truncateResult(
  result: ToolResult,
  maxChars: number = DEFAULT_MAX_RESULT_SIZE_CHARS,
): ToolResult {
  if (!result.output || result.output.length <= maxChars) return result
  return {
    ...result,
    output: truncateOutput(result.output, maxChars),
  }
}

// ============================================================================
// 工具注册表辅助（基于 Info→Def 模式）
// ============================================================================

/**
 * 工具定义注册表（基于 Info→Def 模式）。
 *
 * 与现有 ToolRegistryService 并行使用：
 * - ToolRegistryService 管理静态 ToolDefinition
 * - ToolDefinitionRegistry 管理 Info→Def 模式的工具
 *
 * 使用方式：
 * ```ts
 * const registry = new ToolDefinitionRegistry()
 * registry.register(define({ name: "read", description: "Read a file" }), {
 *   inputSchema: { type: "object", properties: { path: { type: "string" } } },
 *   execute: (args, ctx) => Effect.succeed({ output: "..." }),
 * })
 * const def = registry.init("read")
 * ```
 */
export class ToolDefinitionRegistry {
  private readonly infos = new Map<string, ToolInfo>()
  private readonly impls = new Map<string, { inputSchema: Record<string, unknown>; execute: ToolDefinition["execute"] }>()

  /** 注册工具（Info + Impl）。 */
  register(info: ToolInfo, impl: {
    readonly inputSchema: Record<string, unknown>
    readonly execute: ToolDefinition["execute"]
  }): void {
    this.infos.set(info.name, define(info))
    this.impls.set(info.name, impl)
  }

  /** 获取工具惰性元数据。 */
  getInfo(name: string): ToolInfo | undefined {
    return this.infos.get(name)
  }

  /** 初始化工具为完整定义。 */
  init(name: string): ToolDef | undefined {
    const info = this.infos.get(name)
    const impl = this.impls.get(name)
    if (!info || !impl) return undefined
    return init(info, impl)
  }

  /** 列出所有工具元数据。 */
  listInfos(): ReadonlyArray<ToolInfo> {
    return [...this.infos.values()]
  }

  /** 列出所有工具完整定义。 */
  listDefs(): ReadonlyArray<ToolDef> {
    return [...this.infos.keys()].map((name) => this.init(name)!).filter(Boolean)
  }

  /** 按权限过滤工具。 */
  filterByPermission(allowedTools: Set<string>): ReadonlyArray<ToolInfo> {
    return this.listInfos().filter((info) => allowedTools.has(info.name))
  }
}

// ============================================================================
// 新旧模式桥接（ToolDefinition ↔ ToolInfo / ToolDef）
// ============================================================================

/**
 * 从现有 ToolDefinition 提取 ToolInfo（惰性元数据）。
 *
 * 用于将已注册的工具适配到 Info→Def 模式。
 *
 * @param def - 现有 ToolDefinition
 * @returns 对应的 ToolInfo
 */
export function toolDefinitionToInfo(def: ToolDefinition): ToolInfo {
  return define({
    name: def.name,
    description: def.description,
    maxResultSizeChars: def.maxResultSizeChars,
  })
}

/**
 * 将现有 ToolDefinition 转换为 ToolDef（完整定义）。
 *
 * 适配 execute 函数签名：
 * - ToolDefinition.execute: (input: unknown, ctx) => Effect<ToolResult, ToolError>
 * - ToolDef.execute: (args: Record<string, unknown>, ctx) => Effect<ToolResult, Error>
 *
 * @param def - 现有 ToolDefinition
 * @returns 对应的 ToolDef
 */
export function toolDefinitionToDef(def: ToolDefinition): ToolDef {
  return {
    ...toolDefinitionToInfo(def),
    inputSchema: def.inputSchema ?? { type: "object", properties: {} },
    execute: (
      input: unknown,
      ctx: ToolContext,
    ): Effect.Effect<ToolResult, ToolError> =>
      def.execute(input, ctx) as Effect.Effect<ToolResult, ToolError>,
  }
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
// - 与现有 ToolDefinition（legacy）并行，Task 16 迁移 31 工具
//
// 与 legacy 的关系：
// - ToolDefinition（legacy）：静态接口，含 execute/isConcurrencySafe 等字段，31 工具在用
// - ToolV2（opaque）：Schema 驱动，内部字段私有，只能通过 settle 调用
// - 两者并行存在，Task 16 逐步将 31 工具从 ToolDefinition 迁移到 Tool.make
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
  readonly readonly?: boolean
  /** 是否并发安全。 */
  readonly concurrencySafe?: boolean
  /** 是否需要用户审批。 */
  readonly requiresApproval?: boolean
  /** 沙箱级别。 */
  readonly sandboxLevel?: "none" | "read" | "write" | "execute"
}

/**
 * V2 settle 执行上下文。
 *
 * 与 legacy ToolContext 区分（legacy 含 sessionID/agentID/messageID/toolCallID）。
 * V2 精简为 sessionId/requestId/location 三字段。
 */
export interface ToolCallContext {
  readonly sessionId: string
  readonly requestId: string
  /** Location-scoped 注册用（预留多工作区支持）。 */
  readonly location?: string
}

/**
 * 用户构造 V2 工具的配置。
 *
 * @template I - 输入类型（Schema 解码后）
 * @template O - 输出类型（execute 返回值）
 */
export interface ToolConfig<I, O> {
  /** 工具名（需匹配 /^[A-Za-z][A-Za-z0-9_-]{0,63}$/）。 */
  readonly name: string
  /** 工具描述（供 LLM 理解工具用途）。 */
  readonly description: string
  /** 输入 Schema（decode unknown → I）。 */
  readonly input: Schema.Schema<I, I, never>
  /** 输出 Schema（encode O → unknown，用于验证 execute 返回值）。 */
  readonly output: Schema.Schema<O, O, never>
  /** 可选 structured Schema（用于 toStructuredOutput 元数据，预留）。 */
  readonly structured?: Schema.Schema<unknown, unknown, never>
  /** 执行函数（解码后输入 → 输出）。 */
  readonly execute: (input: I, context: ToolCallContext) => Effect.Effect<O, ToolError, unknown>
  /** 可选 toModelOutput 投影（默认 identity）。 */
  readonly toModelOutput?: (output: O) => unknown
  /** 可选 toStructuredOutput（输出 → 结构化 payload）。 */
  readonly toStructuredOutput?: (output: O) => Effect.Effect<unknown, ToolError>
}

// ----------------------------------------------------------------------------
// Opaque ToolV2 类型（unique symbol brand）
// ----------------------------------------------------------------------------

/** Opaque brand marker（模块私有，外部无法伪造）。 */
// 注意：必须用 `const ... = Symbol(...)` 而非 `declare const`，
// 否则 `_toolV2Brand` 仅在类型层面存在，运行时为 undefined，
// 导致 `[_toolV2Brand]: true` 抛 ReferenceError。
const _toolV2Brand: unique symbol = Symbol("@codepilot/tool/ToolV2Brand")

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
  readonly name: string
  /** Opaque brand（外部不可构造）。 */
  readonly [_toolV2Brand]: true
}

/**
 * 内部实现类型（含私有字段）。
 *
 * 模块私有，不导出。Tool.make 构造，Tool.settle/withPermission 消费。
 */
interface ToolV2Impl<I, O> {
  readonly name: string
  readonly description: string
  readonly _input: Schema.Schema<I, I, never>
  readonly _output: Schema.Schema<O, O, never>
  readonly _structured?: Schema.Schema<unknown, unknown, never>
  readonly _execute: (input: I, context: ToolCallContext) => Effect.Effect<O, ToolError, unknown>
  readonly _toModelOutput?: (output: O) => unknown
  readonly _toStructuredOutput?: (output: O) => Effect.Effect<unknown, ToolError>
  readonly _permission?: ToolPermission
  readonly [_toolV2Brand]: true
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
    throw ToolError.registration(name, `Invalid tool name: ${name}`)
  }
}

// ----------------------------------------------------------------------------
// Tool 命名空间（make / settle / withPermission）
// ----------------------------------------------------------------------------

/**
 * Tool 命名空间 — V2 工具构造与执行 API。
 *
 * 与 legacy ToolDefinition 并行：
 * - 现有 31 工具继续用 ToolDefinition（向后兼容）
 * - 新工具用 Tool.make 构造，Tool.settle 执行
 * - Task 16 迁移 31 工具到 Tool.make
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
    validateName(config.name)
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
    }
    return impl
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
    const impl = tool as unknown as ToolV2Impl<I, O>
    return Effect.gen(function* () {
      // 1. 解码输入（Schema.decodeUnknown → Effect<I, ParseError>）
      const input = yield* Schema.decodeUnknown(impl._input)(call.input).pipe(
        Effect.mapError((err) =>
          ToolError.validation(impl.name, `Invalid input: ${String(err)}`),
        ),
      )
      // 2. 执行工具
      const output = yield* impl._execute(input, context)
      // 3. 编码输出（Schema.encode → Effect<Encoded, ParseError>，验证 output 符合 schema）
      yield* Schema.encode(impl._output)(output).pipe(
        Effect.mapError((err) =>
          ToolError.validation(impl.name, `Invalid output: ${String(err)}`),
        ),
      )
      // 4. 可选 toStructuredOutput
      if (impl._toStructuredOutput) {
        yield* impl._toStructuredOutput(output)
      }
      // 5. toModelOutput 投影（默认 identity）
      return impl._toModelOutput ? impl._toModelOutput(output) : output
    })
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
  withPermission<I, O>(
    tool: ToolV2<I, O>,
    permission: ToolPermission,
  ): ToolV2<I, O> {
    const impl = tool as unknown as ToolV2Impl<I, O>
    const next: ToolV2Impl<I, O> = { ...impl, _permission: permission }
    return next
  },
}
