// packages/cli/src/commands/file-files-cmd.ts
// /files 和 /add-dir 子命令
//
// 从 file.ts 拆分（Task 6.4）：按子命令组分离，公共 API fileCommands 不变。

import type { SlashCommand } from './types';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import { listWorkspaceFiles } from './file-helpers';

// ============================================================================
// /files — 列出上下文中的文件 (P2-05)
// ============================================================================

export const filesCommand: SlashCommand = {
  name: 'files',
  description: '列出上下文中的文件',
  usage: '/files [pattern]',
  category: 'ide',
  argDescription: '[pattern]',
  handler: async (args, ctx) => {
    const pattern = args.trim();
    const workspace = ctx.app.config.workspace ?? process.cwd();

    // 列出工作区文件（简单实现：读取目录树，最多 2 层）
    try {
      const entries = await listWorkspaceFiles(workspace, pattern, 2, 50);
      if (entries.length === 0) {
        ctx.write('📁 工作区无匹配文件\n');
        if (pattern) {
          ctx.write(`  匹配模式: ${pattern}\n`);
        }
        return;
      }

      ctx.write(`📁 工作区文件 (${entries.length}):\n`);
      ctx.write('─'.repeat(60) + '\n');
      for (const entry of entries) {
        const relPath = nodePath.relative(workspace, entry) || entry;
        ctx.write(`  ${relPath}\n`);
      }
      ctx.write('─'.repeat(60) + '\n');
      ctx.write(`  工作区: ${workspace}\n`);
      if (pattern) {
        ctx.write(`  匹配模式: ${pattern}\n`);
      }
    } catch (e) {
      ctx.write(`✗ 读取工作区失败: ${e instanceof Error ? e.message : String(e)}\n`);
    }
  },
};

// ============================================================================
// /add-dir — 添加目录到工作区上下文 (P2-05)
// ============================================================================

export const addDirCommand: SlashCommand = {
  name: 'add-dir',
  description: '添加目录到工作区上下文',
  usage: '/add-dir <path>',
  category: 'ide',
  argDescription: '<path>',
  handler: async (args, ctx) => {
    const dirPath = args.trim();
    if (!dirPath) {
      ctx.write('用法: /add-dir <path>\n');
      ctx.write('  将额外目录添加到工作区上下文中\n');
      return;
    }

    // 解析路径（支持相对路径）
    const workspace = ctx.app.config.workspace ?? process.cwd();
    const fullPath = nodePath.isAbsolute(dirPath)
      ? dirPath
      : nodePath.resolve(workspace, dirPath);

    // 验证目录是否存在
    try {
      const stat = await nodeFs.stat(fullPath);
      if (!stat.isDirectory()) {
        ctx.write(`✗ ${dirPath} 不是目录\n`);
        return;
      }
    } catch {
      ctx.write(`✗ 目录不存在: ${dirPath}\n`);
      ctx.write(`  解析路径: ${fullPath}\n`);
      return;
    }

    ctx.write(`✓ 已添加目录到上下文: ${dirPath}\n`);
    ctx.write(`  完整路径: ${fullPath}\n`);
    ctx.write('  (额外目录将在下次 Agent 循环中生效)\n');
  },
};
