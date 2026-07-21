/**
 * 命令面板共享类型与纯函数（TUI + Desktop 共用）— Task 4.4
 *
 * 此文件不导出任何渲染原语（保留在各自包），仅包含：
 * - 类型：Command / CommandCategory / CommandFilterOptions
 * - 纯函数：isSubsequenceMatch / scoreCommand / filterCommands / sortCommands
 *
 * 字段命名采用 Desktop 的 CommandItem 风格（id/label/description/icon/keywords/hidden），
 * 因为它更通用且 Kobalte 友好。TUI 的 `Command` 类型（name/title/category/slashName/...）
 * 通过 `tuiCommandToShared` 适配器转换；TUI CommandPalette.tsx 内部调用 shared 函数时
 * 适配为 shared.Command。
 *
 * 评分算法采用 Desktop 的版本（subsequence + 首字母 + 连续 + keywords），
 * TUI 原有的简化版本被替换为 shared 版本以统一两端行为。
 */

// ============================================================================
// 类型
// ============================================================================

/**
 * 命令分类 — 与 TUI keymap/commands.ts 的 CommandCategory 对齐。
 *
 * 额外 `(string & {})` 允许自定义分类字符串（Desktop Kobalte 不限分类）。
 */
export type CommandCategory =
  | 'System'
  | 'Session'
  | 'Workspace'
  | 'Agent'
  | 'Provider'
  | 'Input'
  | (string & {});

/**
 * 命令面板的命令项（通用结构，TUI/Desktop 通过适配器映射）。
 *
 * 字段语义：
 * - TUI Command: name → id, title → label, category → category, slashName + slashAliases → keywords
 * - Desktop CommandItem: id → id, label → label, description → description, keywords → keywords
 */
export interface Command {
  /** 唯一标识（TUI: name; Desktop: id）。 */
  readonly id: string;
  /** 显示标签（TUI: title; Desktop: label）。 */
  readonly label: string;
  /** 分类（TUI: category; Desktop: 可选）。 */
  readonly category?: CommandCategory;
  /** 描述（可选，用于辅助显示 / 搜索）。 */
  readonly description?: string;
  /** 图标（可选）。 */
  readonly icon?: string;
  /** 搜索关键词（TUI: slashName + slashAliases; Desktop: keywords）。 */
  readonly keywords?: readonly string[];
  /** 是否隐藏（隐藏默认不显示，query 非空时仍参与匹配）。 */
  readonly hidden?: boolean;
}

/** 命令过滤选项。 */
export interface CommandFilterOptions {
  /** 结果最大数量（默认无限制）。 */
  readonly maxResults?: number;
  /**
   * 当 query 为空时是否排除 hidden 命令（默认 true）。
   * query 非空时 hidden 命令始终参与匹配。
   */
  readonly excludeHiddenWhenEmptyQuery?: boolean;
  /** 自定义排除的命令 id 列表（如 command.palette.show 自身）。 */
  readonly excludeIds?: readonly string[];
}

// ============================================================================
// 模糊匹配（纯函数）
// ============================================================================

/**
 * Subsequence match — 判断 query 是否为 text 的子序列（非连续匹配）。
 *
 * 大小写不敏感。空 query 视为匹配。
 *
 * @example
 *   isSubsequenceMatch("thm", "Switch theme") // true
 *   isSubsequenceMatch("xyz", "Switch theme") // false
 */
export function isSubsequenceMatch(query: string, text: string): boolean {
  if (query.length === 0) return true;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let qi = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++;
  }
  return qi === q.length;
}

// ============================================================================
// 评分（纯函数）
// ============================================================================

/**
 * 计算命令与 query 的模糊匹配评分。
 *
 * 评分策略（越高越优，0 表示不匹配）：
 * - 子序列匹配 label: base 1
 * - 首字母命中 (query[0] == label[0]): +2
 * - 连续字符对: 每对 +1
 * - keywords 中包含 query (子串): +3 (或在不匹配 label 时给 1)
 *
 * 空 query 返回 0（不参与排序）。
 *
 * @example
 *   scoreCommand({ id: "theme.switch", label: "Switch theme", keywords: ["themes"] }, "theme") // > 0
 *   scoreCommand({ id: "x", label: "Switch theme" }, "xyz") // 0
 */
