// components/prompt-autocomplete.tsx - 增强版输入自动补全
//
// 设计:
// - PromptAutocompleteEnhanced: 增强版组件 (区别于 PromptAutocomplete.tsx 基础版)
//   * Props: { query, cwd, onSelect(suggestion), onClose, slashCommands, skills, ... }
//   * 触发规则: query 以 "/" -> command; 以 "@" / "./" / 含 "/" -> file; 以 ":" -> skill
//   * 合并建议源 -> unifySuggestions 去重排序 -> 渲染 OpenTUI <text> 列表
//   * Tab 接受 / Esc 关闭 / 上下导航 (通过控制器方法暴露, 由 keymap 外部接线)
// - createPromptAutocompleteEnhancedController: 纯逻辑控制器 (供测试, 无需 TTY)
//
// 测试策略 (与 DiffViewer.test.ts / InputBar-multiline.test.ts 一致):
// - @opentui/solid 渲染需 TTY, 组件层由 bun run build (tsc --noEmit) 类型校验
// - 纯函数 + 控制器在无 TTY 环境直接覆盖

import { For, Show, createMemo, createSignal, createEffect, type Accessor } from 'solid-js';
import { useTheme } from './context';
import { useFileSuggestions } from '../hooks/file-suggestions';
import {
  unifySuggestions,
  fromSlashCommands,
  fromFiles,
  fromSkills,
  type UnifiedSuggestion,
  type SuggestionSource,
  type SkillEntry,
} from './unified-suggestions';
import type { CommandSlashEntry } from '../keymap';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 增强版补全默认最大显示数 */
export const PROMPT_AUTOCOMPLETE_MAX_VISIBLE = 8;

/** 触发符: 命令 */
export const TRIGGER_COMMAND = '/';

/** 触发符: 文件 (前缀集合) */
export const FILE_TRIGGER_PREFIXES = ['@', './'] as const;

/** 触发符: skill */
export const TRIGGER_SKILL = ':';

// ---------------------------------------------------------------------------
// 触发规则: 根据 query 决定启用哪些源
// ---------------------------------------------------------------------------

export interface TriggerFlags {
  readonly command: boolean;
  readonly file: boolean;
  readonly skill: boolean;
}

/**
 * 根据 query 判定启用的建议源:
 * - "/" 开头 -> command
 * - "@" / "./" 开头, 或含 "/" (路径) -> file
 * - ":" 开头 -> skill
 * - 其他 -> 全部关闭
 */
export function detectTriggers(query: string): TriggerFlags {
  return {
    command: query.startsWith(TRIGGER_COMMAND),
    file:
      FILE_TRIGGER_PREFIXES.some((p) => query.startsWith(p)) ||
      (query.includes('/') && !query.startsWith(TRIGGER_COMMAND)),
    skill: query.startsWith(TRIGGER_SKILL),
  };
}

