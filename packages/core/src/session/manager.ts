// 会话导出与脱敏工具 — 纯函数模块
// (原 SessionExportService Context.Tag 已降级为普通函数; P1-3 SubTask 3.1)
//
// 设计要点:
// - agent/session.ts 已实现 Session V2 (SessionStore); 本模块不重复会话生命周期管理
// - 本模块聚焦: V1 SessionRecord → Markdown / JSON 导出 + 敏感值脱敏 + 自动日志归档
// - V2 → V1 转换由 v2ToV1Record 辅助函数完成 (复用 SessionStore 的 context/get/stats)
// - 脱敏函数复用 security/filter.ts 的 redactSensitiveValues (与 Python _redactor 一致)
import { Effect } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import { SessionStore } from '../agent';
import {
  redactSensitiveValues,
  REDACTED_PLACEHOLDER,
  SENSITIVE_KEY_PATTERNS,
} from '@codepilot/security';
import type { DrizzleDbError } from '@codepilot/db';
import {
  type ExportFormat,
  type MessageRecord,
  type SessionRecord,
  type ToolCallRecord,
  type SessionTokenUsage,
  SESSION_SCHEMA_VERSION,
  SessionError,
} from './types';

// ============================================================================
// 脱敏辅助函数
// ============================================================================

/**
 * 对文本中匹配 sensitive pattern 的 value 做 redact。
 * 复用 security/filter.ts 的 redactSensitiveValues (与 Python _redactor 一致)。
 */
function redactText(text: string): string {
  return redactSensitiveValues(text);
}

/**
 * 对 message content 中的敏感 value 做 redact。
 *
 * - str: 扫描并 redact 敏感模式
 * - list: 递归处理每个 block 的 text/content/thinking 字段
 * - 其他类型: 原样返回
 */
export function redactMessageContent(content: unknown): unknown {
  if (typeof content === 'string') {
    return redactText(content);
  }
  if (Array.isArray(content)) {
    return content.map((block) => {
      if (block !== null && typeof block === 'object' && !Array.isArray(block)) {
        const newBlock: Record<string, unknown> = { ...(block as Record<string, unknown>) };
        for (const field of ['text', 'content', 'thinking'] as const) {
          if (field in newBlock && typeof newBlock[field] === 'string') {
            newBlock[field] = redactText(newBlock[field] as string);
          }
        }
        return newBlock;
      }
      if (typeof block === 'string') {
        return redactText(block);
      }
      return block;
    });
  }
  return content;
}

/**
 * 对工具参数中的敏感字段进行脱敏。
 *
 * - 顶层 key 名命中 SENSITIVE_KEY_PATTERNS → 整值替换为 REDACTED_PLACEHOLDER
 * - 嵌套 dict → 递归处理
 * - str value → 调用 redactText 扫描敏感模式
 */
