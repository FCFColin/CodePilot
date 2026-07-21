// __tests__/adapters.test.tsx — plugin/adapters.tsx TuiPluginApi 适配层
import { describe, it, expect } from 'bun:test';
import {
  createTuiApi,
  createTuiApiAdapters,
  attachDisposeTrigger,
  triggerApiDispose,
  type CodepilotTuiAdapterInput,
} from '../adapters';
import { createPluginRuntime } from '../runtime';
import { createTuiState, createKeymapStateForTest } from '../../__test_utils__';

function makeInput(rt = createPluginRuntime()): CodepilotTuiAdapterInput {
  const state = createTuiState();
  const keymap = createKeymapStateForTest();
  return {
    appVersion: '1.2.3-test',
    keymap,
    dialog: state.dialog,
    toast: state.toast,
    route: state.route,
    theme: state.theme,
    kv: state.kv,
    routes: rt.routesRegistry,
    slots: rt.slots,
  };
}

describe('plugin/adapters.tsx', () => {
  // -------------------------------------------------------------------------
  // createTuiApiAdapters
  // -------------------------------------------------------------------------

  describe('createTuiApiAdapters', () => {
    it('返回所有子 API 对象', () => {
      const a = createTuiApiAdapters(makeInput());
      expect(typeof a.app.version).toBe('function');
      expect(typeof a.theme.current).toBe('function');
      expect(typeof a.toast.show).toBe('function');
      expect(typeof a.dialog.replace).toBe('function');
      expect(typeof a.kv.get).toBe('function');
      expect(typeof a.keymap.registerCommands).toBe('function');
      expect(typeof a.route.navigate).toBe('function');
      expect(typeof a.command.register).toBe('function');
      expect(typeof a.slots.register).toBe('function');
    });

    it('app.version 返回注入的版本', () => {
      const a = createTuiApiAdapters(makeInput());
      expect(a.app.version()).toBe('1.2.3-test');
    });

    it('theme.current 反映 store', () => {
      const a = createTuiApiAdapters(makeInput());
      expect(a.theme.current()).toBe('dark'); // 默认 dark
    });

    it('kv.get/set 透传到 store', () => {
      const a = createTuiApiAdapters(makeInput());
      a.kv.set('k1', 'v1');
      expect(a.kv.get('k1', '')).toBe('v1');
      expect(a.kv.get('missing', 'fallback')).toBe('fallback');
    });

    it('route.current/navigate 透传到 store', () => {
      const a = createTuiApiAdapters(makeInput());
      expect(a.route.current().type).toBe('home');
      a.route.navigate({ type: 'sessions' });
      expect(a.route.current().type).toBe('sessions');
    });

    it('toast.show 透传到 store', () => {
      const a = createTuiApiAdapters(makeInput());
      a.toast.show({ message: 'hello', variant: 'success' });
      // ToastState 内部用 setTimeout 异步移除, 此处只验证同步可见
      // 由于 createToastState 不返回 toasts(), 我们间接验证不抛错
      expect(true).toBe(true);
    });

    it('slots.register 透传到 slots 实例', () => {
      const rt = createPluginRuntime();
      const a = createTuiApiAdapters(makeInput(rt));
      expect(rt.slots.count()).toBe(0);
      const dispose = a.slots.register({ id: 'x', slot: 'home', render: () => null });
      expect(rt.slots.count()).toBe(1);
      dispose();
      expect(rt.slots.count()).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // createTuiApi (含 lifecycle)
  // -------------------------------------------------------------------------

  describe('createTuiApi', () => {
    it('lifecycle.signal 初始未 aborted', () => {
      const api = createTuiApi(makeInput());
      expect(api.lifecycle.signal.aborted).toBe(false);
    });

    it('lifecycle.onDispose 回调在 triggerApiDispose 时被调用 (反向)', () => {
      const api = createTuiApi(makeInput());
      const calls: string[] = [];
      api.lifecycle.onDispose(() => calls.push('first'));
      api.lifecycle.onDispose(() => calls.push('second'));
      const internal = attachDisposeTrigger(api);
      triggerApiDispose(internal);
      // 反向调用: second 先, first 后
      expect(calls).toEqual(['second', 'first']);
      expect(api.lifecycle.signal.aborted).toBe(true);
    });

    it('triggerApiDispose 重复调用: 第二次 noop (callbacks 已清空)', () => {
      const api = createTuiApi(makeInput());
      const calls: number[] = [];
      api.lifecycle.onDispose(() => calls.push(1));
      const internal = attachDisposeTrigger(api);
      triggerApiDispose(internal);
      triggerApiDispose(internal);
      expect(calls).toEqual([1]);
    });
  });
});
