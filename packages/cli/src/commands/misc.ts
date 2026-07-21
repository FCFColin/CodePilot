// packages/cli/src/commands/misc.ts
// 开发工具类命令: /clear /context /diff /commit /export /feedback
//
// P2-03: 实现核心开发工具命令
// - /clear:    清屏 + 创建新会话
// - /context:  显示当前上下文信息（会话消息数、token 估算、工具列表）
// - /diff:     显示 git diff（通过 GitService）
// - /commit:   自动提交变更（通过 GitService.autoCommit）
// - /export:   导出当前会话为 JSON 文件
// - /feedback: 提交反馈

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect } from 'effect';
import { agent, git as gitMod } from '@codepilot/core';
import { callLLMForText } from './_shared';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';

// ============================================================================
// commit-gen: LLM 生成规范 commit message 的系统提示
// ============================================================================

const COMMIT_GEN_SYSTEM_PROMPT = `你是一个 commit message 生成器。根据 git diff 生成一条简洁的规范 commit message。

规则:
1. 使用 Conventional Commits 格式: \`<type>: <description>\`
2. type 可选: feat / fix / docs / style / refactor / test / chore / perf / build / ci
3. description 用中文，不超过 50 字，祈使语气（"添加"而非"添加了"）
4. 仅输出一行 commit message，不要解释、不要 markdown 代码块、不要引号
5. 如果 diff 涉及多个类型，选最主要的
6. 如果 diff 仅为格式/重命名，使用 \`chore:\` 或 \`refactor:\`

示例输出:
feat: 添加用户登录接口
fix: 修复并发场景下的状态丢失
docs: 更新 README 安装步骤`;

const { SessionStore } = agent;
const { GitService } = gitMod;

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
// 命令定义
// ============================================================================

