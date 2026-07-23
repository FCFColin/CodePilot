// context/tabs.tsx — 多 Tab 会话模型 (P3-1)
//
// 职责:
//   - 管理 Tab 列表 (会话 Tab + 草稿 Tab)
//   - 活动 Tab id (null 表示无活动 Tab)
//   - openTab(sessionId?): 打开/复用 Tab (sessionId 为空时创建草稿 Tab)
//   - closeTab(tabId): 关闭 Tab (草稿 Tab 通过 onBeforeClose 回调确认)
//   - setActiveTab(tabId): 切换活动 Tab
//   - updateTabTitle(tabId, title): 更新 Tab 标题
//
// 设计要点:
//   - 纯状态管理, 不依赖路由 (路由导航由调用方通过 tabHref/draftHref + useNavigate 完成)
//   - createTabsStore 抽取纯逻辑 (无 JSX / 无组件), 便于单元测试
//   - 草稿 Tab: isDraft=true, draftId 由客户端生成, 关闭时触发确认回调
//   - 关闭活动 Tab 时自动切换到相邻 Tab (与浏览器 Tab 行为一致)
//
// 路由约定:
//   - 会话 Tab → /session/:id
//   - 草稿 Tab  → /new-session?draftId=<draftId>
//
// 与 desktop 原版差异:
//   - desktop 无多 Tab 模型 (U3: 仅单会话 CRUD); 本模块为 P3-1 新增
//   - 参考 opencode packages/app/src/context/tabs.tsx 的 Tab/Draft 设计,
//     但简化: 不含 server 连接 / 持久化 / closed-tabs 栈 / tab-memory

import { createSignal, createContext, useContext, type ParentProps, type JSX } from 'solid-js';

// ─── 类型定义 ───────────────────────────────────────────────────────────

/** Tab 信息。 */
export interface TabInfo {
  /** Tab 唯一 id (客户端生成)。 */
  readonly id: string;
  /** 关联的会话 id (草稿 Tab 为 undefined)。 */
  readonly sessionId?: string;
  /** 显示标题 (会话标题或 "新会话")。 */
  readonly title: string;
  /** 是否为草稿 Tab (尚未落地为真实会话)。 */
  readonly isDraft: boolean;
  /** 草稿 id (仅草稿 Tab, 用于路由 /new-session?draftId=)。 */
  readonly draftId?: string;
  /** 创建时间戳 (毫秒)。 */
  readonly createdAt: number;
}

/** Tabs 上下文值。 */
export interface TabsContextValue {
  /** Tab 列表 (按创建顺序)。 */
  readonly tabs: () => TabInfo[];
  /** 活动 Tab id (null 表示无活动 Tab)。 */
  readonly activeTabId: () => string | null;
  /**
   * 打开 Tab:
   *   - sessionId 提供: 复用已有同 sessionId 的 Tab (不重复创建), 否则新建会话 Tab
   *   - sessionId 为空: 新建草稿 Tab (自动生成 draftId)
   * 新建或复用的 Tab 均设为活动。返回 Tab id。
   */
  readonly openTab: (sessionId?: string, title?: string) => string;
  /**
   * 将活动草稿 Tab 升级为真实会话 Tab (不触发关闭确认)。
   * 返回升级后的 Tab id; 若无活动草稿 Tab 则等同于 openTab(sessionId, title)。
   */
  readonly activateDraftAsSession: (sessionId: string, title: string) => string;
  /**
   * 关闭 Tab:
   *   - 草稿 Tab 且配置了 onBeforeClose 时, 先调用回调; 返回 false 则中止关闭
   *   - 关闭活动 Tab 时自动切换到相邻 Tab (优先右侧, 否则左侧)
   * 返回是否实际关闭 (tabId 不存在或回调拒绝时返回 false)。
   */
  readonly closeTab: (tabId: string) => Promise<boolean>;
  /** 切换活动 Tab (tabId 不存在时忽略)。 */
  readonly setActiveTab: (tabId: string) => void;
  /** 更新 Tab 标题 (tabId 不存在或 title 为空时忽略)。 */
  readonly updateTabTitle: (tabId: string, title: string) => void;
}

