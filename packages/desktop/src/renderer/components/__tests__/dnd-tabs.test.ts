// dnd-tabs.test.ts — P3-9 DndTabs 拖放排序纯逻辑测试
//
// 覆盖:
//   - reorderArray: 元素移动 (前→后 / 后→前 / 相邻 / 同位置 / 越界 / 空数组)
//   - isValidReorder: 校验 (有效 / 同位置 / 越界 / 空列表)
//   - clampIndex: 边界约束 (正常 / 负数 / 越界 / 空列表)
//   - 集成场景: Tab 列表拖放重排 (验收标准)
//
// 注: 仅测试纯函数 (从 dnd-tabs-utils.ts 导入), 不渲染组件 —
// dnd-tabs.tsx 动态 import @dnd-kit/solid, 包未安装 / 无 DOM 环境下无法加载
// (遵循 command-palette-utils / dialog-utils 既有约定)。

import { describe, it, expect } from 'bun:test';
import { reorderArray, isValidReorder, clampIndex, type DndTabItem } from '../dnd-tabs-utils';

// ─── 测试数据 ──────────────────────────────────────────────────────────

function makeTabs(ids: string[]): DndTabItem[] {
  return ids.map((id) => ({ id, title: `Tab-${id}` }));
}

// ─── reorderArray ─────────────────────────────────────────────────────

