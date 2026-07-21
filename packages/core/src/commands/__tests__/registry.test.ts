import { describe, it, expect } from 'bun:test';
import { Effect, Either, Layer } from 'effect';
import { CommandService } from '../service';
import {
  CommandRegistryLive,
  CommandRegistryWithBuiltins,
  BuiltinCommandsLayer,
  builtinCommands,
} from '../registry';
import { CommandDef, CommandError, continueResult, exitResult } from '../types';
import { LLMProviderRegistry, LLMProviderRegistryFallbackLive } from '../../provider/service';
import { ConfigManager, type ConfigOverride } from '../../config/service';
import type { LLMProviderService } from '@codepilot/llm';

// ── Mock LLM Provider Service ──────────────────────────────────────

const mockProviderService: LLMProviderService = {
  id: 'test-provider',
  apiVersion: 'v1',
  toolResultRole: 'tool',
  stream: () => Effect.never as any,
  generate: () => Effect.succeed([]),
  nativeTools: () => [],
  formatToolResult: () => ({}),
  formatAssistantMessage: () => ({}),
};

const mockAnthropicService: LLMProviderService = {
  ...mockProviderService,
  id: 'anthropic',
};

// ── Test ConfigManager ─────────────────────────────────────────────

const testConfig = {
  provider: 'test-provider',
  providers: {
    'test-provider': {
      type: 'openai' as const,
      base_url: 'https://api.test.com/v1',
      model: 'test-model-v1',
      max_tokens: 4096,
      temperature: 0.7,
      top_p: 1.0,
      stream: true,
      connect_timeout: 10.0,
      request_timeout: 60.0,
    },
  },
  security: { workspace_root: '.' },
  context: {},
  ui: {},
  git: {},
  hooks: {},
  repomap: {},
  agent: 'code',
  agents: {},
  mcp_servers: {},
} as any;

const TestConfigManagerLayer = Layer.succeed(ConfigManager, {
  load: () => Effect.succeed(testConfig),
  validate: () => Effect.void,
  getCurrent: () => Effect.succeed(testConfig),
  set: (key: string, value: unknown) => Effect.void,
  update: (partial: Record<string, unknown>) => Effect.void,
  getOverrides: () => Effect.succeed([] as ReadonlyArray<ConfigOverride>),
  listKeys: () => Effect.succeed([] as ReadonlyArray<string>),
});

// ── Test LLMProviderRegistry (pre-registered mock providers) ───────

const TestProviderRegistryLayer = Layer.effect(
  LLMProviderRegistry,
  Effect.gen(function* () {
    const reg = yield* LLMProviderRegistry;
    yield* reg.register('test-provider', mockProviderService);
    yield* reg.register('anthropic', mockAnthropicService);
    yield* reg.setActive('test-provider');
    yield* reg.setModel('test-model-v1');
    return reg;
  }).pipe(Effect.provide(LLMProviderRegistryFallbackLive)),
);

const TestRegistryWithProvider = Layer.mergeAll(
  TestProviderRegistryLayer,
  CommandRegistryWithBuiltins,
  TestConfigManagerLayer,
);

const runWithProvider = <A>(
  program: Effect.Effect<A, CommandError, ConfigManager | LLMProviderRegistry | CommandService>,
): Promise<A> =>
  Effect.runPromise(
    program.pipe(Effect.provide(TestRegistryWithProvider)) as unknown as Effect.Effect<A>,
  );

// ── Helpers ────────────────────────────────────────────────────────

const makeCmd = (
  name: string,
  opts: {
    readonly description?: string;
    readonly handler?: CommandDef['handler'];
    readonly aliases?: readonly string[];
  } = {},
): CommandDef => ({
  name,
  description: opts.description ?? `test command ${name}`,
  aliases: opts.aliases,
  handler:
    opts.handler ??
    ((args: string) => Effect.succeed(continueResult(`output from ${name}: ${args}`))),
});

const runWithRegistry = <A, E>(
  program: Effect.Effect<A, E, any>,
  layer: Layer.Layer<CommandService, any, never> = CommandRegistryLive,
): Promise<A> =>
  Effect.runPromise(Effect.provide(program, layer) as unknown as Effect.Effect<A, E, never>);

// ── Tests ──────────────────────────────────────────────────────────

