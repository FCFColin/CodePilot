// packages/cli/src/commands/info.ts
// 信息查询类命令: /status /doctor /cost /usage /insights /summary
//
// P2-03: 实现核心信息查询命令
// - /status:   显示系统状态（已实现，增强）
// - /doctor:   运行诊断检查（实际检查各项服务可用性）
// - /cost:     显示当前会话 token 花费（通过 SessionStore + CostService）
// - /usage:    显示用量统计（通过 SessionStore stats）
// - /insights: 显示会话洞察分析（消息分布、工具使用等）
// - /summary:  生成当前会话摘要（消息列表概览）

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect } from 'effect';
import { agent } from '@codepilot/core';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';

const execFileAsync = promisify(execFile);

const { SessionStore, makeSessionId } = agent;

// ============================================================================
// 辅助: 在 app.layer 中运行 Effect 程序
// ============================================================================

async function runInLayer<A>(
  app: AppRuntime,
  program: Effect.Effect<A, unknown, unknown>,
  write: (text: string) => void,
  errorMsg = '操作失败',
): Promise<A | undefined> {
  try {
    return await (Effect.runPromise as any)(Effect.provide(program as any, app.layer));
  } catch (e) {
    write(`${errorMsg}: ${e instanceof Error ? e.message : String(e)}\n`);
    return undefined;
  }
}

// ============================================================================
// /doctor 辅助函数
// ============================================================================

/** 检测命令是否在 PATH 中可用 */
async function checkCommandAvailable(cmd: string): Promise<boolean> {
  const check = process.platform === 'win32' ? 'where' : 'which';
  try {
    await execFileAsync(check, [cmd], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/** 检查文件是否存在并输出状态 */
async function checkFile(
  ctx: { readonly write: (text: string) => void },
  label: string,
  path: string,
): Promise<void> {
  try {
    const stat = await nodeFs.stat(path);
    const sizeStr = stat.size > 0 ? ` (${stat.size} bytes)` : '';
    ctx.write(`  ✓ ${label}: ${path}${sizeStr}\n`);
  } catch {
    ctx.write(`  ○ ${label}: 不存在 (${path})\n`);
  }
}

/** 检查 URL 网络连通性（HEAD 请求，超时 ms） */
async function checkNetworkConnectivity(url: string, timeoutMs: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // 使用 HEAD 请求减少传输量；某些 endpoint 可能不支持 HEAD，404/405 也视为可达
    const resp = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      redirect: 'follow',
    });
    clearTimeout(timer);
    // 任何 HTTP 响应都说明网络可达（即使是 401/404）
    return resp.status < 500;
  } catch {
    // HEAD 不支持时尝试 GET
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const resp = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'follow',
      });
      clearTimeout(timer);
      return resp.status < 500;
    } catch {
      return false;
    }
  }
}

// ============================================================================
// 命令定义
// ============================================================================

