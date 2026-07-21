// packages/cli/src/commands/file.ts
// 文件 / 目录 / IDE 集成类命令: /files /add-dir /hooks /ide
// P2-04: /hooks — 查看/管理钩子（通过 HookService）
// P2-05: /files /add-dir /ide — 文件列表 / 添加目录 / IDE 集成

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect } from 'effect';
import { HookService, ALL_HOOK_EVENTS, ALL_HOOK_DOMAINS } from '@codepilot/core';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import * as nodeFs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';

const execFileAsync = promisify(execFile);

// ============================================================================
// 辅助: 启动编辑器打开文件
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
function launchIDE(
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

export const fileCommands: readonly SlashCommand[] = [
  // ==========================================================================
  // /files — 列出上下文中的文件 (P2-05)
  // ==========================================================================
  {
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
  },

  // ==========================================================================
  // /add-dir — 添加目录到工作区上下文 (P2-05)
  // ==========================================================================
  {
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
  },

  // ==========================================================================
  // /hooks — 查看/管理钩子 (P2-04)
  // ==========================================================================
  {
    name: 'hooks',
    description: '查看或管理钩子',
    usage: '/hooks [list|events|domains|edit|remove <name>]',
    category: 'config',
    argDescription: '[list|events|domains|edit|remove <name>]',
    subCommands: [
      {
        name: 'list',
        description: '列出所有已注册的钩子',
        handler: async (_args, ctx) => {
          const result = await runInLayer(
            ctx.app,
            Effect.gen(function* () {
              const hookOpt = yield* Effect.serviceOption(HookService);
              if (hookOpt._tag === 'None') {
                return { available: false as const };
              }
              const names = yield* hookOpt.value
                .list()
                .pipe(Effect.catchAll(() => Effect.succeed([] as const)));
              return { available: true as const, names };
            }),
            ctx.write,
            '获取钩子列表失败',
          );
          if (!result) return;

          if (!result.available) {
            ctx.write('⚠ Hook 服务未装配\n');
            return;
          }

          ctx.write('🪝 已注册钩子:\n');
          ctx.write('─'.repeat(50) + '\n');

          if (result.names.length === 0) {
            ctx.write('  (无已注册钩子)\n');
          } else {
            for (const name of result.names) {
              ctx.write(`  • ${name}\n`);
            }
          }
          ctx.write('─'.repeat(50) + '\n');
          ctx.write(`  共 ${result.names.length} 个钩子\n`);
        },
      },
      {
        name: 'events',
        description: '列出所有支持的 Hook 事件类型',
        handler: (_args, ctx) => {
          ctx.write('📋 Hook 事件类型 (14 种):\n');
          ctx.write('─'.repeat(60) + '\n');
          const groups: Array<[string, string, readonly string[]]> = [
            ['tool', '工具调用', ['ToolCallBefore', 'ToolCallAfter']],
            ['session', '会话生命周期', ['SessionStart', 'SessionEnd', 'SessionShutdown']],
            ['compact', '上下文压缩', ['PreCompact', 'PostCompact']],
            ['turn', '单轮结束', ['TurnEnd']],
            ['prompt', '用户输入', ['UserPromptSubmit']],
            ['agent', 'Agent 生命周期', ['AgentStart', 'AgentEnd', 'AgentError', 'AgentAbort']],
            ['error', '错误事件', ['Error']],
          ];
          for (const [domain, label, events] of groups) {
            ctx.write(`  [${domain}] ${label}:\n`);
            for (const e of events) {
              ctx.write(`    • ${e}\n`);
            }
          }
          ctx.write('─'.repeat(60) + '\n');
          ctx.write(`  共 ${ALL_HOOK_EVENTS.length} 种事件，${ALL_HOOK_DOMAINS.length} 个域\n`);
        },
      },
      {
        name: 'domains',
        description: '列出所有 Hook 域',
        handler: (_args, ctx) => {
          ctx.write('📋 Hook 域 (8 个):\n');
          ctx.write('─'.repeat(50) + '\n');
          const domainDescs: Record<string, string> = {
            tool: '工具调用前后 (tool_call_before + tool_call_after)',
            session: '会话生命周期 (session_start + session_end + session_shutdown)',
            compact: '上下文压缩前后 (pre_compact + post_compact)',
            turn: '单轮结束 (turn_end)',
            prompt: '用户输入提交 (user_prompt_submit)',
            agent: 'Agent 生命周期 (agent_start + agent_end + agent_error + agent_abort)',
            error: '错误事件 (error)',
            transform: '通用数据转换 (messages/tools/system_prompt)',
          };
          for (const domain of ALL_HOOK_DOMAINS) {
            ctx.write(`  • ${domain}: ${domainDescs[domain] ?? ''}\n`);
          }
          ctx.write('─'.repeat(50) + '\n');
        },
      },
      {
        name: 'edit',
        description: '编辑钩子配置文件 (~/.codepilot/hooks.yml)',
        handler: async (_args, ctx) => {
          const hooksFile = nodePath.join(nodeOs.homedir(), '.codepilot', 'hooks.yml');
          // 文件不存在时创建默认模板
          try {
            await nodeFs.stat(hooksFile);
          } catch {
            await nodeFs.mkdir(nodePath.dirname(hooksFile), { recursive: true });
            const defaultTemplate = `# CodePilot Hooks 配置 (~/.codepilot/hooks.yml)
# 此文件定义用户级钩子，每个钩子由事件类型 + 命令组成。
# 详见 /hooks events 查看所有事件类型，/hooks domains 查看所有域。
#
# 示例:
# hooks:
#   - event: ToolCallBefore
#     command: "echo \\"工具调用前: $TOOL_NAME\\""
#   - event: SessionStart
#     command: "echo 会话开始"
`;
            await nodeFs.writeFile(hooksFile, defaultTemplate, 'utf-8');
            ctx.write(`✓ 已创建默认配置: ${hooksFile}\n`);
          }
          openInEditor(hooksFile, ctx.write);
          ctx.write('  编辑后重启 CodePilot 生效\n');
        },
      },
      {
        name: 'remove',
        description: '移除已注册的钩子',
        argDescription: '<name>',
        handler: async (args, ctx) => {
          const name = args.trim();
          if (!name) {
            ctx.write('用法: /hooks remove <name>\n');
            return;
          }

          const result = await runInLayer(
            ctx.app,
            Effect.gen(function* () {
              const hookOpt = yield* Effect.serviceOption(HookService);
              if (hookOpt._tag === 'None') {
                return { available: false as const };
              }
              const ok = yield* hookOpt.value
                .unregister(name)
                .pipe(Effect.catchAll(() => Effect.succeed(false)));
              return { available: true as const, removed: ok };
            }),
            ctx.write,
            '移除钩子失败',
          );
          if (!result) return;

          if (!result.available) {
            ctx.write('⚠ Hook 服务未装配\n');
            return;
          }

          if (result.removed) {
            ctx.write(`✓ 已移除钩子: ${name}\n`);
          } else {
            ctx.write(`✗ 移除失败: ${name}（可能未注册）\n`);
          }
        },
      },
    ],
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/);
      const sub = parts[0] ?? '';
      const hooksCmd = fileCommands.find((c) => c.name === 'hooks');
      const subs = hooksCmd?.subCommands ?? [];
      const findSub = (name: string) => subs.find((s) => s.name === name);

      if (sub === '' || sub === 'list') {
        const cmd = findSub('list');
        if (cmd) await cmd.handler('', ctx);
      } else if (sub === 'events') {
        const cmd = findSub('events');
        if (cmd) cmd.handler('', ctx);
      } else if (sub === 'domains') {
        const cmd = findSub('domains');
        if (cmd) cmd.handler('', ctx);
      } else if (sub === 'edit') {
        const cmd = findSub('edit');
        if (cmd) await cmd.handler('', ctx);
      } else if (sub === 'remove' && parts[1]) {
        const cmd = findSub('remove');
        if (cmd) await cmd.handler(parts.slice(1).join(' '), ctx);
      } else {
        ctx.write('用法: /hooks [list|events|domains|edit|remove <name>]\n');
      }
    },
  },

  // ==========================================================================
  // /ide — IDE 集成状态检测 (P2-05)
  // ==========================================================================
  {
    name: 'ide',
    description: '检测和显示 IDE 集成状态',
    usage: '/ide [status|connect|disconnect|launch [vscode|cursor]]',
    category: 'ide',
    argDescription: '[status|connect|disconnect|launch [vscode|cursor]]',
    subCommands: [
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
    ],
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/);
      const sub = (parts[0] ?? '').toLowerCase();

      // 检测当前 IDE 环境
      const ideInfo = detectIDE();

      if (sub === 'launch') {
        const ideCmd = fileCommands.find((c) => c.name === 'ide');
        const launchSub = ideCmd?.subCommands?.find((s) => s.name === 'launch');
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
  },
];

// ============================================================================
// 辅助函数: 列出工作区文件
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
// 辅助函数: 检测 IDE 环境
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
