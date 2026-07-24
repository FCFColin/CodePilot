import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { ActiveTrackerService, SubAgentService } from '../../subagent/service';
import {
  SubAgentError,
  type RunInfo,
  type SubAgentResult,
  type SubAgentTask,
} from '../../subagent/types';
import { executeSubagentTool, makeSubagentToolV2 } from '../subagent';
import { Tool, ToolContext } from '../../tool-framework';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const makeMockTracker = (
  overrides: {
    begin?: (name: string) => Effect.Effect<Effect.Effect<void>>;
    active?: Effect.Effect<ReadonlyArray<RunInfo>>;
    activeCount?: Effect.Effect<number>;
    activeNames?: Effect.Effect<ReadonlyArray<string>>;
  } = {},
): typeof ActiveTrackerService.Service => ({
  begin: overrides.begin ?? (() => Effect.succeed(Effect.succeed(undefined))),
  active: overrides.active ?? Effect.succeed([]),
  activeCount: overrides.activeCount ?? Effect.succeed(0),
  activeNames: overrides.activeNames ?? Effect.succeed([]),
});

const makeMockSubagent = (
  overrides: {
    spawn?: (
      task: SubAgentTask,
    ) => Effect.Effect<SubAgentResult, SubAgentError, ActiveTrackerService>;
    spawnParallel?: (
      tasks: ReadonlyArray<SubAgentTask>,
    ) => Effect.Effect<ReadonlyArray<SubAgentResult>, SubAgentError, ActiveTrackerService>;
  } = {},
): typeof SubAgentService.Service => ({
  spawn:
    overrides.spawn ??
    (() =>
      Effect.succeed({
        task: 'mock',
        success: true,
        output: 'subagent result output',
      })),
  spawnParallel:
    overrides.spawnParallel ??
    (() => Effect.succeed([{ task: 'mock', success: true, output: 'result 1' }])),
});

const run = (
  deps: { subagent: typeof SubAgentService.Service; tracker: typeof ActiveTrackerService.Service },
  input: unknown,
) => Effect.runPromise(Effect.either(executeSubagentTool(deps, input, ctx)));

describe('makeSubagentTool — definition', () => {
  it('should produce a valid ToolV2', () => {
    const tool = makeSubagentToolV2({
      subagent: makeMockSubagent(),
      tracker: makeMockTracker(),
    });
    expect(tool.name).toBe('subagent');
    const info = Tool.info(tool);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it('should mention parallel tasks in description', () => {
    const { description } = Tool.info(
      makeSubagentToolV2({
        subagent: makeMockSubagent(),
        tracker: makeMockTracker(),
      }),
    );
    expect(description).toMatch(/parallel/i);
    expect(description).toMatch(/subagent/i);
  });
});

describe('makeSubagentTool.execute — input validation', () => {
  it('should fail when task is missing', async () => {
    const either = await run({ subagent: makeMockSubagent(), tracker: makeMockTracker() }, {});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/task/i);
    }
  });

  it('should fail when task is empty', async () => {
    const either = await run(
      { subagent: makeMockSubagent(), tracker: makeMockTracker() },
      { task: '  ' },
    );
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when maxToolCalls is out of range', async () => {
    const either = await run(
      { subagent: makeMockSubagent(), tracker: makeMockTracker() },
      { task: 'test', maxToolCalls: 200 },
    );
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('makeSubagentTool.execute — single task', () => {
  it('should spawn a single subagent and return its output', async () => {
    const mockSubagent = makeMockSubagent({
      spawn: () =>
        Effect.succeed({
          task: 'test task',
          success: true,
          output: 'completed output',
        }),
    });
    const either = await run(
      { subagent: mockSubagent, tracker: makeMockTracker() },
      { task: 'test task' },
    );
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/Subagent task completed/);
      expect(either.right.output).toContain('completed output');
      expect(either.right.metadata?.taskCount).toBe(1);
      expect(either.right.metadata?.success).toBe(true);
    }
  });

  it('should handle subagent failure (success=false)', async () => {
    const mockSubagent = makeMockSubagent({
      spawn: () =>
        Effect.succeed({
          task: 'test',
          success: false,
          output: '',
          error: 'tool failed',
        }),
    });
    const either = await run(
      { subagent: mockSubagent, tracker: makeMockTracker() },
      { task: 'test' },
    );
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.output).toMatch(/failed/);
      expect(either.right.metadata?.success).toBe(false);
    }
  });

  it('should map SubAgentError to ToolExecutionError', async () => {
    const mockSubagent = makeMockSubagent({
      spawn: () => Effect.fail(new SubAgentError({ message: 'config error' })),
    });
    const either = await run(
      { subagent: mockSubagent, tracker: makeMockTracker() },
      { task: 'test' },
    );
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/Subagent failed/);
    }
  });
});

describe('makeSubagentTool.execute — parallel tasks', () => {
  it('should spawn parallel subagents and combine results', async () => {
    const mockSubagent = makeMockSubagent({
      spawnParallel: () =>
        Effect.succeed([
          { task: 'task one', success: true, output: 'result one' },
          { task: 'task two', success: true, output: 'result two' },
          { task: 'task three', success: false, output: '', error: 'err' },
        ]),
    });
    const either = await run(
      { subagent: mockSubagent, tracker: makeMockTracker() },
      {
        task: 'main task',
        parallelTasks: ['task one', 'task two', 'task three'],
      },
    );
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/Parallel subagents completed/);
      expect(either.right.output).toMatch(/2\/3 succeeded/);
      expect(either.right.output).toContain('result one');
      expect(either.right.output).toContain('result two');
      expect(either.right.metadata?.taskCount).toBe(3);
      expect(either.right.metadata?.successCount).toBe(2);
      expect(either.right.isError).toBe(false);
    }
  });

  it('should mark isError=true when all parallel subagents fail', async () => {
    const mockSubagent = makeMockSubagent({
      spawnParallel: () =>
        Effect.succeed([
          { task: 'a', success: false, output: '', error: 'x' },
          { task: 'b', success: false, output: '', error: 'y' },
        ]),
    });
    const either = await run(
      { subagent: mockSubagent, tracker: makeMockTracker() },
      { task: 'main', parallelTasks: ['a', 'b'] },
    );
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.metadata?.successCount).toBe(0);
    }
  });

  it('should filter empty parallel tasks', async () => {
    let receivedTaskCount = 0;
    const mockSubagent = makeMockSubagent({
      spawnParallel: (tasks: ReadonlyArray<unknown>) => {
        receivedTaskCount = tasks.length;
        return Effect.succeed([
          { task: 'main', success: true, output: 'r1' },
          { task: 'real', success: true, output: 'r2' },
        ]);
      },
    });
    await run(
      { subagent: mockSubagent, tracker: makeMockTracker() },
      { task: 'main', parallelTasks: ['', '  ', 'real'] },
    );
    // Should have received 2 tasks: the base "main" + "real"
    expect(receivedTaskCount).toBe(2);
  });
});
