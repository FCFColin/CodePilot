// packages/cli/src/commands/registry.ts
// 命令注册表 — 统一管理所有 slash 命令 (P2-01)
//
// 功能:
// - 注册/注销命令 (含别名自动注册)
// - 按名称或别名查找命令
// - 列出所有命令 (可按分类过滤)
// - Fuzzy 搜索命令 (用于 CommandPalette 和 /help 搜索)
// - 生成分类帮助文本 (按 category 分组展示)
// - 分发 slash 命令 (解析 /xxx args → 查找 → 调用 handler)
//
// 对标 langcli commands.ts 的命令注册模式 + opencode command/index.ts

import type {
  SlashCommand,
  CommandContext,
  CommandCategory,
  CommandSearchResult,
  SubCommand,
} from './types';
import { fuzzyScore } from './types';

// ============================================================================
// CommandRegistry — 命令注册表
// ============================================================================

/**
 * 命令注册表。
 *
 * 维护 name → SlashCommand 和 alias → SlashCommand 两个映射。
 * 支持注册、查找、列出、搜索和分发。
 */
export class CommandRegistry {
  /** name → SlashCommand 主映射 */
  private readonly commands = new Map<string, SlashCommand>();
  /** alias → SlashCommand 别名映射 (alias 指向同一命令) */
  private readonly aliasMap = new Map<string, SlashCommand>();

  /** 注册单个命令 (自动注册别名) */
  register(cmd: SlashCommand): void {
    if (this.commands.has(cmd.name)) {
      // 覆盖注册: 先清除旧别名的映射
      const old = this.commands.get(cmd.name)!;
      if (old.aliases) {
        for (const alias of old.aliases) {
          if (this.aliasMap.get(alias) === old) {
            this.aliasMap.delete(alias);
          }
        }
      }
    }
    this.commands.set(cmd.name, cmd);
    if (cmd.aliases) {
      for (const alias of cmd.aliases) {
        this.aliasMap.set(alias, cmd);
      }
    }
  }

  /** 批量注册命令 */
  registerAll(cmds: readonly SlashCommand[]): void {
    for (const cmd of cmds) {
      this.register(cmd);
    }
  }

  /** 注销命令 (含别名) */
  unregister(name: string): boolean {
    const cmd = this.commands.get(name);
    if (!cmd) return false;
    this.commands.delete(name);
    if (cmd.aliases) {
      for (const alias of cmd.aliases) {
        this.aliasMap.delete(alias);
      }
    }
    return true;
  }

  /** 按名称或别名查找命令 */
  get(name: string): SlashCommand | undefined {
    return this.commands.get(name) ?? this.aliasMap.get(name);
  }

