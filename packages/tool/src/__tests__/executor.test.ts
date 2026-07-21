import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Context } from 'effect';
import { ToolRegistryLive } from '../registry';
import { ToolRegistryService } from '../service';
import { ToolExecutorService, ToolExecutorServiceLive } from '../executor';
import { ToolContext, ToolDefinition, ToolError, textResult } from '../types';
import { SecurityService } from '@codepilot/security';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const makeTool = (name: string, output?: string): ToolDefinition => ({
  name,
  description: `test tool ${name}`,
  execute: () => Effect.succeed(textResult(output ?? `output from ${name}`)),
});

const failingTool: ToolDefinition = {
  name: 'failer',
  description: 'always fails',
  execute: () => Effect.fail(ToolError.execution('failer', 'boom')),
};

// ============================================================================
// SecurityService test layers
// ============================================================================

/** A SecurityService that always allows. */
const SecurityAlwaysAllow = Layer.succeed(
  SecurityService,
  SecurityService.of({
    validatePath: () => Effect.succeed({ isSafe: true, reason: '' }),
    validateCommand: () => Effect.succeed({ isSafe: true, reason: '' }),
    checkPermission: () => Effect.succeed('allow' as never),
    assertPermission: () => Effect.succeed(true),
    sanitizeErrorResponse: (e) => Effect.succeed(typeof e === 'string' ? e : e.message),
    sanitizeToolResult: (r) => Effect.succeed(r),
    resolveAndPin: () => Effect.succeed([]),
    validateUrlAgainstSsrf: () => Effect.void,
    getEffectiveRules: () => Effect.succeed({} as never),
    addSessionRules: () => Effect.void,
  }),
);

/** A SecurityService that always denies. */
const SecurityAlwaysDeny = Layer.succeed(
  SecurityService,
  SecurityService.of({
    validatePath: () => Effect.succeed({ isSafe: false, reason: 'denied' }),
    validateCommand: () => Effect.succeed({ isSafe: false, reason: 'denied' }),
    checkPermission: () => Effect.succeed('deny' as never),
    assertPermission: () => Effect.succeed(false),
    sanitizeErrorResponse: (e) => Effect.succeed(typeof e === 'string' ? e : e.message),
    sanitizeToolResult: (r) => Effect.succeed(r),
    resolveAndPin: () => Effect.succeed([]),
    validateUrlAgainstSsrf: () => Effect.void,
    getEffectiveRules: () => Effect.succeed({} as never),
    addSessionRules: () => Effect.void,
  }),
);

// ============================================================================
// Helpers
// ============================================================================

const withRegistry = <A, E>(program: Effect.Effect<A, E, ToolRegistryService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, ToolRegistryLive));

const runWithExecutor = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  securityLayers: Layer.Layer<any, any, any>[] = [],
): Promise<A> => {
  // ToolExecutorServiceLive depends on ToolRegistryService at both construction
  // and call time (execute/listTools/getTool re-access ToolRegistryService).
  // Step 1: Layer.provide satisfies the construction-time dependency.
  // Step 2: Layer.mergeAll(ToolRegistryLive, ...) keeps ToolRegistryService
  //         available in the environment so execute() can access it at call time.
  // Step 3: ToolExecutorServiceLive.execute 内部强依赖 SecurityService（yield* SecurityService），
  //         若未显式传 securityLayers，默认注入 SecurityAlwaysAllow（不改变测试断言）。
  const executorWithDeps = Layer.provide(ToolExecutorServiceLive, ToolRegistryLive);
  const allLayers =
    securityLayers.length > 0
      ? Layer.mergeAll(executorWithDeps, ToolRegistryLive, ...securityLayers)
      : Layer.mergeAll(executorWithDeps, ToolRegistryLive, SecurityAlwaysAllow);
  return Effect.runPromise(
    Effect.provide(program, allLayers) as unknown as Effect.Effect<A, E, never>,
  );
};

