// @codepilot/core — Hook Registry Live 实现
//
// 实现要点:
// - 状态: Ref<Map<string, HookDef>>（重名覆盖，与 Python HookRegistry.register 行为一致）
// - 路由: EVENT_TO_DOMAIN 查找事件所属域 → 过滤同域 hook → 按 priority 升序排序 → events 过滤
// - 短路: cancel / retry / modify_input / review_required 时停止后续 hook
// - 异常: 单 hook Effect.fail 被捕获，转为 { action: pass } 继续执行（与 Python "禁止抛异常" 一致）
// - 超时: hook 执行超过 timeoutMs 时 Effect.timeout，超时转为 { action: pass }
//
// P1-8 增强:
// - when 条件过滤: matchesCondition 基于 HookCondition 对 HookInput 做细粒度判断
// - once 语义: Ref<Set<hookName>> 记录已执行 hook，第二次触发跳过
// - async 语义: Effect.fork 后台执行，不阻塞主流程，不参与短路

import { Effect, Layer, Option, Ref } from 'effect';
import { HookService } from './service';
import {
  DEFAULT_HOOK_PRIORITY,
  DEFAULT_HOOK_TIMEOUT_MS,
  type HookCondition,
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
} from './types';

// ============================================================================
// 内部辅助
// ============================================================================

/** 构建 HookInput（从事件 + 调用方传入的 raw input）。 */
function buildInput(event: HookEvent, raw: unknown): HookInput {
  const domain: HookDomain = domainOf(event);
  // raw 期望是 Record<string, unknown> 形态（对应 Python context dict）
  const ctx =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    event,
    domain,
    toolName: typeof ctx.tool_name === 'string' ? ctx.tool_name : undefined,
    path: typeof ctx.path === 'string' ? (ctx.path as string) : undefined,
    arguments:
      ctx.arguments !== undefined && typeof ctx.arguments === 'object' && ctx.arguments !== null
        ? (ctx.arguments as Record<string, unknown>)
        : undefined,
    result: typeof ctx.result === 'string' ? ctx.result : undefined,
    context: ctx,
  };
}

/** hook 是否对该事件感兴趣（events 过滤）。 */
function matchesEvent(hook: HookDef, event: HookEvent): boolean {
  if (hook.events === undefined || hook.events.length === 0) return true;
  return hook.events.includes(event);
}

/** 按 priority 升序排序（数字小先执行；priority 未指定时用 DEFAULT_HOOK_PRIORITY）。 */
function sortByPriority(hooks: ReadonlyArray<HookDef>): ReadonlyArray<HookDef> {
  return [...hooks].sort((a, b) => {
    const pa = a.priority ?? DEFAULT_HOOK_PRIORITY;
    const pb = b.priority ?? DEFAULT_HOOK_PRIORITY;
    return pa - pb;
  });
}

// ============================================================================
// P1-8: when 条件过滤
// ============================================================================

/**
 * 简易 glob 通配符匹配（支持 * 和 **）。
 *
 * - `*`   匹配除路径分隔符外的任意字符
 * - `**`  匹配任意字符（含路径分隔符）
 * - `?`   匹配单个字符
 *
 * 实现: 将 glob 模式转为正则。不做完整 minimatch 兼容，仅满足 hook 路径过滤的常见场景。
 */
function globToRegex(pattern: string): RegExp {
  let i = 0;
  let regex = '^';
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        regex += '.*';
        i += 2;
      } else {
        regex += '[^/\\\\]*';
        i += 1;
      }
    } else if (ch === '?') {
      regex += '[^/\\\\]';
      i += 1;
    } else if ('\\^$.+()|{}[]'.includes(ch)) {
      regex += '\\' + ch;
      i += 1;
    } else {
      regex += ch;
      i += 1;
    }
  }
  regex += '$';
  return new RegExp(regex);
}

/** 判断值是否匹配条件（字符串相等或数组包含）。 */
function matchStringOrArray(
  value: string | undefined,
  cond: string | ReadonlyArray<string> | undefined,
): boolean {
  if (cond === undefined) return true;
  if (value === undefined) return false;
  if (typeof cond === 'string') return value === cond;
  return cond.includes(value);
}

/**
 * 判断 hook 的 when 条件是否满足（P1-8 if 过滤）。
 *
 * 所有字段 AND 关系；任一不匹配返回 false。
 * 无 when 字段时返回 true（向后兼容）。
 */
