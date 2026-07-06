// node-cron 封装
// 对应 Python: APScheduler CronTrigger.from_crontab + IntervalTrigger
// 全盘 Effect-TS（ADR-024）：封装为纯函数接口
//
// API 来源: node-cron@4.6.0 type definitions (@types/node-cron/index.d.ts)
// - schedule(expression, func, options) → ScheduledTask
// - validate(expression) → boolean
// - ScheduledTask: start() / stop() / now(date?) — extends EventEmitter
// - ScheduleOptions.recoverMissedExecutions 默认 false（跳过积压，对应 Python coalesce=True）
import * as cron from "node-cron"
import type { ScheduledTask as NodeCronTask } from "node-cron"

/**
 * 验证 cron 表达式是否有效。
 * 对应 node-cron validate(): boolean
 * Source: @types/node-cron index.d.ts `validate(cronExpression: string): boolean`
 */
export function validateCronExpression(expression: string): boolean {
  return cron.validate(expression)
}

/**
 * 创建定时任务（封装 node-cron.schedule）。
 *
 * recoverMissedExecutions 固定为 false（对应 Python coalesce=True）：
 * 积压的 tick 被跳过而非补执行，与 lease 机制配合保证 max_instances=1。
 *
 * Source: @types/node-cron index.d.ts `schedule(cronExpression, func, options?) => ScheduledTask`
 */
export function scheduleCronTask(
  expression: string,
  fn: (now: Date | "manual" | "init") => void,
  options?: {
    readonly scheduled?: boolean
    readonly timezone?: string
    readonly name?: string
  },
): NodeCronTask {
  return cron.schedule(expression, fn, {
    scheduled: options?.scheduled ?? true,
    timezone: options?.timezone,
    // recoverMissedExecutions 默认 false → 跳过积压执行（对应 Python coalesce=True）
    recoverMissedExecutions: false,
    name: options?.name,
  })
}

/**
 * 将 interval 秒数转换为 cron 表达式。
 *
 * node-cron 仅支持 5 字段 cron（分 时 日 月 周），不支持秒级。
 * - 60s → 每分钟（"X X X X X"）
 * - 300s → 每 5 分钟（step 值 5）
 * - 3600s → 每小时（"0 X X X X"）
 * - <60s 退化为每分钟（node-cron 最小粒度）
 *
 * 对应 Python: IntervalTrigger(seconds=N)（APScheduler 支持秒级，node-cron 不支持）
 */
export function intervalToCron(seconds: number): string {
  if (seconds <= 0) {
    throw new Error(`interval seconds must be positive, got: ${seconds}`)
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes <= 0) {
    // < 60 秒：node-cron 最小粒度为分钟，退化为每分钟
    return "* * * * *"
  }
  if (minutes === 1) {
    return "* * * * *"
  }
  if (minutes < 60) {
    return `*/${minutes} * * * *`
  }
  const hours = Math.floor(minutes / 60)
  if (hours === 1) {
    return "0 * * * *"
  }
  if (hours < 24) {
    return `0 */${hours} * * *`
  }
  // >= 1 天：退化为每天
  return "0 0 * * *"
}

/**
 * 获取所有已注册的 node-cron 任务。
 * Source: @types/node-cron index.d.ts `getTasks(): Map<string, ScheduledTask>`
 */
export function getCronTasks(): Map<string, NodeCronTask> {
  return cron.getTasks()
}

/** node-cron ScheduledTask 类型重导出（供 layer.ts 使用）。 */
export type { NodeCronTask }
