import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ALL_HOOK_DOMAINS,
  ALL_HOOK_EVENTS,
  type HookDef,
  HookError,
  HookEvent,
  HookAction,
  domainOf,
  isShortCircuit,
  validateHookName,
} from '../types';
import { HookService } from '../service';
import { HookServiceLive } from '../registry';
import { lintHook } from '../builtin/lint';
import { gitCommitHook } from '../builtin/git-commit';

// ============================================================================
// 测试辅助
// ============================================================================

const runWith = <A, E>(program: Effect.Effect<A, E, HookService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, HookServiceLive));

const makeHook = (name: string, partial: Partial<HookDef> & Pick<HookDef, 'domain'>): HookDef => ({
  name,
  domain: partial.domain,
  events: partial.events,
  priority: partial.priority,
  timeoutMs: partial.timeoutMs,
  execute:
    partial.execute ??
    (() =>
      Effect.succeed({
        hookName: name,
        event: HookEvent.ToolCallAfter,
        domain: partial.domain,
        action: HookAction.pass(),
      })),
});

// ============================================================================
// types.ts
// ============================================================================


describe('HookServiceLive — execute', () => {
  it('should return pass when no hook registered', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      return yield* svc.execute(HookEvent.ToolCallAfter, {
        tool_name: 'write_file',
        path: join(tmpdir(), 'x.ts'),
        result: 'ok',
      });
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
    expect(result.hookName).toBe('(none)');
    expect(result.domain).toBe('tool');
  });

  it('should return pass when hook returns pass', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('p1', {
          domain: 'tool',
          execute: () =>
            Effect.succeed({
              hookName: 'p1',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass('ok'),
            }),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallAfter, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
    expect(result.hookName).toBe('p1');
  });

  it('should short-circuit on cancel', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('first-cancel', {
          domain: 'tool',
          priority: 10,
          execute: () =>
            Effect.succeed({
              hookName: 'first-cancel',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.cancel('stop'),
            }),
        }),
      );
      yield* svc.register(
        makeHook('never-run', {
          domain: 'tool',
          priority: 20,
          execute: () =>
            Effect.succeed({
              hookName: 'never-run',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.retry('should not see'),
            }),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallAfter, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('cancel');
    expect(result.hookName).toBe('first-cancel');
  });

  it('should short-circuit on retry', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('retrier', {
          domain: 'tool',
          priority: 5,
          execute: () =>
            Effect.succeed({
              hookName: 'retrier',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.retry('lint errors'),
            }),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallAfter, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('retry');
    if (result.action.kind === 'retry') {
      expect(result.action.message).toBe('lint errors');
    }
  });

  it('should short-circuit on modify_input', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('input-modifier', {
          domain: 'tool',
          events: [HookEvent.ToolCallBefore],
          execute: () =>
            Effect.succeed({
              hookName: 'input-modifier',
              event: HookEvent.ToolCallBefore,
              domain: 'tool',
              action: HookAction.modifyInput({ path: join(tmpdir(), 'rewritten.ts') }),
            }),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallBefore, { tool_name: 'write_file' });
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('modify_input');
    if (result.action.kind === 'modify_input') {
      expect(result.action.input).toEqual({ path: join(tmpdir(), 'rewritten.ts') });
    }
  });

  it('should short-circuit on review_required', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('needs-review', {
          domain: 'tool',
          execute: () =>
            Effect.succeed({
              hookName: 'needs-review',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.reviewRequired('manual approval needed'),
            }),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallAfter, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('review_required');
  });

  it('should continue on modify_context (no short-circuit)', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('ctx-modifier', {
          domain: 'compact',
          priority: 10,
          execute: () =>
            Effect.succeed({
              hookName: 'ctx-modifier',
              event: HookEvent.PreCompact,
              domain: 'compact',
              action: HookAction.modifyContext({ compact_threshold: 100 }),
            }),
        }),
      );
      yield* svc.register(
        makeHook('after-modifier', {
          domain: 'compact',
          priority: 20,
          execute: () =>
            Effect.succeed({
              hookName: 'after-modifier',
              event: HookEvent.PreCompact,
              domain: 'compact',
              action: HookAction.pass(),
            }),
        }),
      );
      return yield* svc.executeAll(HookEvent.PreCompact, {});
    });
    const results = await runWith(program);
    // modify_context 不短路 → 两个 hook 都执行
    expect(results).toHaveLength(2);
    expect(results[0].action.kind).toBe('modify_context');
    expect(results[1].action.kind).toBe('pass');
  });

  it('should respect priority ordering (lower number first)', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('late', {
          domain: 'tool',
          priority: 100,
          execute: () =>
            Effect.succeed({
              hookName: 'late',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass('late'),
            }),
        }),
      );
      yield* svc.register(
        makeHook('early', {
          domain: 'tool',
          priority: 1,
          execute: () =>
            Effect.succeed({
              hookName: 'early',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass('early'),
            }),
        }),
      );
      return yield* svc.executeAll(HookEvent.ToolCallAfter, {});
    });
    const results = await runWith(program);
    expect(results[0].hookName).toBe('early');
    expect(results[1].hookName).toBe('late');
  });

  it('should filter by events field', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('only-after', {
          domain: 'tool',
          events: [HookEvent.ToolCallAfter],
          execute: () =>
            Effect.succeed({
              hookName: 'only-after',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass('after'),
            }),
        }),
      );
      // TOOL_CALL_BEFORE 不应触发 only-after
      const beforeResult = yield* svc.executeAll(HookEvent.ToolCallBefore, {});
      const afterResult = yield* svc.executeAll(HookEvent.ToolCallAfter, {});
      return { beforeResult, afterResult };
    });
    const { beforeResult, afterResult } = await runWith(program);
    expect(beforeResult).toHaveLength(0);
    expect(afterResult).toHaveLength(1);
  });

  it('should only run hooks in matching domain', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('tool-hook', {
          domain: 'tool',
          execute: () =>
            Effect.succeed({
              hookName: 'tool-hook',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass(),
            }),
        }),
      );
      yield* svc.register(
        makeHook('agent-hook', {
          domain: 'agent',
          execute: () =>
            Effect.succeed({
              hookName: 'agent-hook',
              event: HookEvent.AgentStart,
              domain: 'agent',
              action: HookAction.pass(),
            }),
        }),
      );
      const toolResult = yield* svc.executeAll(HookEvent.ToolCallAfter, {});
      const agentResult = yield* svc.executeAll(HookEvent.AgentStart, {});
      return { toolResult, agentResult };
    });
    const { toolResult, agentResult } = await runWith(program);
    expect(toolResult).toHaveLength(1);
    expect(toolResult[0].hookName).toBe('tool-hook');
    expect(agentResult).toHaveLength(1);
    expect(agentResult[0].hookName).toBe('agent-hook');
  });

  it('should catch hook Effect.fail and convert to pass', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('failing', {
          domain: 'tool',
          execute: () => Effect.fail(HookError.execution('failing', 'boom')),
        }),
      );
      // 第二个 hook 也应执行（fail 不短路）
      yield* svc.register(
        makeHook('after-fail', {
          domain: 'tool',
          priority: 100,
          execute: () =>
            Effect.succeed({
              hookName: 'after-fail',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass('after'),
            }),
        }),
      );
      // failing 优先级 50（默认）→ 先执行
      return yield* svc.executeAll(HookEvent.ToolCallAfter, {});
    });
    const results = await runWith(program);
    expect(results).toHaveLength(2);
    expect(results[0].action.kind).toBe('pass'); // fail 被捕获转 pass
    expect(results[1].hookName).toBe('after-fail');
  });

  it('should timeout long-running hook and convert to pass', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('slow', {
          domain: 'tool',
          timeoutMs: 50, // 50ms 超时
          execute: () =>
            (
              Effect.delay(Effect.succeed('ok'), 500) as unknown as Effect.Effect<
                string,
                never,
                never
              >
            ).pipe(
              Effect.map(() => ({
                hookName: 'slow',
                event: HookEvent.ToolCallAfter,
                domain: 'tool' as const,
                action: HookAction.pass('done'),
              })),
            ),
        }),
      );
      return yield* svc.execute(HookEvent.ToolCallAfter, {});
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
    if (result.action.kind === 'pass') {
      expect(result.action.output).toContain('timeout');
    }
  });

  it('should build HookInput from raw input dict (snake_case)', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      let capturedInput: { toolName?: string; path?: string; result?: string } | null = null;
      yield* svc.register(
        makeHook('capturer', {
          domain: 'tool',
          execute: (input) =>
            Effect.sync(() => {
              capturedInput = {
                toolName: input.toolName,
                path: input.path,
                result: input.result,
              };
              return {
                hookName: 'capturer',
                event: input.event,
                domain: input.domain,
                action: HookAction.pass(),
              };
            }),
        }),
      );
      yield* svc.execute(HookEvent.ToolCallAfter, {
        tool_name: 'write_file',
        path: join(tmpdir(), 'x.py'),
        result: 'wrote',
      });
      return capturedInput;
    });
    const captured = await runWith(program);
    expect(captured as any).toEqual({
      toolName: 'write_file',
      path: join(tmpdir(), 'x.py'),
      result: 'wrote',
    });
  });

  it('should handle non-object input gracefully', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      return yield* svc.execute(HookEvent.TurnEnd, null);
    });
    const result = await runWith(program);
    expect(result.action.kind).toBe('pass');
  });
});

// ============================================================================
// builtin/lint
// ============================================================================

