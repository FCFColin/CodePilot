// packages/cli/src/commands/info-session.ts
// /info — session 审计日志摘要 (P1-A-5)
//
// 从 audit_log 表聚合指定 session 的可观测性数据:
// LLM 调用次数/延迟/token、工具调用分布、上下文压缩次数、事件丢弃数、安全拦截数。
//
// 用法:
//   /info                  # 当前 session
//   /info <session-id>     # 指定 session
//   /info --session <id>   # 指定 session (显式)

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect } from 'effect';
import { querySessionAuditLog, type SessionAuditSummary } from '@codepilot/core';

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
// 参数解析: 支持 --session <id> / 裸 <id> / 默认当前 session
// ============================================================================

function parseSessionId(args: string, currentSessionId: string): string {
  const trimmed = args.trim();
  if (!trimmed) return currentSessionId;
  const m = trimmed.match(/--session\s+(\S+)/);
  if (m) return m[1]!;
  return trimmed.split(/\s+/)[0]!;
}

// ============================================================================
// 格式化辅助
// ============================================================================

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m${rem}s`;
}

function formatTokens(n: number): string {
  return n.toLocaleString('en-US');
}

// ============================================================================
// 命令定义
// ============================================================================

export const infoSessionCommands: readonly SlashCommand[] = [
  {
    name: 'info',
    description: '显示 session 审计日志摘要（LLM/工具/压缩/丢弃）',
    usage: '/info [session-id|--session <id>]',
    category: 'tool',
    argDescription: '[session-id]',
    handler: async (args, ctx) => {
      const sessionId = parseSessionId(args, ctx.sessionId);
      const summary = await runInLayer(
        ctx.app,
        querySessionAuditLog(sessionId),
        ctx.write,
        '查询 session 审计日志失败',
      );
      if (!summary) return;

      ctx.write(`Session ${summary.sessionId}:\n`);
      ctx.write('─'.repeat(50) + '\n');

      if (summary.firstTsMs !== null && summary.lastTsMs !== null) {
        const duration = summary.lastTsMs - summary.firstTsMs;
        ctx.write(`  Duration: ${formatDuration(duration)}\n`);
      } else {
        ctx.write('  Duration: (无事件)\n');
      }

      if (summary.llmCalls > 0) {
        const avg = formatDuration(summary.llmAvgLatencyMs);
        const max = formatDuration(summary.llmMaxLatencyMs);
        ctx.write(`  LLM calls: ${summary.llmCalls} (avg ${avg}, max ${max})\n`);
      } else {
        ctx.write('  LLM calls: 0\n');
      }

      if (summary.toolCalls > 0) {
        const breakdown = summary.toolCallsByName
          .map((t) => `${t.name}×${t.count}`)
          .join(', ');
        ctx.write(`  Tool calls: ${summary.toolCalls} (${breakdown})\n`);
      } else {
        ctx.write('  Tool calls: 0\n');
      }

      ctx.write(
        `  Tokens: ${formatTokens(summary.totalInputTokens)} in / ${formatTokens(summary.totalOutputTokens)} out\n`,
      );

      if (summary.contextCompactions > 0) {
        const strategy = summary.compactStrategy ? ` (${summary.compactStrategy} strategy)` : '';
        ctx.write(`  Context compacted: ${summary.contextCompactions}x${strategy}\n`);
      }

      ctx.write(`  Events dropped: ${summary.eventsDropped}\n`);

      if (summary.securityBlocks > 0) {
        ctx.write(`  Security blocks: ${summary.securityBlocks}\n`);
      }

      if (summary.traceId) {
        ctx.write(`  Trace ID: ${summary.traceId}\n`);
      }

      ctx.write('─'.repeat(50) + '\n');
    },
  },
];