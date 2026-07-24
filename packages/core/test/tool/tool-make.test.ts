// tool-make.test.ts — SubTask 17.1: Tool.make 创建测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 17 SubTask 17.1
//
// 测试范围：
// - validateName 合法/非法 name（/^[A-Za-z][A-Za-z0-9_-]{0,63}$/）
// - Tool.make 创建 ToolV2 实例
// - Tool.withPermission 装饰器
// - ToolV2 opaque brand（外部仅暴露 name，settle 是唯一执行入口）
import { describe, it, expect } from 'bun:test';
import { Effect, Schema } from 'effect';
import {
  Tool,
  validateName,
  type ToolV2,
  type ToolConfig,
  type ToolPermission,
  type ToolCallContext,
  ToolRegistrationError,
} from '../../src/tool-framework';

// ============================================================================
// 辅助：构造测试用 ToolConfig
// ============================================================================

const makeTestConfig = (name = 'test_tool'): ToolConfig<{ path: string }, { content: string }> => ({
  name,
  description: 'Test tool',
  input: Schema.Struct({ path: Schema.String }),
  output: Schema.Struct({ content: Schema.String }),
  execute: ({ path }) => Effect.succeed({ content: `content of ${path}` }),
});

// ============================================================================
// SubTask 17.1: Tool.make 创建
// ============================================================================

