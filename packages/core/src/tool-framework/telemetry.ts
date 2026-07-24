/**
 * Tool 包本地 Telemetry / AuditLog 服务接口。
 *
 * 由于 @codepilot/tool 不能依赖 @codepilot/core（core 依赖 tool，会形成循环），
 * 此文件定义最小化的可选服务 Tag。
 *
 * 运行时兼容：Context.Tag 标识符与 core 的 TelemetryService / AuditLogService
 * 保持一致（"TelemetryService" / "AuditLogService"），当 core 装配真实实现时，
 * Effect.serviceOption 可正确解析到同一服务实例。
 *
 * 未装配时 Effect.serviceOption 返回 None，所有 telemetry 调用为 no-op。
 */
import { Context, Effect } from 'effect';

// ============================================================================
// TelemetryService — 工具包最小化遥测接口
// ============================================================================

export interface ToolCallMetric {
  readonly name: string;
  readonly durationMs?: number;
  readonly error?: boolean;
}

export class TelemetryService extends Context.Tag('TelemetryService')<
  TelemetryService,
  {
    readonly recordToolCall: (input: ToolCallMetric) => Effect.Effect<void>;
    readonly recordSecurityBlock: (blockType: string) => Effect.Effect<void>;
    readonly recordLlmCall: (input: {
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly latencyMs?: number;
    }) => Effect.Effect<void>;
  }
>() {}

// ============================================================================
// AuditLogService — 工具包最小化审计日志接口
// ============================================================================

export interface AuditLogEvent {
  readonly type: string;
  readonly level: 'info' | 'warn' | 'error';
  readonly details: Record<string, unknown>;
  readonly result?: string;
  readonly error?: string;
}

export class AuditLogService extends Context.Tag('AuditLogService')<
  AuditLogService,
  {
    readonly log: (event: AuditLogEvent) => Effect.Effect<void>;
  }
>() {}
