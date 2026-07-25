// audit-log-service.ts — AuditLogService (Task 1.9, P1-A-1 observability expansion)
//
// 审计日志 Service: 将安全拦截 / 工具执行 / LLM 调用 / 上下文压缩等关键事件
// 持久化到 audit_log 表 (db/schema.ts), 供事后追溯。
//
// 设计要点:
// - Context.Tag Service + Layer.effect (AGENTS.md 规约)
// - AuditLogServiceLive 捕获 DrizzleDbService, log 方法不再暴露 DrizzleDbService 到 R
//   (与 SecurityServiceLive 捕获子 Service 的模式一致)
// - request_id / trace_id 通过 getRequestId() / getTraceId() FiberRef 自动填充
//   (trace-context.ts, 子 fiber 自动继承)
// - P1-A-1: 新增 session_id / trace_id / event_tag / ts_ms 列 (一等字段, 便于查询);
//   LLM/工具/压缩指标 (model/provider/tokens/latency/toolName/duration/strategy 等)
//   写入 details JSON (结构化详情)。
// - P1-A-3: 每条审计事件同步镜像到本地 JSONL 日志 (~/.codepilot/logs/)。
// - 调用方通过 Effect.serviceOption(AuditLogService) 消费, 未装配时 no-op
//
// : Layer.effect + Effect.tryPromise + Schema.TaggedError

import { Context, Effect, Layer } from 'effect';
import { auditLog, DrizzleDbService } from '../database';
import { getRequestId, getTraceId } from './trace-context';
import { appendJsonlLog } from './jsonl-logger';
import { eq, asc } from 'drizzle-orm';

// ============================================================================
// AuditLogEvent — 审计日志事件 (调用方构造)
// ============================================================================

/** 审计日志级别 (对应 audit_log.level 列)。 */
export type AuditLogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * 审计日志事件接口 (Task 1.9 + P1-A-1 扩展)。
 *
 * 调用方填充 type + 可选字段; request_id / trace_id 由 AuditLogServiceLive
 * 内部通过 FiberRef 自动填充 (无需调用方传入)。
 *
 * P1-A-1 扩展字段:
 * - eventTag: 事件标签 (写入 event_tag 列, 如 "llm.call" / "tool.execute" / "context.compact")
 * - LLM 调用指标: model / provider / inputTokens / outputTokens / latencyMs
 * - 工具调用指标: toolName / durationMs / isError
 * - 上下文压缩指标: compactStrategy / beforeTokens / afterTokens
 *
 * 指标字段写入 details JSON; session_id / trace_id / event_tag / ts_ms 为一等列。
 */
export interface AuditLogEvent {
  /** 事件类型 (对应 audit_log.type, 如 "security.block" / "tool.execute" / "llm.call")。 */
  readonly type: string;
  /** 日志级别 (默认 "info")。 */
  readonly level?: AuditLogLevel;
  /** 结构化详情 (JSON 序列化到 audit_log.details)。 */
  readonly details?: Readonly<Record<string, unknown>>;
  /** 操作结果 (如 "success" / "denied" / "error")。 */
  readonly result?: string;
  /** 错误信息 (失败时填充)。 */
  readonly error?: string;
  /** 会话 ID (写入 session_id 列)。 */
  readonly sessionId?: string;
  /** 工作区根路径 (可选)。 */
  readonly workspaceRoot?: string;
  /** P1-A-1: 事件标签 (写入 event_tag 列)。 */
  readonly eventTag?: string;
  // ── LLM 调用指标 (P1-A-1) ──────────────────────────────────────
  readonly model?: string;
  readonly provider?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly latencyMs?: number;
  // ── 工具调用指标 (P1-A-1) ──────────────────────────────────────
  readonly toolName?: string;
  readonly durationMs?: number;
  readonly isError?: boolean;
  // ── 上下文压缩指标 (P1-A-1) ────────────────────────────────────
  readonly compactStrategy?: string;
  readonly beforeTokens?: number;
  readonly afterTokens?: number;
}

// ============================================================================
// AuditLogService — Context.Tag Service
// ============================================================================

/**
 * AuditLogService — 审计日志写入 Service (Task 1.9, P1-A-1 扩展)。
 *
 * 将关键事件 (安全拦截 / 工具执行 / LLM 调用 / 上下文压缩) 持久化到 audit_log 表,
 * 并镜像到本地 JSONL 日志。通过 Effect.serviceOption 消费, 未装配时 no-op (不阻断主流程)。
 */
