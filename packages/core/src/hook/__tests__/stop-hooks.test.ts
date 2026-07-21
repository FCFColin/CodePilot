// StopHooksService 测试 — Task P1-17
//
// 对标 langcli `query/stopHooks.ts`，验证 StopHooksService 3 阶段执行：
// - stop_pre_sample: 停止前触发，可决定是否继续
// - stop_post_sample: 停止后、最终结束前，可注入 progress/attachment
// - stop_final: 最终结束阶段
//
// 验证点:
// - 注册与按 phase 过滤
// - priority 排序
// - 5s 超时保护（超时不阻塞主流程）
// - 错误隔离（单 hook 失败不影响其他 hook）
// - shouldContinue 短路语义
// - post-sampling yield progress/attachment 聚合

import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import {
  StopHooksService,
  StopHooksServiceLive,
  StopHookError,
  type StopHook,
  type StopHookContext,
  type StopHookPhase,
  type StopHookResult,
} from '../stop-hooks';

// ============================================================================
// 测试辅助
// ============================================================================

const runWith = <A, E>(program: Effect.Effect<A, E, StopHooksService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, StopHooksServiceLive));

const makeCtx = (overrides: Partial<StopHookContext> = {}): StopHookContext => ({
  sessionId: 'session-1',
  turnId: 'turn-1',
  reason: 'natural_stop',
  phase: 'stop_pre_sample',
  ...overrides,
});

/** 构造一个返回固定 yield 的 stop hook。 */
const makeHook = (
  name: string,
  phase: StopHookPhase,
  yield_: {
    shouldContinue?: boolean;
    progressMessage?: string;
    attachments?: ReadonlyArray<{ type: 'text' | 'file'; content: string }>;
    error?: string;
  } = {},
  partial: { priority?: number; timeoutMs?: number } = {},
): StopHook => ({
  name,
  phase,
  priority: partial.priority,
  timeoutMs: partial.timeoutMs,
  execute: () =>
    Effect.succeed({
      shouldContinue: yield_.shouldContinue ?? false,
      progressMessage: yield_.progressMessage,
      attachments: yield_.attachments,
      error: yield_.error,
    }),
});

// ============================================================================
// types.ts — 基础类型与构造器
// ============================================================================

describe('stop-hooks/types', () => {
  it('StopHookError 应支持 tagged error 构造', () => {
    const err = StopHookError.execution('hook-a', 'boom');
    expect(err._tag).toBe('StopHookError');
    expect(err.hookName).toBe('hook-a');
    expect(err.message).toBe('boom');
  });

  it('StopHookError.timeout 应包含超时时长', () => {
    const err = StopHookError.timeout('hook-a', 5000);
    expect(err.message).toContain('5000');
    expect(err.hookName).toBe('hook-a');
  });

  it('StopHookError.registration 应构造注册错误', () => {
    const err = StopHookError.registration('bad-name', 'invalid');
    expect(err.hookName).toBe('bad-name');
    expect(err.message).toBe('invalid');
  });
});

// ============================================================================
// StopHooksServiceLive — register / list
// ============================================================================

describe('StopHooksServiceLive — registry', () => {
  it('应注册 hook 并按 phase 列出', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(makeHook('pre-1', 'stop_pre_sample'));
      yield* svc.registerStopHook(makeHook('post-1', 'stop_post_sample'));
      yield* svc.registerStopHook(makeHook('final-1', 'stop_final'));
      return yield* svc.listStopHooks();
    });
    const result = await runWith(program);
    expect(result).toContain('pre-1');
    expect(result).toContain('post-1');
    expect(result).toContain('final-1');
    expect(result.length).toBe(3);
  });

  it('应拒绝非法 hook 名称', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      return yield* Effect.either(svc.registerStopHook(makeHook('1invalid', 'stop_pre_sample')));
    });
    const result = await runWith(program);
    expect(result._tag).toBe('Left');
  });

  it('应支持取消注册', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(makeHook('to-remove', 'stop_pre_sample'));
      const removed = yield* svc.unregisterStopHook('to-remove');
      const list = yield* svc.listStopHooks();
      return { removed, list };
    });
    const { removed, list } = await runWith(program);
    expect(removed).toBe(true);
    expect(list).not.toContain('to-remove');
  });

  it('取消注册不存在的 hook 返回 false', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      return yield* svc.unregisterStopHook('nonexistent');
    });
    const result = await runWith(program);
    expect(result).toBe(false);
  });
});

