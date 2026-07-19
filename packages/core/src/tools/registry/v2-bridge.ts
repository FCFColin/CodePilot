/**
 * V2 工具桥接 helper（Task 16: bridge-benchmark-gaps-v1）
 *
 * 设计目的：
 * - 31 个 legacy 工具（ToolDefinition）迁移到 Tool.make（ToolV2）时的共享适配层
 * - toLegacyToolContext：V2 ToolCallContext → legacy ToolContext（补齐缺失字段）
 * - maybeManageOutput：可选 ManagedFiles 集成（output 超阈值时写入 Managed File，返回 managed:// URI）
 * - makeV2FromLegacy：通用工厂，将 legacy execute 包装为 ToolV2
 *
 * 与 spec 对齐：
 * - 现有 ToolDefinition legacy 类型保留导出（向后兼容）
 * - 新工具用 ToolV2，通过 Tool.make 构造
 * - 两者并行存在，Task 16 逐步迁移
 *
 * AGENTS.md 约束：
 * - 所有 errors 用 Schema.TaggedError ✓（复用 ToolError）
 * - 不改动工具实际业务逻辑，仅改造工具定义封装层 ✓
 *
 * 位置：原 `core/src/tool/v2-bridge.ts`，core-internal-cleanup-v1 D6-A 合并至
 * `core/src/tools/registry/`，与 tools/ 子目录统一。
 */
import { Effect, Option, Schema } from "effect"
import {
  Tool,
  type ToolCallContext,
  type ToolContext,
  type ToolDefinition,
  type ToolError,
  type ToolResult,
  type ToolV2,
} from "@codepilot/tool"
import { ManagedFiles, toManagedUri } from "./managed-file"

// ============================================================================
// toLegacyToolContext — V2 → legacy ToolContext 桥接
// ============================================================================

/**
 * 桥接 fallback 默认值（ADR-009）。
 *
 * 当 V2 ToolCallContext 未携带 agentID/messageID/workdir 时，使用 opts 中的
 * 调用方默认值；若默认值亦缺失，回退到 "unknown"/process.cwd() 并保留 TODO 注释，
 * 以便后续收敛阶段定位未填充的调用路径。
 */
export interface LegacyContextDefaults {
  /** 调用方为 agentID 提供的默认值（如 config.agentId）。 */
  readonly defaultAgentID?: string
  /** 调用方为 messageID 提供的默认值。 */
  readonly defaultMessageID?: string
  /** 调用方为 workdir 提供的默认值（如 config.workspace）。 */
  readonly defaultWorkdir?: string
}

/**
 * 将 V2 ToolCallContext 转换为 legacy ToolContext。
 *
 * V2 精简为 sessionId/requestId/location 三字段，legacy 需 4 个 ID + workdir + permissions + metadata。
 * 桥接策略（ADR-009: 优先透传 → 调用方默认值 → 显式占位 + TODO）：
 * - sessionID ← ctx.sessionId
 * - toolCallID ← ctx.requestId
 * - agentID ← ctx.agentID ?? opts.defaultAgentID ?? "unknown"（TODO(v2-migration): depends on ADR-009 phase 2）
 * - messageID ← ctx.messageID ?? opts.defaultMessageID ?? "unknown"（TODO(v2-migration): depends on ADR-009 phase 2）
 * - workdir ← ctx.workdir ?? opts.defaultWorkdir ?? process.cwd()（TODO(v2-migration): depends on ADR-009 phase 2）
 *
 * @param ctx - V2 执行上下文
 * @param opts - 调用方提供的默认值（缺失时回退到占位符）
 * @returns legacy ToolContext（供 legacy execute 使用）
 */
export const toLegacyToolContext = (
  ctx: ToolCallContext,
  opts?: LegacyContextDefaults,
): ToolContext => ({
  sessionID: ctx.sessionId,
  // TODO(v2-migration): caller should provide real agentID — falling back to "unknown" breaks V2 permission source.
  // Depends on ADR-009 phase 2 (V2 main flow activation). Kept for grep-based call-site audit per ADR-009 §阶段1.
  agentID: ctx.agentID ?? opts?.defaultAgentID ?? "unknown",
  // TODO(v2-migration): caller should provide real messageID — falling back to "unknown" breaks V2 message attribution.
  // Depends on ADR-009 phase 2 (V2 main flow activation). Kept for grep-based call-site audit per ADR-009 §阶段1.
  messageID: ctx.messageID ?? opts?.defaultMessageID ?? "unknown",
  toolCallID: ctx.requestId,
  // TODO(v2-migration): caller should provide real workdir — falling back to process.cwd() breaks V2 Location semantics.
  // Depends on ADR-009 phase 2 (V2 main flow activation). Kept for grep-based call-site audit per ADR-009 §阶段1.
  workdir: ctx.workdir ?? opts?.defaultWorkdir ?? process.cwd(),
})

// ============================================================================
// maybeManageOutput — 可选 ManagedFiles 集成
// ============================================================================

