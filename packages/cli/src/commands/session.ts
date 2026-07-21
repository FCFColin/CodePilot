// packages/cli/src/commands/session.ts
// 会话管理类命令: /session /resume /rewind /fork /rename /tag /branch
//
// P2-02: 实现 core session management 命令
// - /session [list|<id>]  列出所有会话 / 切换到指定会话
// - /resume <session-id>   恢复指定会话
// - /rewind [n]            回退 n 条消息
// - /fork [description]    从当前会话分叉出新会话
// - /rename <new-name>     重命名当前会话
// - /tag <tag-name>        为当前会话添加标签
// - /branch <branch-name>  创建会话分支（fork 的别名，带标题）

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect } from 'effect';
import { agent } from '@codepilot/core';

const { SessionStore, makeSessionId } = agent;

// ============================================================================
// 辅助: 在 app.layer 中运行 Effect 程序
// ============================================================================

/**
 * 在 app.layer 中运行 Effect 程序并返回结果。
 * 统一错误处理: 捕获所有错误并写入 ctx.write。
 */
async function runWithSessionStore<A>(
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
// 格式化辅助
// ============================================================================

function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = Date.now();
  const diff = now - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 604_800_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return d.toLocaleDateString('zh-CN');
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

// ============================================================================
// 命令定义
// ============================================================================

export const sessionCommands: readonly SlashCommand[] = [
  // ==========================================================================
  // /session — 列出或切换会话
  // ==========================================================================
  {
    name: 'session',
    description: '列出或切换会话',
    usage: '/session [list|<id>]',
    category: 'session',
    aliases: ['sessions'],
    argDescription: '[list|<session-id>]',
    handler: async (args, ctx) => {
      const sub = args.trim();

      // /session 或 /session list → 列出所有会话
      if (!sub || sub === 'list') {
        const sessions = await runWithSessionStore(
          ctx.app,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            return yield* store.listSessions();
          }),
          ctx.write,
          '获取会话列表失败',
        );
        if (!sessions) return;

        if (sessions.length === 0) {
          ctx.write('📋 暂无会话记录\n');
          return;
        }

        ctx.write('📋 会话列表:\n');
        ctx.write('─'.repeat(80) + '\n');
        for (const s of sessions) {
          const isCurrent = s.id === ctx.sessionId;
          const marker = isCurrent ? '▸ ' : '  ';
          const title = truncate(s.title || '(未命名)', 40);
          const time = formatTime(s.updatedAt);
          const msgCount = `input=${s.tokens.input} output=${s.tokens.output}`;
          ctx.write(
            `${marker}${s.id.padEnd(24)} ${title.padEnd(42)} ${time.padEnd(12)} ${msgCount}\n`,
          );
        }
        ctx.write('─'.repeat(80) + '\n');
        ctx.write(`共 ${sessions.length} 个会话。使用 /resume <id> 恢复会话。\n`);
        return;
      }

      // /session <id> → 切换到指定会话
      const targetId = sub;
      const result = await runWithSessionStore(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const info = yield* store.get(makeSessionId(targetId));
          if (!info) return { found: false as const };
          return { found: true as const, info };
        }),
        ctx.write,
        '获取会话信息失败',
      );
      if (!result) return;
      if (!result.found) {
        ctx.write(`✗ 会话不存在: ${targetId}\n`);
        return;
      }

      const info = result.info;
      ctx.write(`▶ 已切换到会话: ${info.id}\n`);
      ctx.write(`  标题: ${info.title || '(未命名)'}\n`);
      ctx.write(`  创建: ${new Date(info.createdAt).toISOString()}\n`);
      ctx.write(`  更新: ${formatTime(info.updatedAt)}\n`);
      ctx.write(`  Token: input=${info.tokens.input}, output=${info.tokens.output}\n`);
    },
  },

  // ==========================================================================
  // /resume — 恢复指定会话
  // ==========================================================================
  {
    name: 'resume',
    description: '恢复指定会话',
    usage: '/resume <session-id>',
    category: 'session',
    argDescription: '<session-id>',
    handler: async (args, ctx) => {
      const id = args.trim();
      if (!id) {
        ctx.write('用法: /resume <session-id>\n');
        ctx.write('使用 /session list 查看可用会话\n');
        return;
      }

      const result = await runWithSessionStore(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const info = yield* store.get(makeSessionId(id));
          if (!info) return { found: false as const, info: undefined, messages: [] };
          const messages = yield* store.context(makeSessionId(id));
          return { found: true as const, info, messages };
        }),
        ctx.write,
        '恢复会话失败',
      );
      if (!result) return;

      if (!result.found) {
        ctx.write(`✗ 会话不存在: ${id}\n`);
        return;
      }

      const { info, messages } = result;
      ctx.write(`▶ 已恢复会话: ${info.id}\n`);
      ctx.write(`  标题: ${info.title || '(未命名)'}\n`);
      ctx.write(`  创建: ${new Date(info.createdAt).toISOString()}\n`);
      ctx.write(`  更新: ${formatTime(info.updatedAt)}\n`);
      ctx.write(`  Token: input=${info.tokens.input}, output=${info.tokens.output}\n`);
      ctx.write(`  消息数: ${messages.length}\n`);

      if (messages.length > 0) {
        ctx.write('\n最近消息:\n');
        const recent = messages.slice(-5);
        for (const m of recent) {
          const role = m.role === 'user' ? '🧑' : m.role === 'assistant' ? '🤖' : '🔧';
          const preview = truncate(m.content.replace(/\n/g, ' '), 60);
          ctx.write(`  ${role} [${m.seq}] ${preview}\n`);
        }
      }
    },
  },

  // ==========================================================================
  // /rewind — 回退 n 条消息
  // ==========================================================================
  {
    name: 'rewind',
    description: '回退 n 条消息',
    usage: '/rewind [n]',
    category: 'session',
    argDescription: '[n]',
    handler: async (args, ctx) => {
      const parsed = parseInt(args.trim(), 10);
      const n = isNaN(parsed) ? 1 : parsed;
      if (n <= 0) {
        ctx.write('✗ 回退数量必须大于 0\n');
        return;
      }

      const result = await runWithSessionStore(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const messages = yield* store.context(sid);
          if (messages.length === 0) {
            return { type: 'empty' as const };
          }
          // 找到要保留的最大 seq
          const maxSeq = Math.max(...messages.map((m) => m.seq));
          const targetSeq = maxSeq - n;
          if (targetSeq < 0) {
            // 删除所有消息
            const deleted = yield* store.deleteMessagesAfter(sid, -1);
            return { type: 'all_deleted' as const, deleted };
          }
          const deleted = yield* store.deleteMessagesAfter(sid, targetSeq);
          const remaining = messages.filter((m) => m.seq <= targetSeq);
          return { type: 'partial' as const, deleted, remaining, targetSeq };
        }),
        ctx.write,
        '回退消息失败',
      );
      if (!result) return;

      switch (result.type) {
        case 'empty':
          ctx.write('当前会话没有消息可回退\n');
          break;
        case 'all_deleted':
          ctx.write(`⏪ 已回退 ${result.deleted} 条消息（会话已清空）\n`);
          break;
        case 'partial':
          ctx.write(`⏪ 已回退 ${result.deleted} 条消息\n`);
          ctx.write(`  保留 ${result.remaining.length} 条消息 (seq ≤ ${result.targetSeq})\n`);
          if (result.remaining.length > 0) {
            const last = result.remaining[result.remaining.length - 1];
            const role = last.role === 'user' ? '🧑' : last.role === 'assistant' ? '🤖' : '🔧';
            const preview = truncate(last.content.replace(/\n/g, ' '), 60);
            ctx.write(`  最后一条: ${role} [${last.seq}] ${preview}\n`);
          }
          break;
      }
    },
  },

  // ==========================================================================
  // /fork — 从当前会话分叉出新会话
  // ==========================================================================
  {
    name: 'fork',
    description: '从当前会话分叉出新会话',
    usage: '/fork [description]',
    category: 'session',
    argDescription: '[description]',
    handler: async (args, ctx) => {
      const desc = args.trim();

      const result = await runWithSessionStore(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);

          // 获取当前会话的消息
          const messages = yield* store.context(sid);
          if (messages.length === 0) {
            return { type: 'empty' as const };
          }

          // 创建新会话
          const newSid = yield* store.create();

          // 更新新会话标题
          const sourceInfo = yield* store.get(sid);
          const sourceTitle = sourceInfo?.title ?? 'Session';
          const forkTitle = desc ? `${sourceTitle} → ${desc}` : `${sourceTitle} (fork)`;
          yield* store.updateTitle(newSid, forkTitle);

          // 复制所有消息到新会话
          for (const msg of messages) {
            yield* store.append({
              sessionId: newSid,
              role: msg.role,
              content: msg.content,
              parts: msg.parts,
              thinking: msg.thinking,
              toolCalls: msg.toolCalls,
              toolResults: msg.toolResults,
            });
          }

          return { type: 'success' as const, newSid, forkTitle, messageCount: messages.length };
        }),
        ctx.write,
        '分叉会话失败',
      );
      if (!result) return;

      switch (result.type) {
        case 'empty':
          ctx.write('✗ 当前会话没有消息，无法分叉\n');
          break;
        case 'success':
          ctx.write(`⑂ 已从当前会话分叉出新会话\n`);
          ctx.write(`  新会话 ID: ${result.newSid}\n`);
          ctx.write(`  标题: ${result.forkTitle}\n`);
          ctx.write(`  复制消息: ${result.messageCount} 条\n`);
          ctx.write(`  使用 /resume ${result.newSid} 切换到新会话\n`);
          break;
      }
    },
  },

  // ==========================================================================
  // /rename — 重命名当前会话
  // ==========================================================================
  {
    name: 'rename',
    description: '重命名当前会话',
    usage: '/rename <new-name>',
    category: 'session',
    argDescription: '<new-name>',
    handler: async (args, ctx) => {
      const name = args.trim();
      if (!name) {
        ctx.write('用法: /rename <new-name>\n');
        return;
      }

      const success = await runWithSessionStore(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          yield* store.updateTitle(makeSessionId(ctx.sessionId), name);
          return true;
        }),
        ctx.write,
        '重命名失败',
      );
      if (!success) return;

      ctx.write(`✓ 会话已重命名为: ${name}\n`);
    },
  },

  // ==========================================================================
  // /tag — 为当前会话添加标签
  // ==========================================================================
  {
    name: 'tag',
    description: '为当前会话添加标签',
    usage: '/tag <tag-name>',
    category: 'session',
    argDescription: '<tag-name>',
    handler: async (args, ctx) => {
      const tag = args.trim();
      if (!tag) {
        ctx.write('用法: /tag <tag-name>\n');
        ctx.write('标签会添加到会话标题前缀，便于检索\n');
        return;
      }

      const result = await runWithSessionStore(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);
          const info = yield* store.get(sid);
          if (!info) return { found: false as const };

          // 检查是否已有标签前缀
          const tagPattern = /^\[([^\]]+)\]\s*/;
          const baseTitle = info.title.replace(tagPattern, '');
          const newTitle = `[${tag}] ${baseTitle}`;
          yield* store.updateTitle(sid, newTitle);
          return { found: true as const, newTitle };
        }),
        ctx.write,
        '添加标签失败',
      );
      if (!result) return;

      if (!result.found) {
        ctx.write(`✗ 会话不存在: ${ctx.sessionId}\n`);
        return;
      }

      ctx.write(`🏷️ 已为会话添加标签: ${tag}\n`);
      ctx.write(`  新标题: ${result.newTitle}\n`);
    },
  },

  // ==========================================================================
  // /branch — 创建会话分支（fork 的别名，带名称）
  // ==========================================================================
  {
    name: 'branch',
    description: '创建会话分支',
    usage: '/branch <branch-name>',
    category: 'session',
    argDescription: '<branch-name>',
    handler: async (args, ctx) => {
      const name = args.trim();
      if (!name) {
        ctx.write('用法: /branch <branch-name>\n');
        ctx.write('（类似 /fork，但必须指定分支名称）\n');
        return;
      }

      const result = await runWithSessionStore(
        ctx.app,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sid = makeSessionId(ctx.sessionId);

          const messages = yield* store.context(sid);
          if (messages.length === 0) {
            return { type: 'empty' as const };
          }

          const newSid = yield* store.create();
          const sourceInfo = yield* store.get(sid);
          const sourceTitle = sourceInfo?.title ?? 'Session';
          const branchTitle = `${sourceTitle} ⟶ ${name}`;
          yield* store.updateTitle(newSid, branchTitle);

          for (const msg of messages) {
            yield* store.append({
              sessionId: newSid,
              role: msg.role,
              content: msg.content,
              parts: msg.parts,
              thinking: msg.thinking,
              toolCalls: msg.toolCalls,
              toolResults: msg.toolResults,
            });
          }

          return { type: 'success' as const, newSid, branchTitle, messageCount: messages.length };
        }),
        ctx.write,
        '创建分支失败',
      );
      if (!result) return;

      switch (result.type) {
        case 'empty':
          ctx.write('✗ 当前会话没有消息，无法创建分支\n');
          break;
        case 'success':
          ctx.write(`🌿 已创建分支: ${name}\n`);
          ctx.write(`  新会话 ID: ${result.newSid}\n`);
          ctx.write(`  标题: ${result.branchTitle}\n`);
          ctx.write(`  复制消息: ${result.messageCount} 条\n`);
          ctx.write(`  使用 /resume ${result.newSid} 切换到分支会话\n`);
          break;
      }
    },
  },
];