describe('P3-9 reorderArray 元素移动', () => {
  it('前→后: B(1) 拖到末尾(3) → [A,C,D,B]', () => {
    const result = reorderArray(['A', 'B', 'C', 'D'], 1, 3);
    expect(result).toEqual(['A', 'C', 'D', 'B']);
  });

  it('后→前: D(3) 拖到首位(0) → [D,A,B,C]', () => {
    const result = reorderArray(['A', 'B', 'C', 'D'], 3, 0);
    expect(result).toEqual(['D', 'A', 'B', 'C']);
  });

  it('相邻右移: A(0) → 1 → [B,A,C,D]', () => {
    const result = reorderArray(['A', 'B', 'C', 'D'], 0, 1);
    expect(result).toEqual(['B', 'A', 'C', 'D']);
  });

  it('相邻左移: B(1) → 0 → [B,A,C,D]', () => {
    const result = reorderArray(['A', 'B', 'C', 'D'], 1, 0);
    expect(result).toEqual(['B', 'A', 'C', 'D']);
  });

  it('同位置 (from===to) 返回原数组副本 (内容相等但为新数组)', () => {
    const original = ['A', 'B', 'C'];
    const result = reorderArray(original, 1, 1);
    expect(result).toEqual(['A', 'B', 'C']);
    expect(result).not.toBe(original); // 新数组, 不修改原数组
  });

  it('不修改原数组', () => {
    const original = ['A', 'B', 'C', 'D'];
    reorderArray(original, 0, 2);
    expect(original).toEqual(['A', 'B', 'C', 'D']);
  });

  it('from 越界返回原数组副本', () => {
    expect(reorderArray(['A', 'B'], 5, 0)).toEqual(['A', 'B']);
    expect(reorderArray(['A', 'B'], -1, 0)).toEqual(['A', 'B']);
  });

  it('to 越界返回原数组副本', () => {
    expect(reorderArray(['A', 'B'], 0, 5)).toEqual(['A', 'B']);
    expect(reorderArray(['A', 'B'], 0, -1)).toEqual(['A', 'B']);
  });

  it('空数组返回空数组', () => {
    expect(reorderArray([], 0, 0)).toEqual([]);
  });

  it('单元素同位置返回单元素', () => {
    expect(reorderArray(['A'], 0, 0)).toEqual(['A']);
  });

  it('Tab 对象列表重排', () => {
    const tabs = makeTabs(['a', 'b', 'c']);
    const result = reorderArray(tabs, 2, 0);
    expect(result.map((t) => t.id)).toEqual(['c', 'a', 'b']);
    // 原数组不变
    expect(tabs.map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });
});

// ─── isValidReorder ───────────────────────────────────────────────────

describe('P3-9 isValidReorder 校验', () => {
  it('有效重排 (from!==to, 均在范围内) 返回 true', () => {
    expect(isValidReorder(0, 2, 4)).toBe(true);
    expect(isValidReorder(3, 0, 4)).toBe(true);
  });

  it('同位置返回 false (无需重排)', () => {
    expect(isValidReorder(1, 1, 4)).toBe(false);
    expect(isValidReorder(0, 0, 1)).toBe(false);
  });

  it('from 越界返回 false', () => {
    expect(isValidReorder(-1, 0, 4)).toBe(false);
    expect(isValidReorder(4, 0, 4)).toBe(false);
  });

  it('to 越界返回 false', () => {
    expect(isValidReorder(0, -1, 4)).toBe(false);
    expect(isValidReorder(0, 4, 4)).toBe(false);
  });

  it('空列表返回 false', () => {
    expect(isValidReorder(0, 0, 0)).toBe(false);
  });

  it('length 为负返回 false', () => {
    expect(isValidReorder(0, 1, -1)).toBe(false);
  });
});

// ─── clampIndex ───────────────────────────────────────────────────────

describe('P3-9 clampIndex 边界约束', () => {
  it('正常范围内的索引原样返回', () => {
    expect(clampIndex(0, 4)).toBe(0);
    expect(clampIndex(2, 4)).toBe(2);
    expect(clampIndex(3, 4)).toBe(3);
  });

  it('负数夹紧到 0', () => {
    expect(clampIndex(-1, 4)).toBe(0);
    expect(clampIndex(-100, 4)).toBe(0);
  });

  it('越界夹紧到 length-1', () => {
    expect(clampIndex(4, 4)).toBe(3);
    expect(clampIndex(100, 4)).toBe(3);
  });

  it('length<=0 返回 0', () => {
    expect(clampIndex(0, 0)).toBe(0);
    expect(clampIndex(5, 0)).toBe(0);
    expect(clampIndex(5, -1)).toBe(0);
  });

  it('单元素列表索引夹紧到 0', () => {
    expect(clampIndex(0, 1)).toBe(0);
    expect(clampIndex(5, 1)).toBe(0);
  });
});

// ─── 集成: Tab 拖放重排 (验收标准) ─────────────────────────────────────

describe('P3-9 验收: Tab 列表拖放重排', () => {
  it('拖动第 2 个 Tab 到末尾 → 顺序更新', () => {
    const tabs = makeTabs(['a', 'b', 'c', 'd']);
    // 模拟 onDragEnd: initialIndex=1, index=3
    const from = 1;
    const to = 3;
    expect(isValidReorder(from, to, tabs.length)).toBe(true);
    const reordered = reorderArray(tabs, from, to);
    expect(reordered.map((t) => t.id)).toEqual(['a', 'c', 'd', 'b']);
  });

  it('拖动末尾 Tab 到首位 → 顺序更新', () => {
    const tabs = makeTabs(['a', 'b', 'c']);
    const reordered = reorderArray(tabs, 2, 0);
    expect(reordered.map((t) => t.id)).toEqual(['c', 'a', 'b']);
  });

  it('同位置拖放不触发重排 (isValidReorder false)', () => {
    const tabs = makeTabs(['a', 'b', 'c']);
    // 拖回原位: from===to
    expect(isValidReorder(1, 1, tabs.length)).toBe(false);
    // 调用方应据此跳过 onReorder
  });

  it('连续多次拖放累积重排', () => {
    let tabs = makeTabs(['a', 'b', 'c', 'd', 'e']);
    // 第 1 次: a(0) → 2
    tabs = reorderArray(tabs, 0, 2);
    expect(tabs.map((t) => t.id)).toEqual(['b', 'c', 'a', 'd', 'e']);
    // 第 2 次: e(4) → 0
    tabs = reorderArray(tabs, 4, 0);
    expect(tabs.map((t) => t.id)).toEqual(['e', 'b', 'c', 'a', 'd']);
    // 第 3 次: c(2) → 3
    tabs = reorderArray(tabs, 2, 3);
    expect(tabs.map((t) => t.id)).toEqual(['e', 'b', 'a', 'c', 'd']);
  });

  it('Tab id 与顺序保持一致 (拖放后无 id 丢失/重复)', () => {
    const tabs = makeTabs(['a', 'b', 'c', 'd']);
    const reordered = reorderArray(tabs, 1, 3);
    const ids = reordered.map((t) => t.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4); // 无重复
    expect(ids.sort()).toEqual(['a', 'b', 'c', 'd']); // 无丢失
  });
});
