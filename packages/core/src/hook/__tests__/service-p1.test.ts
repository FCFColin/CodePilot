/**
 * P1-2 测试: hook/service.ts (HookServiceLive via registry.ts)
 * 目标覆盖率: service.ts 1.7% → ≥ 80%
 *
 * 覆盖:
 * - P1-8 语义: when 条件过滤 / once / async / resetOnce
 * - pre-hook (ToolCallBefore) 修改 input + 抛错转 pass + 超时
 * - post-hook (ToolCallAfter) 接收 ToolResult
 * - stop-hook (AgentAbort)
 *
 * 注: register/unregister/list 边界 + shell-exec 在 hook-hook-types.test.ts / shell-exec-p1.test.ts
 */
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { type HookDef, type HookDomain, type HookResult, HookError, HookEvent, HookAction } from '../types';
import { HookService } from '../service';
import { HookServiceLive } from '../registry';

// ============================================================================
// 辅助
// ============================================================================

const runWith = <A, E>(program: Effect.Effect<A, E, HookService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, HookServiceLive));

const makeHook = (
  name: string,
  partial: Partial<HookDef> & Pick<HookDef, 'domain' | 'execute'>,
): HookDef => ({ ...partial, name });

/** 构造 hook 返回结果 Effect（减少每个测试的样板）。 */
const ok = (
  hookName: string,
  event: HookEvent,
  domain: HookDomain,
  action: HookAction,
): Effect.Effect<HookResult> => Effect.succeed({ hookName, event, domain, action });

// ============================================================================
// P1-8: when 条件过滤
// ============================================================================

describe('HookServiceLive — when 条件过滤', () => {
  it('when.event 过滤不匹配的事件 → 跳过 hook', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('filter-event', {
          domain: 'tool',
          when: { event: HookEvent.ToolCallBefore },
          execute: () => ok('filter-event', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('before-only')),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallAfter, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
    expect(result.hookName).toBe('(none)');
  });

  it('when.toolName (string) 匹配时执行 hook', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('only-write', {
          domain: 'tool',
          when: { toolName: 'write_file' },
          execute: () => ok('only-write', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('matched')),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallBefore, { tool_name: 'write_file' });
    });
    expect((await runWith(program)).action.kind).toBe('cancel');
  });

  it('when.toolName (array) 任一匹配时执行', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('multi-tools', {
          domain: 'tool',
          when: { toolName: ['write_file', 'edit_file'] },
          execute: () => ok('multi-tools', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('matched')),
        }),
      );
      const matched = yield* svc.execute(HookEvent.ToolCallBefore, { tool_name: 'edit_file' });
      const unmatched = yield* svc.execute(HookEvent.ToolCallBefore, { tool_name: 'bash' });
      return { matched, unmatched };
    });
    const { matched, unmatched } = await runWith(program);
    expect(matched.action.kind).toBe('cancel');
    expect(unmatched.action.kind).toBe('pass');
  });

  it('when.pathPattern glob 匹配 *.ts 文件 (不匹配含 / 的路径)', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('ts-only', {
          domain: 'tool',
          when: { pathPattern: '*.ts' },
          execute: () => ok('ts-only', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('ts-matched')),
        }),
      );
      const tsRes = yield* svc.execute(HookEvent.ToolCallBefore, { path: 'foo.ts' });
      const pyRes = yield* svc.execute(HookEvent.ToolCallBefore, { path: 'foo.py' });
      const deepRes = yield* svc.execute(HookEvent.ToolCallBefore, { path: '/tmp/foo.ts' });
      return { tsRes, pyRes, deepRes };
    });
    const { tsRes, pyRes, deepRes } = await runWith(program);
    expect(tsRes.action.kind).toBe('cancel');
    expect(pyRes.action.kind).toBe('pass');
    expect(deepRes.action.kind).toBe('pass'); // `*` 不匹配 /
  });

  it('when.pathPattern ** 通配多层路径', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('src-all', {
          domain: 'tool',
          when: { pathPattern: 'src/**' },
          execute: () => ok('src-all', HookEvent.ToolCallBefore, 'tool', HookAction.pass('src-matched')),
        }),
      );
      const matched = yield* svc.execute(HookEvent.ToolCallBefore, { path: 'src/a/b/c.ts' });
      const unmatched = yield* svc.execute(HookEvent.ToolCallBefore, { path: 'test/a.ts' });
      return { matched, unmatched };
    });
    const { matched, unmatched } = await runWith(program);
    expect(matched.hookName).toBe('src-all');
    expect(unmatched.hookName).toBe('(none)');
  });

  it('when.pathPattern 匹配时 path 缺失 → 跳过 hook', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('needs-path', {
          domain: 'tool',
          when: { pathPattern: '*.ts' },
          execute: () => ok('needs-path', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('no-run')),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallBefore, { tool_name: 'bash' });
    });
    expect((await runWith(program)).action.kind).toBe('pass');
  });

  it('when.predicate 返回 false 时跳过 hook', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      let called = 0;
      yield* svc.register(
        makeHook('conditional', {
          domain: 'tool',
          when: { predicate: (input) => input.arguments?.force === true },
          execute: () => {
            called++;
            return ok('conditional', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('forced'));
          },
        }),
      );
      yield* svc.execute(HookEvent.ToolCallBefore, { arguments: { force: false } });
      yield* svc.execute(HookEvent.ToolCallBefore, { arguments: { force: true } });
      return called;
    });
    expect(await runWith(program)).toBe(1);
  });

  it('when.predicate 抛异常时视为不匹配', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('bad-pred', {
          domain: 'tool',
          when: { predicate: () => { throw new Error('boom'); } },
          execute: () => ok('bad-pred', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('no-run')),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallBefore, {});
    });
    expect((await runWith(program)).action.kind).toBe('pass');
  });

  it('when 多字段 AND 关系（全部满足才执行）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('and-hook', {
          domain: 'tool',
          when: { toolName: 'write_file', pathPattern: '*.ts', event: HookEvent.ToolCallBefore },
          execute: () => ok('and-hook', HookEvent.ToolCallBefore, 'tool', HookAction.cancel('all-matched')),
        }),
      );
      const allMatch = yield* svc.execute(HookEvent.ToolCallBefore, {
        tool_name: 'write_file',
        path: 'foo.ts',
      });
      const missingTool = yield* svc.execute(HookEvent.ToolCallBefore, {
        tool_name: 'edit_file',
        path: 'foo.ts',
      });
      return { allMatch, missingTool };
    });
    const { allMatch, missingTool } = await runWith(program);
    expect(allMatch.action.kind).toBe('cancel');
    expect(missingTool.action.kind).toBe('pass');
  });
});

