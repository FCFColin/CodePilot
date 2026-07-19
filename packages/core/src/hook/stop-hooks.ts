// @codepilot/core — Stop Hooks Service (Task P1-17)
//
// 对标 langcli `query/stopHooks.ts`，实现独立的 Stop Hooks 阶段。
//
// 设计要点:
// - 3 个独立阶段（与 HookEvent.TurnEnd 并存，不破坏现有 HookService）:
//   1. stop_pre_sample: 停止前触发，可返回 shouldContinue=true 中断停止
//   2. stop_post_sample: 停止后、最终结束前，可注入 progress/attachment 消息
//   3. stop_final: 最终结束阶段
// - 超时保护: 单 hook 默认 5s 超时，超时不阻塞主流程（转为 error 字符串）
// - 错误隔离: 单 hook 失败（StopHookError 或 defect）不影响其他 hook
// - Effect 模式: Context.Tag + Layer.effect + Schema.TaggedError
// - post-sampling yield: stop_post_sample 阶段聚合多个 hook 的 progressMessage/attachments

import { Context, Effect, Layer, Option, Ref, Cause } from "effect"
import { Schema } from "effect"

// ============================================================================
// 类型定义
// ============================================================================

/** Stop Hook 执行阶段（3 个独立阶段，与 HookEvent.TurnEnd 并存）。 */
export type StopHookPhase = "stop_pre_sample" | "stop_post_sample" | "stop_final"

/** 停止原因。 */
export type StopReason = "user_stop" | "natural_stop" | "error_stop" | "limit_stop"

/** Stop Hook 附件（text 或 file）。 */
export interface StopHookAttachment {
  readonly type: "text" | "file"
  readonly content: string
}

/**
 * Stop Hook 执行上下文。
 *
 * 字段:
 * - sessionId / turnId: 会话与轮次标识
 * - reason: 停止原因（user_stop / natural_stop / error_stop / limit_stop）
 * - phase: 当前执行的 stop 阶段（stop_pre_sample / stop_post_sample / stop_final）
 */
export interface StopHookContext {
  readonly sessionId: string
  readonly turnId: string
  readonly reason: StopReason
  readonly phase: StopHookPhase
}

/**
 * 单个 Stop Hook 的 yield（执行返回值）。
 *
 * 所有字段可选:
 * - shouldContinue: true 表示中断停止（仅 stop_pre_sample 有效，触发短路）
 * - progressMessage: 进度消息（聚合到 StopHookResult.progressMessages）
 * - attachments: 附件列表（聚合到 StopHookResult.attachments）
 * - error: 非阻塞错误字符串（聚合到 StopHookResult.errors，不中断其他 hook）
 */
export interface StopHookYield {
  readonly shouldContinue?: boolean
  readonly progressMessage?: string
  readonly attachments?: ReadonlyArray<StopHookAttachment>
  readonly error?: string
}

/**
 * Stop Hook 定义（注册接口）。
 *
 * 字段:
 * - name: 唯一标识（与 HOOK_NAME_PATTERN 一致）
 * - phase: 所属阶段（3 选 1）
 * - priority: 优先级，数字小先执行（默认 100）
 * - timeoutMs: 单 hook 执行超时（默认 5000ms）
 * - execute: Effect 实现（接收 StopHookContext，返回 StopHookYield 或失败为 StopHookError）
 */
export interface StopHook {
  readonly name: string
  readonly phase: StopHookPhase
  readonly priority?: number
  readonly timeoutMs?: number
  readonly execute: (
    ctx: StopHookContext,
  ) => Effect.Effect<StopHookYield, StopHookError>
}

/**
 * Stop Hooks 聚合执行结果。
 *
 * 字段:
 * - shouldContinue: 是否中断停止（任一 hook 返回 shouldContinue=true 时为 true）
 * - progressMessages: 所有 hook 的 progressMessage 聚合（按执行顺序）
 * - attachments: 所有 hook 的 attachments 聚合（按执行顺序）
 * - errors: 所有 hook 的 error / 失败信息聚合（按执行顺序）
 */
export interface StopHookResult {
  readonly shouldContinue: boolean
  readonly progressMessages: ReadonlyArray<string>
  readonly attachments: ReadonlyArray<StopHookAttachment>
  readonly errors: ReadonlyArray<string>
}

