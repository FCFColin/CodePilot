// context/__tests__/tabs.test.ts — TabsProvider 状态逻辑测试 (P3-1)
//
// 直接测试 createTabsStore (纯逻辑, 无需渲染 SolidJS 组件 / 无需 DOM)。
// 覆盖:
//   - openTab: 草稿/会话 Tab 创建, 复用去重, 活动 Tab 设置
//   - closeTab: 移除, 活动 Tab 相邻切换, 末尾 Tab 关闭, 草稿 onBeforeClose 确认
//   - setActiveTab: 切换 + 未知 id 忽略
//   - updateTabTitle: 更新 + 空 title 忽略 + 未知 id 忽略
//   - 路由辅助函数: draftHref / sessionHref / tabHref

import { describe, expect, it } from 'bun:test';
import { createTabsStore, draftHref, sessionHref, tabHref, type TabInfo } from '../tabs';

describe('createTabsStore — openTab', () => {
  it('openTab() 无参创建草稿 Tab 并设为活动', () => {
    const tabs = createTabsStore();
    const id = tabs.openTab();

    expect(tabs.tabs()).toHaveLength(1);
    const tab = tabs.tabs()[0]!;
    expect(tab.id).toBe(id);
    expect(tab.isDraft).toBe(true);
    expect(tab.draftId).toBeDefined();
    expect(tab.draftId!.length).toBeGreaterThan(0);
    expect(tab.sessionId).toBeUndefined();
    expect(tab.title).toBe('新会话');
    expect(tab.createdAt).toBeGreaterThan(0);
    expect(tabs.activeTabId()).toBe(id);
  });

  it('openTab(sessionId) 创建会话 Tab 并设为活动', () => {
    const tabs = createTabsStore();
    const id = tabs.openTab('sess-1', '我的会话');

    expect(tabs.tabs()).toHaveLength(1);
    const tab = tabs.tabs()[0]!;
    expect(tab.id).toBe(id);
    expect(tab.isDraft).toBe(false);
    expect(tab.sessionId).toBe('sess-1');
    expect(tab.draftId).toBeUndefined();
    expect(tab.title).toBe('我的会话');
    expect(tabs.activeTabId()).toBe(id);
  });

  it('openTab(sessionId) 无 title 时使用默认标题', () => {
    const tabs = createTabsStore();
    tabs.openTab('sess-1');

    expect(tabs.tabs()[0]!.title).toBe('新会话');
  });

  it('openTab(sessionId) 对已存在的同 sessionId Tab 复用不重复创建', () => {
    const tabs = createTabsStore();
    const id1 = tabs.openTab('sess-1', '标题A');
    // 中间插入另一个 Tab
    tabs.openTab('sess-2', '标题B');
    // 再次打开 sess-1
    const id1Again = tabs.openTab('sess-1', '标题A-新');

    expect(tabs.tabs()).toHaveLength(2);
    expect(id1Again).toBe(id1);
    // 复用时设为活动
    expect(tabs.activeTabId()).toBe(id1);
  });

  it('多次 openTab() 创建多个草稿 Tab, 各有独立 draftId', () => {
    const tabs = createTabsStore();
    const id1 = tabs.openTab();
    const id2 = tabs.openTab();

    expect(tabs.tabs()).toHaveLength(2);
    expect(id1).not.toBe(id2);
    const t1 = tabs.tabs()[0]!;
    const t2 = tabs.tabs()[1]!;
    expect(t1.draftId).not.toBe(t2.draftId);
    // 最后创建的为活动
    expect(tabs.activeTabId()).toBe(id2);
  });
});