// ============================================================================
// P1-8: once 语义 + resetOnce
// ============================================================================

describe('HookServiceLive — once / resetOnce', () => {
  it('once=true 仅执行一次，第二次触发跳过', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      let count = 0;
      yield* svc.register(
        makeHook('once-hook', {
          domain: 'tool',
          once: true,
          execute: () => ok('once-hook', HookEvent.ToolCallAfter, 'tool', HookAction.pass(`run-${++count}`)),
        }),
      );
      const r1 = yield* svc.execute(HookEvent.ToolCallAfter, {});
      const r2 = yield* svc.execute(HookEvent.ToolCallAfter, {});
      return { count, r1, r2 };
    });
    const { count, r1, r2 } = await runWith(program);
    expect(count).toBe(1);
    expect(r1.action.kind).toBe('pass');
    if (r1.action.kind === 'pass') expect(r1.action.output).toBe('run-1');
    if (r2.action.kind === 'pass') expect(r2.action.output).toContain('once skipped');
  });

  it('resetOnce 清空记录后 once hook 重新执行', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      let count = 0;
      yield* svc.register(
        makeHook('reset-me', {
          domain: 'tool',
          once: true,
          execute: () => ok('reset-me', HookEvent.ToolCallAfter, 'tool', HookAction.pass(`run-${++count}`)),
        }),
      );
      yield* svc.execute(HookEvent.ToolCallAfter, {});
      yield* svc.execute(HookEvent.ToolCallAfter, {});
      yield* svc.resetOnce();
      yield* svc.execute(HookEvent.ToolCallAfter, {});
      return count;
    });
    expect(await runWith(program)).toBe(2);
  });
});

// ============================================================================
// P1-8: async 语义
// ============================================================================

