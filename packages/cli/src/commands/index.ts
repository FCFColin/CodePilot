// packages/cli/src/commands/index.ts
// Slash 命令注册表 + 分发器 (P2-01 增强版)
//
// P2-01 增强:
// - 使用 CommandRegistry 类 (registry.ts) 替代旧 ReadonlyMap
// - 支持别名 (aliases)、分类 (category)、子命令 (subCommands)
// - Fuzzy 搜索 (用于 CommandPalette 和 /help 搜索)
// - 分类帮助文本 (按 session/config/tool/ide/system 分组)

import type { SlashCommand } from './types';
import { sessionCommands } from './session';
import { configCommands } from './config';
import { mcpCommands } from './mcp';
import { infoCommands } from './info';
import { infoSessionCommands } from './info-session';
import { fileCommands } from './file';
import { skillCommands } from './skill';
import { modelCommands } from './model';
import { miscCommands } from './misc';
import { reviewCommands } from './review';
import { installCommands } from './install';
import { initCommands } from './init';
import { authCommands } from './auth';
import { CommandRegistry, createCommandRegistryInstance } from './registry';

export type {
  SlashCommand,
  CommandContext,
  CommandCategory,
  SubCommand,
  CommandSearchResult,
} from './types';
export { CommandRegistry } from './registry';
export { fuzzyScore } from './types';
export { dispatchSlashCommand } from './registry';

// ============================================================================
// 内置命令: /goal /cancel /exit /quit (P2-01: 增加 category + aliases)
// ============================================================================

const builtinCommands: readonly SlashCommand[] = [
  {
    name: 'goal',
    description: '进入 goal 模式（持续运行直到目标达成）',
    usage: '/goal <目标描述>',
    category: 'system',
    argDescription: '<目标描述>',
    handler: (args, ctx) => {
      const goal = args.trim();
      if (!goal) {
        ctx.write('用法: /goal <目标描述>\n');
        return;
      }
      if (!ctx.enterGoal) {
        ctx.write('⚠ 当前模式不支持 goal 模式\n');
        return;
      }
      ctx.enterGoal(goal);
    },
  },
  {
    name: 'cancel',
    description: '中断 goal 模式',
    category: 'system',
    handler: (_args, ctx) => {
      if (!ctx.cancelGoal) {
        ctx.write('⚠ 当前模式不支持 goal 模式\n');
        return;
      }
      if (ctx.inGoalMode && !ctx.inGoalMode()) {
        ctx.write('当前不在 goal 模式中\n');
        return;
      }
      ctx.cancelGoal();
    },
  },
  {
    name: 'exit',
    description: '退出程序',
    category: 'system',
    aliases: ['quit', 'q'],
    handler: (_args, ctx) => {
      if (!ctx.exit) {
        ctx.write('⚠ 当前模式不支持退出命令，请使用 Ctrl+C\n');
        return;
      }
      ctx.exit();
    },
  },
];

// ============================================================================
// 命令注册表 — 单例 (延迟初始化)
// ============================================================================

let _registry: CommandRegistry | null = null;

/**
 * 获取完整命令注册表 (单例)。
 *
 * 包含: 内置命令 + 8 个分类模块 + /help
 * 返回 CommandRegistry 实例，支持 get/list/search/generateHelpText 等方法。
 */
export function getCommandRegistry(): CommandRegistry {
  if (_registry) return _registry;

  const categoryCommands: readonly SlashCommand[] = [
    ...sessionCommands,
    ...configCommands,
    ...mcpCommands,
    ...infoCommands,
    ...infoSessionCommands,
    ...fileCommands,
    ...skillCommands,
    ...modelCommands,
    ...miscCommands,
    ...reviewCommands,
    ...installCommands,
    ...initCommands,
    ...authCommands,
  ];

  _registry = createCommandRegistryInstance(categoryCommands, builtinCommands);
  return _registry;
}
