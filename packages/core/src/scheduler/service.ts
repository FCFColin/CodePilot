// SchedulerService Effect Service
// 对应 Python: codepilot/scheduler/manager.py (SchedulerManager)
// 全盘 Effect-TS（ADR-024）：SchedulerManager → SchedulerService (Context.Tag)
//
// 设计要点:
// - Python APScheduler AsyncIOScheduler → node-cron + 自建 scheduled_task 表（🔴 无等价物）
// - Python lease_seconds=300 租约 → lease_until 字段 + 乐观锁
// - Python max_instances=1 防重复 → lease 检查（lease 活跃时跳过执行）
// - Python coalesce=True 合并积压 → recoverMissedExecutions:false + lease 跳过
// - Python _task_runner 回调 → TaskRunnerTag (Context.Tag) 注入执行器
// - Python 内存 _tasks dict → Drizzle scheduled_task 表持久化（重启后任务不丢失）
import { Context, Effect } from "effect"
import {
  SchedulerError,
  type ScheduledTask,
  type ScheduleTaskDef,
  type TaskRunner,
} from "./types"

/**
 * 任务执行器（Context.Tag，对应 Python task_runner 回调）。
 *
 * Python 的 `task_runner: Callable[[str], Coroutine[Any, Any, str]]` 通过构造函数注入；
 * TS 改为 Context.Tag 注入，允许 Layer 装配时提供实际 Agent 执行器或测试 mock。
 *
 * 调用方需提供 TaskRunnerTag 的 Live Layer（如 MockTaskRunnerLive / AgentTaskRunnerLive）。
 */
export class TaskRunnerTag extends Context.Tag("TaskRunnerTag")<
  TaskRunnerTag,
  TaskRunner
>() {}

/**
 * SchedulerService — 定时任务调度核心服务。
 *
 * 对应 Python SchedulerManager：
 * - 提供 cron 定时任务的 CRUD（schedule/cancel/list/getTask/enable/disable）
 * - 持久化由 Layer 实现（Drizzle scheduled_task 表，ADR-027）
 * - 租约机制（lease_until + 乐观锁）保证 max_instances=1 + coalesce=True
 * - node-cron 作为调度引擎（替代 Python APScheduler AsyncIOScheduler）
 *
 * 与 Python 的关键差异:
 * - Python 内存 _tasks dict → Drizzle 持久化（重启后任务不丢失）
 * - Python APScheduler max_instances=1 → lease 乐观锁
 * - Python APScheduler coalesce=True → recoverMissedExecutions:false + lease 跳过
 * - Python IntervalTrigger（秒级）→ intervalToCron 转换（node-cron 最小粒度为分钟）
 */
export class SchedulerService extends Context.Tag("SchedulerService")<
  SchedulerService,
  {
    /**
     * 创建定时任务，返回任务 id。
     * 对应 Python: SchedulerManager.create_task(name, cron_expr, task_prompt)
     *
     * 验证 cron 表达式后持久化到 scheduled_task 表并注册 node-cron。
     * triggerType="interval" 时将秒数转换为 cron 表达式。
     */
    readonly schedule: (
      task: ScheduleTaskDef,
    ) => Effect.Effect<string, SchedulerError>

    /**
     * 取消（删除）定时任务。
     * 对应 Python: SchedulerManager.delete_task(task_id)
     *
     * 停止 node-cron 句柄并删除 DB 记录。
     */
    readonly cancel: (id: string) => Effect.Effect<void, SchedulerError>

    /**
     * 列出所有定时任务。
     * 对应 Python: SchedulerManager.list_tasks()
     */
    readonly list: () => Effect.Effect<ReadonlyArray<ScheduledTask>, SchedulerError>

    /**
     * 获取单个任务。
     * 对应 Python: SchedulerManager.get_task(task_id)
     *
     * 未找到返回 null。
     */
    readonly getTask: (
      id: string,
    ) => Effect.Effect<ScheduledTask | null, SchedulerError>

    /**
     * 启用任务。
     * 对应 Python: SchedulerManager.enable_task(task_id)
     *
     * 若调度器运行中，同步注册 node-cron 句柄。
     */
    readonly enable: (id: string) => Effect.Effect<void, SchedulerError>

    /**
     * 禁用任务。
     * 对应 Python: SchedulerManager.disable_task(task_id)
     *
     * 停止 node-cron 句柄（任务不再触发）。
     */
    readonly disable: (id: string) => Effect.Effect<void, SchedulerError>

    /**
     * 启动调度器。
     * 对应 Python: SchedulerManager.start()
     *
     * 从 DB 加载所有 enabled=1 的任务并注册 node-cron 句柄。
     */
    readonly start: () => Effect.Effect<void, SchedulerError>

    /**
     * 停止调度器。
     * 对应 Python: SchedulerManager.stop()
     *
     * 停止所有 node-cron 句柄。
     */
    readonly stop: () => Effect.Effect<void, SchedulerError>
  }
>() {}
