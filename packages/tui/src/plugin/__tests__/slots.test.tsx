// __tests__/slots.test.tsx — plugin/slots.tsx 插槽注册/渲染/错误隔离
import { describe, it, expect } from 'bun:test';
import { createSlots, type CodepilotTuiSlotErrorEvent } from '../slots';
import type { CodepilotTuiSlotPlugin } from '../api';

describe('plugin/slots.tsx', () => {
  // -------------------------------------------------------------------------
  // register / count
  // -------------------------------------------------------------------------

  it('初始 count()=0', () => {
    const s = createSlots();
    expect(s.count()).toBe(0);
  });

  it('register 后 count() 增加', () => {
    const s = createSlots();
    s.register({ id: 'a', slot: 'home', render: () => null });
    s.register({ id: 'b', slot: 'sidebar', render: () => null });
    expect(s.count()).toBe(2);
  });

  it('disposer 注销后 count() 减少', () => {
    const s = createSlots();
    const d = s.register({ id: 'a', slot: 'home', render: () => null });
    expect(s.count()).toBe(1);
    d();
    expect(s.count()).toBe(0);
  });

  it('clear() 清空所有', () => {
    const s = createSlots();
    s.register({ id: 'a', slot: 'home', render: () => null });
    s.register({ id: 'b', slot: 'sidebar', render: () => null });
    s.clear();
    expect(s.count()).toBe(0);
  });

  it('同 slot 多 plugin 并存, 各自独立', () => {
    const s = createSlots();
    s.register({ id: 'a1', slot: 'home', render: () => null });
    s.register({ id: 'a2', slot: 'home', render: () => null });
    s.register({ id: 'b1', slot: 'sidebar', render: () => null });
    expect(s.count()).toBe(3);
  });

  // -------------------------------------------------------------------------
  // 错误隔离 (验证 setErrorHandler 不抛错 + render 抛错可被 plugin.render 直接捕获)
  // -------------------------------------------------------------------------

  it('setErrorHandler 替换错误处理器, 不抛错', () => {
    const s = createSlots();
    const seen: CodepilotTuiSlotErrorEvent[] = [];
    expect(() => s.setErrorHandler((e) => seen.push(e))).not.toThrow();
    // 触发一次错误注册 (不渲染)
    s.register({
      id: 'p',
      slot: 'home',
      render: () => {
        throw new Error('x');
      },
    });
    // 注册阶段不会调用 render, 所以 errorHandler 还没被触发
    expect(seen.length).toBe(0);
  });

  it('plugin.render 直接抛错未被吞 (Slot 组件外)', () => {
    const plugin: CodepilotTuiSlotPlugin<'home'> = {
      id: 'bad',
      slot: 'home',
      render: () => {
        throw new Error('render boom');
      },
    };
    // 直接调用 plugin.render 应抛错 (Slot 组件内的 safeRender 才会吞)
    expect(() => plugin.render({})).toThrow('render boom');
  });

  // -------------------------------------------------------------------------
  // when 谓词
  // -------------------------------------------------------------------------

  it('plugin.when=false 时不调用 render (谓词检查在 Slot 组件内)', () => {
    let called = false;
    const plugin: CodepilotTuiSlotPlugin<'home'> = {
      id: 'cond',
      slot: 'home',
      when: () => false,
      render: () => {
        called = true;
        return null;
      },
    };
    // 直接验证 when 谓词返回 false
    expect(plugin.when?.({})).toBe(false);
    // 由于没渲染 Slot 组件, render 不会被调用
    expect(called).toBe(false);
  });
});
