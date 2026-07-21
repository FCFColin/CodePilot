// packages/cli/src/commands/install.ts
// 自安装类命令: /install
//
// Task P1-6 SubTask 6.5: 自安装命令
// - 检测当前平台 (Windows / macOS / Linux)
// - 检测已安装的包管理器 (npm / bun / brew / curl)
// - 提供对应的安装命令并可选执行
// - 不引入新依赖，使用 child_process 执行 shell 命令
//
// 实现:
// - /install              显示平台 + 推荐安装方式
// - /install npm          使用 npm install -g 安装
// - /install brew         使用 brew install 安装（macOS）
// - /install curl         使用 curl 脚本安装（Unix）
// - /install check        检测已安装的 codepilot 版本

import type { SlashCommand } from './types';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';

const execFileAsync = promisify(execFile);

// ============================================================================
// 常量
// ============================================================================

const PACKAGE_NAME = '@codepilot/cli';
const BINARY_NAME = 'codepilot';

// ============================================================================
// 辅助函数
// ============================================================================

/** 检测命令是否可用（在 PATH 中） */
async function hasCommand(cmd: string): Promise<boolean> {
  const check = process.platform === 'win32' ? 'where' : 'which';
  try {
    await execFileAsync(check, [cmd], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/** 执行 shell 命令并流式输出 */
async function runInstallCommand(
  cmd: string,
  args: readonly string[],
  write: (text: string) => void,
): Promise<boolean> {
  write(`$ ${cmd} ${args.join(' ')}\n`);
  write('─'.repeat(60) + '\n');
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args as string[], {
      timeout: 300_000, // 5 分钟
      maxBuffer: 10 * 1024 * 1024,
    });
    if (stdout) write(stdout + '\n');
    if (stderr) write(stderr + '\n');
    write('─'.repeat(60) + '\n');
    write('✓ 安装完成\n');
    return true;
  } catch (e) {
    write(`✗ 安装失败: ${e instanceof Error ? e.message : String(e)}\n`);
    write('─'.repeat(60) + '\n');
    return false;
  }
}

/** 获取已安装的 codepilot 版本 */
async function getInstalledVersion(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(BINARY_NAME, ['--version'], { timeout: 5000 });
    return stdout.trim();
  } catch {
    return null;
  }
}

/** 获取 ~/.codepilot 目录路径 */
function getCodepilotHome(): string {
  return nodePath.join(nodeOs.homedir(), '.codepilot');
}

// ============================================================================
// 命令定义
// ============================================================================

