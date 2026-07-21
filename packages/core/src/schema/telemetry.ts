// telemetry 模块 Schema 定义 (T3.5 #86)
// 对应 telemetry/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 TelemetryService 事件 IPC 传输 + 持久化使用
import { Schema } from 'effect';

/** 遥测事件级别 (对应 telemetry/types.ts TelemetryLevel)。 */
export const TelemetryLevel = Schema.Literal('debug', 'info', 'warn', 'error');
export type TelemetryLevel = Schema.Schema.Type<typeof TelemetryLevel>;

/** 遥测事件 (对应 telemetry/types.ts TelemetryEvent)。 */
export class TelemetryEvent extends Schema.Class<TelemetryEvent>('TelemetryEvent')({
  name: Schema.String,
  level: TelemetryLevel,
  timestamp: Schema.Number,
  attributes: Schema.optional(Schema.Unknown),
  session_id: Schema.optional(Schema.String),
}) {}

/** 遥测指标 (对应 telemetry/types.ts TelemetryMetric)。 */
export class TelemetryMetric extends Schema.Class<TelemetryMetric>('TelemetryMetric')({
  name: Schema.String,
  value: Schema.Number,
  unit: Schema.optional(Schema.String),
  timestamp: Schema.Number,
  tags: Schema.optional(Schema.Array(Schema.String)),
}) {}
