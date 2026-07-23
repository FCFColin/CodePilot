// packages/cli/src/commands/file-helpers.ts
// 文件 / IDE 类命令共享辅助函数
//
// 从 file.ts 拆分（Task 6.4）：提取编辑器启动、IDE 检测、工作区文件列举等辅助。
// runInLayer 复用 _shared.ts 共享实现，不再重复定义。

import { spawn } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import * as nodePath from 'node:path';

// ============================================================================
// 编辑器 / IDE 启动辅助
// ============================================================================

/**
 * 用 $EDITOR 或默认编辑器打开文件（非阻塞）。
 * 默认编辑器顺序: $EDITOR → code → vim → notepad (Windows)。
 */
export function openInEditor(filePath: string, write: (text: string) => void): void {
  const editor =
    process.env.EDITOR || process.env.VISUAL || (process.platform === 'win32' ? 'notepad' : 'vim');
  const args = editor === 'code' ? ['--wait', filePath] : [filePath];
  try {
    // detached + unref: 不阻塞 CLI 进程
    const child = spawn(editor, args, {
      detached: true,
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    child.unref();
    write(`✓ 已用 ${editor} 打开: ${filePath}\n`);
  } catch (e) {
    write(`✗ 启动编辑器失败: ${e instanceof Error ? e.message : String(e)}\n`);
    write(`  请手动编辑: ${filePath}\n`);
  }
}

/** 启动 IDE（VSCode/Cursor）打开工作区 */
export function launchIDE(
  ide: 'vscode' | 'cursor',
  workspace: string,
  write: (text: string) => void,
): void {
  const cmd = ide === 'cursor' ? 'cursor' : 'code';
  try {
    const child = spawn(cmd, [workspace], {
      detached: true,
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    child.unref();
    write(`✓ 已启动 ${ide === 'cursor' ? 'Cursor' : 'VS Code'}: ${workspace}\n`);
  } catch (e) {
    write(`✗ 启动失败: ${e instanceof Error ? e.message : String(e)}\n`);
    write(`  请确保 '${cmd}' 命令在 PATH 中\n`);
  }
}

// ============================================================================
// 工作区文件列举
// ============================================================================

async function listWorkspaceFiles(
  dir: string,
  pattern: string | undefined,
  maxDepth: number,
  maxFiles: number,
): Promise<string[]> {
  const results: string[] = [];
  const ignoreDirs = new Set([
    'node_modules',
    '.git',
    'dist',
    'build',
    '.next',
    '__pycache__',
    '.cache',
    '.turbo',
    'coverage',
    '.opencode',
    '.reference',
  ]);

  async function walk(currentDir: string, depth: number): Promise<void> {
    if (results.length >= maxFiles || depth > maxDepth) return;

    let entries: Dirent[];
    try {
      entries = await nodeFs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= maxFiles) return;

      const entryName = String(entry.name);
      const fullPath = nodePath.join(currentDir, entryName);

      if (entry.isDirectory()) {
        if (!ignoreDirs.has(entryName) && !entryName.startsWith('.')) {
          await walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        if (pattern) {
          const regex = new RegExp(pattern.replace(/\*/g, '.*').replace(/\?/g, '.'));
          if (!regex.test(entryName)) continue;
        }
        results.push(fullPath);
      }
    }
  }

  await walk(dir, 0);
  return results;
}

// ============================================================================
// IDE 环境检测
// ============================================================================

interface IDEInfo {
  readonly detected: boolean;
  readonly name: string;
  readonly version?: string;
}

function detectIDE(): IDEInfo {
  // VS Code
  if (process.env.VSCODE_GIT_ASKPASS_NODE || process.env.VSCODE_GIT_IPC_HANDLE) {
    return { detected: true, name: 'VS Code' };
  }
  if (process.env.TERM_PROGRAM === 'vscode') {
    return { detected: true, name: 'VS Code' };
  }

  // Cursor
  if (process.env.CURSOR_TRACE_ID || process.env.TERM_PROGRAM === 'cursor') {
    return { detected: true, name: 'Cursor' };
  }

  // JetBrains
  if (process.env.TERMINAL_EMULATOR?.includes('JetBrains')) {
    return { detected: true, name: 'JetBrains IDE' };
  }

  // Vim/Neovim
  if (process.env.VIM || process.env.NVIM) {
    return {
      detected: true,
      name: process.env.NVIM ? 'Neovim' : 'Vim',
      version: process.env.NVIM || process.env.VIM,
    };
  }

  return { detected: false, name: '' };
}

// ============================================================================
// 导出供子命令文件使用的内部辅助（仅同包 commands/ 内部使用）
// ============================================================================

export { listWorkspaceFiles, detectIDE };
export type { IDEInfo };