export class AuditLogService extends Context.Tag('AuditLogService')<
  AuditLogService,
  {
    /**
     * 写入审计日志事件。
     *
     * 内部自动填充 request_id / trace_id (从 FiberRef) + timestamp + JSONL 镜像。
     * 写入失败不抛错 (catchAllCause 降级为 logWarning)。
     */
    readonly log: (event: AuditLogEvent) => Effect.Effect<void, never, never>;
  }
>() {}

// ============================================================================
// auditLogEvent — 可选审计日志写入助手 (R=never)
// ============================================================================

/**
 * 可选审计日志写入助手 (AuditLogService 未装配时 no-op, R=never)。
 *
 * 供 session/runner 等调用方在不污染 R 通道的前提下写入审计日志。
 * 与 tool-framework/executor.ts 内的 auditLogEvent 同构, 但使用 core 完整 AuditLogEvent。
 */
export function auditLogEvent(event: AuditLogEvent): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(AuditLogService);
    if (opt._tag === 'Some') {
      yield* opt.value.log(event);
    }
  });
}

// ============================================================================
// AuditLogServiceLive — 生产实现 (Layer.effect)
// ============================================================================

/**
 * AuditLogServiceLive — 写入 audit_log 表 + JSONL 镜像的实现。
 *
 * 依赖: DrizzleDbService (通过 Layer.provide 注入)。
 *
 * log 方法内部:
 * 1. 从 FiberRef 读取 requestId / traceId (子 fiber 自动继承)
 * 2. 构造 audit_log 行 (session_id / trace_id / event_tag / ts_ms 为一等列,
 *    指标字段进 details JSON) 并 INSERT
 * 3. 同步镜像到本地 JSONL 日志 (P1-A-3, best-effort)
 * 4. 写入失败 catchAllCause 降级 (不阻断业务)
 */
export const AuditLogServiceLive: Layer.Layer<AuditLogService, never, DrizzleDbService> =
  Layer.effect(
    AuditLogService,
    Effect.gen(function* () {
      const dbService = yield* DrizzleDbService;

      const log = (event: AuditLogEvent): Effect.Effect<void, never, never> =>
        Effect.gen(function* () {
          // 从 FiberRef 读取 correlation ID (trace-context.ts)
          const requestId = yield* getRequestId();
          const traceId = yield* getTraceId();
          const tsMs = Date.now();

          // 指标字段 + 兜底上下文 → details JSON
          const details: Record<string, unknown> = {
            ...(event.details ?? {}),
            workspaceRoot: event.workspaceRoot ?? null,
            requestId: requestId || null,
            model: event.model ?? null,
            provider: event.provider ?? null,
            inputTokens: event.inputTokens ?? null,
            outputTokens: event.outputTokens ?? null,
            latencyMs: event.latencyMs ?? null,
            toolName: event.toolName ?? null,
            durationMs: event.durationMs ?? null,
            isError: event.isError ?? null,
            compactStrategy: event.compactStrategy ?? null,
            beforeTokens: event.beforeTokens ?? null,
            afterTokens: event.afterTokens ?? null,
          };

          const row = {
            type: event.type,
            level: event.level ?? ('info' as const),
            details: JSON.stringify(details),
            result: event.result ?? null,
            error: event.error ?? null,
            sessionId: event.sessionId ?? null,
            traceId: traceId || null,
            eventTag: event.eventTag ?? null,
            tsMs,
          };

          // P1-A-3: best-effort JSONL 镜像 (失败由 appendJsonlLog 内部吞掉)
          appendJsonlLog({
            tsMs,
            type: event.type,
            level: event.level ?? 'info',
            sessionId: event.sessionId ?? null,
            traceId: traceId || null,
            eventTag: event.eventTag ?? null,
            result: event.result ?? null,
            error: event.error ?? null,
            ...details,
          });

          yield* Effect.promise(() =>
            dbService.db
              .insert(auditLog)
              .values(row)
              .run()
              .then(() => void 0),
          ).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning('[AuditLogService] audit_log 写入失败', cause),
            ),
          );
        });

      return AuditLogService.of({ log });
    }),
  );

// ============================================================================
// querySessionAuditLog — session 审计日志聚合查询 (P1-A-5)
// ============================================================================