// ============================================================================
// StopHookError — 标签化错误
// ============================================================================

/**
 * Stop Hook 执行错误。
 *
 * - Execution: hook 抛异常或返回失败结果
 * - Timeout: hook 执行超时
 * - Registration: 注册参数非法（hook 名称不合法）
 */
export class StopHookError extends Schema.TaggedError<StopHookError>()(
  "StopHookError",
  {
    message: Schema.String,
    hookName: Schema.optional(Schema.String),
    phase: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Unknown),
  },
) {
  static execution(hookName: string, message: string, cause?: unknown): StopHookError {
    return new StopHookError({ message, hookName, cause })
  }
  static timeout(hookName: string, timeoutMs: number): StopHookError {
    return new StopHookError({
      message: `Stop hook timeout after ${timeoutMs}ms: ${hookName}`,
      hookName,
    })
  }
  static registration(name: string, message: string): StopHookError {
    return new StopHookError({ message, hookName: name })
  }
}

// ============================================================================
// 常量与校验
// ============================================================================

/** 默认 stop hook 超时（5s，比普通 hook 更宽松，对应 spec "超时保护 5s"）。 */
export const DEFAULT_STOP_HOOK_TIMEOUT_MS = 5000

/** 默认 stop hook 优先级（数字小先执行，与 HookService 一致）。 */
export const DEFAULT_STOP_HOOK_PRIORITY = 100

/** Stop hook 名称校验模式（与 HOOK_NAME_PATTERN 一致）。 */
export const STOP_HOOK_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

/** 校验 stop hook 名称合法性。 */
export function validateStopHookName(name: string): boolean {
  return STOP_HOOK_NAME_PATTERN.test(name)
}

// ============================================================================
// StopHooksService — Effect Context.Tag
// ============================================================================

/**
 * Stop Hooks 服务接口。
 *
 * 独立于 HookService（不共享 Context.Tag / 注册表）。
 * 与 HookEvent.TurnEnd 并存：TurnEnd 由 HookService 处理，
 * StopHooks 处理 stop_pre_sample / stop_post_sample / stop_final 三阶段。
 *
 * 单一 runStopHooks(ctx) 入口:
 * 1. 按 ctx.phase 过滤已注册 hook
 * 2. 按 priority 升序排序
 * 3. 按序执行，超时保护 + 错误隔离
 * 4. shouldContinue=true 时短路（仅 stop_pre_sample 有效）
 * 5. 聚合 progressMessages / attachments / errors
 */
export interface StopHooksServiceInterface {
  /** 注册 stop hook（重名覆盖）。 */
  readonly registerStopHook: (hook: StopHook) => Effect.Effect<void, StopHookError>
  /** 取消注册 stop hook。返回是否成功移除。 */
  readonly unregisterStopHook: (name: string) => Effect.Effect<boolean, StopHookError>
  /** 列出已注册 hook 名称（按注册顺序）。 */
  readonly listStopHooks: () => Effect.Effect<ReadonlyArray<string>, StopHookError>
  /**
   * 执行指定阶段的 stop hooks，返回聚合结果。
   *
   * - 按 phase 过滤 + priority 排序
   * - 单 hook 超时（默认 5s）/ 失败均不阻塞主流程
   * - shouldContinue=true 触发短路（停止后续 hook）
   */
  readonly runStopHooks: (
    ctx: StopHookContext,
  ) => Effect.Effect<StopHookResult, StopHookError>
}

export class StopHooksService extends Context.Tag("StopHooksService")<
  StopHooksService,
  StopHooksServiceInterface
>() {}

// ============================================================================
// StopHooksServiceLive — 生产 Layer
// ============================================================================

/**
 * Stop Hooks 服务 Live 实现。
 *
 * 状态: Ref<Map<string, StopHook>>（重名覆盖）
 * 路由: 按 ctx.phase 过滤 → priority 升序排序 → 按序执行
 * 超时: Effect.timeoutOption，超时转为 error 字符串继续
 * 错误隔离: catchAll (StopHookError) + catchAllCause (defect) 均转为 error 字符串
 */
