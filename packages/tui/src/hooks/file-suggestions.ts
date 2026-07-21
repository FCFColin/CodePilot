// hooks/file-suggestions.ts - 文件建议源 (基于当前目录扫描)
//
// 设计:
// - scanDirectory(cwd): 异步扫描当前目录, 返回 FileSuggestion[] (单层, 跳过隐藏)
// - filterAndRankFiles(files, query): 模糊匹配 + 排序 (纯函数, 供测试)
// - useFileSuggestions(cwd, query): SolidJS hook, 响应式 + 防抖
// - globToRegex / matchGlob: glob 模式匹配 (* 和 ?)
//
// 测试策略 (与 DiffViewer.test.ts / InputBar-multiline.test.ts 一致):
// - 纯函数 (scoreFile / filterAndRankFiles / globToRegex / matchGlob / getFileIcon)
//   在无 TTY 环境下直接覆盖; useFileSuggestions hook 由 bun run build 做类型校验。

import { createSignal, createMemo, createEffect, onCleanup, type Accessor } from 'solid-js';
import { readdir } from 'node:fs/promises';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 文件建议最大返回数 */
export const FILE_SUGGESTION_MAX = 50;

/** 目录扫描最大条目数 (扫描上限, 避免大目录性能问题) */
export const FILE_SUGGESTION_SCAN_LIMIT = 200;

/** hook 防抖默认时长 (ms) */
export const FILE_SUGGESTION_DEBOUNCE_MS = 80;

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export interface FileSuggestion {
  /** 相对 cwd 的路径 (单层扫描时等于 name) */
  readonly path: string;
  /** 文件/目录名 */
  readonly name: string;
  /** 条目类型 */
  readonly type: 'file' | 'dir';
  /** 显示图标 */
  readonly icon: string;
}

// ---------------------------------------------------------------------------
// 图标映射
// ---------------------------------------------------------------------------

const DIR_ICON = '📁';
const DEFAULT_FILE_ICON = '📄';

/** 文件扩展名 → 图标 (按优先级降序匹配) */
const FILE_ICONS: ReadonlyArray<{ ext: string; icon: string }> = [
  { ext: '.tsx', icon: '⚛️' },
  { ext: '.ts', icon: '📘' },
  { ext: '.jsx', icon: '⚛️' },
  { ext: '.js', icon: '📜' },
  { ext: '.mjs', icon: '📜' },
  { ext: '.json', icon: '🔧' },
  { ext: '.md', icon: '📝' },
  { ext: '.markdown', icon: '📝' },
  { ext: '.css', icon: '🎨' },
  { ext: '.html', icon: '🌐' },
  { ext: '.yml', icon: '⚙️' },
  { ext: '.yaml', icon: '⚙️' },
  { ext: '.toml', icon: '⚙️' },
  { ext: '.sh', icon: '🖥️' },
];

/** 根据文件名返回显示图标 */
export function getFileIcon(name: string): string {
  const lower = name.toLowerCase();
  for (const { ext, icon } of FILE_ICONS) {
    if (lower.endsWith(ext)) return icon;
  }
  return DEFAULT_FILE_ICON;
}

// ---------------------------------------------------------------------------
// glob 模式匹配 (支持 * 和 ?, 大小写不敏感)
// ---------------------------------------------------------------------------

/** 将 glob 模式 (* 和 ?) 转为正则; 其他正则元字符会被转义。 */
export function globToRegex(pattern: string): RegExp {
  let re = '';
  for (const ch of pattern) {
    if (ch === '*') re += '.*';
    else if (ch === '?') re += '.';
    else if ('\\^$.+()|{}[]'.includes(ch)) re += '\\' + ch;
    else re += ch;
  }
  return new RegExp(`^${re}$`, 'i');
}

/** 用 glob 模式匹配文件名; 空 pattern 视为全匹配。 */
export function matchGlob(name: string, pattern: string): boolean {
  if (!pattern) return true;
  return globToRegex(pattern).test(name);
}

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
 * 文件建议评分:
 * - 完全匹配 100 / 前缀匹配 75 / 路径包含 50 / 名称包含 40 / 子序列 15 / 否则 -1
 */