describe('createTabsStore — closeTab', () => {
  it('closeTab 移除指定 Tab', async () => {
    const tabs = createTabsStore();
    const id = tabs.openTab('sess-1');

    const result = await tabs.closeTab(id);

    expect(result).toBe(true);
    expect(tabs.tabs()).toHaveLength(0);
  });

  it('closeTab 未知 id 返回 false', async () => {
    const tabs = createTabsStore();
    const result = await tabs.closeTab('nonexistent');
    expect(result).toBe(false);
  });

  it('关闭活动 Tab 时切换到右侧相邻 Tab', async () => {
    const tabs = createTabsStore();
    const id1 = tabs.openTab('sess-1'); // 活动
    const id2 = tabs.openTab('sess-2'); // 活动
    const id3 = tabs.openTab('sess-3'); // 活动
    // 切回 id2 使其活动, 关闭后应切到 id3 (右侧)
    tabs.setActiveTab(id2);

    await tabs.closeTab(id2);

    expect(tabs.tabs()).toHaveLength(2);
    expect(tabs.activeTabId()).toBe(id3);
    expect(id1).toBeDefined();
  });

  it('关闭活动 Tab (末尾) 时切换到左侧相邻 Tab', async () => {
    const tabs = createTabsStore();
    tabs.openTab('sess-1');
    tabs.openTab('sess-2');
    const id3 = tabs.openTab('sess-3'); // 活动 (末尾)

    await tabs.closeTab(id3);

    expect(tabs.tabs()).toHaveLength(2);
    // 末尾关闭 → 左侧 (sess-2)
    expect(tabs.activeTabId()).not.toBe(id3);
    expect(tabs.activeTabId()).toBe(tabs.tabs()[1]!.id);
  });

  it('关闭最后一个 Tab 时 activeTabId 为 null', async () => {
    const tabs = createTabsStore();
    const id = tabs.openTab();

    await tabs.closeTab(id);

    expect(tabs.tabs()).toHaveLength(0);
    expect(tabs.activeTabId()).toBeNull();
  });

  it('关闭非活动 Tab 不改变 activeTabId', async () => {
    const tabs = createTabsStore();
    const id1 = tabs.openTab('sess-1');
    const id2 = tabs.openTab('sess-2'); // 活动

    await tabs.closeTab(id1);

    expect(tabs.tabs()).toHaveLength(1);
    expect(tabs.activeTabId()).toBe(id2);
  });
});

describe('createTabsStore — closeTab 草稿确认', () => {
  it('草稿 Tab + onBeforeClose 返回 false 中止关闭', async () => {
    const tabs = createTabsStore({ onBeforeClose: () => false });
    const id = tabs.openTab(); // 草稿

    const result = await tabs.closeTab(id);

    expect(result).toBe(false);
    expect(tabs.tabs()).toHaveLength(1);
    expect(tabs.activeTabId()).toBe(id);
  });

  it('草稿 Tab + onBeforeClose 返回 true 允许关闭', async () => {
    const tabs = createTabsStore({ onBeforeClose: () => true });
    const id = tabs.openTab(); // 草稿

    const result = await tabs.closeTab(id);

    expect(result).toBe(true);
    expect(tabs.tabs()).toHaveLength(0);
  });

  it('草稿 Tab + onBeforeClose 异步返回 false 中止关闭', async () => {
    const tabs = createTabsStore({
      onBeforeClose: async () => false,
    });
    const id = tabs.openTab(); // 草稿

    const result = await tabs.closeTab(id);

    expect(result).toBe(false);
    expect(tabs.tabs()).toHaveLength(1);
  });

  it('会话 Tab 关闭时不触发 onBeforeClose', async () => {
    let called = false;
    const tabs = createTabsStore({
      onBeforeClose: () => {
        called = true;
        return false;
      },
    });
    const id = tabs.openTab('sess-1'); // 会话 Tab (非草稿)

    const result = await tabs.closeTab(id);

    expect(result).toBe(true);
    expect(called).toBe(false);
    expect(tabs.tabs()).toHaveLength(0);
  });

  it('草稿 Tab + 无 onBeforeClose 配置时直接关闭', async () => {
    const tabs = createTabsStore();
    const id = tabs.openTab(); // 草稿

    const result = await tabs.closeTab(id);

    expect(result).toBe(true);
    expect(tabs.tabs()).toHaveLength(0);
  });

  it('onBeforeClose 回调接收被关闭的 TabInfo', async () => {
    let received: TabInfo | undefined;
    const tabs = createTabsStore({
      onBeforeClose: (tab) => {
        received = tab;
        return true;
      },
    });
    const id = tabs.openTab(); // 草稿

    await tabs.closeTab(id);

    expect(received).toBeDefined();
    expect(received!.id).toBe(id);
    expect(received!.isDraft).toBe(true);
  });
});

describe('createTabsStore — setActiveTab', () => {
  it('setActiveTab 切换活动 Tab', () => {
    const tabs = createTabsStore();
    const id1 = tabs.openTab('sess-1');
    tabs.openTab('sess-2'); // 活动
    expect(tabs.activeTabId()).not.toBe(id1);

    tabs.setActiveTab(id1);

    expect(tabs.activeTabId()).toBe(id1);
  });

  it('setActiveTab 未知 id 时忽略 (不改变活动)', () => {
    const tabs = createTabsStore();
    const id = tabs.openTab('sess-1');

    tabs.setActiveTab('nonexistent');

    expect(tabs.activeTabId()).toBe(id);
  });
});

