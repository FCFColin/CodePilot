// audit-log-service.ts — AuditLogService (Task 1.9)
//
// 审计日志 Service: 将安全拦截 / 工具执行 / LLM 调用等关键事件
// 持久化到 audit_log 表 (db/schema.ts), 供事后追溯。
//
// 设计要点:
// - Context.Tag Service + Layer.effect (AGENTS.md 规约)
// - AuditLogServiceLive 捕获 DrizzleDbService, log 方法不再暴露 DrizzleDbService 到 R
//   (与 SecurityServiceLive 捕获子 Service 的模式一致)
// - request_id / trace_id 通过 getRequestId() / getTraceId() FiberRef 自动填充
//   (trace-context.ts, 子 fiber 自动继承)
// - 调用方通过 Effect.serviceOption(AuditLogService) 消费, 未装配时 no-op
//
// : Layer.effect + Effect.tryPromise + Schema.TaggedError

import { Context, Effect, Layer } from 'effect';
import { auditLog, DrizzleDbService } from '@codepilot/db';
import { getRequestId, getTraceId } from './trace-context';

// ============================================================================
// AuditLogEvent — 审计日志事件 (调用方构造)
// ============================================================================

/** 审计日志级别 (对应 audit_log.level 列)。 */
export type AuditLogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * 审计日志事件接口 (Task 1.9)。
 *
 * 调用方填充 type + 可选字段; request_id / trace_id 由 AuditLogServiceLive
 * 内部通过 FiberRef 自动填充 (无需调用方传入)。
 */
export interface AuditLogEvent {
  /** 事件类型 (对应 audit_log.event_type, 如 "security.block" / "tool.execute" / "llm.call")。 */
  readonly type: string;
  /** 日志级别 (默认 "info")。 */
  readonly level?: AuditLogLevel;
  /** 结构化详情 (JSON 序列化到 audit_log.details_json)。 */
  readonly details?: Readonly<Record<string, unknown>>;
  /** 操作结果 (如 "success" / "denied" / "error")。 */
  readonly result?: string;
  /** 错误信息 (失败时填充)。 */
  readonly error?: string;
  /** 会话 ID (可选, 调用方传入)。 */
  readonly sessionId?: string;
  /** 工作区根路径 (可选)。 */
  readonly workspaceRoot?: string;
}

// ============================================================================
// AuditLogService — Context.Tag Service
// ============================================================================

/**
 * AuditLogService — 审计日志写入 Service (Task 1.9)。
 *
 * 将关键事件 (安全拦截 / 工具执行 / LLM 调用) 持久化到 audit_log 表。
 * 通过 Effect.serviceOption 消费, 未装配时 no-op (不阻断主流程)。
 */
export class AuditLogService extends Context.Tag('AuditLogService')<
  AuditLogService,
  {
    /**
     * 写入审计日志事件。
     *
     * 内部自动填充 request_id / trace_id (从 FiberRef) + timestamp。
     * 写入失败不抛错 (catchAllCause 降级为 logWarning)。
     */
    readonly log: (event: AuditLogEvent) => Effect.Effect<void, never, never>;
  }
>() {}

// ============================================================================
// AuditLogServiceLive — 生产实现 (Layer.effect)
// ============================================================================

/**
 * AuditLogServiceLive — 写入 audit_log 表的实现。
 *
 * 依赖: DrizzleDbService (通过 Layer.provide 注入)。
 *
 * 装配示例:
 * ```ts
 * Layer.provide(AuditLogServiceLive, drizzleDbLayer)
 * ```
 *
 * log 方法内部:
 * 1. 从 FiberRef 读取 requestId / traceId (子 fiber 自动继承)
 * 2. 构造 audit_log 行并 INSERT
 * 3. 写入失败 catchAllCause 降级 (不阻断业务)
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

          const row = {
            type: event.type,
            level: event.level ?? ('info' as const),
            details: JSON.stringify({
              ...(event.details ?? {}),
              sessionId: event.sessionId ?? null,
              workspaceRoot: event.workspaceRoot ?? null,
              requestId: requestId || null,
              traceId: traceId || null,
            }),
          };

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