export const installCommands: readonly SlashCommand[] = [
  {
    name: 'install',
    description: '全局安装 CodePilot CLI',
    usage: '/install [npm|brew|curl|check]',
    category: 'tool',
    argDescription: '[npm|brew|curl|check]',
    handler: async (args, ctx) => {
      const sub = args.trim().toLowerCase();

      // /install check — 检测已安装版本
      if (sub === 'check') {
        ctx.write('🔍 检测 CodePilot 安装状态:\n');
        ctx.write('─'.repeat(50) + '\n');

        const version = await getInstalledVersion();
        if (version) {
          ctx.write(`  ✓ 已安装: ${BINARY_NAME} ${version}\n`);
        } else {
          ctx.write(`  ✗ 未检测到 ${BINARY_NAME}（可能未安装或不在 PATH 中）\n`);
        }

        // 检测包管理器
        ctx.write('\n  可用包管理器:\n');
        const managers: Array<[string, string]> = [
          ['npm', 'Node.js 包管理器'],
          ['bun', 'Bun 运行时'],
          ['brew', 'Homebrew (macOS/Linux)'],
          ['curl', 'curl (用于脚本安装)'],
        ];
        for (const [cmd, desc] of managers) {
          const has = await hasCommand(cmd);
          ctx.write(`    ${has ? '✓' : '✗'} ${cmd.padEnd(8)} ${desc}\n`);
        }

        // 检测 ~/.codepilot 目录
        const home = getCodepilotHome();
        try {
          const stat = await nodeFs.stat(home);
          if (stat.isDirectory()) {
            ctx.write(`\n  ✓ 配置目录: ${home}\n`);
          }
        } catch {
          ctx.write(`\n  ○ 配置目录未创建: ${home}\n`);
          ctx.write('    使用 /init 创建配置目录\n');
        }

        ctx.write('─'.repeat(50) + '\n');
        return;
      }

      // /install npm — npm 全局安装
      if (sub === 'npm') {
        const hasNpm = await hasCommand('npm');
        if (!hasNpm) {
          ctx.write('✗ 未检测到 npm，请先安装 Node.js\n');
          return;
        }
        await runInstallCommand('npm', ['install', '-g', PACKAGE_NAME], ctx.write);
        return;
      }

      // /install brew — Homebrew 安装
      if (sub === 'brew') {
        const hasBrew = await hasCommand('brew');
        if (!hasBrew) {
          ctx.write('✗ 未检测到 brew\n');
          ctx.write('  请先安装 Homebrew: https://brew.sh\n');
          return;
        }
        if (process.platform !== 'darwin' && process.platform !== 'linux') {
          ctx.write(`✗ brew 不支持平台: ${process.platform}\n`);
          return;
        }
        ctx.write('⚠ CodePilot 暂未发布到 Homebrew core，使用 npm 安装:\n');
        await runInstallCommand('npm', ['install', '-g', PACKAGE_NAME], ctx.write);
        return;
      }

      // /install curl — curl 脚本安装
      if (sub === 'curl') {
        const hasCurl = await hasCommand('curl');
        if (!hasCurl) {
          ctx.write('✗ 未检测到 curl\n');
          return;
        }
        if (process.platform === 'win32') {
          ctx.write('✗ curl 脚本安装暂不支持 Windows，请使用 /install npm\n');
          return;
        }
        ctx.write('⚠ curl 脚本安装尚未提供，使用 npm 安装:\n');
        await runInstallCommand('npm', ['install', '-g', PACKAGE_NAME], ctx.write);
        return;
      }

      // 默认: 显示平台信息 + 推荐安装方式
      if (sub && sub !== '') {
        ctx.write(`✗ 未知参数: ${sub}\n`);
        ctx.write('用法: /install [npm|brew|curl|check]\n');
        return;
      }

      ctx.write('📦 CodePilot CLI 安装\n');
      ctx.write('═'.repeat(60) + '\n\n');

      // 平台信息
      ctx.write('平台信息:\n');
      ctx.write(`  OS:       ${process.platform} ${process.arch}\n`);
      ctx.write(`  Node.js:  ${process.version}\n`);
      const runtime = typeof Bun !== 'undefined' ? `Bun ${Bun.version}` : '未安装';
      ctx.write(`  Bun:      ${runtime}\n`);

      // 已安装版本
      const version = await getInstalledVersion();
      if (version) {
        ctx.write(`  当前版本: ${BINARY_NAME} ${version}\n`);
      } else {
        ctx.write(`  当前版本: 未安装\n`);
      }
      ctx.write('\n');

      // 推荐安装方式
      ctx.write('安装方式:\n');
      const isWin = process.platform === 'win32';
      const isMac = process.platform === 'darwin';

      const methods: Array<[string, string, string]> = [
        ['npm', `npm install -g ${PACKAGE_NAME}`, '推荐（跨平台，需 Node.js）'],
        ['bun', `bun add -g ${PACKAGE_NAME}`, '推荐（更快，需 Bun）'],
      ];
      if (isMac || (!isWin && false)) {
        methods.push(['brew', `brew install ${BINARY_NAME}`, 'macOS/Linux（暂未发布）']);
      }
      if (!isWin) {
        methods.push([
          'curl',
          `curl -fsSL https://codepilot.dev/install.sh | sh`,
          'Unix 脚本安装（暂未提供）',
        ]);
      }

      for (const [cmd, installCmd, desc] of methods) {
        const has = cmd === 'curl' ? true : await hasCommand(cmd);
        ctx.write(`  ${has ? '✓' : '○'} ${cmd.padEnd(6)} ${installCmd}\n`);
        ctx.write(`         ${desc}\n`);
      }

      ctx.write('\n使用 /install <方式> 执行安装，或 /install check 检测状态\n');
      ctx.write('═'.repeat(60) + '\n');
    },
  },
];