/** 从触发符推断当前用于匹配的 query 子串 (去掉前缀符)。 */
export function stripTrigger(query: string): string {
  if (query.startsWith(TRIGGER_COMMAND)) return query.slice(TRIGGER_COMMAND.length);
  if (query.startsWith(TRIGGER_SKILL)) return query.slice(TRIGGER_SKILL.length);
  for (const p of FILE_TRIGGER_PREFIXES) {
    if (query.startsWith(p)) return query.slice(p.length);
  }
  return query;
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface PromptAutocompleteEnhancedProps {
  /** 当前查询 (用户输入) */
  readonly query: string;
  /** 当前工作目录 (文件建议扫描根) */
  readonly cwd: string;
  /** 选中建议回调 */
  readonly onSelect?: (suggestion: UnifiedSuggestion) => void;
  /** 关闭回调 (Esc 触发) */
  readonly onClose?: () => void;
  /** slash 命令列表 (默认空, 通常由 InputBar 通过 useCommandSlashes 传入) */
  readonly slashCommands?: ReadonlyArray<CommandSlashEntry>;
  /** skill 列表 */
  readonly skills?: ReadonlyArray<SkillEntry>;
  /** 最大显示数 (默认 8) */
  readonly maxVisible?: number;
  /** 是否扫描隐藏文件 */
  readonly includeHiddenFiles?: boolean;
}

/** 渲染单条建议的显示文本 (图标 + display + 可选 description)。 */
function renderLine(s: UnifiedSuggestion): string {
  return s.description ? `${s.icon} ${s.display} - ${s.description}` : `${s.icon} ${s.display}`;
}

// ---------------------------------------------------------------------------
// PromptAutocompleteEnhanced 组件
// ---------------------------------------------------------------------------

export function PromptAutocompleteEnhanced(props: PromptAutocompleteEnhancedProps) {
  const theme = useTheme();
  const maxVisible = () => props.maxVisible ?? PROMPT_AUTOCOMPLETE_MAX_VISIBLE;
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [open, setOpen] = createSignal(true);

  // 文件建议 hook (响应式, 跟随 cwd / query)
  const cwdAccessor: Accessor<string> = () => props.cwd;
  const queryAccessor: Accessor<string> = () => props.query;
  const files = useFileSuggestions(cwdAccessor, queryAccessor, {
    includeHidden: props.includeHiddenFiles,
    maxVisible: maxVisible() * 2,
  });

  // 建议源: 按 query 触发符动态启用
  const sources = createMemo<ReadonlyArray<SuggestionSource>>(() => {
    const flags = detectTriggers(props.query);
    const list: SuggestionSource[] = [];
    if (flags.command) {
      list.push({ kind: 'command', suggestions: fromSlashCommands(props.slashCommands ?? []) });
    }
    if (flags.file) {
      list.push({ kind: 'file', suggestions: fromFiles(files()) });
    }
    if (flags.skill) {
      list.push({ kind: 'skill', suggestions: fromSkills(props.skills ?? []) });
    }
    return list;
  });

  // 排序后的建议 (用去掉触发符的子串匹配, 更精准)
  const ranked = createMemo(() =>
    unifySuggestions(sources(), stripTrigger(props.query), { maxVisible: maxVisible() }),
  );

  // query 变化时重置选中
  let lastQuery = props.query;
  createEffect(() => {
    const q = props.query;
    if (q !== lastQuery) {
      lastQuery = q;
      setOpen(true);
      setSelectedIdx(0);
    }
  });

  // 空结果时自动关闭
  createEffect(() => {
    if (ranked().length === 0) setOpen(false);
  });

  return (
    <Show when={open() && ranked().length > 0}>
      <box flexDirection="column" borderStyle="single" borderColor={theme.colors().borderActive}>
        <For each={ranked()}>
          {(s, i) => (
            <Show when={i() === selectedIdx()} fallback={<text fg={theme.colors().text}>{renderLine(s)}</text>}>
              <text bg={theme.colors().backgroundElement} fg={theme.colors().text}>
                {renderLine(s)}
              </text>
            </Show>
          )}
        </For>
        <text fg={theme.colors().textMuted}>Tab accept / Esc close</text>
      </box>
    </Show>
  );
}

// ---------------------------------------------------------------------------
// 控制器 (纯逻辑, 供测试, 不依赖 TTY/renderer)
// ---------------------------------------------------------------------------

export interface PromptAutocompleteEnhancedController {
  readonly ranked: () => ReadonlyArray<UnifiedSuggestion>;
  readonly selectedIdx: () => number;
  readonly move: (direction: 1 | -1) => void;
  readonly reset: () => void;
  readonly select: () => UnifiedSuggestion | undefined;
  readonly rank: (
    query: string,
    sources: ReadonlyArray<SuggestionSource>,
  ) => ReadonlyArray<UnifiedSuggestion>;
}

/**
 * 创建增强版补全控制器 (纯逻辑, 命令式信号, 不依赖 reactive root).
 * - rank(query, sources): 用 stripTrigger + unifySuggestions 计算排序结果, 同时更新内部 ranked
 * - move / select / reset: 选中态导航 (环形)
 *
 * 与 createPromptAutocompleteController (基础版) 模式一致, 便于无 TTY 测试。
 */
export function createPromptAutocompleteEnhancedController(
  opts: { maxVisible?: number } = {},
): PromptAutocompleteEnhancedController {
  const maxVisible = opts.maxVisible ?? PROMPT_AUTOCOMPLETE_MAX_VISIBLE;
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [ranked, setRanked] = createSignal<ReadonlyArray<UnifiedSuggestion>>([]);

  const rank = (
    query: string,
    sources: ReadonlyArray<SuggestionSource>,
  ): ReadonlyArray<UnifiedSuggestion> => {
    const result = unifySuggestions(sources, stripTrigger(query), { maxVisible });
    setRanked(result);
    setSelectedIdx(0);
    return result;
  };

  return {
    selectedIdx,
    ranked,
    rank,
    move: (direction) => {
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
      setRanked([]);
    },
    select: () => ranked()[selectedIdx()],
  };
}
