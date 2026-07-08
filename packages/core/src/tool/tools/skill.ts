import { Context, Effect, Layer, Schema } from "effect"
import { SkillService, SkillError as CanonicalSkillError, type SkillInfo as CanonicalSkillInfo } from "../../skill/service"
import { SkillInput } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"

/**
 * skill tool — 激活技能并加载领域知识（迁移自 Python use_skill.py）。
 *
 * 对应 Python: codepilot_tools/_impl/use_skill.py
 *
 * 设计要点（与 Python 版对齐）:
 * - 输入: skill_name（Python）→ skillName（TS camelCase）
 * - 通过 SkillToolService 加载技能 instructions（Python: registry.load_instructions）
 * - 返回技能元数据 + 完整 instructions（Python 一致）
 * - 技能不存在时返回可用列表（Python: registry.list_skills）
 *
 * 与 Python 版差异:
 * - Python 使用 SkillRegistry（codepilot/skills/registry.py）；TS 端 canonical SkillService
 *   已在 `packages/core/src/skill/service.ts` 实现（T1.E.4 已落地，含 8 方法 + SkillRegistryLive）
 * - 本文件定义 SkillToolService（Context.Tag "SkillToolService"）作为 skill 工具的消费门面：
 *   4 方法接口（get/list/loadInstructions/activate），供工具依赖注入与测试 mock
 * - SkillToolService 与 canonical SkillService 标识符分离，避免 Context.Tag 冲突
 *   （audit-v2 #14 / C2：原占位误用 "SkillService" 标识符与 skill/service.ts 重复）
 */

export const name = "skill"

type SkillInputType = typeof SkillInput.Type

export const description = `Activate a named skill and return its full instructions. Skills are on-demand domain knowledge (best practices, scenarios, guides). Use listSkills=true to enumerate available skills. Once activated, the instructions should be added to the agent's context.`

// ============================================================================
// SkillToolService — Context.Tag 工具消费门面（与 canonical SkillService 分离）
// ============================================================================

/** 技能元数据（对应 Python Skill dataclass）。 */
export interface SkillInfo {
  readonly name: string
  readonly description: string
  readonly source: string
}

/** 技能执行结果（对应 Python load_instructions 返回值）。 */
export interface SkillActivation {
  readonly skill: SkillInfo
  readonly instructions: string
}

/**
 * SkillToolService — skill 工具的消费门面服务（Context.Tag "SkillToolService"）。
 *
 * 与 canonical SkillService（`packages/core/src/skill/service.ts`，8 方法 + SkillRegistryLive）
 * 标识符分离，避免 Context.Tag 冲突（audit-v2 #14 / C2）。
 *
 * 此处仅定义工具消费所需的 4 方法接口契约，供 skill 工具依赖注入与测试 mock：
 * - get(name): 按名获取技能元数据
 * - list(): 列出所有已注册技能
 * - loadInstructions(name): 加载技能完整 instructions
 * - activate(name, args?): 激活技能（元数据 + instructions 合并返回）
 *
 * 装配阶段应由 Layer 适配 canonical SkillService → SkillToolService（组合 get + loadInstructions）。
 */
export class SkillToolService extends Context.Tag("SkillToolService")<
  SkillToolService,
  {
    /** 按名称获取技能元数据，未找到返回 null。 */
    readonly get: (name: string) => Effect.Effect<SkillInfo | null, SkillToolError>
    /** 列出所有已注册技能。 */
    readonly list: () => Effect.Effect<ReadonlyArray<SkillInfo>, SkillToolError>
    /** 加载技能完整 instructions 内容，未找到返回 null。 */
    readonly loadInstructions: (
      name: string,
    ) => Effect.Effect<string | null, SkillToolError>
    /** 激活技能（元数据 + instructions），未找到返回 null。 */
    readonly activate: (
      name: string,
      args?: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<SkillActivation | null, SkillToolError>
  }
>() {}

/** SkillToolService 错误类型（重命名以避免与 canonical SkillError 导出冲突，T9.1 #12）。 */
export class SkillToolError extends Schema.TaggedError<SkillToolError>("SkillToolError")(
  "SkillToolError",
  {
    message: Schema.String,
    skillName: Schema.String.pipe(Schema.optional),
    cause: Schema.Unknown.pipe(Schema.optional),
  },
) {}

// ============================================================================
// Tool factory
// ============================================================================

export interface SkillToolDeps {
  readonly skill: typeof SkillToolService.Service
}

const decodeInput = (raw: unknown): Effect.Effect<SkillInputType, ToolError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(SkillInput)(raw),
    catch: (err) => ToolError.validation(name, `Invalid skill input: ${String(err)}`),
  })

/**
 * 创建 skill 工具实例。
 *
 * @param deps.skill SkillToolService 实例
 */