describe('CommandRegistryLive', () => {
  it('should register and list a command', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(makeCmd('my-cmd'));
      return yield* svc.list();
    });
    const list = await runWithRegistry(program);
    expect(list.map((c) => c.name)).toEqual(['my-cmd']);
  });

  it('should get a registered command by name', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(makeCmd('getter'));
      return yield* svc.get('getter');
    });
    const cmd = await runWithRegistry(program);
    expect(cmd.name).toBe('getter');
  });

  it('should resolve command by alias', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(makeCmd('quit', { aliases: ['exit'] }));
      return yield* svc.get('exit');
    });
    const cmd = await runWithRegistry(program);
    expect(cmd.name).toBe('quit');
  });

  it('should fail to get an unregistered command', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* Effect.either(svc.get('nope'));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('CommandNotFoundError');
    }
  });

  it('should dispatch and execute a registered command', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(
        makeCmd('greet', {
          handler: (args) => Effect.succeed(continueResult(`Hello, ${args}!`)),
        }),
      );
      return yield* svc.dispatch('greet', 'world');
    });
    const result = await runWithRegistry(program);
    expect(result.shouldExit).toBe(false);
    expect(result.message).toBe('Hello, world!');
  });

  it('should return exitResult for /quit', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(
        makeCmd('quit', {
          handler: () => Effect.succeed(exitResult('bye')),
        }),
      );
      return yield* svc.dispatch('quit');
    });
    const result = await runWithRegistry(program);
    expect(result.shouldExit).toBe(true);
    expect(result.message).toBe('bye');
  });

  it('should dispatch by alias', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(
        makeCmd('quit', {
          aliases: ['exit'],
          handler: () => Effect.succeed(exitResult()),
        }),
      );
      return yield* svc.dispatch('exit');
    });
    const result = await runWithRegistry(program);
    expect(result.shouldExit).toBe(true);
  });

  it('should fail to dispatch an unregistered command', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* Effect.either(svc.dispatch('nope'));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('CommandNotFoundError');
    }
  });

  it('should reject invalid command names', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* Effect.either(svc.register(makeCmd('1invalid')));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('CommandRegistrationError');
    }
  });

  it('should wrap handler errors as CommandExecutionError', async () => {
    const failingCmd: CommandDef = {
      name: 'failer',
      description: 'always fails',
      handler: () => Effect.fail(CommandError.argument('failer', 'bad argument')),
    };
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(failingCmd);
      return yield* Effect.either(svc.dispatch('failer'));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('CommandExecutionError');
      expect(either.left.message).toContain('bad argument');
    }
  });

  it('should unregister a command and its aliases', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register(makeCmd('temp', { aliases: ['t'] }));
      yield* svc.unregister('temp');
      const list = yield* svc.list();
      return yield* Effect.either(svc.get('t'));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
  });

  it('should replace existing registration on re-register', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      yield* svc.register({
        name: 'dup',
        description: 'v1',
        handler: () => Effect.succeed(continueResult('v1')),
      });
      yield* svc.register({
        name: 'dup',
        description: 'v2',
        handler: () => Effect.succeed(continueResult('v2')),
      });
      const list = yield* svc.list();
      const result = yield* svc.dispatch('dup');
      return { list, result };
    });
    const { list, result } = await runWithRegistry(program);
    expect(list).toHaveLength(1);
    expect(result.message).toBe('v2');
  });
});

describe('BuiltinCommandsLayer', () => {
  it('should register all builtin commands', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      const list = yield* svc.list();
      return list.map((c) => c.name).sort();
    });
    const names = await runWithRegistry(program, CommandRegistryWithBuiltins);
    for (const expected of [
      'quit',
      'help',
      'clear',
      'code',
      'ask',
      'mode',
      'model',
      'provider',
      'debug',
    ]) {
      expect(names).toContain(expected);
    }
    expect(names).toContain('mcp');
    expect(names).toContain('memory');
    expect(names).toContain('worktree');
  });

  it('should dispatch /quit and return shouldExit=true', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('quit');
    });
    const result = await runWithRegistry(program, CommandRegistryWithBuiltins);
    expect(result.shouldExit).toBe(true);
    expect(result.message).toBe('再见！');
  });

  it('should dispatch /help and return help text', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('help');
    });
    const result = await runWithRegistry(program, CommandRegistryWithBuiltins);
    expect(result.shouldExit).toBe(false);
    expect(result.message).toContain('可用命令');
  });

  it('should dispatch /exit as alias of /quit', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('exit');
    });
    const result = await runWithRegistry(program, CommandRegistryWithBuiltins);
    expect(result.shouldExit).toBe(true);
  });

  it('should dispatch /mode with unknown mode and fail with CommandArgumentError', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* Effect.either(svc.dispatch('mode', 'bogus'));
    });
    const either = await runWithRegistry(program, CommandRegistryWithBuiltins);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('CommandExecutionError');
      expect(either.left.message).toContain('未知模式');
    }
  });

  it('should dispatch /debug on and /debug off', async () => {
    const onProgram = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('debug', 'on');
    });
    const onResult = await runWithRegistry(onProgram, CommandRegistryWithBuiltins);
    expect(onResult.message).toContain('enabled');

    const offProgram = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('debug', 'off');
    });
    const offResult = await runWithRegistry(offProgram, CommandRegistryWithBuiltins);
    expect(offResult.message).toContain('disabled');
  });

  it('builtinCommands should match expected count', () => {
    expect(builtinCommands.length).toBeGreaterThanOrEqual(20);
  });

  it('should dispatch /model without args and show current model', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('model');
    });
    const result = await runWithProvider(program);
    expect(result.shouldExit).toBe(false);
    expect(result.message).toContain('test-model-v1');
  });

  it('should dispatch /model with args and update model', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      const r1 = yield* svc.dispatch('model');
      const updated = yield* svc.dispatch('model', 'gpt-4o');
      const r2 = yield* svc.dispatch('model');
      return { first: r1.message, second: r2.message };
    });
    const result = await runWithProvider(program);
    expect(result.first).toContain('test-model-v1');
    expect(result.second).toContain('gpt-4o');
  });

  it('should dispatch /provider without args and show current provider', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('provider');
    });
    const result = await runWithProvider(program);
    expect(result.shouldExit).toBe(false);
    expect(result.message).toContain('test-provider');
  });

  it('should dispatch /provider with args and update provider', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      const r1 = yield* svc.dispatch('provider');
      yield* svc.dispatch('provider', 'anthropic');
      const r2 = yield* svc.dispatch('provider');
      return { first: r1.message, second: r2.message };
    });
    const result = await runWithProvider(program);
    expect(result.first).toContain('test-provider');
    expect(result.second).toContain('anthropic');
  });
});