// ============================================================================
// SubTask 17.1: 独立 stopHooks 阶段
// ============================================================================

describe('SubTask 17.1 — 独立 stopHooks 阶段', () => {
  it('stop_pre_sample: 无 hook 时返回默认 shouldContinue=false', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample' }));
    });
    const result = await runWith(program);
    expect(result.shouldContinue).toBe(false);
    expect(result.progressMessages).toEqual([]);
    expect(result.attachments).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it('stop_pre_sample: hook 返回 shouldContinue=true 时短路（中断停止）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(
        makeHook('pre-continue', 'stop_pre_sample', { shouldContinue: true }),
      );
      yield* svc.registerStopHook(
        makeHook('pre-2', 'stop_pre_sample', { progressMessage: 'should not run' }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample' }));
    });
    const result = await runWith(program);
    expect(result.shouldContinue).toBe(true);
    // 短路后不应执行后续 hook
    expect(result.progressMessages).toEqual([]);
  });

  it('stop_pre_sample: 按 priority 升序执行（数字小先执行）', async () => {
    const order: string[] = [];
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook({
        name: 'low-priority',
        phase: 'stop_pre_sample',
        priority: 200,
        execute: () =>
          Effect.sync(() => {
            order.push('low');
            return { shouldContinue: false };
          }),
      });
      yield* svc.registerStopHook({
        name: 'high-priority',
        phase: 'stop_pre_sample',
        priority: 50,
        execute: () =>
          Effect.sync(() => {
            order.push('high');
            return { shouldContinue: false };
          }),
      });
      yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample' }));
    });
    await runWith(program);
    expect(order).toEqual(['high', 'low']);
  });

  it('三个 phase 之间互不干扰（按 phase 过滤）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(
        makeHook('pre-only', 'stop_pre_sample', { progressMessage: 'pre' }),
      );
      yield* svc.registerStopHook(
        makeHook('post-only', 'stop_post_sample', { progressMessage: 'post' }),
      );
      yield* svc.registerStopHook(
        makeHook('final-only', 'stop_final', { progressMessage: 'final' }),
      );
      const pre = yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample' }));
      const post = yield* svc.runStopHooks(makeCtx({ phase: 'stop_post_sample' }));
      const final = yield* svc.runStopHooks(makeCtx({ phase: 'stop_final' }));
      return { pre, post, final };
    });
    const { pre, post, final } = await runWith(program);
    expect(pre.progressMessages).toEqual(['pre']);
    expect(post.progressMessages).toEqual(['post']);
    expect(final.progressMessages).toEqual(['final']);
  });
});

// ============================================================================
// SubTask 17.2: post-sampling yield progress/attachment
// ============================================================================

describe('SubTask 17.2 — post-sampling yield progress/attachment', () => {
  it('stop_post_sample: 聚合多个 hook 的 progressMessage', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(
        makeHook('post-1', 'stop_post_sample', { progressMessage: 'step 1 done' }),
      );
      yield* svc.registerStopHook(
        makeHook('post-2', 'stop_post_sample', { progressMessage: 'step 2 done' }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_post_sample' }));
    });
    const result = await runWith(program);
    expect(result.progressMessages).toEqual(['step 1 done', 'step 2 done']);
  });

  it('stop_post_sample: 聚合 attachments（text + file）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(
        makeHook('post-text', 'stop_post_sample', {
          attachments: [{ type: 'text', content: 'summary text' }],
        }),
      );
      yield* svc.registerStopHook(
        makeHook('post-file', 'stop_post_sample', {
          attachments: [{ type: 'file', content: '/tmp/log.txt' }],
        }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_post_sample' }));
    });
    const result = await runWith(program);
    expect(result.attachments).toEqual([
      { type: 'text', content: 'summary text' },
      { type: 'file', content: '/tmp/log.txt' },
    ]);
  });

  it('stop_post_sample: 同时支持 progressMessage + attachments + errors', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(
        makeHook('mixed', 'stop_post_sample', {
          progressMessage: 'running',
          attachments: [{ type: 'text', content: 'data' }],
          error: 'non-blocking warning',
        }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_post_sample' }));
    });
    const result = await runWith(program);
    expect(result.progressMessages).toEqual(['running']);
    expect(result.attachments).toEqual([{ type: 'text', content: 'data' }]);
    expect(result.errors).toEqual(['non-blocking warning']);
  });
});

