// scheduler 模块 Schema 定义 (T3.5 #86)
// 对应 scheduler/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 scheduled_task 表持久化 + IPC 传输使用
import { Schema } from "effect"

/** 触发器类型 (对应 scheduler/types.ts TriggerType)。 */
export const TriggerType = Schema.Literal("cron", "interval")
export type TriggerType = Schema.Schema.Type<typeof TriggerType>

/** 定时任务定义 (对应 scheduler/types.ts ScheduleTaskDef)。 */
export class ScheduleTaskDef extends Schema.Class<ScheduleTaskDef>("ScheduleTaskDef")({
  name: Schema.String,
  cron: Schema.String,
  task_prompt: Schema.String,
  lease_seconds: Schema.optional(Schema.Int.pipe(Schema.positive())),
  trigger_type: Schema.optional(TriggerType),
  expression: Schema.optional(Schema.String),
  enabled: Schema.optional(Schema.Boolean),
}) {}

/** 定时任务信息 (对应 scheduler/types.ts ScheduledTask)。 */
export class ScheduledTask extends Schema.Class<ScheduledTask>("ScheduledTask")({
  id: Schema.String,
  name: Schema.String,
  cron: Schema.String,
  expression: Schema.optional(Schema.String),
  task_prompt: Schema.String,
  trigger_type: TriggerType,
  created_at: Schema.String,
  last_run: Schema.optional(Schema.String),
  next_run: Schema.optional(Schema.String),
  run_count: Schema.Int.pipe(Schema.nonNegative()),
  enabled: Schema.Boolean,
  lease_seconds: Schema.Int.pipe(Schema.positive()),
  lease_until: Schema.optional(Schema.String),
}) {}
