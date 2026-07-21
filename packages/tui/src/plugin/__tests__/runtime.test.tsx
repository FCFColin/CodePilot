// __tests__/runtime.test.tsx — plugin/runtime.tsx 运行时加载/卸载/状态
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { createPluginRuntime, type CodepilotTuiPluginRuntime } from '../runtime';
import { createTuiApi, type CodepilotTuiAdapterInput } from '../adapters';
import { createTuiState, createKeymapStateForTest } from '../../__test_utils__';
import type { CodepilotTuiPlugin, CodepilotTuiPluginApi } from '../api';

// ---------------------------------------------------------------------------
// 测试辅助: 构造最小可用 api (mock store + keymap)
// ---------------------------------------------------------------------------

function makeApi(runtime: CodepilotTuiPluginRuntime): CodepilotTuiPluginApi {
  const state = createTuiState();
  const keymap = createKeymapStateForTest();
  const input: CodepilotTuiAdapterInput = {
    appVersion: '0.0.0-test',
    keymap,
    dialog: state.dialog,
    toast: state.toast,
    route: state.route,
    theme: state.theme,
    kv: state.kv,
    routes: runtime.routesRegistry,
    slots: runtime.slots,
  };
  return createTuiApi(input);
}

describe('plugin/runtime.tsx', () => {
  // -------------------------------------------------------------------------
  // createPluginRuntime
  // -------------------------------------------------------------------------

  it('初始 status() 为空', () => {
    const rt = createPluginRuntime();
    expect(rt.status()).toEqual([]);
  });

  it('load 单个插件 → status 为 loaded', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    const plugin: CodepilotTuiPlugin = {
      id: 'p1',
      version: '1.0.0',
      init: () => () => {},
    };
    await Effect.runPromise(rt.load(plugin, api));
    const st = rt.status();
    expect(st.length).toBe(1);
    expect(st[0]!.id).toBe('p1');
    expect(st[0]!.state).toBe('loaded');
  });

  it('load 静态 slots 声明 → slots.count() 增加', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    expect(rt.slots.count()).toBe(0);
    const plugin: CodepilotTuiPlugin = {
      id: 'p1',
      version: '1.0.0',
      slots: [
        { id: 's1', slot: 'home', render: () => null },
        { id: 's2', slot: 'sidebar', render: () => null },
      ],
    };
    await Effect.runPromise(rt.load(plugin, api));
    expect(rt.slots.count()).toBe(2);
  });

  it('load 静态 routes 声明 → routes Map 同步写入', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    const plugin: CodepilotTuiPlugin = {
      id: 'p1',
      version: '1.0.0',
      routes: [{ name: 'demo', render: () => null }],
    };
    await Effect.runPromise(rt.load(plugin, api));
    expect(rt.routes.has('demo')).toBe(true);
    expect(rt.routesRegistry.list()).toContain('demo');
  });

  it('重复 load 同一 id → Effect.fail', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    const plugin: CodepilotTuiPlugin = { id: 'dup', version: '1.0.0' };
    await Effect.runPromise(rt.load(plugin, api));
    // 第二次应失败
    const result = await Effect.runPromise(rt.load(plugin, api).pipe(Effect.either));
    expect(result._tag).toBe('Left');
  });

  it('init 抛错 → status 为 error, Effect.fail, slots 回滚', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    const plugin: CodepilotTuiPlugin = {
      id: 'bad',
      version: '1.0.0',
      slots: [{ id: 's1', slot: 'home', render: () => null }],
      init: () => {
        throw new Error('init boom');
      },
    };
    const result = await Effect.runPromise(rt.load(plugin, api).pipe(Effect.either));
    expect(result._tag).toBe('Left');
    const st = rt.status();
    expect(st.length).toBe(1);
    expect(st[0]!.state).toBe('error');
    if (st[0]!.state === 'error') {
      expect(st[0]!.message).toContain('init boom');
    }
    // slots 已回滚
    expect(rt.slots.count()).toBe(0);
  });

  // -------------------------------------------------------------------------
  // loadAll
  // -------------------------------------------------------------------------

  it('loadAll 顺序加载, 单个失败不影响其他', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    const plugins: ReadonlyArray<CodepilotTuiPlugin> = [
      { id: 'a', version: '1.0.0' },
      {
        id: 'b',
        version: '1.0.0',
        init: () => {
          throw new Error('b boom');
        },
      },
      { id: 'c', version: '1.0.0' },
    ];
    const finalStatus = await Effect.runPromise(rt.loadAll(plugins, api));
    // a + c loaded, b error
    const loaded = finalStatus.filter((s) => s.state === 'loaded').map((s) => s.id);
    const errored = finalStatus.filter((s) => s.state === 'error').map((s) => s.id);
    expect(loaded).toContain('a');
    expect(loaded).toContain('c');
    expect(errored).toContain('b');
  });

  // -------------------------------------------------------------------------
  // unload / dispose
  // -------------------------------------------------------------------------

  it('unload 调用 disposer + status 变 disposed', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    let disposed = false;
    const plugin: CodepilotTuiPlugin = {
      id: 'p1',
      version: '1.0.0',
      init: () => () => {
        disposed = true;
      },
    };
    await Effect.runPromise(rt.load(plugin, api));
    await Effect.runPromise(rt.unload('p1'));
    expect(disposed).toBe(true);
    const st = rt.status();
    expect(st.find((s) => s.id === 'p1')?.state).toBe('disposed');
  });

  it('unload 未加载的 id → Effect.fail', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    const result = await Effect.runPromise(rt.unload('nope').pipe(Effect.either));
    expect(result._tag).toBe('Left');
  });

  it('dispose 卸载全部 + 清空 slots', async () => {
    const rt = createPluginRuntime();
    const api = makeApi(rt);
    await Effect.runPromise(
      rt.loadAll(
        [
          { id: 'a', version: '1.0.0', slots: [{ id: 'sa', slot: 'home', render: () => null }] },
          { id: 'b', version: '1.0.0' },
        ],
        api,
      ),
    );
    expect(rt.slots.count()).toBe(1);
    await Effect.runPromise(rt.dispose());
    expect(rt.slots.count()).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 兼容 context-core.PluginRuntime 接口
  // -------------------------------------------------------------------------

  it('runtime 兼容 { Slot, routes: Map } 接口', () => {
    const rt = createPluginRuntime();
    expect(typeof rt.Slot).toBe('function');
    expect(rt.routes instanceof Map).toBe(true);
  });
});
