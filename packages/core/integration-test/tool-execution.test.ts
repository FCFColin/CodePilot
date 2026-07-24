/**
 * Tool 执行集成测试 — T1.H.1
 *
 * 验证 ToolRegistryService 工具注册与执行:
 * - 注册/注销/查询工具
 * - execute 调用工具并校验结果
 * - 未知工具返回 ToolNotFoundError
 * - 工具执行失败返回 ToolExecutionError
 * - validateToolName 校验
 * - BuiltinToolsV2Layer 注册（Task 1.7: V1 Layer 已删除）
 *
 * 使用 mock 工具, 不执行真实 bash/read/write 副作用。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import * as tool from '../src/tool-framework';
// BuiltinToolsV2Layer 实现位于 @codepilot/core（AGENTS.md: Tool 实现归 core，@codepilot/tool 仅框架）
import * as coreTools from '@codepilot/core';
const {
  ToolRegistryService,
  ToolRegistryLive,
  ToolError,
  textResult,
  errorResult,
  validateToolName,
  TOOL_NAME_PATTERN,
} = tool;
import type { ToolDefinition, ToolResult, ToolContext } from '../src/tool-framework';

// ============================================================================
// Mock 工具构造
// ============================================================================

function makeTool(
  name: string,
  opts: { result?: string; fail?: boolean; delay?: number } = {},
): ToolDefinition {
  return {
    name,
    description: `mock tool ${name}`,
    inputSchema: { type: 'object', properties: {} },
    execute: (_input, _ctx) =>
      Effect.gen(function* () {
        if (opts.delay) yield* Effect.sleep(`${opts.delay} millis` as never);
        if (opts.fail) {
          return yield* Effect.fail(ToolError.execution(name, 'mock execution failed'));
        }
        return textResult(opts.result ?? `result of ${name}`);
      }),
  };
}

function makeCtx(): ToolContext {
  return {
    sessionID: 'sess-test',
    agentID: 'agent-test',
    messageID: 'msg-test',
    toolCallID: 'call-test',
  };
}

/** 装配 ToolRegistryLive 并运行 program */
async function runWithRegistry<R, A>(
  program: Effect.Effect<A, never, ToolRegistryService>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, ToolRegistryLive));
}

// ============================================================================
// 测试用例
// ============================================================================

