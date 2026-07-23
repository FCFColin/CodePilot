// packages/cli/src/commands/file-ide-cmd.ts
// /ide 子命令（launch + status/connect/disconnect 主 handler）
//
// 从 file.ts 拆分（Task 6.4）：按子命令组分离，公共 API fileCommands 不变。

import type { SlashCommand, SubCommand } from './types';
import { launchIDE, detectIDE } from './file-helpers';

// ============================================================================
// /ide 子命令定义
// ============================================================================

const ideSubCommands: readonly SubCommand[] = [
  {
    name: 'launch',
    description: '启动 IDE 打开当前工作区',
    argDescription: '[vscode|cursor]',
    handler: async (args, ctx) => {
      const target = args.trim().toLowerCase();
      const workspace = ctx.app.config.workspace ?? process.cwd();
      const ide: 'vscode' | 'cursor' = target === 'cursor' ? 'cursor' : 'vscode';
      if (target && target !== 'vscode' && target !== 'cursor') {
        ctx.write(`✗ 未知 IDE: ${target}（支持: vscode | cursor，默认 vscode）\n`);
        return;
      }
      ctx.write(`🚀 启动 ${ide === 'cursor' ? 'Cursor' : 'VS Code'}...\n`);
      launchIDE(ide, workspace, ctx.write);
    },
  },
];

// ============================================================================
// /ide — IDE 集成状态检测 (P2-05)
// ============================================================================

export const ideCommand: SlashCommand = {
  name: 'ide',
  description: '检测和显示 IDE 集成状态',
  usage: '/ide [status|connect|disconnect|launch [vscode|cursor]]',
  category: 'ide',
  argDescription: '[status|connect|disconnect|launch [vscode|cursor]]',
  subCommands: ideSubCommands,
  handler: async (args, ctx) => {
    const parts = args.trim().split(/\s+/);
    const sub = (parts[0] ?? '').toLowerCase();

    // 检测当前 IDE 环境
    const ideInfo = detectIDE();

    if (sub === 'launch') {
      const launchSub = ideSubCommands.find((s) => s.name === 'launch');
      if (launchSub) await launchSub.handler(parts.slice(1).join(' '), ctx);
      return;
    }

    if (!sub || sub === 'status') {
      ctx.write('🖥 IDE 集成状态:\n');
      ctx.write('─'.repeat(50) + '\n');
      ctx.write(
        `  运行时:   ${typeof Bun !== 'undefined' ? 'Bun' : 'Node.js'} ${process.version}\n`,
      );
      ctx.write(`  终端:     ${process.stdout.isTTY ? 'TTY' : '非 TTY (管道)'}\n`);
      ctx.write(`  平台:     ${process.platform} ${process.arch}\n`);

      if (ideInfo.detected) {
        ctx.write(`  IDE:      ${ideInfo.name}\n`);
        if (ideInfo.version) {
          ctx.write(`  版本:     ${ideInfo.version}\n`);
        }
        ctx.write(`  集成:     ✓ 已检测\n`);
      } else {
        ctx.write(`  IDE:      (未检测到)\n`);
        ctx.write(`  集成:     ○ 独立终端模式\n`);
      }

      ctx.write('─'.repeat(50) + '\n');

      if (!ideInfo.detected) {
        ctx.write('  支持的 IDE:\n');
        ctx.write('    • VS Code (code://)\n');
        ctx.write('    • JetBrains (idea://)\n');
        ctx.write('    • Cursor (cursor://)\n');
        ctx.write('    • Vim/Neovim (/vim on)\n');
        ctx.write('\n  使用 /ide launch [vscode|cursor] 启动 IDE 打开当前工作区\n');
      }
    } else if (sub === 'connect') {
      if (ideInfo.detected) {
        ctx.write(`✓ 已连接到 ${ideInfo.name}\n`);
      } else {
        ctx.write('○ 未检测到 IDE 环境\n');
        ctx.write('  请在 IDE 内启动 CodePilot 以启用集成\n');
      }
    } else if (sub === 'disconnect') {
      ctx.write('○ IDE 集成已断开\n');
    } else {
      ctx.write('用法: /ide [status|connect|disconnect|launch [vscode|cursor]]\n');
    }
  },
};
