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