/**
 * 若 output 超过阈值，写入 Managed File 并替换 output 为 `managed://<id>` URI。
 *
 * ManagedFiles 为可选依赖（serviceOption）：
 * - 未提供 ManagedFiles Layer 时 no-op（返回原 result）
 * - 提供且 output 超阈值时写入并替换
 *
 * 仅对 string 类型 output 生效；非 string output 原样返回。
 *
 * @param result - legacy execute 返回的 ToolResult
 * @param nameHint - Managed File 名字提示（通常为工具名）
 */
export const maybeManageOutput = (
  result: ToolResult,
  nameHint: string,
): Effect.Effect<ToolResult, ToolError, never> =>
  // @ts-expect-error ManagedFileError 从 service.write 泄漏到 E 通道，与声明的 ToolError 不兼容；V2 桥接迁移（Task 16）完成后应映射为 ToolError
  Effect.gen(function* () {
    if (!result.output || typeof result.output !== "string") return result
    const managed = yield* Effect.serviceOption(ManagedFiles)
    if (Option.isNone(managed)) return result
    const service = managed.value
    if (!service.shouldManage(result.output)) return result
    const ref = yield* service.write(result.output, { nameHint })
    return { ...result, output: toManagedUri(ref) }
  })

// ============================================================================
// makeV2FromLegacy — 通用 legacy → ToolV2 工厂
// ============================================================================

/**
 * V2 包装配置。
 *
 * @template I - 输入类型（Schema 解码后）
 */
export interface V2WrapOptions<I> {
  /** 工具名（需匹配 /^[A-Za-z][A-Za-z0-9_-]{0,63}$/）。 */
  readonly name: string
  /** 工具描述。 */
  readonly description: string
  /** 输入 Schema。 */
  readonly input: Schema.Schema<I, I, never>
  /** legacy execute 函数（接受解码后输入 + legacy ctx）。 */
  readonly execute: (
    input: I,
    ctx: ToolContext,
  ) => Effect.Effect<ToolResult, ToolError, unknown>
  /** 是否集成 ManagedFiles（默认 false）。read/grep/glob 等大输出工具设 true。 */
  readonly managedFiles?: boolean
  /**
   * 桥接 fallback 默认值（ADR-009）。
   *
   * 当运行时 ToolCallContext 未携带 agentID/messageID/workdir 时使用。
   * 通常在 toolDefinitionToV2 调用处由调用方提供（如 config.agentId / config.workspace）。
   */
  readonly legacyDefaults?: LegacyContextDefaults
}

/**
 * 将 legacy execute 包装为 ToolV2。
 *
 * 流程：
 * 1. Tool.make 构造 opaque ToolV2（input Schema 驱动解码）
 * 2. V2 execute 内部：构造 legacy ToolContext → 调用 legacy execute → 可选 ManagedFiles 集成
 * 3. output Schema 用 Schema.Unknown（通用，避免为每个工具设计独立 output schema）
 *
 * @example
 * ```ts
 * export const ReadToolV2 = makeV2FromLegacy({
 *   name, description, input: ReadInput, execute,
 *   managedFiles: true, // read 大文件集成 ManagedFiles
 * })
 * ```
 */
export const makeV2FromLegacy = <I>(opts: V2WrapOptions<I>): ToolV2<I, unknown> =>
  Tool.make<I, unknown>({
    name: opts.name,
    description: opts.description,
    input: opts.input,
    output: Schema.Unknown,
    execute: (input, ctx) =>
      Effect.gen(function* () {
        const legacyCtx = toLegacyToolContext(ctx, opts.legacyDefaults)
        const result = yield* opts.execute(input, legacyCtx)
        if (opts.managedFiles) {
          return yield* maybeManageOutput(result, opts.name)
        }
        return result
      }),
  })

// ============================================================================
// toolDefinitionToV2 — 从 ToolDefinition 构造 ToolV2（便捷适配）
// ============================================================================

/**
 * 从现有 ToolDefinition 构造 ToolV2（便捷适配，用于未单独改造的工具）。
 *
 * 本函数产出 V2 opaque 工具（legacy ToolDefinition → V2 适配）。
 * 注意：ToolDefinition 无 input Schema（仅有 JSON Schema），调用方需显式传入 Schema。
 *
 * @param def - legacy ToolDefinition
 * @param inputSchema - 对应的 effect Schema（用于 V2 输入解码）
 * @param opts.managedFiles - 是否集成 ManagedFiles（默认 false）
 * @param opts.legacyDefaults - 桥接 fallback 默认值（ADR-009：调用方提供真实
 *                              agentID/messageID/workdir，避免 v2-bridge 回退到 "unknown"/cwd）
 */
export const toolDefinitionToV2 = <I>(
  def: ToolDefinition,
  inputSchema: Schema.Schema<I, I, never>,
  opts?: {
    readonly managedFiles?: boolean
    readonly legacyDefaults?: LegacyContextDefaults
  },
): ToolV2<I, unknown> =>
  makeV2FromLegacy({
    name: def.name,
    description: def.description,
    input: inputSchema,
    execute: def.execute as (
      input: I,
      ctx: ToolContext,
    ) => Effect.Effect<ToolResult, ToolError, unknown>,
    managedFiles: opts?.managedFiles,
    legacyDefaults: opts?.legacyDefaults,
  })