/** session 审计日志聚合摘要 (P1-A-5, 供 /info --session 使用)。 */
export interface SessionAuditSummary {
  readonly sessionId: string;
  readonly traceId: string | null;
  readonly firstTsMs: number | null;
  readonly lastTsMs: number | null;
  readonly llmCalls: number;
  readonly llmAvgLatencyMs: number;
  readonly llmMaxLatencyMs: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly toolCalls: number;
  readonly toolCallsByName: ReadonlyArray<{ readonly name: string; readonly count: number }>;
  readonly contextCompactions: number;
  readonly compactStrategy: string | null;
  readonly eventsDropped: number;
  readonly securityBlocks: number;
}

/** 从 details JSON 中安全提取数字（非有限数字返回 null）。 */
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * 查询并聚合指定 session 的审计日志 (P1-A-5)。
 *
 * 从 audit_log 表读取该 session 的全部事件，按 event_tag 聚合:
 * - llm.call: LLM 调用次数 / 平均+最大延迟 / 总 input+output tokens
 * - tool.execute: 工具调用次数 / 按工具名分组
 * - context.compact: 上下文压缩次数 + 策略
 * - eventbus.dropped: 丢弃事件总数
 * - security.block: 安全拦截次数
 *
 * tokens 仅从 llm.call 聚合（llm.usage 是 per-chunk 粒度，llm.call 已含累计总数，避免重复计数）。
 *
 * R 通道: DrizzleDbService（调用方通过 app.layer 提供）。
 */
export function querySessionAuditLog(
  sessionId: string,
): Effect.Effect<SessionAuditSummary, never, DrizzleDbService> {
  return Effect.gen(function* () {
    const dbService = yield* DrizzleDbService;
    const rows = yield* Effect.promise(() =>
      dbService.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.sessionId, sessionId))
        .orderBy(asc(auditLog.tsMs))
        .all(),
    );

    let firstTsMs: number | null = null;
    let lastTsMs: number | null = null;
    let traceId: string | null = null;
    let llmCalls = 0;
    let llmLatencySum = 0;
    let llmLatencyMax = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let toolCalls = 0;
    let contextCompactions = 0;
    let compactStrategy: string | null = null;
    let eventsDropped = 0;
    let securityBlocks = 0;
    const toolCallMap = new Map<string, number>();

    for (const row of rows) {
      if (firstTsMs === null && row.tsMs !== null) firstTsMs = row.tsMs;
      if (row.tsMs !== null) lastTsMs = row.tsMs;
      if (!traceId && row.traceId) traceId = row.traceId;

      let details: Record<string, unknown> = {};
      try {
        details = row.details ? (JSON.parse(row.details) as Record<string, unknown>) : {};
      } catch {
        // details JSON 解析失败时跳过指标提取（不影响计数）
      }

      switch (row.eventTag) {
        case 'llm.call': {
          llmCalls++;
          const latency = num(details.latencyMs);
          if (latency !== null) {
            llmLatencySum += latency;
            llmLatencyMax = Math.max(llmLatencyMax, latency);
          }
          totalInputTokens += num(details.inputTokens) ?? 0;
          totalOutputTokens += num(details.outputTokens) ?? 0;
          break;
        }
        case 'tool.execute': {
          toolCalls++;
          const name = typeof details.toolName === 'string' ? details.toolName : 'unknown';
          toolCallMap.set(name, (toolCallMap.get(name) ?? 0) + 1);
          break;
        }
        case 'context.compact': {
          contextCompactions++;
          if (!compactStrategy && typeof details.compactStrategy === 'string') {
            compactStrategy = details.compactStrategy;
          }
          break;
        }
        case 'eventbus.dropped': {
          eventsDropped += num(details.dropCount) ?? 1;
          break;
        }
        case 'security.block': {
          securityBlocks++;
          break;
        }
      }
    }

    const toolCallsByName = Array.from(toolCallMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    return {
      sessionId,
      traceId,
      firstTsMs,
      lastTsMs,
      llmCalls,
      llmAvgLatencyMs: llmCalls > 0 ? Math.round(llmLatencySum / llmCalls) : 0,
      llmMaxLatencyMs: llmLatencyMax,
      totalInputTokens,
      totalOutputTokens,
      toolCalls,
      toolCallsByName,
      contextCompactions,
      compactStrategy,
      eventsDropped,
      securityBlocks,
    } satisfies SessionAuditSummary;
  });
}