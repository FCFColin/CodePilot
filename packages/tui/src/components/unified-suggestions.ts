// components/unified-suggestions.ts - 统一建议合并 (命令/文件/skill)
//
// 设计:
// - UnifiedSuggestion: 统一建议结构 (kind/display/description/icon/aliases/onSelect)
// - scoreUnified(query, s): 模糊评分 (display + aliases + description 综合匹配)
// - unifySuggestions(sources, query): 合并多源 → 去重 → 评分 → 排序 → 截取
// - fromSlashCommands / fromFiles / fromSkills: 源适配器
//
// 纯函数模块, 无副作用, 直接供组件与测试复用。

import type { FileSuggestion } from '../hooks/file-suggestions';
import type { CommandSlashEntry } from '../keymap';

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type SuggestionKind = 'command' | 'file' | 'skill';

export interface UnifiedSuggestion {
  readonly kind: SuggestionKind;
  /** 显示文本 (如 "/sessions" / "package.json" / ":build") */
  readonly display: string;
  readonly description?: string;
  readonly icon: string;
  readonly aliases?: ReadonlyArray<string>;
  readonly onSelect?: () => void;
}

export interface SuggestionSource {
  readonly kind: SuggestionKind;
  readonly suggestions: ReadonlyArray<UnifiedSuggestion>;
}

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 统一建议默认最大显示数 */
export const UNIFIED_SUGGESTION_MAX_VISIBLE = 20;

/** 低于此分数的建议不显示 */
export const UNIFIED_SUGGESTION_MIN_SCORE = 0;

// ---------------------------------------------------------------------------
// 模糊评分 (与 CommandPalette.fuzzyScore / PromptAutocomplete.scoreCandidate 协同)
// ---------------------------------------------------------------------------

function isSubsequence(query: string, target: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) qi++;
  }
  return qi === query.length;
}

/**
 * 统一建议评分:
 * - display 完全匹配 100 / 前缀 75 / 包含 50 / 子序列 15
 * - 别名匹配略低 (80/55/30), description 包含 20
 * - 不匹配返回 -1
 */
export function scoreUnified(query: string, suggestion: UnifiedSuggestion): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const display = suggestion.display.toLowerCase();
  if (display === q) return 100;
  if (display.startsWith(q)) return 75;
  if (display.includes(q)) return 50;

  for (const alias of suggestion.aliases ?? []) {
    const a = alias.toLowerCase();
    if (a === q) return 80;
    if (a.startsWith(q)) return 55;
    if (a.includes(q)) return 30;
  }

  if (suggestion.description) {
    const desc = suggestion.description.toLowerCase();
    if (desc.includes(q)) return 20;
  }

  return isSubsequence(q, display) ? 15 : -1;
}

// ---------------------------------------------------------------------------
// 去重 + 合并 + 排序
// ---------------------------------------------------------------------------

/** 去重键: kind + display (小写), 同类同显示文本视为重复。 */
function dedupeKey(s: UnifiedSuggestion): string {
  return `${s.kind}:${s.display.toLowerCase()}`;
}

export interface UnifyOptions {
  readonly maxVisible?: number;
  readonly minScore?: number;
}

/**
 * 合并多个建议源 → 去重 → 按 query 评分 → 排序 → 截取。
 * 排序规则: 分数降序, 同分按 display 字典序。
 */
export function unifySuggestions(
  sources: ReadonlyArray<SuggestionSource>,
  query: string,
  opts: UnifyOptions = {},
): UnifiedSuggestion[] {
  const maxVisible = opts.maxVisible ?? UNIFIED_SUGGESTION_MAX_VISIBLE;
  const minScore = opts.minScore ?? UNIFIED_SUGGESTION_MIN_SCORE;
  const seen = new Set<string>();
  const merged: UnifiedSuggestion[] = [];

  for (const src of sources) {
    for (const s of src.suggestions) {
      const key = dedupeKey(s);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(s);
    }
  }

  return merged
    .map((s) => ({ s, score: scoreUnified(query, s) }))
    .filter((x) => x.score >= minScore)
    .sort((a, b) => b.score - a.score || a.s.display.localeCompare(b.s.display))
    .slice(0, maxVisible)
    .map((x) => x.s);
}

// ---------------------------------------------------------------------------
// 源适配器: 将各源数据结构转为 UnifiedSuggestion[]
// ---------------------------------------------------------------------------

const COMMAND_ICON = '⌘';
const FILE_ICON_FALLBACK = '📄';
const SKILL_ICON = '⚡';

/** 从 slash 命令 (CommandSlashEntry) 转换。 */
export function fromSlashCommands(cmds: ReadonlyArray<CommandSlashEntry>): UnifiedSuggestion[] {
  return cmds.map((c) => ({
    kind: 'command' as const,
    display: c.display,
    description: c.description,
    icon: COMMAND_ICON,
    aliases: c.aliases,
    onSelect: c.onSelect,
  }));
}

/** 从文件建议 (FileSuggestion) 转换。 */
export function fromFiles(files: ReadonlyArray<FileSuggestion>): UnifiedSuggestion[] {
  return files.map((f) => ({
    kind: 'file' as const,
    display: f.name,
    description: f.type === 'dir' ? '目录' : f.path,
    icon: f.icon || FILE_ICON_FALLBACK,
  }));
}

/** Skill 建议输入结构 */
export interface SkillEntry {
  readonly name: string;
  readonly description?: string;
  readonly onSelect?: () => void;
}

/** 从 skill 列表转换; display 自动补 ":" 前缀。 */
export function fromSkills(skills: ReadonlyArray<SkillEntry>): UnifiedSuggestion[] {
  return skills.map((sk) => ({
    kind: 'skill' as const,
    display: sk.name.startsWith(':') ? sk.name : `:${sk.name}`,
    description: sk.description,
    icon: SKILL_ICON,
    onSelect: sk.onSelect,
  }));
}
