// components/SessionList.tsx - 会话列表
// 对应 OpenCode packages/tui/src/routes/sessions.tsx
// 设计: 展示历史会话列表, 支持模糊搜索 + 选中, controller 维护列表与搜索状态

import { createSignal, createMemo, For, Show } from 'solid-js';
import { useTheme } from './context';

// 单个会话卡片标题最大长度
export const SESSION_TITLE_MAX_LENGTH = 60;
// 列表最大显示数量
export const SESSION_LIST_MAX_VISIBLE = 50;

export interface SessionEntry {
  readonly id: string;
  readonly title?: string;
  readonly updatedAt?: number;
  readonly messageCount?: number;
}

export interface SessionListProps {
  readonly sessions?: ReadonlyArray<SessionEntry>;
  readonly selectedId?: string;
  readonly query?: string;
  readonly onSelect?: (id: string) => void;
}

export function SessionList(props: SessionListProps) {
  const [query, setQuery] = createSignal(props.query ?? '');
  const [selected, setSelected] = createSignal(props.selectedId ?? '');
  const theme = useTheme();

  const filtered = createMemo(() => {
    const q = query().toLowerCase().trim();
    const list = props.sessions ?? [];
    const filteredList = !q
      ? list
      : list.filter(
          (s) => s.id.toLowerCase().includes(q) || (s.title ?? '').toLowerCase().includes(q),
        );
    return filteredList.slice(0, SESSION_LIST_MAX_VISIBLE);
  });

  return (
    <box flexGrow={1} minHeight={0} flexDirection="column" backgroundColor={theme.colors().background} padding={1} {...({ selectable: true } as any)}>
      <text fg={theme.colors().primary}>Sessions ({filtered().length})</text>
      <Show when={query().length > 0}>
        <text fg={theme.colors().textMuted}>filter: {query()}</text>
      </Show>
      <For each={filtered()}>
        {(s) => (
          <text
            fg={s.id === selected() ? theme.colors().background : theme.colors().text}
            bg={s.id === selected() ? theme.colors().primary : undefined}
          >
            [{s.id.slice(0, 6)}] {truncateTitle(s.title ?? '(untitled)')} ({s.messageCount ?? 0}{' '}
            msgs)
          </text>
        )}
      </For>
      <Show when={filtered().length === 0}>
        <text fg={theme.colors().textMuted}>No sessions found</text>
      </Show>
      <input
        value={query()}
        onInput={(e) => setQuery((e as any).value)}
        placeholder="search sessions..."
      />
    </box>
  );
}

function truncateTitle(title: string, max = SESSION_TITLE_MAX_LENGTH): string {
  return title.length > max ? `${title.slice(0, max - 3)}...` : title;
}

/** SessionList controller (用于测试, 不渲染 JSX) */
export function createSessionListController(initial?: {
  sessions?: ReadonlyArray<SessionEntry>;
  selectedId?: string;
}) {
  const [sessions, setSessions] = createSignal<ReadonlyArray<SessionEntry>>(
    initial?.sessions ?? [],
  );
  const [selectedId, setSelectedId] = createSignal<string>(initial?.selectedId ?? '');
  const [query, setQuery] = createSignal<string>('');

  // 使用普通函数而非 createMemo: 在无 reactive root (createRoot) 的测试环境中,
  // createMemo 不会跟踪 signal 变化, 导致 setQuery 后 filtered() 不更新。
  // 普通函数每次调用时重新计算, 保证结果正确。
  const filtered = (): ReadonlyArray<SessionEntry> => {
    const q = query().toLowerCase().trim();
    const list = sessions();
    if (!q) return list;
    return list.filter(
      (s) => s.id.toLowerCase().includes(q) || (s.title ?? '').toLowerCase().includes(q),
    );
  };

  return {
    sessions,
    selectedId,
    query,
    filtered,
    setSessions,
    setQuery,
    select: (id: string) => setSelectedId(id),
    add: (entry: SessionEntry) => setSessions((prev) => [...prev, entry]),
    remove: (id: string) => setSessions((prev) => prev.filter((s) => s.id !== id)),
    clear: () => setSessions([]),
    formatTitle: (title: string, max = SESSION_TITLE_MAX_LENGTH) => truncateTitle(title, max),
    isSelected: (id: string) => id === selectedId(),
  };
}

export type SessionListController = ReturnType<typeof createSessionListController>;