function matchesCondition(hook: HookDef, input: HookInput): boolean {
  const cond: HookCondition | undefined = hook.when;
  if (cond === undefined) return true;

  // event 字段
  if (cond.event !== undefined) {
    const events: ReadonlyArray<HookEvent> = Array.isArray(cond.event) ? cond.event : [cond.event];
    if (!events.includes(input.event)) return false;
  }

  // toolName 字段
  if (cond.toolName !== undefined) {
    if (!matchStringOrArray(input.toolName, cond.toolName)) return false;
  }

  // pathPattern 字段
  if (cond.pathPattern !== undefined) {
    if (input.path === undefined) return false;
    try {
      const re = globToRegex(cond.pathPattern);
      if (!re.test(input.path)) return false;
    } catch {
      // glob 编译失败 → 视为不匹配
      return false;
    }
  }

  // predicate 字段
  if (cond.predicate !== undefined) {
    try {
      if (!cond.predicate(input)) return false;
    } catch {
      // predicate 抛异常 → 视为不匹配（与 hook "禁止抛异常" 语义一致）
      return false;
    }
  }

  return true;
}

// ============================================================================
// HookServiceLive — 生产 Layer
// ============================================================================

export const HookServiceLive = Layer.effect(
  HookService,
  Effect.gen(function* () {
    const hooksRef = yield* Ref.make<Map<string, HookDef>>(new Map());
    /** P1-8: once 语义已执行 hook 集合。 */
    const onceFiredRef = yield* Ref.make<Set<string>>(new Set());

    const getMatching = (event: HookEvent): Effect.Effect<ReadonlyArray<HookDef>> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(hooksRef);
        const domain = domainOf(event);
        const matching: HookDef[] = [];
        for (const hook of map.values()) {
          if (hook.domain !== domain) continue;
          if (!matchesEvent(hook, event)) continue;
          matching.push(hook);
        }
        return sortByPriority(matching);
      });

    /** 单 hook 执行（带异常捕获 + 超时）。失败/超时都转为 pass 结果（与 Python 一致）。 */
    const runHook = (hook: HookDef, input: HookInput): Effect.Effect<HookResult> =>
      // 内层: 捕获 hook 显式 fail (HookError)，转为成功结果（与 Python "禁止抛异常" 一致）
      Effect.gen(function* () {
        const result = yield* hook.execute(input).pipe(
          Effect.catchAll((err: HookError) =>
            Effect.succeed({
              hookName: hook.name,
              event: input.event,
              domain: input.domain,
              action: {
                kind: 'pass' as const,
                output: `hook failed: ${err.message}`,
              },
            } satisfies HookResult),
          ),
        );
        // 规范化结果: 用 hook.name / input.event / input.domain 覆盖
        return {
          hookName: hook.name,
          event: input.event,
          domain: input.domain,
          action: result.action,
        } satisfies HookResult;
      }).pipe(
        // 外层: 超时（用 timeoutOption 避免与 catchAll 错误混杂）
        Effect.timeoutOption(hook.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS),
        Effect.map((opt: Option.Option<HookResult>): HookResult =>
          Option.isSome(opt)
            ? opt.value
            : ({
                hookName: hook.name,
                event: input.event,
                domain: input.domain,
                action: {
                  kind: 'pass' as const,
                  output: `hook timeout after ${hook.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS}ms`,
                },
              } satisfies HookResult),
        ),
      );

    /**
     * P1-8: once 语义检查。
     *
     * - hook.once === true 时，首次触发记录 hook.name 到 onceFiredRef，返回 shouldRun=true
     * - 后续触发返回 shouldRun=false（跳过执行，返回 pass 结果）
     * - hook.once !== true 时直接返回 shouldRun=true
     */
    const checkOnce = (hook: HookDef): Effect.Effect<{ readonly shouldRun: boolean }> =>
      Effect.gen(function* () {
        if (hook.once !== true) return { shouldRun: true };
        const fired = yield* Ref.get(onceFiredRef);
        if (fired.has(hook.name)) {
          return { shouldRun: false };
        }
        yield* Ref.update(onceFiredRef, (s) => {
          const next = new Set(s);
          next.add(hook.name);
          return next;
        });
        return { shouldRun: true };
      });

    /**
     * P1-8: async 语义执行。
     *
     * async hook 通过 Effect.forkDaemon 后台执行（不依赖 Scope），主流程立即返回 pass。
     * fork 的 fiber 不参与短路；异常被 runHook 内部 catchAll 转为 pass。
     *
     * 使用 forkDaemon 而非 fork: 避免在 HookService 调用方上下文中要求 Scope，
     * daemon fiber 独立于当前 scope 运行，符合 fire-and-forget 语义。
     */
    const runAsyncHook = (hook: HookDef, input: HookInput): Effect.Effect<HookResult> =>
      Effect.gen(function* () {
        // forkDaemon 后台执行；不等待，不传播错误
        yield* runHook(hook, input).pipe(
          Effect.forkDaemon,
          Effect.catchAllCause(() => Effect.void),
        );
        // 主流程立即返回 pass（async hook 不参与短路）
        return {
          hookName: hook.name,
          event: input.event,
          domain: input.domain,
          action: { kind: 'pass' as const, output: `async dispatched: ${hook.name}` },
        } satisfies HookResult;
      });

    /**
     * 综合 once / async / when 的单 hook 执行入口。
     *
     * 调用方: execute / executeAll
     * 返回: Option<HookResult> — Some 表示已执行（含 once 跳过 / async 派发 / 正常执行），
     *       None 表示 when 条件不满足（跳过此 hook，继续后续 hook）
     */
    const runHookWithSemantics = (
      hook: HookDef,
      input: HookInput,
    ): Effect.Effect<Option.Option<HookResult>> =>
      Effect.gen(function* () {
        // 1. when 条件过滤（不满足 → 跳过，返回 None）
        if (!matchesCondition(hook, input)) {
          return Option.none();
        }
        // 2. once 语义（已执行 → 跳过，返回 Some(pass) 算作"已处理"）
        const { shouldRun } = yield* checkOnce(hook);
        if (!shouldRun) {
          return Option.some({
            hookName: hook.name,
            event: input.event,
            domain: input.domain,
            action: { kind: 'pass' as const, output: `once skipped: ${hook.name}` },
          } satisfies HookResult);
        }
        // 3. async 语义（fire-and-forget）
        if (hook.async === true) {
          const result = yield* runAsyncHook(hook, input);
          return Option.some(result);
        }
        // 4. 普通执行
        const result = yield* runHook(hook, input);
        return Option.some(result);
      });

    return HookService.of({
      register: (hook: HookDef) =>
        Effect.gen(function* () {
          if (!validateHookName(hook.name)) {
            return yield* Effect.fail(
              HookErrorCtor.registration(hook.name, `Invalid hook name: ${hook.name}`),
            );
          }
          yield* Ref.update(hooksRef, (map) => {
            const next = new Map(map);
            next.set(hook.name, hook);
            return next;
          });
        }),

      unregister: (name: string) =>
        Effect.gen(function* () {
          let removed = false;
          yield* Ref.update(hooksRef, (map) => {
            if (!map.has(name)) return map;
            removed = true;
            const next = new Map(map);
            next.delete(name);
            return next;
          });
          return removed;
        }),

      list: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(hooksRef);
          return Array.from(map.keys());
        }),

      execute: (event: HookEvent, input: unknown) =>
        Effect.gen(function* () {
          const hooks = yield* getMatching(event);
          if (hooks.length === 0) {
            return {
              hookName: '(none)',
              event,
              domain: domainOf(event),
              action: { kind: 'pass' as const },
            } satisfies HookResult;
          }
          const hookInput = buildInput(event, input);
          let lastResult: HookResult = {
            hookName: '(none)',
            event,
            domain: domainOf(event),
            action: { kind: 'pass' },
          };
          for (const hook of hooks) {
            const opt = yield* runHookWithSemantics(hook, hookInput);
            if (Option.isNone(opt)) {
              // when 条件不满足 → 跳过此 hook，继续后续
              continue;
            }
            const result = opt.value;
            lastResult = result;
            // async hook 不触发短路（其结果固定为 pass）
            // 非 async hook 的短路动作（cancel/retry/modify_input/review_required）触发停止
            if (hook.async !== true && isShortCircuit(result.action)) {
              return result;
            }
            // pass / modify_context / async: 继续后续 hook
          }
          // 全部 hook 都 pass（或 modify_context / async）→ 返回最后一个结果
          return lastResult;
        }),

      executeAll: (event: HookEvent, input: unknown) =>
        Effect.gen(function* () {
          const hooks = yield* getMatching(event);
          if (hooks.length === 0) return [];
          const hookInput = buildInput(event, input);
          const results: HookResult[] = [];
          for (const hook of hooks) {
            const opt = yield* runHookWithSemantics(hook, hookInput);
            if (Option.isNone(opt)) {
              // when 条件不满足 → 不加入结果列表
              continue;
            }
            results.push(opt.value);
            // async hook 不触发短路；非 async hook 的短路动作触发停止
            if (hook.async !== true && isShortCircuit(opt.value.action)) break;
          }
          return results;
        }),

      /** P1-8: 重置 once 语义记录（测试/重置场景使用）。 */
      resetOnce: () =>
        Effect.gen(function* () {
          yield* Ref.set(onceFiredRef, new Set());
        }),
    });
  }),
);
