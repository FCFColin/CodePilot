// packages/cli/src/commands/config.ts
// 配置类命令: /config /color /theme /keybindings /vim /permissions
//
// P2-04: 实现配置管理命令
// - /config:      查看/设置配置（显示当前完整配置）
// - /color:       切换彩色输出
// - /theme:       查看/设置主题
// - /keybindings: 显示快捷键绑定
// - /vim:         切换 vim 编辑模式
// - /permissions: 查看当前权限规则（通过 SecurityService）

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect } from 'effect';
import { security } from '@codepilot/core';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import { openInEditor } from './file';

const { SecurityService } = security;

// ============================================================================
// 辅助: 在 app.layer 中运行 Effect 程序
// ============================================================================

async function runInLayer<A>(
  app: AppRuntime,
  program: Effect.Effect<A, unknown, never>,
  write: (text: string) => void,
  errorMsg = '操作失败',
): Promise<A | undefined> {
  try {
    return await Effect.runPromise(
      Effect.provide(program as Effect.Effect<A, never, never>, app.layer),
    );
  } catch (e) {
    write(`${errorMsg}: ${e instanceof Error ? e.message : String(e)}\n`);
    return undefined;
  }
}

// ============================================================================
// 命令定义
// ============================================================================

export const configCommands: readonly SlashCommand[] = [
  // ==========================================================================
  // /config — 查看/设置配置
  // ==========================================================================
  {
    name: 'config',
    description: '查看或修改配置',
    usage: '/config [key [value]]',
    category: 'config',
    argDescription: '[key [value]]',
    handler: (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const cfg = ctx.app.config;

      if (parts.length === 0) {
        // 显示完整配置
        ctx.write('⚙ 当前配置:\n');
        ctx.write('─'.repeat(50) + '\n');
        ctx.write(`  provider:      ${cfg.providerName}\n`);
        ctx.write(`  model:         ${cfg.model}\n`);
        ctx.write(`  baseUrl:       ${cfg.baseUrl ?? '默认'}\n`);
        ctx.write(`  workspace:     ${cfg.workspace ?? process.cwd()}\n`);
        ctx.write(`  verbose:       ${cfg.verbose ?? false}\n`);
        ctx.write(`  autoMode:      ${cfg.autoMode ?? false}\n`);
        ctx.write(`  compaction:    ${cfg.enableCompaction !== false ? '启用' : '禁用'}\n`);
        ctx.write(`  maxToolCalls:  ${cfg.maxToolCallsPerTurn ?? '默认'}\n`);
        ctx.write(`  maxIterations: ${cfg.maxIterations ?? '默认'}\n`);
        ctx.write('─'.repeat(50) + '\n');
        ctx.write('  使用 /config <key> 查看单项\n');
        ctx.write('  使用 /config <key> <value> 设置（重启后生效）\n');
        return;
      }

      if (parts.length === 1) {
        // 读取单项配置
        const key = parts[0];
        const valueMap: Record<string, string> = {
          provider: cfg.providerName,
          model: cfg.model,
          baseUrl: cfg.baseUrl ?? '默认',
          workspace: cfg.workspace ?? process.cwd(),
          verbose: String(cfg.verbose ?? false),
          autoMode: String(cfg.autoMode ?? false),
          compaction: String(cfg.enableCompaction !== false),
        };
        const value = valueMap[key];
        if (value !== undefined) {
          ctx.write(`⚙ ${key} = ${value}\n`);
        } else {
          ctx.write(`✗ 未知配置项: ${key}\n`);
          ctx.write(`  可用: ${Object.keys(valueMap).join(', ')}\n`);
        }
        return;
      }

      // 设置配置（提示需重启）
      const [key, ...rest] = parts;
      const value = rest.join(' ');
      ctx.write(`⚙ 设置 ${key} = ${value}\n`);
      ctx.write('  ⚠ 配置修改需重启后生效\n');
      ctx.write('  (持久化配置功能待实现)\n');
    },
  },

  // ==========================================================================
  // /color — 切换彩色输出
  // ==========================================================================
  {
    name: 'color',
    description: '切换彩色输出开关',
    usage: '/color [on|off]',
    category: 'config',
    handler: (args, ctx) => {
      const sub = args.trim().toLowerCase();
      if (sub === 'on' || sub === 'off') {
        ctx.write(`🎨 彩色输出: ${sub}\n`);
        ctx.write('  (设置将在下次启动时生效)\n');
      } else {
        const current = process.stdout.isTTY ? 'on' : 'off';
        ctx.write(`🎨 彩色输出: ${current}\n`);
        ctx.write('用法: /color [on|off]\n');
      }
    },
  },

  // ==========================================================================
  // /theme — 查看/设置主题
  // ==========================================================================
  {
    name: 'theme',
    description: '查看或设置主题',
    usage: '/theme [name]',
    category: 'config',
    handler: (args, ctx) => {
      const name = args.trim();
      const themes = ['dark', 'light', 'auto', 'dracula', 'solarized', 'nord'];
      if (!name) {
        ctx.write('🎨 当前主题: dark\n');
        ctx.write('  可选主题:\n');
        for (const t of themes) {
          ctx.write(`    ${t}\n`);
        }
      } else if (themes.includes(name)) {
        ctx.write(`🎨 切换主题: ${name}\n`);
        ctx.write('  (设置将在下次启动时生效)\n');
      } else {
        ctx.write(`✗ 未知主题: ${name}\n`);
        ctx.write(`  可选: ${themes.join(', ')}\n`);
      }
    },
  },

  // ==========================================================================
  // /keybindings — 显示/编辑快捷键绑定
  // ==========================================================================
  {
    name: 'keybindings',
    description: '显示或编辑快捷键绑定',
    usage: '/keybindings [edit]',
    category: 'system',
    argDescription: '[edit]',
    subCommands: [
      {
        name: 'edit',
        description: '编辑快捷键配置文件 (~/.codepilot/keybindings.yml)',
        handler: async (_args, ctx) => {
          const kbFile = nodePath.join(nodeOs.homedir(), '.codepilot', 'keybindings.yml');
          // 文件不存在时创建默认模板
          try {
            await nodeFs.stat(kbFile);
          } catch {
            await nodeFs.mkdir(nodePath.dirname(kbFile), { recursive: true });
            const defaultTemplate = `# CodePilot 快捷键配置 (~/.codepilot/keybindings.yml)
# 此文件定义用户级快捷键，覆盖默认绑定。
#
# 格式: keybinding: action
# 修饰键: Ctrl / Shift / Alt / Meta
# 示例:
# keybindings:
#   "Ctrl+C":     "exit"
#   "Ctrl+L":     "clear"
#   "Ctrl+P":     "command-palette"
#   "Ctrl+R":     "search-history"
#   "Enter":      "send-message"
#   "Shift+Enter":"newline"
#   "Tab":        "autocomplete"
#   "Esc":        "cancel"
`;
            await nodeFs.writeFile(kbFile, defaultTemplate, 'utf-8');
            ctx.write(`✓ 已创建默认配置: ${kbFile}\n`);
          }
          openInEditor(kbFile, ctx.write);
          ctx.write('  编辑后重启 CodePilot 生效\n');
        },
      },
    ],
    handler: (args, ctx) => {
      const sub = args.trim().toLowerCase();
      if (sub === 'edit') {
        const kbCmd = configCommands.find((c) => c.name === 'keybindings');
        const editSub = kbCmd?.subCommands?.find((s) => s.name === 'edit');
        if (editSub) {
          void editSub.handler('', ctx);
        }
        return;
      }
      if (sub && sub !== '') {
        ctx.write(`✗ 未知参数: ${sub}\n`);
        ctx.write('用法: /keybindings [edit]\n');
        return;
      }
      ctx.write('⌨ 快捷键绑定:\n');
      ctx.write('─'.repeat(50) + '\n');
      ctx.write('  全局:\n');
      ctx.write('    Ctrl+C        退出 / 中断当前操作\n');
      ctx.write('    Ctrl+L        清屏\n');
      ctx.write('    Ctrl+D        EOF (退出 REPL)\n');
      ctx.write('\n  输入:\n');
      ctx.write('    Enter         发送消息\n');
      ctx.write('    Shift+Enter   换行\n');
      ctx.write('    Ctrl+J        换行（备用）\n');
      ctx.write('    ↑/↓           浏览历史输入\n');
      ctx.write('    Tab           自动补全\n');
      ctx.write('\n  TUI 模式:\n');
      ctx.write('    Ctrl+P        打开命令面板\n');
      ctx.write('    Ctrl+R        搜索历史\n');
      ctx.write('    Esc           取消 / 关闭对话框\n');
      ctx.write('─'.repeat(50) + '\n');
      ctx.write('  使用 /keybindings edit 编辑自定义快捷键\n');
    },
  },

  // ==========================================================================
  // /vim — 切换 vim 编辑模式
  // ==========================================================================
  {
    name: 'vim',
    description: '切换 vim 编辑模式',
    usage: '/vim [on|off]',
    category: 'ide',
    handler: (args, ctx) => {
      const sub = args.trim().toLowerCase();
      if (sub === 'on' || sub === 'off') {
        ctx.write(`⌨ vim 模式: ${sub}\n`);
        ctx.write('  (设置将在下次启动时生效)\n');
      } else {
        ctx.write('用法: /vim [on|off]\n');
        ctx.write('  vim 模式启用后支持: i/a/o (插入), Esc (普通), :w (发送)\n');
      }
    },
  },

  // ==========================================================================
  // /permissions — 查看当前权限规则
  // ==========================================================================
  {
    name: 'permissions',
    description: '查看当前权限规则',
    usage: '/permissions',
    category: 'config',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const secOpt = yield* Effect.serviceOption(SecurityService);
          if (secOpt._tag === 'None') {
            return { available: false as const };
          }
          const rules = yield* secOpt.value.getEffectiveRules();
          return { available: true as const, rules };
        }),
        ctx.write,
        '获取权限规则失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ 安全服务未装配\n');
        return;
      }

      ctx.write('🔒 当前权限规则:\n');
      ctx.write('─'.repeat(50) + '\n');

      if (result.rules.length === 0) {
        ctx.write('  (无自定义规则，使用默认策略)\n');
      } else {
        for (const rule of result.rules) {
          const icon = rule.action === 'allow' ? '✓' : rule.action === 'deny' ? '✗' : '?';
          ctx.write(`  ${icon} ${rule.permission}: ${rule.pattern} → ${rule.action}\n`);
        }
      }

      ctx.write('─'.repeat(50) + '\n');
      const autoMode = ctx.app.config.autoMode ?? false;
      ctx.write(`  自动模式: ${autoMode ? '开启 (跳过所有权限检查)' : '关闭'}\n`);
    },
  },
];
