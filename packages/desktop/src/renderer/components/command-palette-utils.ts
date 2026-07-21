// command-palette-utils.ts — 命令面板纯逻辑 (P3-2)
//
// 职责:
//   - CommandItem 类型定义 (Kobalte Combobox 专用)
//   - 模糊搜索委托给 @codepilot/shared 的 scoreCommand / isSubsequenceMatch
//   - tui PALETTE_COMMANDS → CommandItem 适配器
//
// Task 4.4: 评分算法与 isSubsequenceMatch 已统一到 @codepilot/shared，
// 此文件保留 Desktop 专用的 CommandItem 类型 + Kobalte 适配器 + 向后兼容的
// fuzzyScore(query, label, keywords) 签名（内部委托 shared.scoreCommand）。
//
// 为何独立成 .ts (而非放在 command-palette.tsx):
//   - command-palette.tsx import @kobalte/core/combobox, 其模块加载会触发
//     solid-js/web 的 client-only API (在 bun test 无 DOM 环境下抛错)。
//   - 遵循项目既有约定 (tui: diff-view.ts + DiffViewer.tsx,
//     tool-diff.ts + ToolCallView.tsx) — 纯逻辑独立 .ts 以便测试。
//   - 此文件零运行时依赖 (仅 TS 类型 + @codepilot/shared), 可在 bun test 直接导入。

import {
  isSubsequenceMatch as sharedIsSubsequenceMatch,
  scoreCommand as sharedScoreCommand,
  type Command as SharedCommand,
  type TuiCommandLike as SharedTuiCommandLike,
} from '@codepilot/shared';

// ─── 类型 ──────────────────────────────────────────────────────────────

/** 命令面板可执行的命令项。 */
export interface CommandItem {
  /** 唯一标识 (对应 tui Command.name)。 */
  readonly id: string;
  /** 显示标签 (对应 tui Command.title)。 */
  readonly label: string;
  /** 分类描述 (对应 tui Command.category)。 */
  readonly description?: string;
  /** 图标 (可选, 预留扩展)。 */
  readonly icon?: string;
  /** 搜索关键词 (对应 tui Command.slashName / slashAliases)。 */
  readonly keywords?: readonly string[];
}

/**
 * tui/keymap/commands.ts 的 Command 类型 (局部结构声明, 避免 app → tui 运行时依赖)。
 * 字段与 tui Command 接口保持一致 (run 在此不需要)。
 */
export interface TuiCommandLike {
  readonly name: string;
  readonly title: string;
  readonly category?: string;
  readonly slashName?: string;
  readonly slashAliases?: readonly string[];
  readonly hidden?: boolean;
}

// re-export shared 类型 (便于调用方从单一入口访问)
export type { SharedCommand, SharedTuiCommandLike };

// ─── 模糊搜索 (委托 @codepilot/shared) ─────────────────────────────────

/**
 * Subsequence match — 判断 query 是否为 text 的子序列 (非连续匹配)。
 *
 * Task 4.4: 直接 re-export 自 @codepilot/shared。
 *
 * 大小写不敏感。空 query 视为匹配。
 *
 * @example
 *   isSubsequenceMatch("thm", "Switch theme") // true
 *   isSubsequenceMatch("xyz", "Switch theme") // false
 */
export function isSubsequenceMatch(query: string, text: string): boolean {
  return sharedIsSubsequenceMatch(query, text);
}

/**
 * 模糊匹配评分 — 分数越高匹配越优, 0 表示不匹配。
 *
 * Task 4.4: 内部委托 @codepilot/shared.scoreCommand（统一两端算法）。
 * 保留 (query, label, keywords) 签名以兼容 Kobalte comboboxFilter 调用方。
 *
 * 评分策略 (来自 shared):
 *   - 子序列匹配 label: base 1
 *   - 首字母命中 (query[0] == label[0]): +2
 *   - 连续字符对: 每对 +1
 *   - keywords 中包含 query (子串): +3 (或在不匹配 label 时给 1)
 *
 * @example
 *   fuzzyScore("theme", "Switch theme", ["themes"]) // > 0
 *   fuzzyScore("xyz", "Switch theme", []) // 0
 */
export function fuzzyScore(query: string, label: string, keywords?: readonly string[]): number {
  if (query.length === 0) return 0;
  const command: SharedCommand = {
    id: label,
    label,
    keywords,
  };
  return sharedScoreCommand(command, query);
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
export function tuiCommandsToItems(commands: readonly TuiCommandLike[]): CommandItem[] {
  return commands
    .filter((c) => !c.hidden)
    .map((c) => {
      const keywords = [...(c.slashName ? [c.slashName] : []), ...(c.slashAliases ?? [])];
      return {
        id: c.name,
        label: c.title,
        description: c.category,
        keywords: keywords.length > 0 ? keywords : undefined,
      };
    });
}