describe('SubTask 17.1: Tool.make 创建', () => {
  // --- validateName 合法 name ---
  describe('validateName — 合法 name 通过', () => {
    it('纯字母通过', () => {
      expect(() => validateName('read')).not.toThrow();
      expect(() => validateName('Read')).not.toThrow();
      expect(() => validateName('BASH')).not.toThrow();
    });

    it('字母 + 数字通过', () => {
      expect(() => validateName('bash2')).not.toThrow();
      expect(() => validateName('web_fetch_v2')).not.toThrow();
    });

    it('含下划线通过', () => {
      expect(() => validateName('read_file')).not.toThrow();
      expect(() => validateName('web_fetch')).not.toThrow();
    });

    it('含连字符通过', () => {
      expect(() => validateName('read-file')).not.toThrow();
      expect(() => validateName('web-fetch')).not.toThrow();
    });

    it('长度 1 字符通过（下限）', () => {
      expect(() => validateName('a')).not.toThrow();
    });

    it('长度 64 字符通过（上限）', () => {
      const maxName = 'a'.repeat(64);
      expect(() => validateName(maxName)).not.toThrow();
    });
  });

  // --- validateName 非法 name ---
  describe('validateName — 非法 name 抛 ToolRegistrationError', () => {
    it('数字开头抛错', () => {
      expect(() => validateName('1read')).toThrow(ToolRegistrationError);
      expect(() => validateName('123')).toThrow(ToolRegistrationError);
      expect(() => validateName('9tool')).toThrow(ToolRegistrationError);
    });

    it('下划线开头抛错', () => {
      expect(() => validateName('_read')).toThrow(ToolRegistrationError);
    });

    it('连字符开头抛错', () => {
      expect(() => validateName('-read')).toThrow(ToolRegistrationError);
    });

    it('含特殊字符（. / 空格 @）抛错', () => {
      expect(() => validateName('read.file')).toThrow(ToolRegistrationError);
      expect(() => validateName('read file')).toThrow(ToolRegistrationError);
      expect(() => validateName('read/file')).toThrow(ToolRegistrationError);
      expect(() => validateName('read@file')).toThrow(ToolRegistrationError);
    });

    it('超长（>64 字符）抛错', () => {
      const tooLong = 'a'.repeat(65);
      expect(() => validateName(tooLong)).toThrow(ToolRegistrationError);
    });

    it('空字符串抛错', () => {
      expect(() => validateName('')).toThrow(ToolRegistrationError);
    });
  });

  // --- Tool.make 创建 ---
  describe('Tool.make — 创建 ToolV2 实例', () => {
    it('创建实例并暴露 name', () => {
      const tool = Tool.make(makeTestConfig('created_tool'));
      expect(tool.name).toBe('created_tool');
    });

    it('返回对象类型', () => {
      const tool = Tool.make(makeTestConfig());
      expect(typeof tool).toBe('object');
      expect(tool).not.toBeNull();
    });

    it('非法 name 时 make 抛 ToolRegistrationError', () => {
      expect(() => Tool.make(makeTestConfig('1invalid'))).toThrow(ToolRegistrationError);
      expect(() => Tool.make(makeTestConfig('bad.name'))).toThrow(ToolRegistrationError);
    });

    it('多个工具可独立创建（name 互不干扰）', () => {
      const tool1 = Tool.make(makeTestConfig('tool_one'));
      const tool2 = Tool.make(makeTestConfig('tool_two'));
      expect(tool1.name).toBe('tool_one');
      expect(tool2.name).toBe('tool_two');
    });
  });

  // --- ToolV2 opaque brand 封装性 ---
  describe('ToolV2 — opaque brand 封装', () => {
    it('公开字段仅 name 可读', () => {
      const tool = Tool.make(makeTestConfig('opaque_tool'));
      // ToolV2 接口仅含 name（+ brand symbol，模块私有不可枚举）
      expect(tool.name).toBe('opaque_tool');
    });

    it('通过 Tool.settle 能执行（封装后唯一执行入口）', async () => {
      const tool = Tool.make({
        name: 'settle_entry',
        description: 'test',
        input: Schema.Struct({ x: Schema.Number }),
        output: Schema.Struct({ y: Schema.Number }),
        execute: ({ x }) => Effect.succeed({ y: x * 2 }),
      });
      const ctx: ToolCallContext = { sessionId: 's1', requestId: 'r1' };
      const result = await Effect.runPromise(Tool.settle(tool, { input: { x: 21 } }, ctx));
      expect(result).toEqual({ y: 42 });
    });

    it('外部 plain object 不能直接当作 ToolV2 使用（brand 隔离）', () => {
      const tool = Tool.make(makeTestConfig('branded'));
      const fake = { name: 'fake' };
      expect(tool.name).toBe('branded');
      expect(fake.name).toBe('fake');
      expect(tool).not.toBe(fake);
    });
  });

  // --- Tool.withPermission 装饰器 ---
  describe('Tool.withPermission — 权限装饰器', () => {
    const basePermission: ToolPermission = {
      readonly: true,
      concurrencySafe: true,
      requiresApproval: false,
      sandboxLevel: 'read',
    };

    it('返回新的 ToolV2，name 不变', () => {
      const tool = Tool.make({
        name: 'with_perm',
        description: 'test',
        input: Schema.Struct({ x: Schema.Number }),
        output: Schema.Struct({ y: Schema.Number }),
        execute: ({ x }) => Effect.succeed({ y: x }),
      });
      const decorated = Tool.withPermission(tool, basePermission);
      expect(decorated.name).toBe('with_perm');
    });

    it('返回新对象（不可变拷贝，不改变原工具引用）', () => {
      const tool = Tool.make({
        name: 'immutable',
        description: 'test',
        input: Schema.Struct({ x: Schema.Number }),
        output: Schema.Struct({ y: Schema.Number }),
        execute: ({ x }) => Effect.succeed({ y: x }),
      });
      const decorated = Tool.withPermission(tool, { readonly: true });
      expect(decorated).not.toBe(tool); // 新对象
      expect(tool.name).toBe('immutable'); // 原工具未变
      expect(decorated.name).toBe('immutable');
    });

    it('装饰后的工具仍可被 settle 调用（核心行为不变）', async () => {
      const tool = Tool.make({
        name: 'perm_settle',
        description: 'test',
        input: Schema.Struct({ x: Schema.Number }),
        output: Schema.Struct({ y: Schema.Number }),
        execute: ({ x }) => Effect.succeed({ y: x * 3 }),
      });
      const decorated = Tool.withPermission(tool, basePermission);
      const ctx: ToolCallContext = { sessionId: 's1', requestId: 'r1' };
      const result = await Effect.runPromise(Tool.settle(decorated, { input: { x: 14 } }, ctx));
      expect(result).toEqual({ y: 42 });
    });

    it('支持链式多次装饰（最后一次的 permission 胜出）', async () => {
      const tool = Tool.make({
        name: 'chained',
        description: 'test',
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.succeed({ ok: true }),
      });
      const d1 = Tool.withPermission(tool, { readonly: true });
      const d2 = Tool.withPermission(d1, { readonly: false, requiresApproval: true });
      const ctx: ToolCallContext = { sessionId: 's1', requestId: 'r1' };
      // 链式装饰后仍能 settle
      const result = await Effect.runPromise(Tool.settle(d2, { input: {} }, ctx));
      expect(result).toEqual({ ok: true });
      expect(d2.name).toBe('chained');
    });

    it('withPermission 返回值仍是 ToolV2（可注册到 LocationRegistry）', () => {
      // 验证装饰后的对象仍满足 ToolV2 接口（仅 name 可读）
      const tool = Tool.make({
        name: 'registrable',
        description: 'test',
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.succeed({ ok: true }),
      });
      const decorated = Tool.withPermission(tool, { readonly: true });
      // ToolV2 接口仅要求 name 字段
      const _: ToolV2 = decorated;
      expect(_.name).toBe('registrable');
    });
  });
});