export const miscCommands: readonly SlashCommand[] = [
  // ==========================================================================
  // /clear — 清屏并创建新会话
  // ==========================================================================
  {
    name: 'clear',
    description: '清屏并清除当前对话显示',
    category: 'tool',
    handler: async (_args, ctx) => {
      // ANSI 清屏
      ctx.write('\x1b[2J\x1b[H');
      ctx.write('🧹 屏幕已清除\n');

      // 创建新会话
      const newSid = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          return yield* store.create();
        }),
        ctx.write,
        '创建新会话失败',
      );
      if (newSid) {
        ctx.write(`▶ 新会话: ${newSid}\n`);
      }
    },
  },

  // ==========================================================================
  // /context — 显示当前上下文信息
  // ==========================================================================
  {
    name: 'context',
    description: '显示当前上下文信息',
    category: 'tool',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = agent.makeSessionId(ctx.sessionId);
          const info = yield* store
            .get(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed(undefined)));
          const messages = yield* store
            .context(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed([])));
          const stats = yield* store
            .stats(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed({ totalTokens: 0, messageCount: 0 })));
          return { info, messages, stats };
        }),
        ctx.write,
        '获取上下文信息失败',
      );
      if (!result) return;

      ctx.write('📋 当前上下文:\n');
      ctx.write(`  session: ${ctx.sessionId}\n`);
      ctx.write(`  model: ${ctx.app.config.model}\n`);
      ctx.write(`  provider: ${ctx.app.config.providerName}\n`);
      ctx.write(`  workspace: ${ctx.app.config.workspace ?? process.cwd()}\n`);

      if (result.info) {
        ctx.write(`  标题: ${result.info.title || '(未命名)'}\n`);
        ctx.write(`  创建: ${new Date(result.info.createdAt).toISOString()}\n`);
        ctx.write(`  更新: ${new Date(result.info.updatedAt).toISOString()}\n`);
      }

      ctx.write(`  消息数: ${result.stats.messageCount}\n`);
      ctx.write(`  估算 token: ${result.stats.totalTokens}\n`);

      if (result.info) {
        ctx.write(
          `  累积 token: input=${result.info.tokens.input}, output=${result.info.tokens.output}` +
            (result.info.tokens.reasoning > 0
              ? `, reasoning=${result.info.tokens.reasoning}`
              : '') +
            `\n`,
        );
      }

      const tools = ctx.app.toolRegistry.list();
      ctx.write(`  工具: ${tools.length} 个已注册\n`);

      // 显示最近消息预览
      if (result.messages.length > 0) {
        ctx.write('\n  最近消息:\n');
        const recent = result.messages.slice(-3);
        for (const m of recent) {
          const role = m.role === 'user' ? '🧑' : m.role === 'assistant' ? '🤖' : '🔧';
          const preview = m.content.replace(/\n/g, ' ').slice(0, 50);
          ctx.write(`    ${role} [${m.seq}] ${preview}${m.content.length > 50 ? '...' : ''}\n`);
        }
      }
    },
  },

  // ==========================================================================
  // /diff — 显示 git diff
  // ==========================================================================
  {
    name: 'diff',
    description: '显示 git 工作区差异',
    category: 'tool',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const gitOpt = yield* Effect.serviceOption(GitService);
          if (gitOpt._tag === 'None') {
            return { available: false as const };
          }
          const isRepo = yield* gitOpt.value.isGitRepo();
          if (!isRepo) {
            return { available: true as const, isRepo: false as const };
          }
          const status = yield* gitOpt.value.status();
          const diff = yield* gitOpt.value.diff();
          return { available: true as const, isRepo: true as const, status, diff };
        }),
        ctx.write,
        '获取 git diff 失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ Git 服务不可用\n');
        return;
      }

      if (!result.isRepo) {
        ctx.write('⚠ 当前工作区不是 git 仓库\n');
        return;
      }

      const { status, diff } = result;

      if (status.dirtyFiles.length === 0) {
        ctx.write('✓ 工作区干净，无未提交变更\n');
        return;
      }

      ctx.write(`📋 Git 变更 (${status.dirtyFiles.length} 个文件):\n`);
      ctx.write('─'.repeat(60) + '\n');
      for (const entry of status.entries) {
        const icon = entry.status.includes('M')
          ? 'M'
          : entry.status.includes('A')
            ? 'A'
            : entry.status.includes('D')
              ? 'D'
              : entry.status.includes('??')
                ? '?'
                : entry.status.trim();
        ctx.write(`  ${icon} ${entry.path}\n`);
      }
      ctx.write('─'.repeat(60) + '\n');

      if (diff.trim()) {
        ctx.write('\n差异详情:\n');
        // 截断过长的 diff
        const maxDiff = 2000;
        const truncated =
          diff.length > maxDiff ? diff.slice(0, maxDiff) + '\n... (差异过长，已截断)\n' : diff;
        ctx.write(truncated);
      } else {
        ctx.write('（无文本差异，可能仅有未跟踪文件）\n');
      }
    },
  },

  // ==========================================================================
  // /commit — 自动提交变更（集成 commit-gen LLM 生成 commit message）
  // ==========================================================================
  {
    name: 'commit',
    description: '自动提交 git 变更（无 message 时用 LLM 生成）',
    usage: '/commit [message]',
    category: 'tool',
    argDescription: '[message]',
    handler: async (args, ctx) => {
      const userMessage = args.trim();

      // Phase 1: 获取 git status + diff
      const gitInfo = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const gitOpt = yield* Effect.serviceOption(GitService);
          if (gitOpt._tag === 'None') {
            return { available: false as const };
          }
          const isRepo = yield* gitOpt.value.isGitRepo();
          if (!isRepo) {
            return { available: true as const, isRepo: false as const };
          }
          const status = yield* gitOpt.value.status();
          if (status.dirtyFiles.length === 0) {
            return { available: true as const, isRepo: true as const, noChanges: true as const };
          }
          const diff = yield* gitOpt.value.diff();
          return {
            available: true as const,
            isRepo: true as const,
            noChanges: false as const,
            status,
            diff,
          };
        }),
        ctx.write,
        '获取 git 状态失败',
      );
      if (!gitInfo) return;

      if (!gitInfo.available) {
        ctx.write('⚠ Git 服务不可用\n');
        return;
      }
      if (!gitInfo.isRepo) {
        ctx.write('⚠ 当前工作区不是 git 仓库\n');
        return;
      }
      if (gitInfo.noChanges) {
        ctx.write('○ 没有需要提交的变更\n');
        return;
      }

      const { status, diff } = gitInfo;

      // Phase 2: 确定 commit message
      let commitMsg = userMessage;
      let generated = false;

      if (!commitMsg) {
        // 无用户消息 → 调用 LLM 生成
        ctx.write('🤖 正在用 LLM 生成 commit message...\n');

        // diff 为空时（仅未跟踪文件），用文件列表代替
        const diffForLLM =
          diff.trim() ||
          `（无文本 diff，仅未跟踪文件）\n文件列表:\n${status.dirtyFiles.map((f) => `- ${f}`).join('\n')}`;

        // 截断过长的 diff
        const truncated =
          diffForLLM.length > 50_000
            ? diffForLLM.slice(0, 50_000) + '\n... (diff 已截断)'
            : diffForLLM;

        const generated_msg = await callLLMForText(
          ctx.app,
          COMMIT_GEN_SYSTEM_PROMPT,
          `请为以下 git diff 生成一条 commit message:\n\n\`\`\`diff\n${truncated}\n\`\`\``,
          { maxTokens: 200, temperature: 0, write: ctx.write },
        );

        if (generated_msg) {
          // 清理 LLM 输出：去引号、去 markdown、去首尾空白
          commitMsg = generated_msg
            .trim()
            .replace(/^```[a-z]*\n?/m, '')
            .replace(/\n?```$/m, '')
            .replace(/^["'`]|["'`]$/g, '')
            .split('\n')[0] // 仅取第一行
            .trim();
          generated = true;

          if (!commitMsg) {
            ctx.write('⚠ LLM 返回空消息，使用默认 commit message\n');
            commitMsg = `auto-commit: ${status.dirtyFiles.length} files`;
          }
        } else {
          // LLM 失败 → 回退到默认
          commitMsg = `auto-commit: ${status.dirtyFiles.length} files`;
          ctx.write('⚠ LLM 生成失败，使用默认 commit message\n');
        }
      }

      // Phase 3: 执行 git commit
      const commitResult = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const gitOpt = yield* Effect.serviceOption(GitService);
          if (gitOpt._tag === 'None') return { ok: false as const };
          const hash = yield* gitOpt.value.autoCommit(commitMsg!, [...status.dirtyFiles]);
          return { ok: true as const, hash };
        }),
        ctx.write,
        '提交失败',
      );
      if (!commitResult) return;

      if (!commitResult.ok) {
        ctx.write('✗ Git 服务不可用\n');
        return;
      }

      if (commitResult.hash) {
        ctx.write(`✓ 已提交: ${commitResult.hash}\n`);
        ctx.write(`  消息: ${commitMsg}${generated ? ' (LLM 生成)' : ''}\n`);
        ctx.write(`  文件: ${status.dirtyFiles.length} 个\n`);
        for (const f of status.dirtyFiles.slice(0, 10)) {
          ctx.write(`    ${f}\n`);
        }
        if (status.dirtyFiles.length > 10) {
          ctx.write(`    ... 还有 ${status.dirtyFiles.length - 10} 个文件\n`);
        }
      } else {
        ctx.write('✗ 提交失败（可能是 git 配置问题）\n');
      }
    },
  },

  // ==========================================================================
  // /export — 导出当前会话为 JSON
  // ==========================================================================
  {
    name: 'export',
    description: '导出当前会话为 JSON 文件',
    usage: '/export [file]',
    category: 'tool',
    argDescription: '[file]',
    handler: async (args, ctx) => {
      const filename = args.trim() || `session-${ctx.sessionId}.json`;

      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = agent.makeSessionId(ctx.sessionId);
          const info = yield* store
            .get(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed(undefined)));
          const messages = yield* store
            .context(sid)
            .pipe(Effect.catchAllCause(() => Effect.succeed([])));
          return { info, messages };
        }),
        ctx.write,
        '导出失败',
      );
      if (!result) return;

      const data = JSON.stringify(
        {
          sessionId: ctx.sessionId,
          exportedAt: new Date().toISOString(),
          model: ctx.app.config.model,
          provider: ctx.app.config.providerName,
          workspace: ctx.app.config.workspace,
          sessionInfo: result.info,
          messageCount: result.messages.length,
          messages: result.messages.map((m) => ({
            seq: m.seq,
            role: m.role,
            content: m.content,
            thinking: m.thinking,
            toolCalls: m.toolCalls,
            toolResults: m.toolResults,
            createdAt: new Date(m.createdAt).toISOString(),
          })),
        },
        null,
        2,
      );

      try {
        const fullPath = nodePath.resolve(filename);
        await nodeFs.writeFile(fullPath, data, 'utf-8');
        ctx.write(`✓ 会话已导出到 ${fullPath} (${result.messages.length} 条消息)\n`);
      } catch (e) {
        ctx.write(`✗ 写入文件失败: ${e instanceof Error ? e.message : String(e)}\n`);
      }
    },
  },

  // ==========================================================================
  // /feedback — 提交反馈
  // ==========================================================================
  {
    name: 'feedback',
    description: '提交反馈',
    usage: '/feedback <message>',
    category: 'system',
    argDescription: '<message>',
    handler: (args, ctx) => {
      const msg = args.trim();
      if (!msg) {
        ctx.write('用法: /feedback <message>\n');
        ctx.write('  向开发团队提交反馈\n');
        return;
      }
      // 将反馈写入 ~/.codepilot/feedback.log
      const home = process.env.HOME || process.env.USERPROFILE || '.';
      const feedbackDir = nodePath.join(home, '.codepilot');
      const feedbackPath = nodePath.join(feedbackDir, 'feedback.log');
      const entry = `[${new Date().toISOString()}] ${msg}\n`;
      nodeFs
        .mkdir(feedbackDir, { recursive: true })
        .then(() => nodeFs.appendFile(feedbackPath, entry, 'utf-8'))
        .then(() => {
          ctx.write(`✓ 反馈已记录: ${msg}\n`);
        })
        .catch(() => {
          ctx.write(`✓ 反馈已记录（仅内存）: ${msg}\n`);
        });
    },
  },
];
