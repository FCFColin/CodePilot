// __tests__/api.test.tsx — plugin/api.tsx 类型层 + 路由/slot 注册表测试
import { describe, it, expect } from 'bun:test';
import {
  CodepilotTuiPluginError,
  createPluginRoutes,
  createSlotRegistry,
  type CodepilotTuiSlotPlugin,
} from '../api';

describe('plugin/api.tsx', () => {
  // -------------------------------------------------------------------------
  // createPluginRoutes
  // -------------------------------------------------------------------------

  describe('createPluginRoutes', () => {
    it('初始状态 list() 为空', () => {
      const r = createPluginRoutes();
      expect(r.list()).toEqual([]);
      expect(r.get('foo')).toBeUndefined();
    });

    it('register 后 get 返回最后一个 render', () => {
      const r = createPluginRoutes();
      const dispose = r.register([{ name: 'demo', render: () => null }]);
      expect(r.list()).toEqual(['demo']);
      expect(typeof r.get('demo')).toBe('function');
      dispose();
      expect(r.list()).toEqual([]);
      expect(r.get('demo')).toBeUndefined();
    });

    it('同名多插件注册: get 返回最后一个 (后注册覆盖)', () => {
      const r = createPluginRoutes();
      const disposeA = r.register([{ name: 'x', render: () => 'a' }]);
      const disposeB = r.register([{ name: 'x', render: () => 'b' }]);
      expect(r.get('x')?.({})).toBe('b');
      disposeB();
      // B 注销后, A 仍存在
      expect(r.get('x')?.({})).toBe('a');
      disposeA();
      expect(r.get('x')).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // createSlotRegistry
  // -------------------------------------------------------------------------

  describe('createSlotRegistry', () => {
    it('初始 entries() 为空', () => {
      const r = createSlotRegistry();
      expect(r.entries('home')).toEqual([]);
    });

    it('register 后 entries() 返回 plugin, revision 递增', () => {
      const r = createSlotRegistry();
      const before = r.revision();
      const plugin: CodepilotTuiSlotPlugin<'home'> = {
        id: 'p1',
        slot: 'home',
        render: () => null,
      };
      r.register(plugin);
      expect(r.revision()).toBeGreaterThan(before);
      const entries = r.entries('home');
      expect(entries.length).toBe(1);
      expect(entries[0]!.id).toBe('p1');
    });

    it('disposer 注销后 entries() 不再返回该 plugin', () => {
      const r = createSlotRegistry();
      const dispose = r.register({
        id: 'p2',
        slot: 'sidebar',
        render: () => null,
      });
      expect(r.entries('sidebar').length).toBe(1);
      dispose();
      expect(r.entries('sidebar').length).toBe(0);
    });

    it('同名 plugin 重复注册: 后者覆盖前者', () => {
      const r = createSlotRegistry();
      r.register({ id: 'dup', slot: 'home', render: () => null });
      r.register({ id: 'dup', slot: 'home', render: () => null });
      expect(r.entries('home').length).toBe(1);
    });

    it('clear() 清空所有 slot', () => {
      const r = createSlotRegistry();
      r.register({ id: 'a', slot: 'home', render: () => null });
      r.register({ id: 'b', slot: 'sidebar', render: () => null });
      r.clear();
      expect(r.entries('home')).toEqual([]);
      expect(r.entries('sidebar')).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // CodepilotTuiPluginError
  // -------------------------------------------------------------------------

  describe('CodepilotTuiPluginError', () => {
    it('携带 pluginId + cause', () => {
      const cause = new Error('inner');
      const err = new CodepilotTuiPluginError('my-plugin', 'boom', cause);
      expect(err.pluginId).toBe('my-plugin');
      expect(err.cause).toBe(cause);
      expect(err.message).toContain('my-plugin');
      expect(err.message).toContain('boom');
      expect(err.name).toBe('CodepilotTuiPluginError');
    });
  });
});
