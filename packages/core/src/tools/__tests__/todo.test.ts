import { describe, it, expect, beforeEach } from 'bun:test';
import { Effect } from 'effect';
import { TodoToolV2, clearAllTodos, execute } from '../todo';
import { Tool, ToolContext } from '../../tool-framework';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const run = (input: unknown) => Effect.runPromise(Effect.either(execute(input, ctx)));

const runOk = (input: unknown) => Effect.runPromise(execute(input, ctx));

beforeEach(async () => {
  await Effect.runPromise(clearAllTodos());
});

describe('TodoTool definition', () => {
  it('should be a valid ToolV2', () => {
    expect(TodoToolV2.name).toBe('todo');
    const info = Tool.info(TodoToolV2);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it('should mention all supported actions in description', () => {
    const { description } = Tool.info(TodoToolV2);
    expect(description).toMatch(/add/);
    expect(description).toMatch(/list/);
    expect(description).toMatch(/update/);
    expect(description).toMatch(/remove/);
    expect(description).toMatch(/clear/);
  });
});

describe('TodoTool.execute — input validation', () => {
  it('should fail when action is missing', async () => {
    const either = await run({});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when action is invalid', async () => {
    const either = await run({ action: 'search' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('TodoTool.execute — add action', () => {
  it('should add a todo with default medium priority', async () => {
    const result = await runOk({ action: 'add', content: 'First task' });
    expect(result.output).toMatch(/Todo added:/);
    expect(result.output).toContain('First task');
    expect(result.output).toMatch(/MEDIUM/);
    expect(result.metadata?.action).toBe('add');
    expect(typeof result.metadata?.id).toBe('string');
  });

  it('should fail when content is missing', async () => {
    const either = await run({ action: 'add' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/content/);
    }
  });

  it('should accept custom priority', async () => {
    const result = await runOk({ action: 'add', content: 'Urgent', priority: 'high' });
    expect(result.output).toMatch(/HIGH/);
  });
});

describe('TodoTool.execute — list action', () => {
  it('should show empty list initially', async () => {
    const result = await runOk({ action: 'list' });
    expect(result.output).toMatch(/empty/i);
    expect(result.metadata?.count).toBe(0);
  });

  it('should list added todos', async () => {
    await runOk({ action: 'add', content: 'Task A' });
    await runOk({ action: 'add', content: 'Task B', priority: 'high' });
    const result = await runOk({ action: 'list' });
    expect(result.output).toContain('Task A');
    expect(result.output).toContain('Task B');
    expect(result.metadata?.count).toBe(2);
  });
});

describe('TodoTool.execute — update action', () => {
  it('should update status to completed', async () => {
    const addResult = await runOk({ action: 'add', content: 'To complete' });
    const id = addResult.metadata?.id as string;
    const result = await runOk({ action: 'update', id, status: 'completed' });
    expect(result.output).toMatch(/updated/);
    expect(result.output).toMatch(/\[✓\]/);
  });

  it('should fail when id is missing', async () => {
    const either = await run({ action: 'update', status: 'completed' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when status is missing', async () => {
    const either = await run({ action: 'update', id: 'todo-1' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when todo not found', async () => {
    const either = await run({ action: 'update', id: 'nonexistent', status: 'completed' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/not found/i);
    }
  });
});

describe('TodoTool.execute — remove action', () => {
  it('should remove a todo by id', async () => {
    const addResult = await runOk({ action: 'add', content: 'To remove' });
    const id = addResult.metadata?.id as string;
    const result = await runOk({ action: 'remove', id });
    expect(result.output).toMatch(/removed/i);
    expect(result.metadata?.id).toBe(id);
  });

  it('should fail when id is missing', async () => {
    const either = await run({ action: 'remove' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('TodoTool.execute — clear action', () => {
  it('should clear all todos', async () => {
    await runOk({ action: 'add', content: 'A' });
    await runOk({ action: 'add', content: 'B' });
    const result = await runOk({ action: 'clear' });
    expect(result.output).toMatch(/Cleared 2 todo/);
    const list = await runOk({ action: 'list' });
    expect(list.metadata?.count).toBe(0);
  });
});