export const StopHooksServiceLive = Layer.effect(
  StopHooksService,
  Effect.gen(function* () {
    const hooksRef = yield* Ref.make<Map<string, StopHook>>(new Map())

    /** 按 phase 过滤并按 priority 升序排序。 */
    const getMatching = (
      phase: StopHookPhase,
    ): Effect.Effect<ReadonlyArray<StopHook>> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(hooksRef)
        const matching: StopHook[] = []
        for (const hook of map.values()) {
          if (hook.phase !== phase) continue
          matching.push(hook)
        }
        return matching.sort((a, b) => {
          const pa = a.priority ?? DEFAULT_STOP_HOOK_PRIORITY
          const pb = b.priority ?? DEFAULT_STOP_HOOK_PRIORITY
          return pa - pb
        })
      })

    /**
     * 单 hook 执行（带超时 + 错误隔离）。
     *
     * - catchAll: 捕获 StopHookError（hook 显式 fail），转为 { error }
     * - catchAllCause: 捕获 defect（如 Effect.die），转为 { error }
     * - timeoutOption: 超时转为 { error }
     *
     * 返回的 StopHookYield 永不为 fail（所有失败路径都转为 error 字符串）。
     */
    const runHook = (
      hook: StopHook,
      ctx: StopHookContext,
    ): Effect.Effect<StopHookYield> =>
      Effect.gen(function* () {
        const result = yield* hook.execute(ctx).pipe(
          Effect.catchAll((err: StopHookError) =>
            Effect.succeed({
              error: `hook failed: ${err.message}`,
            } satisfies StopHookYield),
          ),
          Effect.catchAllCause((cause: Cause.Cause<unknown>) =>
            Effect.succeed({
              error: `hook defect: ${Cause.pretty(cause)}`,
            } satisfies StopHookYield),
          ),
        )
        return result
      }).pipe(
        Effect.timeoutOption(hook.timeoutMs ?? DEFAULT_STOP_HOOK_TIMEOUT_MS),
        Effect.map((opt: Option.Option<StopHookYield>): StopHookYield =>
          Option.isSome(opt)
            ? opt.value
            : {
                error: `hook timeout after ${hook.timeoutMs ?? DEFAULT_STOP_HOOK_TIMEOUT_MS}ms: ${hook.name}`,
              } satisfies StopHookYield,
        ),
      )

    return StopHooksService.of({
      registerStopHook: (hook: StopHook) =>
        Effect.gen(function* () {
          if (!validateStopHookName(hook.name)) {
            return yield* Effect.fail(
              StopHookError.registration(
                hook.name,
                `Invalid stop hook name: ${hook.name}`,
              ),
            )
          }
          yield* Ref.update(hooksRef, (map) => {
            const next = new Map(map)
            next.set(hook.name, hook)
            return next
          })
        }),

      unregisterStopHook: (name: string) =>
        Effect.gen(function* () {
          let removed = false
          yield* Ref.update(hooksRef, (map) => {
            if (!map.has(name)) return map
            removed = true
            const next = new Map(map)
            next.delete(name)
            return next
          })
          return removed
        }),

      listStopHooks: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(hooksRef)
          return Array.from(map.keys())
        }),

      runStopHooks: (ctx: StopHookContext) =>
        Effect.gen(function* () {
          const hooks = yield* getMatching(ctx.phase)
          if (hooks.length === 0) {
            return {
              shouldContinue: false,
              progressMessages: [],
              attachments: [],
              errors: [],
            } satisfies StopHookResult
          }
          const progressMessages: string[] = []
          const attachments: StopHookAttachment[] = []
          const errors: string[] = []
          let shouldContinue = false

          for (const hook of hooks) {
            const yield_ = yield* runHook(hook, ctx)

            if (yield_.progressMessage !== undefined) {
              progressMessages.push(yield_.progressMessage)
            }
            if (yield_.attachments !== undefined && yield_.attachments.length > 0) {
              attachments.push(...yield_.attachments)
            }
            if (yield_.error !== undefined) {
              errors.push(yield_.error)
            }
            // shouldContinue=true 触发短路（停止后续 hook）
            if (yield_.shouldContinue === true) {
              shouldContinue = true
              break
            }
          }

          return {
            shouldContinue,
            progressMessages,
            attachments,
            errors,
          } satisfies StopHookResult
        }),
    })
  }),
)