// ─── 常量 ───────────────────────────────────────────────────────────────

/** 草稿 Tab / 未命名会话的默认标题。 */
const DEFAULT_TAB_TITLE = '新会话';

// ─── id 生成 (客户端, 单调递增) ─────────────────────────────────────────

let tabIdCounter = 0;
const genTabId = (): string => `tab-${Date.now().toString(36)}-${tabIdCounter++}`;

let draftIdCounter = 0;
const genDraftId = (): string => `draft-${Date.now().toString(36)}-${draftIdCounter++}`;

// ─── 路由辅助 (纯函数, 供调用方导航) ───────────────────────────────────

/** 草稿 Tab 的路由 href (/new-session?draftId=...)。 */
export function draftHref(draftId: string): string {
  return `/new-session?draftId=${encodeURIComponent(draftId)}`;
}

/** 会话 Tab 的路由 href (/session/:id)。 */
export function sessionHref(sessionId: string): string {
  return `/session/${encodeURIComponent(sessionId)}`;
}

/**
 * 任意 Tab 的路由 href。
 * 草稿 Tab → /new-session?draftId=...; 会话 Tab → /session/:id。
 */
export function tabHref(tab: TabInfo): string {
  if (tab.isDraft && tab.draftId) return draftHref(tab.draftId);
  if (tab.sessionId) return sessionHref(tab.sessionId);
  return '/';
}

// ─── createTabsStore (纯逻辑, 便于测试) ───────────────────────────────

export interface CreateTabsStoreOptions {
  /** 关闭草稿 Tab 前的确认回调 (返回 false 中止关闭)。 */
  readonly onBeforeClose?: (tab: TabInfo) => boolean | Promise<boolean>;
}

/**
 * 创建 Tabs 状态 store (纯逻辑, 不含 JSX / 不依赖组件树)。
 *
 * 抽取此函数便于单元测试 (无需渲染 SolidJS 组件, 直接调用 createTabsStore
 * 并断言返回值)。TabsProvider 内部调用此函数并包装为 Context.Provider。
 *
 * 仅使用 createSignal (无 createEffect/createMemo), 无需 reactive owner。
 */