// ============================================================================
// Tests
// ============================================================================

describe('ToolExecutorServiceLive', () => {
  it('should execute a registered tool (no security service)', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('my-tool'));
      const executor = yield* ToolExecutorService;
      return yield* executor.execute('my-tool', {}, ctx);
    });
    const result = await runWithExecutor(program);
    expect(result.output).toBe('output from my-tool');
    expect(result.isError).toBeFalsy();
  });

  it('should execute a registered tool (security allows)', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('allowed-tool'));
      const executor = yield* ToolExecutorService;
      return yield* executor.execute('allowed-tool', {}, ctx);
    });
    const result = await runWithExecutor(program, [SecurityAlwaysAllow]);
    expect(result.output).toBe('output from allowed-tool');
  });

  it('should deny execution when security denies', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('denied-tool'));
      const executor = yield* ToolExecutorService;
      return yield* executor.execute('denied-tool', {}, ctx);
    });
    // Task 1.1: execute 错误通道为 never，ToolError 在 Live 边界折叠为 isError=true 的 ToolResult
    const result = await runWithExecutor(program, [SecurityAlwaysDeny]);
    expect(result.isError).toBe(true);
    expect(result.output).toContain('denied');
  });

  it('should fail when tool is not registered', async () => {
    const program = Effect.gen(function* () {
      const executor = yield* ToolExecutorService;
      return yield* executor.execute('nonexistent', {}, ctx);
    });
    // Task 1.1: ToolNotFoundError 在 Live 边界折叠为 isError=true 的 ToolResult
    const result = await runWithExecutor(program);
    expect(result.isError).toBe(true);
    expect(result.output).toContain('Tool not found');
  });

  it('should propagate tool execution errors', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(failingTool);
      const executor = yield* ToolExecutorService;
      return yield* executor.execute('failer', {}, ctx);
    });
    // Task 1.1: ToolExecutionError 在 Live 边界折叠为 isError=true 的 ToolResult
    const result = await runWithExecutor(program);
    expect(result.isError).toBe(true);
    expect(result.output).toContain('boom');
  });

  it('should executeBatch multiple tools in order', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('first', '1'));
      yield* registry.register(makeTool('second', '2'));
      yield* registry.register(makeTool('third', '3'));
      const executor = yield* ToolExecutorService;
      return yield* executor.executeBatch([
        { name: 'first', input: {}, ctx },
        { name: 'second', input: {}, ctx },
        { name: 'third', input: {}, ctx },
      ]);
    });
    const results = await runWithExecutor(program);
    expect(results).toHaveLength(3);
    expect(results[0].output).toBe('1');
    expect(results[1].output).toBe('2');
    expect(results[2].output).toBe('3');
  });

  it('should continue executeBatch when execute returns isError=true (was ToolError)', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('ok', 'ok'));
      yield* registry.register(failingTool);
      const executor = yield* ToolExecutorService;
      return yield* executor.executeBatch([
        { name: 'ok', input: {}, ctx },
        { name: 'failer', input: {}, ctx },
        { name: 'ok', input: {}, ctx },
      ]);
    });
    // Task 1.1: execute 不再抛 ToolError，failer 折叠为 isError=true 的 ToolResult，批量继续
    const results = await runWithExecutor(program);
    expect(results).toHaveLength(3);
    expect(results[0].output).toBe('ok');
    expect(results[1].isError).toBe(true);
    expect(results[1].output).toContain('boom');
    expect(results[2].output).toBe('ok');
  });

  it('should continue executeBatch when tool returns isError=true', async () => {
    const errorTool: ToolDefinition = {
      name: 'soft-error',
      description: 'returns error result',
      execute: () =>
        Effect.succeed({
          output: 'soft failure',
          isError: true,
        }),
    };
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('before', 'before'));
      yield* registry.register(errorTool);
      yield* registry.register(makeTool('after', 'after'));
      const executor = yield* ToolExecutorService;
      return yield* executor.executeBatch([
        { name: 'before', input: {}, ctx },
        { name: 'soft-error', input: {}, ctx },
        { name: 'after', input: {}, ctx },
      ]);
    });
    const results = await runWithExecutor(program);
    expect(results).toHaveLength(3);
    expect(results[0].output).toBe('before');
    expect(results[1].isError).toBe(true);
    expect(results[2].output).toBe('after');
  });

  it('should listTools via executor', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('t1'));
      yield* registry.register(makeTool('t2'));
      const executor = yield* ToolExecutorService;
      return yield* executor.listTools();
    });
    const list = await runWithExecutor(program);
    expect(list).toContain('t1');
    expect(list).toContain('t2');
  });

  it('should getTool via executor', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('getter'));
      const executor = yield* ToolExecutorService;
      return yield* executor.getTool('getter');
    });
    const tool = await runWithExecutor(program);
    expect(tool.name).toBe('getter');
  });

  it('should fail getTool for unregistered tool', async () => {
    const program = Effect.gen(function* () {
      const executor = yield* ToolExecutorService;
      return yield* Effect.either(executor.getTool('nope'));
    });
    const either = await runWithExecutor(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolNotFoundError');
    }
  });

  it('should sanitize output when security is provided and result is not error', async () => {
    // Use a security service that modifies the output
    const SanitizingSecurity = Layer.succeed(
      SecurityService,
      SecurityService.of({
        validatePath: () => Effect.succeed({ isSafe: true, reason: '' }),
        validateCommand: () => Effect.succeed({ isSafe: true, reason: '' }),
        checkPermission: () => Effect.succeed('allow' as never),
        assertPermission: () => Effect.succeed(true),
        sanitizeErrorResponse: (e) => Effect.succeed(typeof e === 'string' ? e : e.message),
        sanitizeToolResult: (r) => Effect.succeed(`[sanitized] ${r}`),
        resolveAndPin: () => Effect.succeed([]),
        validateUrlAgainstSsrf: () => Effect.void,
        getEffectiveRules: () => Effect.succeed({} as never),
        addSessionRules: () => Effect.void,
      }),
    );
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('sanitize-me', 'secret data'));
      const executor = yield* ToolExecutorService;
      return yield* executor.execute('sanitize-me', {}, ctx);
    });
    const result = await runWithExecutor(program, [SanitizingSecurity]);
    expect(result.output).toContain('[sanitized]');
    expect(result.output).toContain('secret data');
  });

  it('should not sanitize error results', async () => {
    const errorTool: ToolDefinition = {
      name: 'err-tool',
      description: 'returns error result',
      execute: () =>
        Effect.succeed({
          output: 'error data',
          isError: true,
        }),
    };
    const SanitizingSecurity = Layer.succeed(
      SecurityService,
      SecurityService.of({
        validatePath: () => Effect.succeed({ isSafe: true, reason: '' }),
        validateCommand: () => Effect.succeed({ isSafe: true, reason: '' }),
        checkPermission: () => Effect.succeed('allow' as never),
        assertPermission: () => Effect.succeed(true),
        sanitizeErrorResponse: (e) => Effect.succeed(typeof e === 'string' ? e : e.message),
        sanitizeToolResult: (r) => Effect.succeed(`[sanitized] ${r}`),
        resolveAndPin: () => Effect.succeed([]),
        validateUrlAgainstSsrf: () => Effect.void,
        getEffectiveRules: () => Effect.succeed({} as never),
        addSessionRules: () => Effect.void,
      }),
    );
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(errorTool);
      const executor = yield* ToolExecutorService;
      return yield* executor.execute('err-tool', {}, ctx);
    });
    const result = await runWithExecutor(program, [SanitizingSecurity]);
    // Error results should NOT be sanitized
    expect(result.output).toBe('error data');
    expect(result.output).not.toContain('[sanitized]');
  });
});