  /** 列出所有命令 (含不可见的，可选按分类过滤) */
  list(options?: { category?: CommandCategory; includeHidden?: boolean }): readonly SlashCommand[] {
    const includeHidden = options?.includeHidden ?? false;
    const category = options?.category;
    const result: SlashCommand[] = [];
    for (const cmd of this.commands.values()) {
      if (!includeHidden && cmd.visible === false) continue;
      if (category && cmd.category !== category) continue;
      result.push(cmd);
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 列出所有命令名称 (含别名，用于自动补全) */
  listNames(): readonly string[] {
    const names = new Set<string>();
    for (const cmd of this.commands.values()) {
      if (cmd.visible === false) continue;
      names.add(cmd.name);
      if (cmd.aliases) {
        for (const alias of cmd.aliases) {
          names.add(alias);
        }
      }
    }
    return [...names].sort();
  }

  /** Fuzzy 搜索命令 (用于 CommandPalette 和 /help 搜索) */
  search(query: string, limit = 10): readonly CommandSearchResult[] {
    if (!query.trim()) {
      // 无查询: 返回所有可见命令 (按名称排序)
      return this.list({ includeHidden: false })
        .slice(0, limit)
        .map((cmd) => ({
          command: cmd,
          matchedName: cmd.name,
          score: 0,
        }));
    }

    const results: CommandSearchResult[] = [];
    const seen = new Set<SlashCommand>();

    for (const cmd of this.commands.values()) {
      if (cmd.visible === false) continue;
      if (seen.has(cmd)) continue;

      // 匹配 name
      const nameScore = fuzzyScore(query, cmd.name);
      if (nameScore > 0) {
        results.push({ command: cmd, matchedName: cmd.name, score: nameScore });
        seen.add(cmd);
        continue;
      }

      // 匹配 aliases
      if (cmd.aliases) {
        let bestAliasScore = 0;
        let bestAlias = '';
        for (const alias of cmd.aliases) {
          const aliasScore = fuzzyScore(query, alias);
          if (aliasScore > bestAliasScore) {
            bestAliasScore = aliasScore;
            bestAlias = alias;
          }
        }
        if (bestAliasScore > 0) {
          results.push({ command: cmd, matchedName: bestAlias, score: bestAliasScore });
          seen.add(cmd);
          continue;
        }
      }

      // 匹配 description (低优先级)
      const descScore = fuzzyScore(query, cmd.description) * 0.5;
      if (descScore > 0) {
        results.push({ command: cmd, matchedName: cmd.name, score: Math.round(descScore) });
        seen.add(cmd);
      }
    }

    // 按分数降序排序
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  /** 获取所有分类 */
  getCategories(): readonly CommandCategory[] {
    const cats = new Set<CommandCategory>();
    for (const cmd of this.commands.values()) {
      if (cmd.visible === false) continue;
      if (cmd.category) cats.add(cmd.category);
    }
    return [...cats].sort();
  }

  /** 生成分类帮助文本 */
  generateHelpText(): string {
    const categories = this.getCategories();
    const lines: string[] = ['可用 slash 命令:\n'];

    // 分类命令的中文标题
    const categoryTitles: Record<CommandCategory, string> = {
      session: '📋 会话管理',
      config: '⚙️ 配置管理',
      tool: '🔧 开发工具',
      ide: '💻 IDE 集成',
      system: '🖥️ 系统命令',
    };

    for (const cat of categories) {
      const cmds = this.list({ category: cat, includeHidden: false });
      if (cmds.length === 0) continue;

      lines.push(`\n${categoryTitles[cat]}\n`);
      for (const cmd of cmds) {
        const label = cmd.usage ? cmd.usage : `/${cmd.name}`;
        const aliases =
          cmd.aliases && cmd.aliases.length > 0
            ? ` (${cmd.aliases.map((a) => `/${a}`).join(', ')})`
            : '';
        const padding =
          (label + aliases).length >= 30 ? '  ' : ' '.repeat(30 - (label + aliases).length);
        lines.push(`  ${label}${aliases}${padding}${cmd.description}`);
      }
    }

    // 未分类命令
    const uncategorized = this.list({ includeHidden: false }).filter((c) => !c.category);
    if (uncategorized.length > 0) {
      lines.push('\n📦 其他\n');
      for (const cmd of uncategorized) {
        const label = cmd.usage ? cmd.usage : `/${cmd.name}`;
        const padding = label.length >= 30 ? '  ' : ' '.repeat(30 - label.length);
        lines.push(`  ${label}${padding}${cmd.description}`);
      }
    }

    const total = this.list({ includeHidden: false }).length;
    lines.push(`\n共 ${total} 个命令。输入 /help <命令名> 查看详情。\n`);
    return lines.join('\n');
  }

  /** 生成单个命令的详细帮助文本 */
  generateCommandHelp(cmd: SlashCommand): string {
    const lines: string[] = [];
    lines.push(`/${cmd.name} — ${cmd.description}\n`);

    if (cmd.aliases && cmd.aliases.length > 0) {
      lines.push(`  别名: ${cmd.aliases.map((a) => `/${a}`).join(', ')}`);
    }
    if (cmd.category) {
      lines.push(`  分类: ${cmd.category}`);
    }
    if (cmd.usage) {
      lines.push(`  用法: ${cmd.usage}`);
    }
    if (cmd.argDescription) {
      lines.push(`  参数: ${cmd.argDescription}`);
    }
    if (cmd.subCommands && cmd.subCommands.length > 0) {
      lines.push('  子命令:');
      for (const sub of cmd.subCommands) {
        const subLabel = `${cmd.name} ${sub.name}`;
        const subArgs = sub.argDescription ? ` ${sub.argDescription}` : '';
        const padding =
          (subLabel + subArgs).length >= 28 ? '  ' : ' '.repeat(28 - (subLabel + subArgs).length);
        lines.push(`    ${subLabel}${subArgs}${padding}${sub.description}`);
      }
    }

    return lines.join('\n');
  }
}

// ============================================================================
// 分发器
// ============================================================================

/**
 * 解析并分发 slash 命令。
 *
 * 支持:
 * - /cmd args → 直接调用
 * - /cmd subcmd args → 如果命令有 subCommands，调用对应子命令
 * - 别名解析 → /q 等价于 /quit
 *
 * @param input 用户原始输入（可能以 / 开头）
 * @param ctx 命令上下文
 * @param registry 命令注册表
 * @returns true 表示输入被识别为 slash 命令（含未知命令）；false 表示不是 slash 命令。
 *          当 handler 为 async 时返回 Promise<true>，调用方可选择 await。
 */
export function dispatchSlashCommand(
  input: string,
  ctx: CommandContext,
  registry: CommandRegistry,
): boolean | Promise<boolean> {
  if (!input.startsWith('/')) return false;

  const trimmed = input.trim();
  const spaceIdx = trimmed.indexOf(' ');
  const cmdName = spaceIdx === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIdx);
  const restArgs = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1);

  const cmd = registry.get(cmdName);
  if (!cmd) {
    ctx.write(`未知命令: /${cmdName}\n`);
    ctx.write('输入 /help 查看可用命令\n');
    return true;
  }

  // 检查子命令
  if (cmd.subCommands && cmd.subCommands.length > 0 && restArgs.length > 0) {
    const subSpaceIdx = restArgs.indexOf(' ');
    const subName = subSpaceIdx === -1 ? restArgs : restArgs.slice(0, subSpaceIdx);
    const subArgs = subSpaceIdx === -1 ? '' : restArgs.slice(subSpaceIdx + 1);

    const subCmd = cmd.subCommands.find((s) => s.name === subName);
    if (subCmd) {
      const result = subCmd.handler(subArgs, ctx);
      if (result instanceof Promise) {
        return result
          .then(() => true)
          .catch((e: unknown) => {
            ctx.write(`命令错误: ${e instanceof Error ? e.message : String(e)}\n`);
            return true;
          });
      }
      return true;
    }

    // 如果没有匹配子命令但有 default handler，交给 default handler 处理
    // (让 handler 自行解析 args)
  }

  // 调用主 handler
  const result = cmd.handler(restArgs, ctx);
  if (result instanceof Promise) {
    return result
      .then(() => true)
      .catch((e: unknown) => {
        ctx.write(`命令错误: ${e instanceof Error ? e.message : String(e)}\n`);
        return true;
      });
  }
  return true;
}

// ============================================================================
// 工厂函数 — 创建并填充注册表
// ============================================================================

/**
 * 创建完整命令注册表 (含所有内置命令和分类命令)。
 *
 * 返回 CommandRegistry 实例。
 * 调用方可使用 registry.get(name) / registry.list() / registry.search(query) 等。
 */
export function createCommandRegistryInstance(
  categoryCommands: readonly SlashCommand[],
  builtinCommands: readonly SlashCommand[],
): CommandRegistry {
  const registry = new CommandRegistry();

  // 注册内置命令
  registry.registerAll(builtinCommands);

  // 注册分类命令
  registry.registerAll(categoryCommands);

  // 注册 /help 命令 (需要访问完整注册表)
  registry.register({
    name: 'help',
    description: '显示所有可用命令',
    usage: '/help [command]',
    category: 'system',
    argDescription: '[command]',
    handler: (args, ctx) => {
      const target = args.trim();
      if (target) {
        const cmd = registry.get(target);
        if (cmd) {
          ctx.write(registry.generateCommandHelp(cmd) + '\n');
        } else {
          ctx.write(`未知命令: /${target}\n`);
        }
        return;
      }
      ctx.write(registry.generateHelpText());
    },
  });

  return registry;
}