describe('Tool 执行集成测试 (T1.H.1)', () => {
  describe('validateToolName', () => {
    it('合法工具名通过校验', () => {
      expect(validateToolName('read_file')).toBe(true);
      expect(validateToolName('bash')).toBe(true);
      expect(validateToolName('MyTool-1')).toBe(true);
    });

    it('非法工具名被拒绝', () => {
      expect(validateToolName('')).toBe(false);
      expect(validateToolName('1tool')).toBe(false);
      expect(validateToolName('has space')).toBe(false);
      expect(validateToolName('has.dot')).toBe(false);
    });

    it('TOOL_NAME_PATTERN 正则可用', () => {
      expect(TOOL_NAME_PATTERN.test('valid_name')).toBe(true);
      expect(TOOL_NAME_PATTERN.test('invalid name')).toBe(false);
    });
  });

  describe('ToolRegistryService register/get/list', () => {
    it('注册单个工具后可查询', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        yield* reg.register(makeTool('read_file'));
        const tool = yield* reg.get('read_file');
        return { name: tool.name, desc: tool.description };
      });
      const result = await runWithRegistry(program);
      expect(result.name).toBe('read_file');
      expect(result.desc).toBe('mock tool read_file');
    });

    it('重复注册同名工具覆盖', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        yield* reg.register(makeTool('foo', { result: 'v1' }));
        yield* reg.register(makeTool('foo', { result: 'v2' }));
        const list = yield* reg.list();
        return list;
      });
      const list = await runWithRegistry(program);
      expect(list).toEqual(['foo']);
    });

    it('list 返回所有注册工具名', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        yield* reg.register(makeTool('tool_a'));
        yield* reg.register(makeTool('tool_b'));
        yield* reg.register(makeTool('tool_c'));
        return yield* reg.list();
      });
      const list = await runWithRegistry(program);
      expect(list.length).toBe(3);
      expect(list).toContain('tool_a');
      expect(list).toContain('tool_b');
      expect(list).toContain('tool_c');
    });

    it('get 未注册工具抛 ToolNotFoundError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        return yield* reg.get('nonexistent');
      });
      // 注意：不能使用 Effect.either(runWithRegistry(program))，因为 runWithRegistry
      // 返回 Promise 而非 Effect，Effect.either 需要接收 Effect。
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, ToolRegistryLive)),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left._tag).toBe('ToolNotFoundError');
      }
    });

    it('unregister 移除已注册工具', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        yield* reg.register(makeTool('temp_tool'));
        yield* reg.unregister('temp_tool');
        return yield* reg.list();
      });
      const list = await runWithRegistry(program);
      expect(list).not.toContain('temp_tool');
    });

    it('register 非法工具名抛 ToolRegistrationError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        return yield* reg.register(makeTool('invalid name'));
      });
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, ToolRegistryLive)),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left._tag).toBe('ToolRegistrationError');
      }
    });
  });

  describe('ToolRegistryService execute', () => {
    it('execute 成功调用工具并返回 ToolResult', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        yield* reg.register(makeTool('echo', { result: 'echoed' }));
        return yield* reg.execute('echo', { input: 'test' }, makeCtx());
      });
      const result = await runWithRegistry(program);
      expect(result.output).toBe('echoed');
      expect(result.isError).toBeFalsy();
    });

    it('execute 工具内部失败返回 ToolExecutionError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        yield* reg.register(makeTool('fail_tool', { fail: true }));
        return yield* reg.execute('fail_tool', {}, makeCtx());
      });
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, ToolRegistryLive)),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left._tag).toBe('ToolExecutionError');
      }
    });

    it('execute 未知工具返回 ToolNotFoundError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        return yield* reg.execute('ghost', {}, makeCtx());
      });
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, ToolRegistryLive)),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left._tag).toBe('ToolNotFoundError');
      }
    });

    it('链式调用: 多个工具串行执行', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* ToolRegistryService;
        yield* reg.register(makeTool('step1', { result: 'output1' }));
        yield* reg.register(makeTool('step2', { result: 'output2' }));
        yield* reg.register(makeTool('step3', { result: 'output3' }));
        const r1 = yield* reg.execute('step1', {}, makeCtx());
        const r2 = yield* reg.execute('step2', {}, makeCtx());
        const r3 = yield* reg.execute('step3', {}, makeCtx());
        return [r1.output, r2.output, r3.output];
      });
      const outputs = await runWithRegistry(program);
      expect(outputs).toEqual(['output1', 'output2', 'output3']);
    });
  });

  describe('ToolResult 构造器', () => {
    it('textResult 返回非错误结果', () => {
      const r = textResult('hello');
      expect(r.output).toBe('hello');
      expect(r.isError).toBeFalsy();
    });

    it('errorResult 标记 isError', () => {
      const r = errorResult('boom');
      expect(r.output).toBe('boom');
      expect(r.isError).toBe(true);
    });

    it('textResult 可附加 metadata', () => {
      const r = textResult('ok', { metadata: { duration: 10 } });
      expect(r.metadata?.duration).toBe(10);
    });
  });

  describe('BuiltinTools 模块', () => {
    it('BuiltinToolsV2Layer 命名空间导出存在', () => {
      // Task 1.7 (codebase-deep-slim-v2): V1 allBuiltins/BuiltinToolsLayer 已删除，改用 V2 Layer。
      expect(coreTools.BuiltinToolsV2Layer).toBeDefined();
    });
  });
});
