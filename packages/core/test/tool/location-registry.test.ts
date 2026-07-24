// location-registry.test.ts — SubTask 17.3: Location-scoped 注册测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 17 SubTask 17.3
//
// 测试范围：
// - register 在指定 Location 注册工具
// - latest active wins 语义（同 Location 同名覆盖，跨 Location 隔离）
// - active Location → process fallback
// - 查询不存在的工具返回 undefined
// - list 列出工具（指定 Location / active / process fallback / 不存在）
// - unregister 移除工具（含 no-op 与 Location 清理）
// - setActiveLocation / activeLocation
//
// 注意：LocationRegistry 未从 @codepilot/core 公开导出，用相对路径 import
// （与 v2-session.test.ts 风格一致，不修改 src 源文件约束）。
import { describe, it, expect } from 'bun:test';
import { Effect, Schema } from 'effect';
import { Tool, type ToolV2, type ToolCallContext } from '../../src/tool-framework';
import {
  LocationRegistry,
  LocationRegistryLive,
  PROCESS_LOCATION,
} from '../../src/tools/registry/location-registry';

// ============================================================================
// 辅助
// ============================================================================

const makeTool = (name: string): ToolV2 =>
  Tool.make({
    name,
    description: `test tool ${name}`,
    input: Schema.Struct({}),
    output: Schema.Struct({ ok: Schema.Boolean }),
    execute: () => Effect.succeed({ ok: true }),
  });

/** 构造带 version 的工具，用于通过 settle 输出区分同名工具 */
const makeVersionedTool = (name: string, version: string): ToolV2 =>
  Tool.make({
    name,
    description: `test tool ${name} ${version}`,
    input: Schema.Struct({}),
    output: Schema.Struct({ version: Schema.String }),
    execute: () => Effect.succeed({ version }),
  });

const runWith = <A, E>(program: Effect.Effect<A, E, LocationRegistry>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, LocationRegistryLive));

const settleCtx: ToolCallContext = { sessionId: 's1', requestId: 'r1' };

// ============================================================================
// SubTask 17.3: Location-scoped 注册
// ============================================================================

