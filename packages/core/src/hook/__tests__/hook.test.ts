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

describe('hook/types', () => {
  describe('HookEvent', () => {
    it('should have 14 events', () => {
      expect(ALL_HOOK_EVENTS.length).toBe(14);
    });

    it('should have unique event values', () => {
      const values = ALL_HOOK_EVENTS.map((e) => e as string);
      expect(new Set(values).size).toBe(14);
    });

    it('should preserve Python string values', () => {
      expect(HookEvent.ToolCallBefore as string).toBe('tool_call_before');
      expect(HookEvent.ToolCallAfter as string).toBe('tool_call_after');
      expect(HookEvent.AgentAbort as string).toBe('agent_abort');
      expect(HookEvent.UserPromptSubmit as string).toBe('user_prompt_submit');
    });
  });

  describe('HookDomain', () => {
    it('should have 8 domains', () => {
      expect(ALL_HOOK_DOMAINS.length).toBe(8);
    });

    it('should map 14 events to 8 domains via domainOf', () => {
      // tool 域 2 个
      expect(domainOf(HookEvent.ToolCallBefore)).toBe('tool');
      expect(domainOf(HookEvent.ToolCallAfter)).toBe('tool');
      // session 域 3 个
      expect(domainOf(HookEvent.SessionStart)).toBe('session');
      expect(domainOf(HookEvent.SessionEnd)).toBe('session');
      expect(domainOf(HookEvent.SessionShutdown)).toBe('session');
      // compact 域 2 个
      expect(domainOf(HookEvent.PreCompact)).toBe('compact');
      expect(domainOf(HookEvent.PostCompact)).toBe('compact');
      // turn 域 1 个
      expect(domainOf(HookEvent.TurnEnd)).toBe('turn');
      // prompt 域 1 个
      expect(domainOf(HookEvent.UserPromptSubmit)).toBe('prompt');
      // agent 域 4 个
      expect(domainOf(HookEvent.AgentStart)).toBe('agent');
      expect(domainOf(HookEvent.AgentEnd)).toBe('agent');
      expect(domainOf(HookEvent.AgentError)).toBe('agent');
      expect(domainOf(HookEvent.AgentAbort)).toBe('agent');
      // error 域 1 个
      expect(domainOf(HookEvent.Error)).toBe('error');
    });

    it('should cover all 14 events in domain mapping', () => {
      for (const e of ALL_HOOK_EVENTS) {
        const d = domainOf(e);
        expect(ALL_HOOK_DOMAINS).toContain(d);
      }
    });
  });

  describe('validateHookName', () => {
    it('should accept valid names', () => {
      expect(validateHookName('auto_lint')).toBe(true);
      expect(validateHookName('auto-lint')).toBe(true);
      expect(validateHookName('AutoLint')).toBe(true);
      expect(validateHookName('a')).toBe(true);
      expect(validateHookName('Hook_With_64_Chars_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')).toBe(
        true,
      );
    });

    it('should reject invalid names', () => {
      expect(validateHookName('1invalid')).toBe(false);
      expect(validateHookName('')).toBe(false);
      expect(validateHookName('has space')).toBe(false);
      expect(validateHookName('has.dot')).toBe(false);
    });
  });

  describe('isShortCircuit', () => {
    it('should return true for cancel/retry/modify_input/review_required', () => {
      expect(isShortCircuit(HookAction.cancel())).toBe(true);
      expect(isShortCircuit(HookAction.retry('msg'))).toBe(true);
      expect(isShortCircuit(HookAction.modifyInput({}))).toBe(true);
      expect(isShortCircuit(HookAction.reviewRequired('reason'))).toBe(true);
    });

    it('should return false for pass/modify_context', () => {
      expect(isShortCircuit(HookAction.pass())).toBe(false);
      expect(isShortCircuit(HookAction.modifyContext({}))).toBe(false);
    });
  });

  describe('HookAction factories', () => {
    it('should produce correct kind tags', () => {
      expect(HookAction.pass().kind).toBe('pass');
      expect(HookAction.cancel('r').kind).toBe('cancel');
      expect(HookAction.modifyInput({ a: 1 }).kind).toBe('modify_input');
      expect(HookAction.modifyContext({ a: 1 }).kind).toBe('modify_context');
      expect(HookAction.retry('m').kind).toBe('retry');
      expect(HookAction.reviewRequired('r').kind).toBe('review_required');
    });

    it('should carry payload', () => {
      const a = HookAction.modifyInput({ x: 1 });
      expect(a.kind).toBe('modify_input');
      if (a.kind === 'modify_input') {
        expect(a.input).toEqual({ x: 1 });
      }
      const r = HookAction.retry('msg', 'out');
      if (r.kind === 'retry') {
        expect(r.message).toBe('msg');
        expect(r.output).toBe('out');
      }
    });
  });

  describe('HookError', () => {
    it('should construct tagged errors via static factories', () => {
      const exec = HookError.execution('h', 'boom');
      const nf = HookError.notFound('h');
      const reg = HookError.registration('h', 'bad name');
      const to = HookError.timeout('h', 100);
      expect(exec._tag).toBe('HookError');
      expect(exec.hookName).toBe('h');
      expect(exec.message).toBe('boom');
      expect(nf.message).toContain('not found');
      expect(reg.message).toBe('bad name');
      expect(to.message).toContain('100ms');
    });
  });
});

