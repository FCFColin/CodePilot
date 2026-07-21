// components/PromptAutocomplete.tsx - 输入自动补全
// 设计: 在 InputBar 输入 / 触发时, 显示候选命令/路径列表, 模糊匹配排序
//

import { For, Show, createMemo, createSignal } from 'solid-js';
import { useTheme } from './context';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 最大显示候选数 (默认 8) */
export const AUTOCOMPLETE_MAX_VISIBLE = 8;

/** 候选项最小分数 (低于此分不显示) */
export const AUTOCOMPLETE_MIN_SCORE = 0;

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export interface AutocompleteCandidate {
  /** 显示文本 (如 "/sessions") */
  readonly display: string;
  /** 描述 (可选) */
  readonly description?: string;
  /** 别名列表 (可选) */
  readonly aliases?: ReadonlyArray<string>;
  /** 选中时回调 (可选) */
  readonly onSelect?: () => void;
}

// ---------------------------------------------------------------------------
// 模糊匹配工具 (与 CommandPalette fuzzyScore 协同, 简化版)
// ---------------------------------------------------------------------------

export function scoreCandidate(query: string, candidate: AutocompleteCandidate): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const display = candidate.display.toLowerCase();
  if (display === q) return 100;
  if (display.startsWith(q)) return 75;
  if (display.includes(q)) return 50;
  // 别名匹配
  for (const alias of candidate.aliases ?? []) {
    const aliasLower = alias.toLowerCase();
    if (aliasLower === q) return 80;
    if (aliasLower.startsWith(q)) return 55;
    if (aliasLower.includes(q)) return 30;
  }
  // subsequence 匹配
  let qi = 0;
  for (let i = 0; i < display.length && qi < q.length; i++) {
    if (display[i] === q[qi]) qi++;
  }
  if (qi === q.length) return 10;
  return -1;
}

// ---------------------------------------------------------------------------
// PromptAutocomplete 组件
// ---------------------------------------------------------------------------

export interface PromptAutocompleteProps {
  /** 当前查询 (用户输入) */
  readonly query: string;
  /** 候选列表 */
  readonly candidates: ReadonlyArray<AutocompleteCandidate>;
  /** 最大显示数 (默认 8) */
  readonly maxVisible?: number;
  /** 选中回调 */
  readonly onSelect?: (candidate: AutocompleteCandidate) => void;
}

export function PromptAutocomplete(props: PromptAutocompleteProps) {
  const theme = useTheme();
  const maxVisible = () => props.maxVisible ?? AUTOCOMPLETE_MAX_VISIBLE;
  const ranked = createMemo(() => {
    const q = props.query;
    return props.candidates
      .map((c) => ({ candidate: c, score: scoreCandidate(q, c) }))
      .filter((x) => x.score >= AUTOCOMPLETE_MIN_SCORE)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxVisible())
      .map((x) => x.candidate);
  });
  const [selectedIdx, setSelectedIdx] = createSignal(0);

  return (
    <Show when={ranked().length > 0}>
      <box flexDirection="column" borderStyle="single" borderColor={theme.colors().borderActive}>
        <For each={ranked()}>
          {(c, i) => (
            <Show when={i() === selectedIdx()} fallback={<text fg={theme.colors().text}>{c.display}</text>}>
              <text bg={theme.colors().backgroundElement} fg={theme.colors().text}>
                {c.display}
              </text>
            </Show>
          )}
        </For>
      </box>
    </Show>
  );
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount 周期)
// ---------------------------------------------------------------------------

export interface PromptAutocompleteController {
  readonly selectedIdx: () => number;
  readonly ranked: () => ReadonlyArray<AutocompleteCandidate>;
  readonly move: (direction: 1 | -1) => void;
  readonly reset: () => void;
  readonly select: () => AutocompleteCandidate | undefined;
  readonly rank: (
    query: string,
    candidates: ReadonlyArray<AutocompleteCandidate>,
  ) => ReadonlyArray<AutocompleteCandidate>;
}

export function createPromptAutocompleteController(
  opts: { candidates?: ReadonlyArray<AutocompleteCandidate>; maxVisible?: number } = {},
): PromptAutocompleteController {
  const maxVisible = opts.maxVisible ?? AUTOCOMPLETE_MAX_VISIBLE;
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [ranked, setRanked] = createSignal<ReadonlyArray<AutocompleteCandidate>>(
    opts.candidates ?? [],
  );

  const rank = (
    query: string,
    candidates: ReadonlyArray<AutocompleteCandidate>,
  ): ReadonlyArray<AutocompleteCandidate> => {
    return candidates
      .map((c) => ({ candidate: c, score: scoreCandidate(query, c) }))
      .filter((x) => x.score >= AUTOCOMPLETE_MIN_SCORE)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxVisible)
      .map((x) => x.candidate);
  };

  return {
    selectedIdx,
    ranked,
    move: (direction: 1 | -1) => {
      const list = ranked();
      if (list.length === 0) return;
      setSelectedIdx((i) => {
        const next = i + direction;
        if (next < 0) return list.length - 1;
        if (next >= list.length) return 0;
        return next;
      });
    },
    reset: () => {
      setSelectedIdx(0);
      setRanked(opts.candidates ?? []);
    },
    select: () => ranked()[selectedIdx()],
    rank,
  };
}
