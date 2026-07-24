import { describe, it, expect, beforeEach } from 'bun:test';
import { Effect } from 'effect';
import { executeEnter, executeExit, resetPlanMode, getPlanModeState, EnterPlanModeTool, ExitPlanModeTool } from '../plan-mode';
import { ToolContext } from '../../tool-framework';

const mkCtx = (sessionID: string): ToolContext => ({
  sessionID,
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
});

const runEnter = (input: unknown, sessionID: string) =>
  Effect.runPromise(executeEnter(input, mkCtx(sessionID)));

const runExit = (input: unknown, sessionID: string) =>
  Effect.runPromise(executeExit(input, mkCtx(sessionID)));

const getState = (sessionID: string) => Effect.runPromise(getPlanModeState(sessionID));

beforeEach(async () => {
  await Effect.runPromise(resetPlanMode());
});

describe('plan-mode tool definitions', () => {
  it('should expose enter/exit tools with valid metadata', () => {
    expect(EnterPlanModeTool.name).toBe('enter_plan_mode');
    expect(ExitPlanModeTool.name).toBe('exit_plan_mode');
    expect(typeof EnterPlanModeTool.description).toBe('string');
    expect(EnterPlanModeTool.maxResultSizeChars).toBe(2000);
    expect(ExitPlanModeTool.maxResultSizeChars).toBe(5000);
    expect(typeof EnterPlanModeTool.execute).toBe('function');
    expect(typeof ExitPlanModeTool.execute).toBe('function');
  });
});

describe('executeEnter', () => {
  it('should activate plan mode and reflect goal', async () => {
    const r = await runEnter({ goal: 'design v2' }, 's1');
    expect(r.output).toContain('Entered plan mode');
    expect(r.output).toContain('design v2');
    const s = await getState('s1');
    expect(s.active).toBe(true);
    expect(s.goal).toBe('design v2');
  });

  it('should reject duplicate enter with "Already in plan mode"', async () => {
    await runEnter({}, 's1');
    const r = await runEnter({ goal: 'second' }, 's1');
    expect(r.output).toContain('Already in plan mode');
    const s = await getState('s1');
    expect(s.active).toBe(true);
    expect(s.goal).toBeUndefined();
  });
});

describe('executeExit', () => {
  it('should deactivate plan mode and store summary', async () => {
    await runEnter({ goal: 'g' }, 's1');
    const r = await runExit({ summary: 'did X' }, 's1');
    expect(r.output).toContain('Exited plan mode');
    expect(r.output).toContain('did X');
    const s = await getState('s1');
    expect(s.active).toBe(false);
    expect(s.summary).toBe('did X');
  });

  it('should report "Not in plan mode" when exiting without enter', async () => {
    const r = await runExit({}, 's1');
    expect(r.output).toContain('Not in plan mode');
    const s = await getState('s1');
    expect(s.active).toBe(false);
  });
});

describe('sessionID isolation', () => {
  it('should isolate state across sessions: A enters, B stays inactive', async () => {
    await runEnter({ goal: 'A-goal' }, 'sessionA');
    const sa = await getState('sessionA');
    const sb = await getState('sessionB');
    expect(sa.active).toBe(true);
    expect(sa.goal).toBe('A-goal');
    expect(sb.active).toBe(false);
  });

  it('should allow both sessions to enter plan mode independently', async () => {
    await runEnter({ goal: 'A' }, 'sessionA');
    await runEnter({ goal: 'B' }, 'sessionB');
    const sa = await getState('sessionA');
    const sb = await getState('sessionB');
    expect(sa.active).toBe(true);
    expect(sa.goal).toBe('A');
    expect(sb.active).toBe(true);
    expect(sb.goal).toBe('B');
  });

  it('should allow exit in one session without affecting the other', async () => {
    await runEnter({}, 'sessionA');
    await runEnter({}, 'sessionB');
    await runExit({}, 'sessionA');
    const sa = await getState('sessionA');
    const sb = await getState('sessionB');
    expect(sa.active).toBe(false);
    expect(sb.active).toBe(true);
  });
});

describe('resetPlanMode', () => {
  it('should clear only the specified session when sid is provided', async () => {
    await runEnter({ goal: 'A' }, 'sessionA');
    await runEnter({ goal: 'B' }, 'sessionB');
    await Effect.runPromise(resetPlanMode('sessionA'));
    const sa = await getState('sessionA');
    const sb = await getState('sessionB');
    expect(sa.active).toBe(false);
    expect(sb.active).toBe(true);
    expect(sb.goal).toBe('B');
  });

  it('should clear all sessions when sid is omitted', async () => {
    await runEnter({ goal: 'A' }, 'sessionA');
    await runEnter({ goal: 'B' }, 'sessionB');
    await Effect.runPromise(resetPlanMode());
    const sa = await getState('sessionA');
    const sb = await getState('sessionB');
    expect(sa.active).toBe(false);
    expect(sb.active).toBe(false);
  });
});