// ============================================================================
// HookServiceLive — register / unregister / list
// ============================================================================

describe('HookServiceLive — registry', () => {
  it('should register and list hooks', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('my-hook', {
          domain: 'tool',
          execute: () =>
            Effect.succeed({
              hookName: 'my-hook',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass(),
            }),
        }),
      );
      return yield* svc.list();
    });
    const list = await runWith(program);
    expect(list).toEqual(['my-hook']);
  });

  it('should reject invalid hook names', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      return yield* Effect.either(svc.register(makeHook('1bad', { domain: 'tool' })));
    });
    const either = await runWith(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('HookError');
    }
  });

  it('should re-register replace existing', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(
        makeHook('dup', {
          domain: 'tool',
          priority: 50,
          execute: () =>
            Effect.succeed({
              hookName: 'dup',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass('v1'),
            }),
        }),
      );
      yield* svc.register(
        makeHook('dup', {
          domain: 'tool',
          priority: 100,
          execute: () =>
            Effect.succeed({
              hookName: 'dup',
              event: HookEvent.ToolCallAfter,
              domain: 'tool',
              action: HookAction.pass('v2'),
            }),
        }),
      );
      return yield* svc.list();
    });
    const list = await runWith(program);
    expect(list).toEqual(['dup']);
  });

  it('should unregister hooks', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      yield* svc.register(makeHook('temp', { domain: 'tool' }));
      const removed = yield* svc.unregister('temp');
      const list = yield* svc.list();
      return { removed, list };
    });
    const { removed, list } = await runWith(program);
    expect(removed).toBe(true);
    expect(list).toHaveLength(0);
  });

  it('should return false when unregistering non-existent hook', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      return yield* svc.unregister('ghost');
    });
    const removed = await runWith(program);
    expect(removed).toBe(false);
  });
});

// ============================================================================
// HookServiceLive — execute / executeAll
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

describe('builtin/lint', () => {
  it('should be a HookDef with name auto_lint', () => {
    expect(lintHook.name).toBe('auto_lint');
    expect(lintHook.domain).toBe('tool');
    expect(lintHook.events).toEqual([HookEvent.ToolCallAfter]);
  });

  it('should return pass for non-tool-call-after event', async () => {
    const input = {
      event: HookEvent.ToolCallBefore,
      domain: 'tool' as const,
      toolName: 'write_file',
      path: join(tmpdir(), 'x.py'),
      context: {},
    };
    const result = await Effect.runPromise(lintHook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should return pass for non-matching tool name', async () => {
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'bash',
      path: join(tmpdir(), 'x.py'),
      context: {},
    };
    const result = await Effect.runPromise(lintHook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should return pass for missing path', async () => {
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      context: {},
    };
    const result = await Effect.runPromise(lintHook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should return pass for non-existent file', async () => {
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      path: join(tmpdir(), 'non-existent-file-12345.py'),
      context: {},
    };
    const result = await Effect.runPromise(lintHook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should return pass for unsupported file extension', async () => {
    const path = join(tmpdir(), 'test-lint-unsupported.txt');
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      path,
      context: {},
    };
    const { writeFile, rm } = await import('node:fs/promises');
    await writeFile(path, 'hello');
    try {
      const result = await Effect.runPromise(lintHook.execute(input));
      expect(result.action.kind).toBe('pass');
    } finally {
      await rm(path, { force: true });
    }
  });

  it('should skip when result starts with Error', async () => {
    const path = join(tmpdir(), 'test-lint-error.ts');
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      path,
      result: 'Error: permission denied',
      context: {},
    };
    const { writeFile, rm } = await import('node:fs/promises');
    await writeFile(path, '// test');
    try {
      const result = await Effect.runPromise(lintHook.execute(input));
      expect(result.action.kind).toBe('pass');
    } finally {
      await rm(path, { force: true });
    }
  });
});