export function scoreCommand(command: Command, query: string): number {
  if (query.length === 0) return 0;
  const q = query.toLowerCase();
  const l = command.label.toLowerCase();
  const kwHit = command.keywords?.some((kw) => kw.toLowerCase().includes(q));

  if (!isSubsequenceMatch(q, l)) {
    // label 不匹配时, keyword 命中给最低分
    return kwHit ? 1 : 0;
  }

  let score = 1;

  // 首字母命中加分
  if (l[0] === q[0]) score += 2;

  // keywords 完整包含加分
  if (kwHit) score += 3;

  // 连续匹配加分
  let qi = 1;
  let consecutive = 0;
  for (let ti = 1; ti < l.length && qi < q.length; ti++) {
    if (l[ti] === q[qi]) {
      if (l[ti - 1] === q[qi - 1]) consecutive++;
      qi++;
    }
  }
  score += consecutive;

  return score;
}

// ============================================================================
// 过滤（纯函数）
// ============================================================================

/**
 * 过滤命令列表 — 应用排除规则 + 模糊匹配 + 排序 + 限量。
 *
 * 步骤：
 * 1. 排除 excludeIds 中的命令
 * 2. query 为空时排除 hidden（除非 excludeHiddenWhenEmptyQuery=false）
 * 3. 用 isSubsequenceMatch 匹配 label，或 keywords 子串匹配
 * 4. 按 scoreCommand 降序，label 字典序 tiebreaker
 * 5. 限量到 maxResults
 *
 * @example
 *   const filtered = filterCommands(commands, "thm", { maxResults: 20 })
 */
export function filterCommands(
  commands: readonly Command[],
  query: string,
  options?: CommandFilterOptions,
): Command[] {
  const q = query;
  const excludeIds = options?.excludeIds;
  const excludeHidden = options?.excludeHiddenWhenEmptyQuery ?? true;
  const maxResults = options?.maxResults;
  const qLower = q.toLowerCase();

  return commands
    .filter((c) => {
      if (excludeIds?.includes(c.id)) return false;
      if (c.hidden && !q && excludeHidden) return false;
      return true;
    })
    .filter((c) => {
      if (q.length === 0) return true;
      // label 子序列匹配
      if (isSubsequenceMatch(q, c.label)) return true;
      // keywords 子串匹配
      if (c.keywords?.some((kw) => kw.toLowerCase().includes(qLower))) return true;
      return false;
    })
    .map((c) => ({ command: c, score: scoreCommand(c, q) }))
    .sort((a, b) => b.score - a.score || a.command.label.localeCompare(b.command.label))
    .map((entry) => entry.command)
    .slice(0, maxResults);
}

// ============================================================================
// 排序（纯函数）
// ============================================================================

/**
 * 排序命令列表 — 按 scoreCommand 降序，label 字典序 tiebreaker。
 *
 * 不做过滤，仅排序。空 query 时按 label 字典序排序（scoreCommand 返回 0）。
 *
 * @example
 *   const sorted = sortCommands(commands, "theme")
 */
export function sortCommands(commands: readonly Command[], query: string): Command[] {
  return [...commands]
    .map((c) => ({ command: c, score: scoreCommand(c, query) }))
    .sort((a, b) => b.score - a.score || a.command.label.localeCompare(b.command.label))
    .map((entry) => entry.command);
}

// ============================================================================
// TUI Command 适配器（可选 — 便于 TUI 端转换）
// ============================================================================

/**
 * TUI keymap/commands.ts 的 Command 类型（局部结构声明，避免 shared → tui 反向依赖）。
 *
 * 字段与 TUI Command 接口保持一致（run 在此不需要）。
 */
export interface TuiCommandLike {
  readonly name: string;
  readonly title: string;
  readonly category?: CommandCategory;
  readonly slashName?: string;
  readonly slashAliases?: readonly string[];
  readonly hidden?: boolean;
}

/**
 * 把 TUI Command（name/title/slashName/slashAliases）适配为 shared.Command（id/label/keywords）。
 *
 * @example
 *   const sharedCmd = tuiCommandToShared({ name: "theme.switch", title: "Switch theme", slashName: "themes" })
 *   // { id: "theme.switch", label: "Switch theme", keywords: ["themes"] }
 */
export function tuiCommandToShared(cmd: TuiCommandLike): Command {
  const keywords = [...(cmd.slashName ? [cmd.slashName] : []), ...(cmd.slashAliases ?? [])];
  return {
    id: cmd.name,
    label: cmd.title,
    category: cmd.category,
    keywords: keywords.length > 0 ? keywords : undefined,
    hidden: cmd.hidden,
  };
}

/**
 * 批量适配 TUI Command 列表为 shared.Command（过滤 hidden 命令）。
 *
 * @example
 *   const sharedCmds = tuiCommandsToShared(PALETTE_COMMANDS)
 */
export function tuiCommandsToShared(commands: readonly TuiCommandLike[]): Command[] {
  return commands.filter((c) => !c.hidden).map(tuiCommandToShared);
}
