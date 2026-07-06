// @codepilot/core — Hook Registry Live 实现
// 对应 Python: src/codepilot/hooks/registry.py(HookRegistry._trigger_impl / trigger_tool_*)
// ADR-024: 状态持有在 Ref<Map>，通过 Layer.effect 暴露
//
// 实现要点:
// - 状态: Ref<Map<string, HookDef>>（重名覆盖，与 Python HookRegistry.register 行为一致）
// - 路由: EVENT_TO_DOMAIN 查找事件所属域 → 过滤同域 hook → 按 priority 升序排序 → events 过滤
// - 短路: cancel / retry / modify_input / review_required 时停止后续 hook
// - 异常: 单 hook Effect.fail 被捕获，转为 { action: pass } 继续执行（与 Python "禁止抛异常" 一致）
// - 超时: hook 执行超过 timeoutMs 时 Effect.timeout，超时转为 { action: pass }

import { Effect, Layer, Option, Ref } from "effect"
import { HookService } from "./service"
import {
  DEFAULT_HOOK_PRIORITY,
  DEFAULT_HOOK_TIMEOUT_MS,
  type HookDef,
  type HookError,
  HookError as HookErrorCtor,
  type HookEvent,
  type HookInput,
  type HookResult,
  type HookDomain,
  domainOf,
  isShortCircuit,
  validateHookName,
} from "./types"

// ============================================================================
// 内部辅助
// ============================================================================

/** 构建 HookInput（从事件 + 调用方传入的 raw input）。 */
function buildInput(event: HookEvent, raw: unknown): HookInput {
  const domain: HookDomain = domainOf(event)
  // raw 期望是 Record<string, unknown> 形态（对应 Python context dict）
  const ctx =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  return {
    event,
    domain,
    toolName: typeof ctx.tool_name === "string" ? ctx.tool_name : undefined,
    path: typeof ctx.path === "string" ? (ctx.path as string) : undefined,
    arguments:
      ctx.arguments !== undefined && typeof ctx.arguments === "object" && ctx.arguments !== null
        ? (ctx.arguments as Record<string, unknown>)
        : undefined,
    result: typeof ctx.result === "string" ? ctx.result : undefined,
    context: ctx,
  }
}

/** hook 是否对该事件感兴趣（events 过滤）。 */
function matchesEvent(hook: HookDef, event: HookEvent): boolean {
  if (hook.events === undefined || hook.events.length === 0) return true
  return hook.events.includes(event)
}

/** 按 priority 升序排序（数字小先执行；priority 未指定时用 DEFAULT_HOOK_PRIORITY）。 */
function sortByPriority(hooks: ReadonlyArray<HookDef>): ReadonlyArray<HookDef> {
  return [...hooks].sort((a, b) => {
    const pa = a.priority ?? DEFAULT_HOOK_PRIORITY
    const pb = b.priority ?? DEFAULT_HOOK_PRIORITY
    return pa - pb
  })
}

// ============================================================================
// HookServiceLive — 生产 Layer
// ============================================================================

export const HookServiceLive = Layer.effect(
  HookService,
  Effect.gen(function* () {
    const hooksRef = yield* Ref.make<Map<string, HookDef>>(new Map())

    const getMatching = (event: HookEvent): Effect.Effect<ReadonlyArray<HookDef>> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(hooksRef)
        const domain = domainOf(event)
        const matching: HookDef[] = []
        for (const hook of map.values()) {
          if (hook.domain !== domain) continue
          if (!matchesEvent(hook, event)) continue
          matching.push(hook)
        }
        return sortByPriority(matching)
      })

    /** 单 hook 执行（带异常捕获 + 超时）。失败/超时都转为 pass 结果（与 Python 一致）。 */
    const runHook = (
      hook: HookDef,
      input: HookInput,
    ): Effect.Effect<HookResult> =>
      // 内层: 捕获 hook 显式 fail (HookError)，转为成功结果（与 Python "禁止抛异常" 一致）
      Effect.gen(function* () {
        const result = yield* hook.execute(input).pipe(
          Effect.catchAll((err: HookError) =>
            Effect.succeed({
              hookName: hook.name,
              event: input.event,
              domain: input.domain,
              action: {
                kind: "pass" as const,
                output: `hook failed: ${err.message}`,
              },
            } satisfies HookResult),
          ),
        )
        // 规范化结果: 用 hook.name / input.event / input.domain 覆盖
        return {
          hookName: hook.name,
          event: input.event,
          domain: input.domain,
          action: result.action,
        } satisfies HookResult
      }).pipe(
        // 外层: 超时（用 timeoutOption 避免与 catchAll 错误混杂）
        Effect.timeoutOption(hook.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS),
        Effect.map((opt: Option.Option<HookResult>): HookResult =>
          Option.isSome(opt)
            ? opt.value
            : {
                hookName: hook.name,
                event: input.event,
                domain: input.domain,
                action: {
                  kind: "pass" as const,
                  output: `hook timeout after ${hook.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS}ms`,
                },
              } satisfies HookResult,
        ),
      )

    return HookService.of({
      register: (hook: HookDef) =>
        Effect.gen(function* () {
          if (!validateHookName(hook.name)) {
            return yield* Effect.fail(
              HookErrorCtor.registration(hook.name, `Invalid hook name: ${hook.name}`),
            )
          }
          yield* Ref.update(hooksRef, (map) => {
            const next = new Map(map)
            next.set(hook.name, hook)
            return next
          })
        }),

      unregister: (name: string) =>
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

      list: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(hooksRef)
          return Array.from(map.keys())
        }),

      execute: (event: HookEvent, input: unknown) =>
        Effect.gen(function* () {
          const hooks = yield* getMatching(event)
          if (hooks.length === 0) {
            return {
              hookName: "(none)",
              event,
              domain: domainOf(event),
              action: { kind: "pass" as const },
            } satisfies HookResult
          }
          const hookInput = buildInput(event, input)
          let lastResult: HookResult = {
            hookName: "(none)",
            event,
            domain: domainOf(event),
            action: { kind: "pass" },
          }
          for (const hook of hooks) {
            const result = yield* runHook(hook, hookInput)
            lastResult = result
            if (isShortCircuit(result.action)) {
              return result
            }
            // pass / modify_context: 继续后续 hook（modify_context 的 patch 由调用方累积合并）
          }
          // 全部 hook 都 pass（或 modify_context）→ 返回最后一个结果
          return lastResult
        }),

      executeAll: (event: HookEvent, input: unknown) =>
        Effect.gen(function* () {
          const hooks = yield* getMatching(event)
          if (hooks.length === 0) return []
          const hookInput = buildInput(event, input)
          const results: HookResult[] = []
          for (const hook of hooks) {
            const result = yield* runHook(hook, hookInput)
            results.push(result)
            if (isShortCircuit(result.action)) break
          }
          return results
        }),
    })
  }),
)
