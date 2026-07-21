import { describe, it, expect } from 'bun:test';
import { Effect, Either } from 'effect';
import { ToolRegistryLive } from '../registry';
import { ToolRegistryService } from '../service';
import { ToolContext, ToolDefinition, ToolError, textResult } from '../types';

const makeTool = (name: string): ToolDefinition => ({
  name,
  description: `test tool ${name}`,
  execute: () => Effect.succeed(textResult(`output from ${name}`)),
});

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const runWithRegistry = <A, E>(program: Effect.Effect<A, E, ToolRegistryService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, ToolRegistryLive));

describe('ToolRegistryLive', () => {
  it('should register and list a tool', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('my-tool'));
      return yield* registry.list();
    });
    const list = await runWithRegistry(program);
    expect(list).toEqual(['my-tool']);
  });

  it('should get a registered tool', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('getter'));
      return yield* registry.get('getter');
    });
    const tool = await runWithRegistry(program);
    expect(tool.name).toBe('getter');
  });

  it('should execute a registered tool', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('exec'));
      return yield* registry.execute('exec', {}, ctx);
    });
    const result = await runWithRegistry(program);
    expect(result.output).toBe('output from exec');
    expect(result.isError).toBeFalsy();
  });

  it('should fail to get an unregistered tool', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      return yield* Effect.either(registry.get('nope'));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolNotFoundError');
    }
  });

  it('should fail to execute an unregistered tool', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      return yield* Effect.either(registry.execute('nope', {}, ctx));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolNotFoundError');
    }
  });

  it('should reject invalid tool names', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      return yield* Effect.either(registry.register(makeTool('1invalid')));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolRegistrationError');
    }
  });

  it('should unregister a tool', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('temp'));
      yield* registry.unregister('temp');
      return yield* registry.list();
    });
    const list = await runWithRegistry(program);
    expect(list).toEqual([]);
  });

  it('should replace existing registration on re-register', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register({
        name: 'dup',
        description: 'v1',
        execute: () => Effect.succeed(textResult('v1')),
      });
      yield* registry.register({
        name: 'dup',
        description: 'v2',
        execute: () => Effect.succeed(textResult('v2')),
      });
      const list = yield* registry.list();
      const result = yield* registry.execute('dup', {}, ctx);
      return { list, result };
    });
    const { list, result } = await runWithRegistry(program);
    expect(list).toEqual(['dup']);
    expect(result.output).toBe('v2');
  });

  it('should wrap tool execution errors', async () => {
    const failingTool: ToolDefinition = {
      name: 'failer',
      description: 'always fails',
      execute: () => Effect.fail(ToolError.execution('failer', 'boom')),
    };
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(failingTool);
      return yield* Effect.either(registry.execute('failer', {}, ctx));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toContain('boom');
    }
  });
});
