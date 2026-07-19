// command-palette-utils.ts — 命令面板纯逻辑 (P3-2)
//
// 职责:
//   - CommandItem 类型定义
//   - 模糊搜索 (subsequence match + 评分)
//   - tui PALETTE_COMMANDS → CommandItem 适配器
//
// 为何独立成 .ts (而非放在 command-palette.tsx):
//   - command-palette.tsx import @kobalte/core/combobox, 其模块加载会触发
//     solid-js/web 的 client-only API (在 bun test 无 DOM 环境下抛错)。
//   - 遵循项目既有约定 (tui: diff-view.ts + DiffViewer.tsx,
//     tool-diff.ts + ToolCallView.tsx) — 纯逻辑独立 .ts 以便测试。
//   - 此文件零运行时依赖 (仅 TS 类型), 可在 bun test 直接导入。

// ─── 类型 ──────────────────────────────────────────────────────────────

/** 命令面板可执行的命令项。 */
export interface CommandItem {
  /** 唯一标识 (对应 tui Command.name)。 */
  readonly id: string
  /** 显示标签 (对应 tui Command.title)。 */
  readonly label: string
  /** 分类描述 (对应 tui Command.category)。 */
  readonly description?: string
  /** 图标 (可选, 预留扩展)。 */
  readonly icon?: string
  /** 搜索关键词 (对应 tui Command.slashName / slashAliases)。 */
  readonly keywords?: readonly string[]
}

/**
 * tui/keymap/commands.ts 的 Command 类型 (局部结构声明, 避免 app → tui 运行时依赖)。
 * 字段与 tui Command 接口保持一致 (run 在此不需要)。
 */
export interface TuiCommandLike {
  readonly name: string
  readonly title: string
  readonly category?: string
  readonly slashName?: string
  readonly slashAliases?: readonly string[]
  readonly hidden?: boolean
}

// ─── 模糊搜索 ──────────────────────────────────────────────────────────

/**
 * Subsequence match — 判断 query 是否为 text 的子序列 (非连续匹配)。
 *
 * 大小写不敏感。空 query 视为匹配。
 *
 * @example
 *   isSubsequenceMatch("thm", "Switch theme") // true
 *   isSubsequenceMatch("xyz", "Switch theme") // false
 */
export function isSubsequenceMatch(query: string, text: string): boolean {
  if (query.length === 0) return true
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  let qi = 0
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++
  }
  return qi === q.length
}

/**
 * 模糊匹配评分 — 分数越高匹配越优, 0 表示不匹配。
 *
 * 评分策略:
 *   - 子序列匹配 label: base 1
 *   - 首字母命中 (query[0] == label[0]): +2
 *   - 连续字符对: 每对 +1
 *   - keywords 中包含 query (子串): +3 (或在不匹配 label 时给 1)
 *
 * @example
 *   fuzzyScore("theme", "Switch theme", ["themes"]) // > 0
 *   fuzzyScore("xyz", "Switch theme", []) // 0
 */
export function fuzzyScore(
  query: string,
  label: string,
  keywords?: readonly string[],
): number {
  if (query.length === 0) return 0
  const q = query.toLowerCase()
  const l = label.toLowerCase()
  const kwHit = keywords?.some((kw) => kw.toLowerCase().includes(q))

  if (!isSubsequenceMatch(q, l)) {
    // label 不匹配时, keyword 命中给最低分
    return kwHit ? 1 : 0
  }

  let score = 1

  // 首字母命中加分
  if (l[0] === q[0]) score += 2

  // keywords 完整包含加分
  if (kwHit) score += 3

  // 连续匹配加分
  let qi = 1
  let consecutive = 0
  for (let ti = 1; ti < l.length && qi < q.length; ti++) {
    if (l[ti] === q[qi]) {
      if (l[ti - 1] === q[qi - 1]) consecutive++
      qi++
    }
  }
  score += consecutive

  return score
}

// ─── tui 命令适配器 ────────────────────────────────────────────────────

/**
 * 将 tui PALETTE_COMMANDS 转换为 CommandItem[]。
 *
 * 过滤 hidden 命令, 映射字段:
 *   name → id, title → label, category → description,
 *   slashName + slashAliases → keywords
 *
 * @example
 *   import { PALETTE_COMMANDS } from "@codepilot/tui/keymap"
 *   const items = tuiCommandsToItems(PALETTE_COMMANDS)
 */
export function tuiCommandsToItems(
  commands: readonly TuiCommandLike[],
): CommandItem[] {
  return commands
    .filter((c) => !c.hidden)
    .map((c) => {
      const keywords = [
        ...(c.slashName ? [c.slashName] : []),
        ...(c.slashAliases ?? []),
      ]
      return {
        id: c.name,
        label: c.title,
        description: c.category,
        keywords: keywords.length > 0 ? keywords : undefined,
      }
    })
}