describe('createTabsStore — updateTabTitle', () => {
  it('updateTabTitle 更新指定 Tab 的标题', () => {
    const tabs = createTabsStore();
    const id = tabs.openTab('sess-1', '旧标题');

    tabs.updateTabTitle(id, '新标题');

    expect(tabs.tabs()[0]!.title).toBe('新标题');
  });

  it('updateTabTitle 空白 title 时忽略', () => {
    const tabs = createTabsStore();
    const id = tabs.openTab('sess-1', '原标题');

    tabs.updateTabTitle(id, '   ');

    expect(tabs.tabs()[0]!.title).toBe('原标题');
  });

  it('updateTabTitle 未知 id 时忽略', () => {
    const tabs = createTabsStore();
    tabs.openTab('sess-1', '原标题');

    tabs.updateTabTitle('nonexistent', '新标题');

    expect(tabs.tabs()[0]!.title).toBe('原标题');
  });

  it('updateTabTitle trim 前后空白', () => {
    const tabs = createTabsStore();
    const id = tabs.openTab('sess-1');

    tabs.updateTabTitle(id, '  带空格的标题  ');

    expect(tabs.tabs()[0]!.title).toBe('带空格的标题');
  });
});

describe('createTabsStore — 综合场景', () => {
  it('多 Tab 打开/切换/关闭保留状态', async () => {
    const tabs = createTabsStore();
    // 打开 3 个会话 Tab
    const a = tabs.openTab('sess-a', 'A');
    const b = tabs.openTab('sess-b', 'B');
    const c = tabs.openTab('sess-c', 'C');
    expect(tabs.tabs()).toHaveLength(3);

    // 切换到 B
    tabs.setActiveTab(b);
    expect(tabs.activeTabId()).toBe(b);

    // 更新 B 的标题
    tabs.updateTabTitle(b, 'B-已更新');
    expect(tabs.tabs().find((t) => t.id === b)!.title).toBe('B-已更新');

    // 关闭 B (活动) → 切到 C (右侧)
    await tabs.closeTab(b);
    expect(tabs.tabs()).toHaveLength(2);
    expect(tabs.activeTabId()).toBe(c);

    // A 和 C 仍存在
    const remaining = tabs.tabs().map((t) => t.id);
    expect(remaining).toContain(a);
    expect(remaining).toContain(c);
    expect(remaining).not.toContain(b);
  });

  it('草稿转正场景: 关闭草稿后打开同 sessionId 的会话 Tab', async () => {
    const tabs = createTabsStore({ onBeforeClose: () => true });
    // 1. 创建草稿 Tab
    const draftId = tabs.openTab();
    expect(tabs.tabs()[0]!.isDraft).toBe(true);

    // 2. 关闭草稿
    await tabs.closeTab(draftId);
    expect(tabs.tabs()).toHaveLength(0);

    // 3. 打开会话 Tab (草稿转正后)
    const sessionId = tabs.openTab('real-sess', '真实会话');
    expect(tabs.tabs()[0]!.isDraft).toBe(false);
    expect(tabs.tabs()[0]!.sessionId).toBe('real-sess');
    expect(tabs.activeTabId()).toBe(sessionId);
  });
});

describe('路由辅助函数', () => {
  it('draftHref 生成 /new-session?draftId= 路由', () => {
    expect(draftHref('d-123')).toBe('/new-session?draftId=d-123');
  });

  it('draftHref 对特殊字符进行编码', () => {
    expect(draftHref('a&b c')).toBe('/new-session?draftId=a%26b%20c');
  });

  it('sessionHref 生成 /session/:id 路由', () => {
    expect(sessionHref('sess-1')).toBe('/session/sess-1');
  });

  it('sessionHref 对特殊字符进行编码', () => {
    expect(sessionHref('s/1?x')).toBe('/session/s%2F1%3Fx');
  });

  it('tabHref 对草稿 Tab 返回 draftHref', () => {
    const tab: TabInfo = {
      id: 't1',
      title: '新会话',
      isDraft: true,
      draftId: 'd-1',
      createdAt: 0,
    };
    expect(tabHref(tab)).toBe('/new-session?draftId=d-1');
  });

  it('tabHref 对会话 Tab 返回 sessionHref', () => {
    const tab: TabInfo = {
      id: 't1',
      sessionId: 'sess-1',
      title: '我的会话',
      isDraft: false,
      createdAt: 0,
    };
    expect(tabHref(tab)).toBe('/session/sess-1');
  });
});