describe('SubTask 17.3: Location-scoped 注册', () => {
  // --- 基本注册 ---
  describe('register / get 基本注册', () => {
    it('register 在指定 Location 注册工具，get 从 active Location 取出', async () => {
      const tool = makeTool('basic_tool');
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register('session:s1', tool);
          yield* reg.setActiveLocation('session:s1');
          const got = yield* reg.get('basic_tool');
          expect(got).toBeDefined();
          expect(got?.name).toBe('basic_tool');
        }),
      );
    });

    it('register 到 process Location，未设 active 时 get 仍能取出', async () => {
      const tool = makeTool('proc_tool');
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register(PROCESS_LOCATION, tool);
          const got = yield* reg.get('proc_tool');
          expect(got).toBeDefined();
          expect(got?.name).toBe('proc_tool');
        }),
      );
    });
  });

  // --- latest active wins 语义 ---
  describe('latest active wins 语义', () => {
    it('同 Location 同名工具 register 覆盖（最新注册胜出）', async () => {
      const toolV1 = makeVersionedTool('dup_tool', 'v1');
      const toolV2 = makeVersionedTool('dup_tool', 'v2');

      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.setActiveLocation('session:dup');
          yield* reg.register('session:dup', toolV1);
          const got1 = yield* reg.get('dup_tool');
          if (!got1) throw new Error('got1 不应为 undefined');
          const r1 = yield* Tool.settle(got1, { input: {} }, settleCtx);
          expect(r1).toEqual({ version: 'v1' });

          // 注册 v2（同 Location 同名，覆盖）
          yield* reg.register('session:dup', toolV2);
          const got2 = yield* reg.get('dup_tool');
          if (!got2) throw new Error('got2 不应为 undefined');
          const r2 = yield* Tool.settle(got2, { input: {} }, settleCtx);
          expect(r2).toEqual({ version: 'v2' }); // latest active wins
        }),
      );
    });

    it('不同 Location 同名工具不互相覆盖（Location 隔离）', async () => {
      const toolV1 = makeVersionedTool('iso_tool', 'v1');
      const toolV2 = makeVersionedTool('iso_tool', 'v2');

      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register('session:a', toolV1);
          yield* reg.register('session:b', toolV2);

          // active = session:a → 返回 v1
          yield* reg.setActiveLocation('session:a');
          const gotA = yield* reg.get('iso_tool');
          if (!gotA) throw new Error('gotA 不应为 undefined');
          const rA = yield* Tool.settle(gotA, { input: {} }, settleCtx);
          expect(rA).toEqual({ version: 'v1' });

          // 切换 active = session:b → 返回 v2
          yield* reg.setActiveLocation('session:b');
          const gotB = yield* reg.get('iso_tool');
          if (!gotB) throw new Error('gotB 不应为 undefined');
          const rB = yield* Tool.settle(gotB, { input: {} }, settleCtx);
          expect(rB).toEqual({ version: 'v2' });
        }),
      );
    });
  });

  // --- active Location → process fallback ---
  describe('active Location → process fallback', () => {
    it('active Location 未命中时回退到 process Location', async () => {
      const tool = makeTool('fallback_tool');
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register(PROCESS_LOCATION, tool);
          yield* reg.setActiveLocation('session:empty'); // active 无该工具
          const got = yield* reg.get('fallback_tool');
          expect(got).toBeDefined();
          expect(got?.name).toBe('fallback_tool');
        }),
      );
    });

    it('active Location 命中时优先使用 active 版本（不回退 process）', async () => {
      const procTool = makeVersionedTool('prio_tool', 'proc');
      const sessTool = makeVersionedTool('prio_tool', 'sess');
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register(PROCESS_LOCATION, procTool);
          yield* reg.register('session:prio', sessTool);
          yield* reg.setActiveLocation('session:prio');

          const got = yield* reg.get('prio_tool');
          if (!got) throw new Error('got 不应为 undefined');
          const r = yield* Tool.settle(got, { input: {} }, settleCtx);
          expect(r).toEqual({ version: 'sess' }); // active 优先
        }),
      );
    });

    it('未设置 active Location 时直接使用 process fallback', async () => {
      const tool = makeTool('no_active');
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register(PROCESS_LOCATION, tool);
          const active = yield* reg.activeLocation;
          expect(active).toBeUndefined();
          const got = yield* reg.get('no_active');
          expect(got).toBeDefined();
          expect(got?.name).toBe('no_active');
        }),
      );
    });
  });

  // --- 查询不存在的工具 ---
  describe('查询不存在的工具', () => {
    it('空注册表查询返回 undefined', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          const got = yield* reg.get('nonexistent');
          expect(got).toBeUndefined();
        }),
      );
    });

    it('active 和 process 均无该工具时返回 undefined', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.setActiveLocation('session:has_other');
          yield* reg.register(PROCESS_LOCATION, makeTool('other_tool'));
          yield* reg.register('session:has_other', makeTool('another'));
          const got = yield* reg.get('missing_tool');
          expect(got).toBeUndefined();
        }),
      );
    });
  });

  // --- list 列出工具 ---
  describe('list 列出工具', () => {
    it('list 指定 Location 返回该 Location 全部工具', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register('session:list1', makeTool('tool_a'));
          yield* reg.register('session:list1', makeTool('tool_b'));
          yield* reg.register('session:list1', makeTool('tool_c'));
          // 注册到其他 Location（不应出现在 list 中）
          yield* reg.register('session:other', makeTool('tool_other'));

          const tools = yield* reg.list('session:list1');
          expect(tools).toHaveLength(3);
          const names = tools.map((t) => t.name).sort();
          expect(names).toEqual(['tool_a', 'tool_b', 'tool_c']);
        }),
      );
    });

    it('list 不传 Location 时使用 active Location', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register('session:active1', makeTool('active_tool1'));
          yield* reg.register('session:active1', makeTool('active_tool2'));
          yield* reg.setActiveLocation('session:active1');

          const tools = yield* reg.list();
          expect(tools).toHaveLength(2);
          const names = tools.map((t) => t.name).sort();
          expect(names).toEqual(['active_tool1', 'active_tool2']);
        }),
      );
    });

    it('list 不传 Location 且无 active 时回退到 process', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register(PROCESS_LOCATION, makeTool('proc_tool1'));
          // active 未设置
          const tools = yield* reg.list();
          expect(tools).toHaveLength(1);
          expect(tools[0].name).toBe('proc_tool1');
        }),
      );
    });

    it('list 不存在的 Location 返回空数组', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          const tools = yield* reg.list('session:nonexistent');
          expect(tools).toEqual([]);
        }),
      );
    });
  });

  // --- unregister 移除工具 ---
  describe('unregister 移除工具', () => {
    it('unregister 移除指定 Location 的工具', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.setActiveLocation('session:unreg');
          yield* reg.register('session:unreg', makeTool('removable'));
          const before = yield* reg.get('removable');
          expect(before).toBeDefined();

          yield* reg.unregister('session:unreg', 'removable');
          const after = yield* reg.get('removable');
          expect(after).toBeUndefined();
        }),
      );
    });

    it('unregister 不存在的工具 no-op（不报错）', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register('session:unreg2', makeTool('keep'));
          // unregister 不存在的工具 — no-op
          yield* reg.unregister('session:unreg2', 'nonexistent');
          const tools = yield* reg.list('session:unreg2');
          expect(tools).toHaveLength(1);
        }),
      );
    });

    it('unregister 不存在的 Location no-op（不报错）', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.unregister('session:nonexistent', 'anything');
          // 不报错即通过
        }),
      );
    });

    it('unregister 后 Location 工具集为空时移除 Location 条目', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.register('session:cleanup', makeTool('only_one'));
          yield* reg.unregister('session:cleanup', 'only_one');
          // Location 应被移除（list 返回空）
          const tools = yield* reg.list('session:cleanup');
          expect(tools).toEqual([]);
        }),
      );
    });
  });

  // --- setActiveLocation / activeLocation ---
  describe('setActiveLocation / activeLocation', () => {
    it('setActiveLocation 设置 active，activeLocation 读取', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.setActiveLocation('session:set-test');
          const active = yield* reg.activeLocation;
          expect(active).toBe('session:set-test');
        }),
      );
    });

    it('setActiveLocation(undefined) 重置为 process fallback', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          yield* reg.setActiveLocation('session:temp');
          yield* reg.setActiveLocation(undefined);
          const active = yield* reg.activeLocation;
          expect(active).toBeUndefined();
        }),
      );
    });

    it('初始 activeLocation 为 undefined', async () => {
      await runWith(
        Effect.gen(function* () {
          const reg = yield* LocationRegistry;
          const active = yield* reg.activeLocation;
          expect(active).toBeUndefined();
        }),
      );
    });
  });
});
