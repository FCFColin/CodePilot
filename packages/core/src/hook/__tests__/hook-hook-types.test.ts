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