export function sanitizeArguments(arguments_: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(arguments_)) {
    if (SENSITIVE_KEY_PATTERNS.has(key.toLowerCase())) {
      sanitized[key] = REDACTED_PLACEHOLDER;
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      sanitized[key] = sanitizeArguments(value as Record<string, unknown>);
    } else if (typeof value === 'string') {
      sanitized[key] = redactText(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

// ============================================================================
// 导出函数 (P1-3 SubTask 3.1: 由原 Context.Tag Service 降级而来)
// ============================================================================

/**
 * 生成 Markdown 格式。
 *
 * 包含: 标题 + 元数据表格 + 工具调用汇总 + 对话历史。
 */
export function renderMarkdown(record: SessionRecord): string {
  const lines: string[] = [];
  const sessionId = record.sessionId ?? '';
  const startTime = record.startTime ?? '';
  const endTime = record.endTime ?? '(进行中)';
  const provider = record.provider ?? '';
  const model = record.model ?? '';
  const workspace = record.workspaceRoot ?? '';
  const tokenUsage = record.tokenUsage ?? { inputTokens: 0, outputTokens: 0, total: 0 };
  const inputTokens = tokenUsage.inputTokens ?? 0;
  const outputTokens = tokenUsage.outputTokens ?? 0;
  const totalTokens = tokenUsage.total ?? inputTokens + outputTokens;
  const messages = record.messages ?? [];
  const toolCalls = record.toolCalls ?? [];

  // 标题
  lines.push(`# CodePilot 会话记录 ${sessionId}`);
  lines.push('');

  // 元数据表格
  lines.push('## 元数据');
  lines.push('');
  lines.push('| 字段 | 值 |');
  lines.push('| --- | --- |');
  lines.push(`| session_id | \`${sessionId}\` |`);
  lines.push(`| 开始时间 | ${startTime} |`);
  lines.push(`| 结束时间 | ${endTime} |`);
  lines.push(`| provider | ${provider} |`);
  lines.push(`| model | ${model} |`);
  lines.push(`| workspace | ${workspace} |`);
  lines.push(`| input_tokens | ${inputTokens} |`);
  lines.push(`| output_tokens | ${outputTokens} |`);
  lines.push(`| total_tokens | ${totalTokens} |`);
  lines.push('');

  // 工具调用汇总
  if (toolCalls.length > 0) {
    lines.push('## 工具调用汇总');
    lines.push('');
    lines.push('| # | 工具 | 参数摘要 | 结果摘要 | 耗时(ms) | 时间戳 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    toolCalls.forEach((tc, i) => {
      const idx = i + 1;
      const name = tc.toolName ?? '';
      const duration = tc.durationMs ?? 0;
      const ts = tc.timestamp ?? '';
      // 参数摘要: 截断到 200 字符
      const args = tc.arguments ?? {};
      let argsStr = '';
      try {
        argsStr = Object.keys(args).length > 0 ? JSON.stringify(args) : '';
      } catch {
        argsStr = '';
      }
      if (argsStr.length > 200) {
        argsStr = argsStr.slice(0, 197) + '...';
      }
      // 结果摘要: 截断到 200 字符
      let resultStr = tc.result ?? '';
      if (resultStr.length > 200) {
        resultStr = resultStr.slice(0, 197) + '...';
      }
      // 转义表格分隔符
      const escArgs = argsStr.replace(/\|/g, '\\|');
      const escResult = resultStr.replace(/\|/g, '\\|');
      lines.push(`| ${idx} | ${name} | ${escArgs} | ${escResult} | ${duration} | ${ts} |`);
    });
    lines.push('');
  }

  // 对话历史
  lines.push('## 对话历史');
  lines.push('');
  const roleLabels: Record<string, string> = {
    user: '🧑 User',
    assistant: '🤖 Assistant',
    tool: '🔧 Tool',
    system: '⚙️ System',
  };
  for (const msg of messages) {
    const role = msg.role ?? '';
    const content = msg.content;
    const roleLabel = roleLabels[role] ?? role;
    lines.push(`### ${roleLabel}`);
    lines.push('');

    // assistant 消息的 thinking 折叠块
    if (role === 'assistant' && msg.thinking) {
      lines.push('<details><summary>🤔 Thinking</summary>');
      lines.push('');
      lines.push(msg.thinking);
      lines.push('');
      lines.push('</details>');
      lines.push('');
    }

    // assistant 消息为空但有 thinking 时, 显示思考提示
    if (role === 'assistant' && (!content || content === '') && msg.thinking) {
      lines.push('[思考中...]');
    } else if (role === 'tool') {
      // tool 角色消息用代码块显示
      lines.push('```');
      lines.push(String(content ?? ''));
      lines.push('```');
    } else {
      lines.push(String(content ?? ''));
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * 导出 JSON 格式。
 *
 * 使用 2 空格缩进, ensure_ascii=false (保留 Unicode 字符)。
 */
export function renderJSON(record: SessionRecord): string {
  return JSON.stringify(record, null, 2);
}

// ============================================================================
// exportSession — 按格式选择导出 (替代原 SessionExportLive.export)
// ============================================================================

/**
 * 按格式选择导出 (markdown 或 json)。
 *
 * 替代原 SessionExportService.export 方法 (P1-3 SubTask 3.1 降级后保留的纯函数入口)。
 */
export function exportSession(record: SessionRecord, format: ExportFormat): string {
  return format === 'json' ? renderJSON(record) : renderMarkdown(record);
}

// ============================================================================
// 自动日志归档
// ============================================================================

/** 自动导出日志的默认目录名。 */
export const DEFAULT_LOG_DIR_NAME = '.codepilot';
export const DEFAULT_LOG_SUBDIR = 'logs';

/**
 * 自动导出 Markdown 格式对话日志到 ~/.codepilot/logs/ 目录。
 *
 * 对应 Python SessionManager._auto_export_log:
 * - 路径: ~/.codepilot/logs/codepilot-log-<sessionId>.md
 * - 目录权限: 0o700 (仅所有者可访问) — POSIX 语义, Windows 上 no-op
 * - 写入失败静默处理 (返回失败 SessionError, 调用方可捕获后忽略)
 *
 * 注意: 与 Python 不同, TS 不再 chmod (Windows 下 nodeFs.chmod 对目录无效),
 *      文件权限由 umask 决定 (POSIX 下默认 0o644)。
 */
export function exportToLogFile(
  record: SessionRecord,
  options?: { readonly logDir?: string },
): Effect.Effect<string, SessionError> {
  return Effect.gen(function* () {
    const home = nodeOs.homedir();
    const logDir = options?.logDir ?? nodePath.join(home, DEFAULT_LOG_DIR_NAME, DEFAULT_LOG_SUBDIR);

    try {
      // recursive: true 等价于 Python mkdir(parents=True, exist_ok=True)
      yield* Effect.tryPromise({
        try: async () => {
          await nodeFs.mkdir(logDir, { recursive: true, mode: 0o700 });
        },
        catch: (e) => new SessionError({ message: `创建日志目录失败: ${logDir}`, cause: e }),
      });
    } catch {
      // mkdir 失败不致命, 后续写入会再次失败
    }

    const mdContent = renderMarkdown(record);
    const logPath = nodePath.join(logDir, `codepilot-log-${record.sessionId}.md`);

    yield* Effect.tryPromise({
      try: async () => {
        await nodeFs.writeFile(logPath, mdContent, { encoding: 'utf-8', mode: 0o600 });
      },
      catch: (e) => new SessionError({ message: `写入日志文件失败: ${logPath}`, cause: e }),
    });

    return logPath;
  });
}

// ============================================================================
// V2 → V1 转换辅助 (集成 SessionStore, 不重复实现)
// ============================================================================

/**
 * V2 SessionStore → V1 SessionRecord 转换 (集成 SessionStore, 不重复实现)。
 *
 * 用于将 V2 SessionStore 中的会话数据转换为 V1 SessionRecord 格式,
 * 便于通过 renderMarkdown / renderJSON / exportSession 导出为 Markdown / JSON。
 *
 * @param sessionId V2 SessionId (branded string)
 * @param options provider / model / workspaceRoot 元数据 (V2 SessionInfo 不存储这些, 由调用方提供)
 *
 * 依赖: SessionStore (来自 agent/session.ts)
 */
export function v2ToV1Record(
  sessionId: string,
  options: {
    readonly provider?: string;
    readonly model?: string;
    readonly workspaceRoot?: string;
  } = {},
): Effect.Effect<SessionRecord, SessionError | DrizzleDbError, SessionStore> {
  return Effect.gen(function* () {
    // 静态 import: agent/session.ts 不依赖 session/ 模块, 无循环依赖 (T2.J.1 清理过度防御)
    const store = yield* SessionStore;

    const info = yield* store.get(sessionId as never);
    if (!info) {
      return yield* Effect.fail(new SessionError({ message: `会话不存在: ${sessionId}` }));
    }

    const messages = yield* store.context(sessionId as never);

    // V2 SessionMessage → V1 MessageRecord
    const v1Messages: MessageRecord[] = messages.map((m) => ({
      role: m.role,
      content: redactMessageContent(m.content),
      thinking: m.thinking,
      seq: m.seq,
    }));

    // V2 SessionInfo.tokens → V1 SessionTokenUsage
    const tokenUsage: SessionTokenUsage = {
      inputTokens: info.tokens.input,
      outputTokens: info.tokens.output,
      total: info.tokens.input + info.tokens.output + info.tokens.reasoning,
    };

    const record: SessionRecord = {
      sessionId,
      startTime: new Date(info.createdAt).toISOString(),
      endTime: info.archivedAt ? new Date(info.archivedAt).toISOString() : null,
      workspaceRoot: options.workspaceRoot ?? '',
      messages: v1Messages,
      toolCalls: [], // V2 工具调用通过 SessionMessage.toolCalls 暴露, 不再单独存储
      tokenUsage,
      provider: options.provider ?? '',
      model: options.model ?? '',
      schemaVersion: SESSION_SCHEMA_VERSION,
    };

    return record;
  });
}