// ============================================================================
// builtin/git-commit
// ============================================================================

describe('builtin/git-commit', () => {
  // 简易 mock GitService（仅实现 autoCommit，返回固定 hash）
  const makeMockGit = (autoCommitResult: string | null): any => {
    return {
      autoCommit: () => Effect.succeed(autoCommitResult),
    } as any;
  };

  it('should produce a HookDef with name auto_git_commit', () => {
    const hook = gitCommitHook(makeMockGit('abc123'));
    expect(hook.name).toBe('auto_git_commit');
    expect(hook.domain).toBe('tool');
    expect(hook.events).toEqual([HookEvent.ToolCallAfter]);
  });

  it('should return pass for non-tool-call-after event', async () => {
    const hook = gitCommitHook(makeMockGit('abc'));
    const input = {
      event: HookEvent.ToolCallBefore,
      domain: 'tool' as const,
      toolName: 'write_file',
      path: join(tmpdir(), 'x.ts'),
      context: {},
    };
    const result = await Effect.runPromise(hook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should return pass for non-matching tool name', async () => {
    const hook = gitCommitHook(makeMockGit('abc'));
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'bash',
      path: join(tmpdir(), 'x.ts'),
      context: {},
    };
    const result = await Effect.runPromise(hook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should return pass for missing path', async () => {
    const hook = gitCommitHook(makeMockGit('abc'));
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      context: {},
    };
    const result = await Effect.runPromise(hook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should skip when result starts with Error', async () => {
    const hook = gitCommitHook(makeMockGit('abc'));
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      path: join(tmpdir(), 'x.ts'),
      result: 'Error: disk full',
      context: {},
    };
    const result = await Effect.runPromise(hook.execute(input));
    expect(result.action.kind).toBe('pass');
  });

  it('should call git.autoCommit and return pass with hash as output', async () => {
    const hook = gitCommitHook(makeMockGit('abc1234'));
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      path: join(tmpdir(), 'x.ts'),
      result: 'ok',
      context: {},
    };
    const result = await Effect.runPromise(hook.execute(input));
    expect(result.action.kind).toBe('pass');
    if (result.action.kind === 'pass') {
      expect(result.action.output).toBe('abc1234');
    }
  });

  it('should return pass without output when autoCommit returns null (no changes)', async () => {
    const hook = gitCommitHook(makeMockGit(null));
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      path: join(tmpdir(), 'x.ts'),
      result: 'ok',
      context: {},
    };
    const result = await Effect.runPromise(hook.execute(input));
    expect(result.action.kind).toBe('pass');
    if (result.action.kind === 'pass') {
      expect(result.action.output).toBeUndefined();
    }
  });

  it('should convert git failure to pass (no exception propagation)', async () => {
    const failingGit = {
      autoCommit: () => Effect.fail({ _tag: 'GitError', message: 'not a repo' }),
    } as any;
    const hook = gitCommitHook(failingGit);
    const input = {
      event: HookEvent.ToolCallAfter,
      domain: 'tool' as const,
      toolName: 'write_file',
      path: join(tmpdir(), 'x.ts'),
      result: 'ok',
      context: {},
    };
    const result = await Effect.runPromise(hook.execute(input));
    expect(result.action.kind).toBe('pass');
  });
});

// ============================================================================
// Layer 集成: HookServiceLive 与 HookService Tag 联动
// ============================================================================

describe('HookServiceLive integration', () => {
  it('should provide HookService via Layer', async () => {
    const TestLayer = Layer.effect(
      HookService,
      Effect.gen(function* () {
        const svc = yield* HookService;
        yield* svc.register(
          makeHook('integration-hook', {
            domain: 'session',
            execute: () =>
              Effect.succeed({
                hookName: 'integration-hook',
                event: HookEvent.SessionStart,
                domain: 'session',
                action: HookAction.pass('integration'),
              }),
          }),
        );
        return svc;
      }),
    ).pipe(Layer.provideMerge(HookServiceLive));

    const program = Effect.gen(function* () {
      const svc = yield* HookService;
      const list = yield* svc.list();
      const result = yield* svc.execute(HookEvent.SessionStart, {});
      return { list, result };
    }).pipe(Effect.provide(TestLayer));

    const { list, result } = await Effect.runPromise(program);
    expect(list).toEqual(['integration-hook']);
    expect(result.action.kind).toBe('pass');
    if (result.action.kind === 'pass') {
      expect(result.action.output).toBe('integration');
    }
  });
});
