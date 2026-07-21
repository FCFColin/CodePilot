import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { ToolRegistryLive } from '../registry';
import { ToolRegistryService } from '../service';
import { define, toolDefinitionToInfo, DEFAULT_MAX_RESULT_SIZE_CHARS } from '../tool-def';
import { ToolContext, ToolDefinition, textResult } from '../types';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

// ============================================================================
// define() — 惰性工具元数据构造
// ============================================================================

describe('define()', () => {
  it('should return ToolInfo with default maxResultSizeChars and permission', () => {
    const info = define({ name: 'read', description: 'Read a file' });
    expect(info.name).toBe('read');
    expect(info.description).toBe('Read a file');
    expect(info.permission).toBe('read');
    expect(info.maxResultSizeChars).toBe(DEFAULT_MAX_RESULT_SIZE_CHARS);
  });

  it('should preserve explicit permission', () => {
    const info = define({
      name: 'read',
      description: 'Read a file',
      permission: 'fs:read',
    });
    expect(info.permission).toBe('fs:read');
  });

  it('should preserve explicit maxResultSizeChars', () => {
    const info = define({
      name: 'bash',
      description: 'Run bash',
      maxResultSizeChars: 10000,
    });
    expect(info.maxResultSizeChars).toBe(10000);
  });

  it('should not include execute function or inputSchema (lazy)', () => {
    const info = define({ name: 'read', description: 'Read a file' });
    expect('execute' in info).toBe(false);
    expect('inputSchema' in info).toBe(false);
  });

  it('should preserve optional readonly flag', () => {
    const info = define({
      name: 'grep',
      description: 'Search files',
      readonly: true,
    });
    expect(info.readonly).toBe(true);
  });
});

// ============================================================================
// ToolRegistryService.listInfo() — 注册表服务集成
// ============================================================================

describe('ToolRegistryService.listInfo()', () => {
  const makeTool = (name: string): ToolDefinition => ({
    name,
    description: 'test tool ' + name,
    execute: () => Effect.succeed(textResult('output from ' + name)),
  });

  const runWithRegistry = <A, E>(program: Effect.Effect<A, E, ToolRegistryService>): Promise<A> =>
    Effect.runPromise(Effect.provide(program, ToolRegistryLive));

  it('should return ToolInfo[] for registered tools', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('alpha'));
      yield* registry.register(makeTool('beta'));
      return yield* registry.listInfo();
    });
    const infos = await runWithRegistry(program);
    expect(infos).toHaveLength(2);
    const names = infos.map((i) => i.name).sort();
    expect(names).toEqual(['alpha', 'beta']);
  });

  it('should return ToolInfo without execute function (lazy)', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('lazy-tool'));
      return yield* registry.listInfo();
    });
    const infos = await runWithRegistry(program);
    expect(infos).toHaveLength(1);
    expect('execute' in infos[0]).toBe(false);
    expect(infos[0].name).toBe('lazy-tool');
    expect(infos[0].description).toBe('test tool lazy-tool');
  });

  it('should return empty array when no tools registered', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      return yield* registry.listInfo();
    });
    const infos = await runWithRegistry(program);
    expect(infos).toEqual([]);
  });

  it('should resolve full ToolDef via get() for execution (Info→Def)', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('resolver'));
      // listInfo returns lazy info (no execute)
      const infos = yield* registry.listInfo();
      expect('execute' in infos[0]).toBe(false);
      // get returns full def with execute
      const def = yield* registry.get('resolver');
      expect(typeof def.execute).toBe('function');
      // execute works
      const result = yield* registry.execute('resolver', {}, ctx);
      expect(result.output).toBe('output from resolver');
    });
    await runWithRegistry(program);
  });

  it('should keep list() backward-compatible (returns names)', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      yield* registry.register(makeTool('compat'));
      return yield* registry.list();
    });
    const names = await runWithRegistry(program);
    expect(names).toEqual(['compat']);
  });
});

// ============================================================================
// Bridge functions — ToolDefinition → ToolInfo
// ============================================================================

describe('Bridge functions', () => {
  it('toolDefinitionToInfo extracts ToolInfo without execute', () => {
    const def: ToolDefinition = {
      name: 'read',
      description: 'Read a file',
      inputSchema: { type: 'object' },
      execute: () => Effect.succeed(textResult('content')),
    };
    const info = toolDefinitionToInfo(def);
    expect(info.name).toBe('read');
    expect(info.description).toBe('Read a file');
    expect('execute' in info).toBe(false);
  });
});