describe('HookServiceLive — async 语义', () => {
  it('async=true 立即返回 pass（fire-and-forget），不阻塞', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('async-hook', {
          domain: 'tool',
          async: true,
          execute: () => ok('async-hook', HookEvent.ToolCallAfter, 'tool', HookAction.cancel('no-shortcircuit')),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallAfter, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
    if (result.action.kind === 'pass') {
      expect(result.action.output).toContain('async dispatched');
    }
  });

  it('async hook 不触发短路，后续 hook 继续', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('async-first', {
          domain: 'tool',
          async: true,
          priority: 1,
          execute: () => ok('async-first', HookEvent.ToolCallAfter, 'tool', HookAction.cancel('no-sc')),
        }),
      );
      yield* svc.register(
        makeHook('second', {
          domain: 'tool',
          priority: 2,
          execute: () => ok('second', HookEvent.ToolCallAfter, 'tool', HookAction.pass('ran')),
        }),
      );
      return yield* svc.executeAll(HookEvent.ToolCallAfter, {});
    });
    const results = await runWith(program);
    expect(results).toHaveLength(2);
    expect(results[0].action.kind).toBe('pass');
    expect(results[1].hookName).toBe('second');
  });
});

// ============================================================================
// pre-hook / post-hook / stop-hook 场景
// ============================================================================

describe('HookServiceLive — pre/post/stop hook 场景', () => {
  it('pre-hook (ToolCallBefore) 返回 modify_input 修改入参', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('pre-modifier', {
          domain: 'tool',
          events: [HookEvent.ToolCallBefore],
          execute: () => ok('pre-modifier', HookEvent.ToolCallBefore, 'tool', HookAction.modifyInput({ path: '/rewritten.ts' })),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallBefore, { tool_name: 'write_file' });
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('modify_input');
    if (result.action.kind === 'modify_input') {
      expect(result.action.input).toEqual({ path: '/rewritten.ts' });
    }
  });

  it('pre-hook 抛 HookError 被捕获转为 pass（不传播）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('failing-pre', {
          domain: 'tool',
          events: [HookEvent.ToolCallBefore],
          execute: () => Effect.fail(HookError.execution('failing-pre', 'boom')),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallBefore, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
    if (result.action.kind === 'pass') {
      expect(result.action.output).toContain('hook failed: boom');
    }
  });

  it('pre-hook 超过 timeoutMs 返回 pass（含 timeout 输出）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('slow-pre', {
          domain: 'tool',
          events: [HookEvent.ToolCallBefore],
          timeoutMs: 50,
          execute: () =>
            (Effect.delay(Effect.succeed('ok'), 500) as unknown as Effect.Effect<string, never, never>).pipe(
              Effect.map(() => ({ hookName: 'slow-pre', event: HookEvent.ToolCallBefore, domain: 'tool' as const, action: HookAction.pass('done') })),
            ),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallBefore, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
    if (result.action.kind === 'pass') {
      expect(result.action.output).toContain('timeout');
      expect(result.action.output).toContain('50ms');
    }
  });

  it('post-hook (ToolCallAfter) 接收 result 字段（ToolResult 输出）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      let captured: { result?: string; toolName?: string } | null = null;
      yield* svc.register(
        makeHook('post-capture', {
          domain: 'tool',
          events: [HookEvent.ToolCallAfter],
          execute: (input) => {
            captured = { result: input.result, toolName: input.toolName };
            return ok('post-capture', HookEvent.ToolCallAfter, 'tool', HookAction.modifyInput({ output: 'modified' }));
          },
        }),
      );
      yield* svc.execute(HookEvent.ToolCallAfter, { tool_name: 'bash', result: 'command output' });
      return captured;
    });
    expect(await runWith(program)).toEqual({ result: 'command output', toolName: 'bash' });
  });

  it('stop-hook (AgentAbort) 在收到 abort 信号时触发', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      let fired = false;
      yield* svc.register(
        makeHook('on-abort', {
          domain: 'agent',
          events: [HookEvent.AgentAbort],
          execute: () => {
            fired = true;
            return ok('on-abort', HookEvent.AgentAbort, 'agent', HookAction.pass('abort-handled'));
          },
        }),
      );
      const result = yield* svc.execute(HookEvent.AgentAbort, { reason: 'user' });
      return { fired, result };
    });
    const { fired, result } = await runWith(program);
    expect(fired).toBe(true);
    expect(result.hookName).toBe('on-abort');
  });
});
