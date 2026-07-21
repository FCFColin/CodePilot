// components/PromptHistoryView.tsx - 输入历史查看器
// 设计: 显示 PromptHistory Provider 中的历史输入列表, 支持模糊搜索 + 选择回填
//

import { For, Show, createMemo, createSignal } from 'solid-js';
import { useTheme } from './context';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 历史条目最大显示数 */
export const HISTORY_VIEW_MAX_VISIBLE = 20;

/** 单条历史最大显示长度 (字符) */
export const HISTORY_ENTRY_MAX_LENGTH = 80;

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export interface HistoryEntry {
  /** 输入文本 */
  readonly input: string;
  /** 时间戳 (可选, ms since epoch) */
  readonly timestamp?: number;
  /** 模式 (可选) */
  readonly mode?: 'normal' | 'shell';
}

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

/** 截断超长历史条目 (超过 maxLen 时末尾加省略号) */
export function truncateHistoryEntry(
  text: string,
  maxLen: number = HISTORY_ENTRY_MAX_LENGTH,
): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, Math.max(0, maxLen - 3)) + '...';
}

/** 格式化时间戳为 HH:MM:SS */
export function formatHistoryTimestamp(ts: number): string {
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

/** 模糊搜索历史 (子串匹配, 大小写不敏感) */
export function searchHistory(
  query: string,
  entries: ReadonlyArray<HistoryEntry>,
): ReadonlyArray<HistoryEntry> {
  if (!query) return entries;
  const q = query.toLowerCase();
  return entries.filter((e) => e.input.toLowerCase().includes(q));
}

// ---------------------------------------------------------------------------
// PromptHistoryView 组件
// ---------------------------------------------------------------------------

export interface PromptHistoryViewProps {
  /** 历史条目列表 */
  readonly entries: ReadonlyArray<HistoryEntry>;
  /** 搜索查询 (默认空, 显示全部) */
  readonly query?: string;
  /** 最大显示数 (默认 20) */
  readonly maxVisible?: number;
  /** 选中回调 */
  readonly onSelect?: (entry: HistoryEntry) => void;
}

export function PromptHistoryView(props: PromptHistoryViewProps) {
  const theme = useTheme();
  const maxVisible = () => props.maxVisible ?? HISTORY_VIEW_MAX_VISIBLE;
  const filtered = createMemo(() => {
    const matched = searchHistory(props.query ?? '', props.entries);
    return matched.slice(0, maxVisible());
  });
  const [selectedIdx, setSelectedIdx] = createSignal(0);

  return (
    <box flexDirection="column" borderStyle="single" borderColor={theme.colors().borderActive} paddingX={1}>
      <text fg={theme.colors().primary}>Prompt History ({filtered().length})</text>
      <For each={filtered()}>
        {(entry, i) => (
          <Show
            when={i() === selectedIdx()}
            fallback={
              <text fg={theme.colors().text}>
                <Show when={entry.timestamp}>{formatHistoryTimestamp(entry.timestamp!)} </Show>
                {truncateHistoryEntry(entry.input)}
              </text>
            }
          >
            <text bg={theme.colors().backgroundElement} fg={theme.colors().text}>
              <Show when={entry.timestamp}>{formatHistoryTimestamp(entry.timestamp!)} </Show>
              {truncateHistoryEntry(entry.input)}
            </text>
          </Show>
        )}
      </For>
      <Show when={filtered().length === 0}>
        <text fg={theme.colors().textMuted}>(no history)</text>
      </Show>
    </box>
  );
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount 周期)
// ---------------------------------------------------------------------------

export interface PromptHistoryViewController {
  readonly selectedIdx: () => number;
  readonly filtered: () => ReadonlyArray<HistoryEntry>;
  readonly query: () => string;
  readonly setQuery: (q: string) => void;
  readonly move: (direction: 1 | -1) => void;
  readonly reset: () => void;
  readonly select: () => HistoryEntry | undefined;
}

export function createPromptHistoryViewController(
  opts: { entries?: ReadonlyArray<HistoryEntry>; maxVisible?: number } = {},
): PromptHistoryViewController {
  const maxVisible = opts.maxVisible ?? HISTORY_VIEW_MAX_VISIBLE;
  const [query, setQuery] = createSignal('');
  const [selectedIdx, setSelectedIdx] = createSignal(0);

  const filtered = () => {
    const matched = searchHistory(query(), opts.entries ?? []);
    return matched.slice(0, maxVisible);
  };

  return {
    selectedIdx,
    filtered,
    query,
    setQuery,
    move: (direction: 1 | -1) => {
      const list = filtered();
      if (list.length === 0) return;
      setSelectedIdx((i) => {
        const next = i + direction;
        if (next < 0) return list.length - 1;
        if (next >= list.length) return 0;
        return next;
      });
    },
    reset: () => {
      setQuery('');
      setSelectedIdx(0);
    },
    select: () => filtered()[selectedIdx()],
  };
}
