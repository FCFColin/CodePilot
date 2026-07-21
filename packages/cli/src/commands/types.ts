// packages/cli/src/commands/types.ts
// Slash 命令系统共享类型 (P2-01 增强版)
//
// CommandContext: handler 执行时传入的上下文，抽象 REPL 与 TUI 的差异
// SlashCommand: 单条命令的定义（name / description / aliases / category / usage / handler）
//
// P2-01 增强:
// - aliases: 命令别名 (如 /exit → /quit → /q)
// - category: 命令分类 (session/config/tool/ide/system) — 用于 /help 分组展示
// - visible: 是否在 /help 中显示 (隐藏命令如内部调试)
// - argDescription: 参数描述 (用于 /help <cmd> 显示)
// - subCommands: 子命令列表 (如 /config get/set/list/edit)

import type { AppRuntime } from '../app';

// ============================================================================
// 命令分类
// ============================================================================

/** 命令分类，用于 /help 分组展示和 CommandPalette 分类过滤。 */
export type CommandCategory =
  | 'session' // 会话管理: /session /resume /fork /rewind /rename /tag
  | 'config' // 配置管理: /config /model /mcp /skills /hooks /permissions /theme
  | 'tool' // 开发工具: /diff /commit /doctor /init /context /cost /export /clear
  | 'ide' // IDE 集成: /ide /vim /add-dir /files
  | 'system'; // 系统命令: /help /exit /quit /goal /cancel /feedback /version

// ============================================================================
// 命令执行上下文
// ============================================================================

/**
 * 命令执行上下文。
 *
 * - write: 输出文本（REPL: process.stdout.write; TUI: streamController.pushUserMessage）
 * - sessionId: 当前会话 ID
 * - app: AppRuntime（含 layer / config / display / toolRegistry）
 * - exit: 退出信号回调（仅 REPL 模式提供）
 * - enterGoal / cancelGoal / inGoalMode: goal 模式控制（TUI 与 REPL 均可提供）
 * - showDialog: TUI 模式下弹出对话框（REPL 模式为 undefined）
 * - setRoute: TUI 模式下切换路由（如切换到 settings 页面）
 */
export interface CommandContext {
  readonly write: (text: string) => void;
  readonly sessionId: string;
  readonly app: AppRuntime;
  readonly exit?: () => void;
  readonly enterGoal?: (goal: string) => void;
  readonly cancelGoal?: () => void;
  readonly inGoalMode?: () => boolean;
  /** TUI 模式: 弹出对话框 (title, body) → Promise<boolean> (true=确认) */
  readonly showDialog?: (title: string, body: string) => Promise<boolean>;
  /** TUI 模式: 切换路由 */
  readonly setRoute?: (route: { type: string; [key: string]: unknown }) => void;
}

// ============================================================================
// 子命令定义
// ============================================================================

/**
 * 子命令定义 (如 /config get / /config set / /config list)。
 */
export interface SubCommand {
  /** 子命令名 (不含父命令名，如 "get") */
  readonly name: string;
  /** 子命令描述 */
  readonly description: string;
  /** 参数描述 (如 "<key> [value]") */
  readonly argDescription?: string;
  /** 子命令 handler */
  readonly handler: (args: string, ctx: CommandContext) => void | Promise<void>;
}

// ============================================================================
// Slash 命令定义
// ============================================================================

/**
 * Slash 命令定义 (P2-01 增强版)。
 *
 * name: 不含 / 前缀的命令名
 * description: 简短说明（用于 /help 列表）
 * aliases: 命令别名 (如 ["q"] for /quit)
 * category: 命令分类 (用于 /help 分组)
 * usage: 用法示例（可选，如 "/config set <key> <value>"）
 * argDescription: 参数描述 (如 "<session-id>")
 * handler: 接收原始参数字符串 + 上下文，可同步或异步
 * visible: 是否在 /help 中显示 (默认 true，内部命令设为 false)
 * subCommands: 子命令列表 (可选，如 /config 有 get/set/list/edit 子命令)
 */
export interface SlashCommand {
  readonly name: string;
  readonly description: string;
  readonly aliases?: readonly string[];
  readonly category?: CommandCategory;
  readonly usage?: string;
  readonly argDescription?: string;
  readonly handler: (args: string, ctx: CommandContext) => void | Promise<void>;
  readonly visible?: boolean;
  readonly subCommands?: readonly SubCommand[];
}

// ============================================================================
// 辅助类型
// ============================================================================

/** 命令搜索结果项 (用于 fuzzy 搜索和 CommandPalette)。 */
export interface CommandSearchResult {
  readonly command: SlashCommand;
  /** 匹配的名称 (可能是 name 或 alias) */
  readonly matchedName: string;
  /** 匹配分数 (0-100, 越高越匹配) */
  readonly score: number;
}

// ============================================================================
// Fuzzy 搜索工具
// ============================================================================

/**
 * 简单 fuzzy 匹配 — 检查 query 的每个字符是否按顺序出现在 target 中。
 * 返回匹配分数 (0-100)，0 表示不匹配。
 *
 * 算法:
 * - 完全匹配 → 100
 * - 前缀匹配 → 90
 * - 包含匹配 → 70
 * - 子序列匹配 → 50 - (gap penalty)
 * - 不匹配 → 0
 */
export function fuzzyScore(query: string, target: string): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = target.toLowerCase();

  if (q === t) return 100;
  if (t.startsWith(q)) return 90;
  if (t.includes(q)) return 70;

  // 子序列匹配
  let qi = 0;
  let gap = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      qi++;
    } else {
      gap++;
    }
  }

  if (qi === q.length) {
    return Math.max(10, 50 - gap);
  }

  return 0;
}
