// scheduler 模块类型定义
// 对应 Python: codepilot/scheduler/manager.py (ScheduledTask dataclass + SchedulerManager 数据契约)
// 全盘 Effect-TS（ADR-024）：错误用 Schema.TaggedErrorClass，数据用 readonly interface
// 全盘 Drizzle（ADR-027）：scheduled_task 表持久化
//
// 设计要点（与 Python 差异）:
// - Python APScheduler AsyncIOScheduler → node-cron + 自建 scheduled_task 表（🔴 无等价物）
// - Python lease_seconds=300 租约 → lease_until 字段 + 乐观锁（UPDATE WHERE lease_until IS NULL OR < now）
// - Python max_instances=1 防重复 → lease 检查（lease 活跃时跳过执行）
// - Python coalesce=True 合并积压 → recoverMissedExecutions:false + lease 跳过
// - Python _GLOBAL_MAX_CONCURRENCY=5 → 保留为常量（lease 已保证单任务不重复，全局并发由调用方控制）
import { Effect, Schema } from "effect"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

/** Scheduler 操作错误。 */
export class SchedulerError extends Schema.TaggedError<SchedulerError>()("SchedulerError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ---------------------------------------------------------------------------
// 默认常量（对应 Python manager.py 硬编码值）
// ---------------------------------------------------------------------------

/** 任务认领租约秒数（对应 Python ScheduledTask.lease_seconds=300）。 */
export const DEFAULT_LEASE_SECONDS = 300 as const

/** 全局最大并发数（对应 Python _GLOBAL_MAX_CONCURRENCY=5）。 */
export const DEFAULT_GLOBAL_MAX_CONCURRENCY = 5 as const

/** scheduler 模块 schema 版本。 */
export const SCHEDULER_SCHEMA_VERSION = 1 as const

/**
 * SQLite busy_timeout 毫秒数（与 memory 模块一致，替代外部锁）。
 *
 * 通过 re-export 复用 memory 模块定义，避免在 src/index.ts 顶层
 * `export * from "./scheduler"` 与 `export * from "./memory"` 重复导出
 * 同名符号导致 TS2308 冲突（audit-v2 #12 / T9.1 修复）。
 */
export { SQLITE_BUSY_TIMEOUT_MS } from "../memory/types"

// ---------------------------------------------------------------------------
// 触发器类型（对应 Python CronTrigger / IntervalTrigger）
// ---------------------------------------------------------------------------

export const TRIGGER_TYPES = ["cron", "interval"] as const
export type TriggerType = (typeof TRIGGER_TYPES)[number]

// ---------------------------------------------------------------------------
// 任务定义（schedule 方法的输入，对应 Python create_task 的参数）
// ---------------------------------------------------------------------------

/**
 * 定时任务定义（schedule 方法的输入）。
 * 对应 Python: SchedulerManager.create_task(name, cron_expr, task_prompt)
 *
 * 字段说明:
 * - cron: cron 表达式（triggerType="cron"）或 interval 秒数字符串（triggerType="interval"，如 "300"）
 * - expression: 原始表达式描述（可选，用于 interval 时记录原始秒数）
 */
export interface ScheduleTaskDef {
  /** 任务名称（对应 Python name） */
  readonly name: string
  /** cron 表达式或 interval 秒数（对应 Python cron_expr） */
  readonly cron: string
  /** 任务执行时发送给 Agent 的 prompt（对应 Python task_prompt） */
  readonly taskPrompt: string
  /** 租约秒数，默认 300（对应 Python lease_seconds） */
  readonly leaseSeconds?: number
  /** 触发器类型，默认 "cron"（对应 Python CronTrigger / IntervalTrigger） */
  readonly triggerType?: TriggerType
  /** 原始表达式描述（interval 时为秒数标记，cron 时可省略） */
  readonly expression?: string
  /** 创建时是否启用，默认 true（对应 Python enabled） */
  readonly enabled?: boolean
}

// ---------------------------------------------------------------------------
// 定时任务信息（对应 Python ScheduledTask dataclass）
// ---------------------------------------------------------------------------

/**
 * 定时任务信息（对应 Python ScheduledTask dataclass）。
 *
 * 与 Python 差异:
 * - 新增 triggerType / nextRun / leaseUntil 字段（支持持久化租约机制）
 * - cron_expr → cron（与 Drizzle 列名一致）
 * - task_prompt → taskPrompt（camelCase）
 * - created_at / last_run → createdAt / lastRun（camelCase）
 */
export interface ScheduledTask {
  /** 任务 id（8 字符 UUID 前缀，对应 Python str(uuid.uuid4())[:8]） */
  readonly id: string
  /** 任务名称 */
  readonly name: string
  /** node-cron 表达式（interval 时为转换后的 cron） */
  readonly cron: string
  /** 原始表达式（interval 时为 "300s"，cron 时为 null） */
  readonly expression: string | null
  /** 任务执行 prompt */
  readonly taskPrompt: string
  /** 触发器类型 */
  readonly triggerType: TriggerType
  /** 创建时间 ISO8601 */
  readonly createdAt: string
  /** 最后执行完成时间 ISO8601（对应 Python last_run） */
  readonly lastRun: string | null
  /** 下次预期执行时间 ISO8601（interval 任务可计算，cron 任务为 null） */
  readonly nextRun: string | null
  /** 执行次数（对应 Python run_count） */
  readonly runCount: number
  /** 是否启用（对应 Python enabled） */
  readonly enabled: boolean
  /** 租约秒数（对应 Python lease_seconds） */
  readonly leaseSeconds: number
  /** 租约到期时间 ISO8601（null 表示未执行，非 null 且 > now 表示正在执行） */
  readonly leaseUntil: string | null
}

// ---------------------------------------------------------------------------
// 任务执行器（对应 Python task_runner: Callable[[str], Coroutine[Any, Any, str]]）
// ---------------------------------------------------------------------------

/**
 * 任务执行器接口（对应 Python task_runner 回调）。
 * 接收 task prompt，返回执行结果文本。
 * 通过 TaskRunnerTag (Context.Tag) 注入，允许调用方提供实际 Agent 执行器或 mock。
 */
export interface TaskRunner {
  readonly run: (prompt: string) => Effect.Effect<string, SchedulerError>
}
