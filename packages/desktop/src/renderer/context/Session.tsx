// context/session.tsx — 会话 Provider (P1-4 迁移自 desktop)
//
// 设计 (与 desktop 原版一致):
//   - 当前活动会话 ID (signal, null 表示未选中)
//   - 会话列表 (signal, 通过 platform.api.listSessions 加载, 按 updatedAt 降序)
//   - refreshSessions: 重新加载会话列表
//   - createSession: 调用 api.createSession() → 刷新列表 → 自动切换到新会话
//   - deleteSession: 调用 api.deleteSession(id) → 从列表移除 → 若删除当前会话则切换到首个
//   - renameSession: 调用 api.updateSession(id, { title }) → 更新列表中的标题
//   - selectSession: 切换当前活动会话
//
// 与 desktop 原版差异:
//   - 类型从 ElectronAPI 改为 PlatformAPI (平台无关)
//   - SessionInfo 使用 app 包本地定义 (不依赖 desktop 类型)
//   - 其余逻辑 1:1 迁移

import { createSignal, createContext, useContext, onMount, type ParentProps } from 'solid-js';
import { usePlatform, type PlatformSessionEntry } from './Platform';

/** 会话信息 (title 已兜底为非空字符串)。 */
export interface SessionInfo {
  readonly id: string;
  readonly title: string;
  readonly updatedAt?: number | string;
}

export interface SessionContextValue {
  /** 会话列表 (按 updatedAt 降序)。 */
  readonly sessions: () => SessionInfo[];
  /** 当前活动会话 ID (null 表示未选中)。 */
  readonly currentSessionId: () => string | null;
  /** 是否正在加载会话列表。 */
  readonly isLoading: () => boolean;
  /** sidecar 是否已就绪。 */
  readonly isReady: () => boolean;
  /** 切换活动会话。 */
  readonly selectSession: (id: string) => void;
  /** 重新加载会话列表。 */
  readonly refreshSessions: () => Promise<void>;
  /** 新建会话 (创建后自动切换)。 */
  readonly createSession: () => Promise<void>;
  /** 删除会话 (删除当前会话时自动切换到首个)。 */
  readonly deleteSession: (id: string) => Promise<void>;
  /** 重命名会话。 */
  readonly renameSession: (id: string, title: string) => Promise<void>;
}

const SessionContext = createContext<SessionContextValue>();

/** 默认会话标题 (后端未返回 title 或为空时使用)。 */
const DEFAULT_SESSION_TITLE = '(未命名会话)';

/**
 * 获取会话上下文。
 * 必须在 SessionProvider 内部调用, 否则抛错。
 */
export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used within SessionProvider');
  }
  return ctx;
}

/** 将后端返回的会话条目映射为 SessionInfo (title 兜底)。 */
function toSessionInfo(s: PlatformSessionEntry): SessionInfo {
  return {
    id: s.id,
    title: s.title && s.title.length > 0 ? s.title : DEFAULT_SESSION_TITLE,
    updatedAt: s.updatedAt,
  };
}

/** 将 updatedAt (number | string) 转为毫秒时间戳用于排序。 */
function toMillis(v: number | string): number {
  if (typeof v === 'number') return v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

/** 按 updatedAt 降序排序 (最新在前, 无 updatedAt 排末尾)。 */
function sortByUpdatedAtDesc(list: SessionInfo[]): SessionInfo[] {
  return [...list].sort((a, b) => {
    const ta = a.updatedAt ? toMillis(a.updatedAt) : 0;
    const tb = b.updatedAt ? toMillis(b.updatedAt) : 0;
    return tb - ta;
  });
}

/**
 * Session Provider — 会话状态管理 + CRUD 操作。
 * 挂载时自动加载会话列表。
 *
 * 依赖: 必须在 PlatformProvider 内部使用 (通过 usePlatform 获取 api)。
 */
export function SessionProvider(props: ParentProps) {
  const platform = usePlatform();
  const [currentSessionId, setCurrentSessionId] = createSignal<string | null>(null);
  const [sessions, setSessions] = createSignal<SessionInfo[]>([]);
  const [isLoading, setIsLoading] = createSignal(true);
  const [isReady, setIsReady] = createSignal(false);

  /** 重新加载会话列表 (保留 currentSessionId 不变)，支持重试。 */
  async function refreshSessions(retryCount = 0): Promise<void> {
    if (retryCount === 0) {
      setIsLoading(true);
    }
    try {
      const raw = await platform.api.listSessions();
      setSessions(sortByUpdatedAtDesc(raw.map(toSessionInfo)));
      setIsLoading(false);
    } catch (err) {
      console.warn('[Session] listSessions failed', err);
      if (retryCount < 2) {
        setTimeout(() => {
          void refreshSessions(retryCount + 1);
        }, 2000);
        return;
      }
      setSessions([]);
      setIsLoading(false);
    }
  }

  /** 新建会话 → 刷新列表 → 自动切换到新会话。 */
  async function createSession(): Promise<void> {
    try {
      const { id } = await platform.api.createSession();
      // 刷新列表以获取完整字段 (updatedAt 等), 再切换到新会话
      await refreshSessions();
      setCurrentSessionId(id);
    } catch (err) {
      console.warn('[Session] createSession failed', err);
    }
  }

  /** 删除会话 → 从列表移除 → 若删除当前会话则切换到首个。 */
  async function deleteSession(id: string): Promise<void> {
    try {
      await platform.api.deleteSession(id);
      let nextFirst: string | null = null;
      setSessions((prev) => {
        const filtered = prev.filter((s) => s.id !== id);
        nextFirst = filtered.length > 0 ? filtered[0]!.id : null;
        return filtered;
      });
      setCurrentSessionId((cur) => (cur === id ? nextFirst : cur));
    } catch (err) {
      console.warn('[Session] deleteSession failed', err);
    }
  }

  /** 重命名会话 → 调用 updateSession → 更新列表中的 title。 */
  async function renameSession(id: string, title: string): Promise<void> {
    const trimmed = title.trim();
    if (trimmed.length === 0) return;
    try {
      await platform.api.updateSession(id, { title: trimmed });
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: trimmed } : s)));
    } catch (err) {
      console.warn('[Session] renameSession failed', err);
    }
  }

  /** 切换活动会话。 */
  function selectSession(id: string): void {
    setCurrentSessionId(id);
  }

  // 挂载时先等待 sidecar 就绪，再加载会话列表
  onMount(() => {
    void (async () => {
      try {
        await platform.api.awaitInitialization();
        setIsReady(true);
        await refreshSessions();
      } catch (err) {
        console.error('[Session] awaitInitialization failed', err);
        setIsLoading(false);
      }
    })();
  });

  const value: SessionContextValue = {
    sessions,
    currentSessionId,
    isLoading,
    isReady,
    selectSession,
    refreshSessions,
    createSession,
    deleteSession,
    renameSession,
  };

  return <SessionContext.Provider value={value}>{props.children}</SessionContext.Provider>;
}