// ============================================================================
// 超时保护（5s 默认，超时不阻塞主流程）
// ============================================================================

describe('超时保护', () => {
  it('单 hook 超过 timeoutMs 时不阻塞主流程', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook({
        name: 'slow-hook',
        phase: 'stop_pre_sample',
        timeoutMs: 100, // 100ms 超时
        execute: () =>
          Effect.gen(function* () {
            yield* Effect.sleep(500); // 模拟慢 hook
            return { shouldContinue: true }; // 永不返回
          }),
      });
      yield* svc.registerStopHook(
        makeHook('fast-hook', 'stop_pre_sample', { progressMessage: 'fast ok' }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample' }));
    });
    const result = await runWith(program);
    // 超时 hook 不阻塞 → fast-hook 仍执行
    expect(result.progressMessages).toEqual(['fast ok']);
    // 超时 hook 不返回 shouldContinue=true
    expect(result.shouldContinue).toBe(false);
  });
});

// ============================================================================
// 错误隔离（单 hook 失败不影响其他 hook）
// ============================================================================

describe('错误隔离', () => {
  it('hook 抛出 StopHookError 时转为 error 字符串，其他 hook 继续执行', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook({
        name: 'failing',
        phase: 'stop_pre_sample',
        execute: () => Effect.fail(StopHookError.execution('failing', 'intentional boom')),
      });
      yield* svc.registerStopHook(
        makeHook('healthy', 'stop_pre_sample', { progressMessage: 'I survived' }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample' }));
    });
    const result = await runWith(program);
    expect(result.progressMessages).toEqual(['I survived']);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain('intentional boom');
  });

  it('hook 抛出 defect（非 StopHookError）时也被捕获，不传播', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook({
        name: 'defect-thrower',
        phase: 'stop_final',
        execute: () => Effect.die('unexpected defect'),
      });
      yield* svc.registerStopHook(
        makeHook('after-defect', 'stop_final', { progressMessage: 'after' }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_final' }));
    });
    const result = await runWith(program);
    expect(result.progressMessages).toEqual(['after']);
    // defect 转为 error 字符串
    expect(result.errors.length).toBe(1);
  });
});

// ============================================================================
// 与 HookEvent.TurnEnd 并存（不破坏现有 HookService）
// ============================================================================

describe('与 TurnEnd 并存', () => {
  it('StopHooksService 与 HookService 是独立 Service（不共享 Context.Tag）', async () => {
    // 验证 StopHooksService 有独立的 Context.Tag 标识
    expect(StopHooksService.key).toBe('StopHooksService');
    expect(StopHooksService.key).not.toBe('HookService');
  });

  it('stop_final 阶段独立于 TurnEnd，可同时被调用', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(
        makeHook('final-1', 'stop_final', {
          progressMessage: 'final cleanup',
          attachments: [{ type: 'text', content: 'final-state.json' }],
        }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_final', reason: 'user_stop' }));
    });
    const result = await runWith(program);
    expect(result.progressMessages).toEqual(['final cleanup']);
    expect(result.attachments).toEqual([{ type: 'text', content: 'final-state.json' }]);
  });
});

// ============================================================================
// 不同 stop reason 支持
// ============================================================================

describe('stop reason 支持', () => {
  it('user_stop reason: hook 可访问 reason 字段', async () => {
    const seenReasons: string[] = [];
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook({
        name: 'reason-logger',
        phase: 'stop_pre_sample',
        execute: (ctx) =>
          Effect.sync(() => {
            seenReasons.push(ctx.reason);
            return { shouldContinue: false };
          }),
      });
      yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample', reason: 'user_stop' }));
      yield* svc.runStopHooks(makeCtx({ phase: 'stop_pre_sample', reason: 'limit_stop' }));
    });
    await runWith(program);
    expect(seenReasons).toEqual(['user_stop', 'limit_stop']);
  });

  it('error_stop reason: 配合 stop_final 阶段使用', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* StopHooksService;
      yield* svc.registerStopHook(
        makeHook('error-cleanup', 'stop_final', {
          progressMessage: 'cleaning up after error',
        }),
      );
      return yield* svc.runStopHooks(makeCtx({ phase: 'stop_final', reason: 'error_stop' }));
    });
    const result = await runWith(program);
    expect(result.progressMessages).toEqual(['cleaning up after error']);
  });
});