export const infoCommands: readonly SlashCommand[] = [
  // ==========================================================================
  // /status — 显示系统状态
  // ==========================================================================
  {
    name: 'status',
    description: '显示系统状态',
    category: 'system',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const info = yield* store
            .get(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed(undefined)));
          const stats = yield* store
            .stats(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed({ totalTokens: 0, messageCount: 0 })));
          return { info, stats };
        }),
        ctx.write,
        '获取状态失败',
      );

      ctx.write('📊 系统状态:\n');
      ctx.write(`  provider: ${ctx.app.config.providerName}\n`);
      ctx.write(`  model: ${ctx.app.config.model}\n`);
      ctx.write(`  session: ${ctx.sessionId}\n`);
      ctx.write(`  workspace: ${ctx.app.config.workspace ?? process.cwd()}\n`);
      ctx.write(`  goal 模式: ${ctx.inGoalMode?.() ? '激活' : '未激活'}\n`);

      if (result) {
        if (result.info) {
          ctx.write(`  会话标题: ${result.info.title || '(未命名)'}\n`);
          ctx.write(`  创建时间: ${new Date(result.info.createdAt).toLocaleString('zh-CN')}\n`);
        }
        ctx.write(`  消息数: ${result.stats.messageCount}\n`);
        ctx.write(`  估算 token: ${result.stats.totalTokens}\n`);
      }

      const tools = ctx.app.toolRegistry.list();
      ctx.write(`  工具: ${tools.length} 个已注册\n`);
    },
  },

  // ==========================================================================
  // /doctor — 运行诊断检查（真实环境/依赖/git/网络/配置）
  // ==========================================================================
  {
    name: 'doctor',
    description: '运行诊断检查',
    category: 'tool',
    handler: async (_args, ctx) => {
      ctx.write('🏥 诊断检查:\n');
      ctx.write('═'.repeat(60) + '\n');

      // ── 1. 运行时检查 ──
      ctx.write('\n【1】运行时:\n');
      const isBun = typeof Bun !== 'undefined';
      const runtimeName = isBun ? 'Bun' : 'Node.js';
      ctx.write(`  ✓ 运行时: ${runtimeName} ${process.version}\n`);
      ctx.write(`  ✓ 平台: ${process.platform} ${process.arch}\n`);
      ctx.write(`  ✓ PID: ${process.pid}\n`);

      // ── 2. Git 检查 ──
      ctx.write('\n【2】Git:\n');
      const gitOk = await checkCommandAvailable('git');
      ctx.write(`  ${gitOk ? '✓' : '✗'} git: ${gitOk ? '已安装' : '未安装（部分命令不可用）'}\n`);
      if (gitOk) {
        try {
          const { stdout } = await execFileAsync('git', ['--version'], { timeout: 3000 });
          ctx.write(`  ✓ 版本: ${stdout.trim()}\n`);
        } catch {
          ctx.write('  ⚠ 无法获取 git 版本\n');
        }
      }

      // ── 3. 包管理器检查 ──
      ctx.write('\n【3】包管理器:\n');
      for (const pm of ['npm', 'bun', 'pnpm', 'yarn']) {
        const has = await checkCommandAvailable(pm);
        if (has) {
          ctx.write(`  ✓ ${pm}: 可用\n`);
        }
      }

      // ── 4. Provider 配置检查 ──
      ctx.write('\n【4】Provider 配置:\n');
      ctx.write(`  ✓ Provider: ${ctx.app.config.providerName}\n`);
      ctx.write(`  ✓ Model: ${ctx.app.config.model}\n`);
      ctx.write(`  ✓ Provider Type: ${ctx.app.config.providerType}\n`);
      const hasApiKey = !!(ctx.app.config.apiKey as unknown);
      ctx.write(`  ${hasApiKey ? '✓' : '✗'} API Key: ${hasApiKey ? '已配置' : '未配置'}\n`);
      if (ctx.app.config.baseUrl) {
        ctx.write(`  ✓ baseUrl: ${ctx.app.config.baseUrl}\n`);
      }

      // ── 5. 配置文件检查 ──
      ctx.write('\n【5】配置文件:\n');
      const codepilotHome = nodePath.join(nodeOs.homedir(), '.codepilot');
      await checkFile(ctx, 'config.yml', nodePath.join(codepilotHome, 'config.yml'));
      await checkFile(ctx, 'credentials.json', nodePath.join(codepilotHome, 'credentials.json'));
      await checkFile(ctx, 'hooks.yml', nodePath.join(codepilotHome, 'hooks.yml'));
      await checkFile(ctx, 'keybindings.yml', nodePath.join(codepilotHome, 'keybindings.yml'));
      const workspace = ctx.app.config.workspace ?? process.cwd();
      await checkFile(ctx, '.codepilot.yml (项目)', nodePath.join(workspace, '.codepilot.yml'));
      await checkFile(ctx, 'AGENTS.md (项目)', nodePath.join(workspace, 'AGENTS.md'));

      // ── 6. SessionStore 检查 ──
      ctx.write('\n【6】SessionStore:\n');
      const sessionResult = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const info = yield* store
            .get(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed(undefined)));
          return { info };
        }),
        ctx.write,
      );
      if (sessionResult?.info) {
        ctx.write(`  ✓ SessionStore: 可用 (当前会话: ${sessionResult.info.id})\n`);
      } else {
        ctx.write(`  ⚠ SessionStore: 当前会话未找到（可能需创建新会话）\n`);
      }

      // ── 7. ToolRegistry 检查 ──
      ctx.write('\n【7】ToolRegistry:\n');
      const tools = ctx.app.toolRegistry.list();
      ctx.write(`  ✓ 已注册工具: ${tools.length} 个\n`);
      if (tools.length > 0) {
        const sample = tools
          .slice(0, 5)
          .map((t) => t.name)
          .join(', ');
        ctx.write(`  ✓ 示例: ${sample}${tools.length > 5 ? ' ...' : ''}\n`);
      }

      // ── 8. 工作区检查 ──
      ctx.write('\n【8】工作区:\n');
      ctx.write(`  ✓ 路径: ${workspace}\n`);
      try {
        const stat = await nodeFs.stat(workspace);
        ctx.write(`  ✓ 存在: ${stat.isDirectory() ? '目录' : '文件'}\n`);
      } catch {
        ctx.write('  ✗ 工作区路径不存在\n');
      }

      // ── 9. 网络连通性检查（仅检测 baseUrl，超时 3s） ──
      ctx.write('\n【9】网络连通性:\n');
      const baseUrl = ctx.app.config.baseUrl;
      if (baseUrl) {
        const netOk = await checkNetworkConnectivity(baseUrl, 3000);
        ctx.write(
          `  ${netOk ? '✓' : '✗'} Provider URL: ${baseUrl} ${netOk ? '可达' : '不可达（超时或错误）'}\n`,
        );
      } else {
        ctx.write('  ○ 未配置 baseUrl，跳过网络检测\n');
      }

      ctx.write('\n' + '═'.repeat(60) + '\n');
      ctx.write('诊断完成。如有 ✗ 项请按提示修复。\n');
    },
  },

  // ==========================================================================
  // /cost — 显示当前会话 token 花费
  // ==========================================================================
  {
    name: 'cost',
    description: '显示当前会话 token 花费',
    category: 'tool',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const info = yield* store
            .get(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed(undefined)));
          const stats = yield* store
            .stats(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed({ totalTokens: 0, messageCount: 0 })));
          return { info, stats };
        }),
        ctx.write,
        '获取费用信息失败',
      );
      if (!result) return;

      ctx.write('💰 Token 花费:\n');
      ctx.write('─'.repeat(50) + '\n');

      if (result.info) {
        const t = result.info.tokens;
        const total = t.input + t.output + t.reasoning + t.cacheRead + t.cacheWrite;
        ctx.write(`  Input:       ${t.input.toLocaleString()}\n`);
        ctx.write(`  Output:      ${t.output.toLocaleString()}\n`);
        if (t.reasoning > 0) {
          ctx.write(`  Reasoning:   ${t.reasoning.toLocaleString()}\n`);
        }
        if (t.cacheRead > 0) {
          ctx.write(`  Cache Read:  ${t.cacheRead.toLocaleString()}\n`);
        }
        if (t.cacheWrite > 0) {
          ctx.write(`  Cache Write: ${t.cacheWrite.toLocaleString()}\n`);
        }
        ctx.write('─'.repeat(50) + '\n');
        ctx.write(`  Total:       ${total.toLocaleString()}\n`);
      } else {
        ctx.write(`  估算 token: ${result.stats.totalTokens}\n`);
      }

      ctx.write(`  消息数: ${result.stats.messageCount}\n`);
      ctx.write(`  模型: ${ctx.app.config.model}\n`);
      ctx.write('─'.repeat(50) + '\n');
      ctx.write('  (费用为估算值，请以 Provider 控制台为准)\n');
    },
  },

  // ==========================================================================
  // /usage — 显示用量统计
  // ==========================================================================
  {
    name: 'usage',
    description: '显示用量统计',
    category: 'tool',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const messages = yield* store
            .context(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed([])));
          const stats = yield* store
            .stats(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed({ totalTokens: 0, messageCount: 0 })));
          return { messages, stats };
        }),
        ctx.write,
        '获取用量统计失败',
      );
      if (!result) return;

      ctx.write('📈 用量统计:\n');
      ctx.write('─'.repeat(50) + '\n');

      // 按角色统计消息数
      const byRole = new Map<string, number>();
      for (const m of result.messages) {
        byRole.set(m.role, (byRole.get(m.role) ?? 0) + 1);
      }

      ctx.write(`  总消息数: ${result.stats.messageCount}\n`);
      for (const [role, count] of byRole) {
        const label = role === 'user' ? '🧑 用户' : role === 'assistant' ? '🤖 助手' : '🔧 工具';
        ctx.write(`    ${label}: ${count}\n`);
      }

      ctx.write(`  估算 token: ${result.stats.totalTokens}\n`);

      // 工具调用统计
      const toolCalls = result.messages.flatMap((m) => m.toolCalls ?? []);
      if (toolCalls.length > 0) {
        ctx.write(`  工具调用: ${toolCalls.length} 次\n`);
        const byTool = new Map<string, number>();
        for (const tc of toolCalls) {
          byTool.set(tc.name, (byTool.get(tc.name) ?? 0) + 1);
        }
        for (const [name, count] of byTool) {
          ctx.write(`    ${name}: ${count} 次\n`);
        }
      }

      ctx.write('─'.repeat(50) + '\n');
    },
  },

  // ==========================================================================
  // /insights — 显示会话洞察分析
  // ==========================================================================
  {
    name: 'insights',
    description: '显示会话洞察分析',
    category: 'tool',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const messages = yield* store
            .context(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed([])));
          return { messages };
        }),
        ctx.write,
        '获取洞察失败',
      );
      if (!result) return;

      const msgs = result.messages;
      ctx.write('🔍 会话洞察:\n');
      ctx.write('─'.repeat(50) + '\n');

      if (msgs.length === 0) {
        ctx.write('  当前会话无消息\n');
        ctx.write('─'.repeat(50) + '\n');
        return;
      }

      // 时间跨度
      const first = msgs[0];
      const last = msgs[msgs.length - 1];
      const span = last.createdAt - first.createdAt;
      const spanStr =
        span < 60_000
          ? `${Math.floor(span / 1000)}秒`
          : span < 3_600_000
            ? `${Math.floor(span / 60_000)}分钟`
            : `${Math.floor(span / 3_600_000)}小时`;
      ctx.write(`  时间跨度: ${spanStr}\n`);
      ctx.write(`  消息密度: ${(msgs.length / (span / 60_000 || 1)).toFixed(1)} 条/分钟\n`);

      // 平均消息长度
      const avgLen = Math.floor(msgs.reduce((sum, m) => sum + m.content.length, 0) / msgs.length);
      ctx.write(`  平均消息长度: ${avgLen} 字符\n`);

      // 最长消息
      const longest = msgs.reduce((max, m) => (m.content.length > max.content.length ? m : max));
      ctx.write(`  最长消息: [${longest.seq}] ${longest.content.length} 字符 (${longest.role})\n`);

      // 工具使用分析
      const toolCalls = msgs.flatMap((m) => m.toolCalls ?? []);
      if (toolCalls.length > 0) {
        ctx.write(`  工具调用: ${toolCalls.length} 次\n`);
        const byTool = new Map<string, number>();
        for (const tc of toolCalls) {
          byTool.set(tc.name, (byTool.get(tc.name) ?? 0) + 1);
        }
        const topTool = [...byTool.entries()].sort((a, b) => b[1] - a[1])[0];
        ctx.write(`  最常用工具: ${topTool[0]} (${topTool[1]} 次)\n`);
      }

      // thinking 使用
      const thinkingMsgs = msgs.filter((m) => m.thinking);
      if (thinkingMsgs.length > 0) {
        ctx.write(`  推理消息: ${thinkingMsgs.length} 条\n`);
      }

      ctx.write('─'.repeat(50) + '\n');
    },
  },

  // ==========================================================================
  // /summary — 生成当前会话摘要
  // ==========================================================================
  {
    name: 'summary',
    description: '生成当前会话摘要',
    category: 'tool',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const info = yield* store
            .get(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed(undefined)));
          const messages = yield* store
            .context(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed([])));
          return { info, messages };
        }),
        ctx.write,
        '获取摘要失败',
      );
      if (!result) return;

      ctx.write('📝 会话摘要:\n');
      ctx.write('═'.repeat(60) + '\n');

      if (result.info) {
        ctx.write(`  会话 ID: ${result.info.id}\n`);
        ctx.write(`  标题: ${result.info.title || '(未命名)'}\n`);
        ctx.write(`  创建: ${new Date(result.info.createdAt).toLocaleString('zh-CN')}\n`);
        ctx.write(`  更新: ${new Date(result.info.updatedAt).toLocaleString('zh-CN')}\n`);
      }

      ctx.write(`  消息数: ${result.messages.length}\n`);

      if (result.info) {
        const t = result.info.tokens;
        ctx.write(`  Token: input=${t.input}, output=${t.output}\n`);
      }

      ctx.write('═'.repeat(60) + '\n');

      if (result.messages.length === 0) {
        ctx.write('  (空会话)\n');
        return;
      }

      // 按轮次展示
      ctx.write('\n对话概要:\n');
      let turnCount = 0;
      for (const m of result.messages) {
        if (m.role === 'user') {
          turnCount++;
          const preview = m.content.replace(/\n/g, ' ').slice(0, 80);
          ctx.write(`  [Turn ${turnCount}] 🧑 ${preview}${m.content.length > 80 ? '...' : ''}\n`);
        } else if (m.role === 'assistant') {
          const preview = m.content.replace(/\n/g, ' ').slice(0, 80);
          if (preview) {
            ctx.write(`           🤖 ${preview}${m.content.length > 80 ? '...' : ''}\n`);
          }
          if (m.toolCalls && m.toolCalls.length > 0) {
            ctx.write(`           🔧 调用工具: ${m.toolCalls.map((tc) => tc.name).join(', ')}\n`);
          }
        }
      }

      ctx.write(`\n共 ${turnCount} 轮对话。\n`);
    },
  },
];