export function createTabsStore(options: CreateTabsStoreOptions = {}): TabsContextValue {
  const [tabs, setTabs] = createSignal<TabInfo[]>([]);
  const [activeTabId, setActiveTabIdSignal] = createSignal<string | null>(null);

  /** 查找 Tab 索引 (按 id)。 */
  const indexOf = (tabId: string): number => tabs().findIndex((t) => t.id === tabId);

  /** 查找 Tab 索引 (按 sessionId)。 */
  const indexOfBySession = (sessionId: string): number =>
    tabs().findIndex((t) => t.sessionId === sessionId);

  const openTab = (sessionId?: string, title?: string): string => {
    // 会话 Tab: 复用已有 (按 sessionId 去重)
    if (sessionId) {
      const existingIdx = indexOfBySession(sessionId);
      if (existingIdx >= 0) {
        const existing = tabs()[existingIdx]!;
        setActiveTabIdSignal(existing.id);
        return existing.id;
      }
    }
    // 新建 Tab
    const resolvedTitle = title && title.length > 0 ? title : DEFAULT_TAB_TITLE;
    const tab: TabInfo = sessionId
      ? {
          id: genTabId(),
          sessionId,
          title: resolvedTitle,
          isDraft: false,
          createdAt: Date.now(),
        }
      : {
          id: genTabId(),
          title: DEFAULT_TAB_TITLE,
          isDraft: true,
          draftId: genDraftId(),
          createdAt: Date.now(),
        };
    setTabs((prev) => [...prev, tab]);
    setActiveTabIdSignal(tab.id);
    return tab.id;
  };

  const activateDraftAsSession = (sessionId: string, title: string): string => {
    // 先检查是否有同 sessionId 的 Tab (复用)
    const existingIdx = indexOfBySession(sessionId);
    if (existingIdx >= 0) {
      const existing = tabs()[existingIdx]!;
      setActiveTabIdSignal(existing.id);
      return existing.id;
    }
    // 查找活动的草稿 Tab
    const activeId = activeTabId();
    const draftIdx = activeId ? indexOf(activeId) : -1;
    const draftTab = draftIdx >= 0 ? tabs()[draftIdx] : null;
    const resolvedTitle = title && title.length > 0 ? title : DEFAULT_TAB_TITLE;

    if (draftTab && draftTab.isDraft) {
      // 将草稿 Tab 升级为真实会话 Tab
      const updatedTab: TabInfo = {
        ...draftTab,
        sessionId,
        title: resolvedTitle,
        isDraft: false,
        draftId: undefined,
      };
      setTabs((prev) => prev.map((t) => (t.id === draftTab.id ? updatedTab : t)));
      setActiveTabIdSignal(draftTab.id);
      return draftTab.id;
    }

    // 没有活动草稿 Tab, 新建一个
    return openTab(sessionId, title);
  };

  const closeTab = async (tabId: string): Promise<boolean> => {
    // 草稿 Tab: 在修改状态前触发 onBeforeClose 确认
    const tabBefore = tabs().find((t) => t.id === tabId);
    if (!tabBefore) return false;
    if (tabBefore.isDraft && options.onBeforeClose) {
      const ok = await options.onBeforeClose(tabBefore);
      if (!ok) return false;
    }

    // 重新查找索引 (await 期间列表可能已变化)
    const idx = indexOf(tabId);
    if (idx < 0) return false;
    const wasActive = activeTabId() === tabId;

    setTabs((prev) => prev.filter((t) => t.id !== tabId));

    if (wasActive) {
      // 移除 idx 后, 原 idx+1 位置左移到 idx; 优先取该位置, 否则取左侧
      const nextList = tabs();
      const next = nextList[idx] ?? nextList[idx - 1] ?? null;
      setActiveTabIdSignal(next ? next.id : null);
    }
    return true;
  };

  const setActiveTab = (tabId: string): void => {
    if (indexOf(tabId) < 0) return;
    setActiveTabIdSignal(tabId);
  };

  const updateTabTitle = (tabId: string, title: string): void => {
    const trimmed = title.trim();
    if (trimmed.length === 0) return;
    const idx = indexOf(tabId);
    if (idx < 0) return;
    if (tabs()[idx]!.title === trimmed) return;
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, title: trimmed } : t)));
  };

  return {
    tabs,
    activeTabId,
    openTab,
    activateDraftAsSession,
    closeTab,
    setActiveTab,
    updateTabTitle,
  };
}

// ─── Tabs 上下文 ───────────────────────────────────────────────────────

const TabsContext = createContext<TabsContextValue>();

/**
 * 获取 Tabs 上下文。
 * 必须在 TabsProvider 内部调用, 否则抛错。
 */
export function useTabs(): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) {
    throw new Error('useTabs must be used within TabsProvider');
  }
  return ctx;
}

/**
 * 可选获取 Tabs 上下文 (未在 TabsProvider 内时返回 null)。
 *
 * 供尚未装配 TabsProvider 的场景降级使用 (P3-1 集成过渡期,
 * app.tsx 由主智能体统一装配, 此 hook 让 SessionPage 在无 Tabs 时仍可工作)。
 */
export function useTabsOptional(): TabsContextValue | null {
  return useContext(TabsContext) ?? null;
}

/** TabsProvider 属性。 */
export interface TabsProviderProps extends ParentProps {
  /** 关闭草稿 Tab 前的确认回调 (返回 false 中止关闭)。 */
  readonly onBeforeClose?: (tab: TabInfo) => boolean | Promise<boolean>;
}

/**
 * Tabs Provider — 多 Tab 会话状态管理。
 *
 * 不依赖路由; 路由导航由调用方通过 tabHref/draftHref + useNavigate 完成。
 * 内部通过 createTabsStore 维护状态 (便于测试)。
 *
 * @example
 * <TabsProvider onBeforeClose={(tab) => window.confirm("关闭草稿?")}>
 *   <AppInterface />
 * </TabsProvider>
 */
export function TabsProvider(props: TabsProviderProps): JSX.Element {
  const value = createTabsStore({ onBeforeClose: props.onBeforeClose });
  return <TabsContext.Provider value={value}>{props.children}</TabsContext.Provider>;
}