export function scoreFile(query: string, file: FileSuggestion): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const name = file.name.toLowerCase();
  const path = file.path.toLowerCase();
  if (name === q) return 100;
  if (name.startsWith(q)) return 75;
  if (path.includes(q)) return 50;
  if (name.includes(q)) return 40;
  return isSubsequence(q, name) ? 15 : -1;
}

// ---------------------------------------------------------------------------
// 纯函数: 过滤 + 排序 (供测试与 hook 复用)
// ---------------------------------------------------------------------------

/** 按 query 过滤 + 排序文件建议, 截取前 max 条。 */
export function filterAndRankFiles(
  files: ReadonlyArray<FileSuggestion>,
  query: string,
  max: number = FILE_SUGGESTION_MAX,
): FileSuggestion[] {
  return files
    .map((f) => ({ file: f, score: scoreFile(query, f) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score || a.file.name.localeCompare(b.file.name))
    .slice(0, max)
    .map((x) => x.file);
}

// ---------------------------------------------------------------------------
// 异步目录扫描 (单层)
// ---------------------------------------------------------------------------

export interface ScanOptions {
  /** 是否包含隐藏条目 (以 . 开头); 默认 false */
  readonly includeHidden?: boolean;
  /** 扫描条目上限; 默认 FILE_SUGGESTION_SCAN_LIMIT */
  readonly limit?: number;
}

/**
 * 异步扫描 cwd 目录 (单层), 返回 FileSuggestion[]。
 * 读取失败时返回空数组 (静默, 与 HistoryProvider 一致)。
 */
export async function scanDirectory(
  cwd: string,
  opts: ScanOptions = {},
): Promise<FileSuggestion[]> {
  const includeHidden = opts.includeHidden ?? false;
  const limit = opts.limit ?? FILE_SUGGESTION_SCAN_LIMIT;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(cwd, { withFileTypes: true });
  } catch {
    return [];
  }
  const result: FileSuggestion[] = [];
  for (const entry of entries) {
    if (result.length >= limit) break;
    if (!includeHidden && entry.name.startsWith('.')) continue;
    // 跳过非常规条目 (符号链接按 isDirectory 判定归类)
    const type: 'file' | 'dir' = entry.isDirectory() ? 'dir' : 'file';
    result.push({
      path: entry.name,
      name: entry.name,
      type,
      icon: type === 'dir' ? DIR_ICON : getFileIcon(entry.name),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// SolidJS hook: useFileSuggestions(cwd, query)
// ---------------------------------------------------------------------------

export interface UseFileSuggestionsOptions {
  readonly includeHidden?: boolean;
  readonly maxVisible?: number;
  readonly debounceMs?: number;
}

/**
 * 响应式文件建议 hook: 当 cwd 或 query 变化时自动重新扫描/过滤。
 * - cwd 变化 → 异步重扫 (版本号防竞态)
 * - query 变化 → 防抖后更新过滤
 */
export function useFileSuggestions(
  cwd: Accessor<string>,
  query: Accessor<string>,
  opts: UseFileSuggestionsOptions = {},
): Accessor<FileSuggestion[]> {
  const maxVisible = opts.maxVisible ?? FILE_SUGGESTION_MAX;
  const debounceMs = opts.debounceMs ?? FILE_SUGGESTION_DEBOUNCE_MS;
  const [files, setFiles] = createSignal<FileSuggestion[]>([]);
  const [debouncedQuery, setDebouncedQuery] = createSignal(query());
  let timer: ReturnType<typeof setTimeout> | null = null;
  let scanVersion = 0;

  // cwd 变化 → 重扫 (版本号丢弃过期结果)
  createEffect(() => {
    const dir = cwd();
    const myVersion = ++scanVersion;
    void scanDirectory(dir, {
      includeHidden: opts.includeHidden,
    }).then((scanned) => {
      if (myVersion !== scanVersion) return;
      setFiles(scanned);
    });
  });

  // query 变化 → 防抖
  createEffect(() => {
    const q = query();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => setDebouncedQuery(q), debounceMs);
  });

  onCleanup(() => {
    if (timer) clearTimeout(timer);
  });

  return createMemo(() => filterAndRankFiles(files(), debouncedQuery(), maxVisible));
}