export const makeSkillTool = (deps: SkillToolDeps): ToolDefinition => ({
  name,
  description,
  execute: (rawInput: unknown, _ctx: ToolContext): Effect.Effect<ToolResult, ToolError> =>
    Effect.gen(function* () {
      const input = yield* decodeInput(rawInput)
      if (!input.skillName || !input.skillName.trim()) {
        return yield* Effect.fail(
          ToolError.validation(name, "skillName parameter is required"),
        )
      }
      const activation = yield* deps.skill
        .activate(input.skillName, input.args as Record<string, unknown> | undefined)
        .pipe(
          Effect.mapError((err) =>
            ToolError.execution(name, `Skill activation failed: ${err.message}`, err),
          ),
        )
      if (!activation) {
        const available = yield* deps.skill.list().pipe(Effect.catchAll(() => Effect.succeed([])))
        const hint =
          available.length > 0
            ? `Available skills: ${available.map((s) => s.name).join(", ")}`
            : "No skills registered"
        return textResult(`Skill '${input.skillName}' not found. ${hint}`, {
          isError: true,
          metadata: { skillName: input.skillName, available: available.map((s) => s.name) },
        })
      }
      const output =
        `Skill '${activation.skill.name}' activated.\n` +
        `Source: ${activation.skill.source}\n` +
        `Description: ${activation.skill.description}\n\n` +
        `--- Instructions ---\n${activation.instructions}`
      return textResult(output, {
        metadata: {
          skillName: activation.skill.name,
          source: activation.skill.source,
          instructionsLength: activation.instructions.length,
        },
      })
    }),
})

// ============================================================================
// SkillToolServiceLive — 适配 canonical SkillService → SkillToolService
// ============================================================================

/**
 * `makeSkillToolServiceLive` 依赖参数。
 *
 * canonical `SkillService.loadInstructions` 需要 `readFile` + `yamlParse` 回调
 * （core 包不强行依赖 YAML 库，由调用方注入）。
 */
export interface SkillToolServiceLiveDeps {
  /** 读取技能文件内容（对应 Python `open().read()`）。错误类型对齐 canonical SkillService.loadInstructions 期望。 */
  readonly readFile: (path: string) => Effect.Effect<string, CanonicalSkillError>
  /** YAML frontmatter 解析器（对应 Python `yaml.safe_load`）。 */
  readonly yamlParse: (text: string) => unknown
}

/**
 * 构造 `SkillToolService` Live 适配 Layer — 将 canonical `SkillService`
 * 适配为 `SkillToolService`（skill 工具消费门面）。
 *
 * 标识符分离原因见 `SkillToolService` 注释（audit-v2 #14 / C2）。
 *
 * @param deps.readFile 文件读取回调（由调用方注入 fs 实现）
 * @param deps.yamlParse YAML 解析回调（由调用方注入 js-yaml 等）
 * @returns `Layer.Layer<SkillToolService, never, SkillService>` — 依赖 canonical SkillService
 *
 * 用法:
 * ```ts
 * const skillToolLive = makeSkillToolServiceLive({ readFile, yamlParse })
 * const fullLayer = Layer.provideMerge(skillToolLive, SkillRegistryLive)
 * ```
 */
export const makeSkillToolServiceLive = (
  deps: SkillToolServiceLiveDeps,
): Layer.Layer<SkillToolService, never, SkillService> =>
  Layer.effect(
    SkillToolService,
    Effect.gen(function* () {
      const canonical = yield* SkillService

      // 适配 canonical SkillInfo → SkillToolService SkillInfo（提取 3 字段）
      const adaptInfo = (
        info: CanonicalSkillInfo | null,
      ): SkillInfo | null => {
        if (info === null) return null
        return {
          name: info.name,
          description: info.description,
          source: info.source,
        }
      }

      // 适配 canonical SkillError → tool SkillToolError
      const adaptError = (err: unknown): SkillToolError => {
        const e = err as { message?: string; skillName?: string }
        return new SkillToolError({
          message: e?.message ?? String(err),
          skillName: e?.skillName,
        })
      }

      return SkillToolService.of({
        get: (skillName: string) =>
          canonical.get(skillName).pipe(
            Effect.map(adaptInfo),
            Effect.mapError(adaptError),
          ),
        list: () =>
          canonical.list().pipe(
            Effect.map((skills) =>
              skills.map((s) => ({
                name: s.name,
                description: s.description,
                source: s.source,
              })),
            ),
            Effect.mapError(adaptError),
          ),
        loadInstructions: (skillName: string) =>
          canonical
            .loadInstructions(skillName, deps.readFile, deps.yamlParse)
            .pipe(Effect.mapError(adaptError)),
        activate: (skillName: string, _args) =>
          Effect.gen(function* () {
            const info = yield* canonical.get(skillName).pipe(Effect.mapError(adaptError))
            if (info === null) return null
            const instructions = yield* canonical
              .loadInstructions(skillName, deps.readFile, deps.yamlParse)
              .pipe(Effect.mapError(adaptError))
            if (instructions === null) return null
            return {
              skill: adaptInfo(info)!,
              instructions,
            }
          }),
      })
    }),
  )
