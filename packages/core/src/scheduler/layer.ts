// SchedulerLive Layer 实现
// 对应 Python: codepilot/scheduler/manager.py (SchedulerManager)
// 全盘 Effect-TS（ADR-024）：Layer.effect + Ref 状态 + 闭包
// 全盘 Drizzle（ADR-027）：scheduled_task 表持久化
//
// 调度引擎（替代 Python APScheduler AsyncIOScheduler）:
// - node-cron 作为 cron 表达式解析与触发器
// - 自建 scheduled_task 表持久化任务元数据 + 租约状态
//
// 租约机制（替代 Python APScheduler max_instances=1 + coalesce=True）:
// - lease_until 字段记录租约到期时间
// - 触发时用乐观锁 UPDATE 抢占租约（WHERE lease_until IS NULL OR lease_until < now）
// - 抢占成功 → 执行任务；失败（rows=0）→ 跳过（lease 活跃 = 正在执行）
// - 执行完成（成功/失败）→ 清除 lease + 更新 last_run + run_count
// - recoverMissedExecutions:false → node-cron 跳过积压 tick（coalesce 语义）
import { Effect, Layer, Ref } from "effect"
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { createClient, type Client } from "@libsql/client"
import { randomUUID } from "node:crypto"
import { SchedulerService, TaskRunnerTag } from "./service"
import {
  DEFAULT_LEASE_SECONDS,
  SCHEDULER_SCHEMA_VERSION,
  SQLITE_BUSY_TIMEOUT_MS,
  SchedulerError,
  TRIGGER_TYPES,
  type ScheduleTaskDef,
  type ScheduledTask as TScheduledTask,
  type TaskRunner,
  type TriggerType,
} from "./types"
import {
  validateCronExpression,
  scheduleCronTask,
  intervalToCron,
  type NodeCronTask,
} from "./cron"

// ============================================================================
// Drizzle Schema（ADR-027：scheduler 模块自有表，不修改共享 db/schema.ts）
// ============================================================================

/**
 * 定时任务表（对应 Python 内存 _tasks dict + ScheduledTask dataclass）。
 *
 * 与 Python 的差异:
 * - Python 内存存储 → Drizzle 持久化（重启后任务不丢失）
 * - 新增 trigger_type / next_run / lease_until 字段（支持租约机制）
 * - cron 列存储 node-cron 表达式（interval 时为转换后的 cron）
 * - expression 列存储原始表达式（interval 时为 "300s"，cron 时为 null）
 *
 * Source: Drizzle ORM sqlite-core sqliteTable/text/integer
 * (https://orm.drizzle.team/docs/column-types/sqlite)
 */
export const scheduledTasks = sqliteTable("scheduled_task", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  cron: text("cron").notNull(),
  expression: text("expression"),
  task_prompt: text("task_prompt").notNull(),
  trigger_type: text("trigger_type").notNull(),
  created_at: text("created_at").notNull(),
  last_run: text("last_run"),
  next_run: text("next_run"),
  run_count: integer("run_count").notNull().default(0),
  enabled: integer("enabled").notNull().default(1),
  lease_seconds: integer("lease_seconds").notNull().default(DEFAULT_LEASE_SECONDS),
  lease_until: text("lease_until"),
})

// ============================================================================
// 数据库初始化（WAL + busy_timeout，与 memory 模块一致）
// ============================================================================

/** 创建 scheduler 模块专用 libsql client。 */
function createSchedulerClient(url = "file::memory:"): Client {
  return createClient({ url })
}

/**
 * 初始化表结构与 PRAGMA（幂等）。
 * 导出供测试复用。
 */
export async function initSchedulerSchema(client: Client): Promise<void> {
  await client.execute(`PRAGMA journal_mode=WAL;`)
  await client.execute(`PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};`)
  await client.execute(`PRAGMA synchronous=NORMAL;`)
  await client.execute(
    `CREATE TABLE IF NOT EXISTS scheduled_task (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cron TEXT NOT NULL,
      expression TEXT,
      task_prompt TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_run TEXT,
      next_run TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      lease_seconds INTEGER NOT NULL DEFAULT ${DEFAULT_LEASE_SECONDS},
      lease_until TEXT
    );`,
  )
  await client.execute(
    `CREATE INDEX IF NOT EXISTS idx_scheduled_task_enabled ON scheduled_task(enabled);`,
  )
}

// ============================================================================
// 行映射与辅助
// ============================================================================

type TaskRow = {
  id: string
  name: string
  cron: string
  expression: string | null
  task_prompt: string
  trigger_type: string
  created_at: string
  last_run: string | null
  next_run: string | null
  run_count: number
  enabled: number
  lease_seconds: number
  lease_until: string | null
}

/** 将 DB 行映射为 ScheduledTask。 */
function rowToTask(row: TaskRow): TScheduledTask {
  return {
    id: row.id,
    name: row.name,
    cron: row.cron,
    expression: row.expression,
    taskPrompt: row.task_prompt,
    triggerType: row.trigger_type as TriggerType,
    createdAt: row.created_at,
    lastRun: row.last_run,
    nextRun: row.next_run,
    runCount: row.run_count,
    enabled: row.enabled === 1,
    leaseSeconds: row.lease_seconds,
    leaseUntil: row.lease_until,
  }
}

// ============================================================================
// 租约机制（核心：替代 Python APScheduler max_instances=1 + coalesce=True）
// ============================================================================

/**
 * 抢占租约（乐观锁）。
 *
 * SQL: `UPDATE scheduled_task SET lease_until = ? WHERE id = ? AND enabled = 1
 *       AND (lease_until IS NULL OR lease_until < now)`
 *
 * - rowsAffected > 0 → 抢占成功（无活跃租约）
 * - rowsAffected = 0 → 抢占失败（lease 活跃 = 正在执行，或已禁用）
 *
 * 对应 Python APScheduler max_instances=1：保证同一任务同一时刻仅一个实例执行。
 * 对应 Python coalesce=True：lease 活跃期间的积压 tick 全部跳过（抢占失败）。
 */
export function acquireLease(
  client: Client,
  taskId: string,
  leaseSeconds: number,
): Effect.Effect<boolean, SchedulerError> {
  return Effect.gen(function* () {
    const now = new Date()
    const nowIso = now.toISOString()
    const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000).toISOString()
    const result = yield* Effect.tryPromise({
      try: async () =>
        client.execute({
          sql: `UPDATE scheduled_task SET lease_until = ?
                WHERE id = ? AND enabled = 1
                AND (lease_until IS NULL OR lease_until < ?)`,
          args: [leaseUntil, taskId, nowIso],
        }),
      catch: (e) =>
        new SchedulerError({ message: `acquireLease 失败: ${taskId}`, cause: e }),
    })
    return (result.rowsAffected ?? 0) > 0
  })
}

/**
 * 释放租约 + 更新执行计数。
 *
 * 清除 lease_until（置 NULL）+ 更新 last_run + run_count + 1。
 * 对应 Python _execute_task 中 `task.last_run = datetime.now(); task.run_count += 1`。
 */
export function releaseLease(
  client: Client,
  taskId: string,
): Effect.Effect<void, SchedulerError> {
  return Effect.gen(function* () {
    const nowIso = new Date().toISOString()
    yield* Effect.tryPromise({
      try: async () =>
        client.execute({
          sql: `UPDATE scheduled_task
                SET lease_until = NULL, last_run = ?, run_count = run_count + 1
                WHERE id = ?`,
          args: [nowIso, taskId],
        }),
      catch: (e) =>
        new SchedulerError({ message: `releaseLease 失败: ${taskId}`, cause: e }),
    })
  })
}

/**
 * 执行单个任务（含租约抢占 + 执行 + 释放）。
 *
 * 流程:
 * 1. 读取任务（若不存在或禁用则跳过）
 * 2. 抢占租约（max_instances=1 + coalesce=True）
 * 3. 执行任务（捕获错误不抛出，与 Python logger.exception 一致）
 * 4. 释放租约 + 更新 last_run + run_count（无论成功失败）
 *
 * 导出供测试直接调用（不依赖 node-cron 触发）。
 */
export function executeTaskWithLease(
  client: Client,
  taskRunner: TaskRunner,
  taskId: string,
): Effect.Effect<void, SchedulerError> {
  return Effect.gen(function* () {
    // 1. 读取任务
    const result = yield* Effect.tryPromise({
      try: async () =>
        client.execute({
          sql: `SELECT * FROM scheduled_task WHERE id = ?`,
          args: [taskId],
        }),
      catch: (e) => new SchedulerError({ message: `查询任务失败: ${taskId}`, cause: e }),
    })
    if (result.rows.length === 0) return
    const row = result.rows[0] as unknown as TaskRow
    if (row.enabled !== 1) return

    // 2. 抢占租约（max_instances=1 + coalesce）
    const acquired = yield* acquireLease(client, taskId, row.lease_seconds)
    if (!acquired) return // lease 活跃 → 跳过

    // 3. 执行任务（Either 捕获错误，不向上传播 → 对应 Python try/except）
    yield* taskRunner.run(row.task_prompt).pipe(Effect.either)

    // 4. 释放租约 + 更新计数（finally 语义）
    yield* releaseLease(client, taskId)
  })
}

// ============================================================================
// SchedulerLive Layer
// ============================================================================

export interface SchedulerLiveOptions {
  /** libsql 数据库 URL；默认内存库（测试用） */
  readonly dbUrl?: string
  /** 时区（对应 Python AsyncIOScheduler timezone，传递给 node-cron） */
  readonly timezone?: string
}

/**
 * SchedulerLive — 生产 Layer。
 *
 * 状态:
 * - runningRef: 调度器是否运行
 * - jobsRef: Map<taskId, NodeCronTask> 活跃 node-cron 句柄
 *
 * 依赖: TaskRunnerTag（必须由调用方提供）
 */
export const SchedulerLive = (
  options: SchedulerLiveOptions = {},
): Layer.Layer<SchedulerService, SchedulerError, TaskRunnerTag> =>
  Layer.effect(
    SchedulerService,
    Effect.gen(function* () {
      const taskRunner = yield* TaskRunnerTag
      const dbUrl = options.dbUrl ?? "file::memory:"
      const timezone = options.timezone

      const client = createSchedulerClient(dbUrl)
      yield* Effect.tryPromise({
        try: () => initSchedulerSchema(client),
        catch: (e) =>
          new SchedulerError({ message: "Scheduler 数据库初始化失败", cause: e }),
      })

      const runningRef = yield* Ref.make(false)
      const jobsRef = yield* Ref.make<Map<string, NodeCronTask>>(new Map())

      // 创建 cron 回调（node-cron 触发时调用）
      // 异步执行 executeTaskWithLease，不阻塞 node-cron 事件循环
      const makeOnTick = (taskId: string) => () => {
        Effect.runPromise(executeTaskWithLease(client, taskRunner, taskId)).catch(
          () => {
            // 静默失败（与 Python logger.exception 一致，不抛出）
          },
        )
      }

      // 注册 node-cron 句柄到 Ref（纯更新，创建新 Map）
      const registerJob = (id: string, cronExpr: string, name: string) =>
        Effect.gen(function* () {
          const handle = scheduleCronTask(cronExpr, makeOnTick(id), {
            timezone,
            name,
          })
          yield* Ref.update(jobsRef, (m) => {
            const next = new Map(m)
            next.set(id, handle)
            return next
          })
        })

      // 注销 node-cron 句柄
      const unregisterJob = (id: string) =>
        Effect.gen(function* () {
          const jobs = yield* Ref.get(jobsRef)
          const handle = jobs.get(id)
          if (handle) handle.stop()
          yield* Ref.update(jobsRef, (m) => {
            const next = new Map(m)
            next.delete(id)
            return next
          })
        })

      return SchedulerService.of({
        // -------------------------------------------------------------------
        // schedule: 创建定时任务
        // 对应 Python: SchedulerManager.create_task
        // -------------------------------------------------------------------
        schedule: (task) =>
          Effect.gen(function* () {
            const id = randomUUID().slice(0, 8)
            const triggerType: TriggerType = task.triggerType ?? "cron"
            const leaseSeconds = task.leaseSeconds ?? DEFAULT_LEASE_SECONDS
            const enabledBool = task.enabled ?? true

            // 解析表达式 → cron 表达式
            let cronExpr = task.cron
            let expression: string | null = null
            let intervalSeconds = 0
            if (triggerType === "interval") {
              intervalSeconds = parseInt(task.cron, 10)
              if (isNaN(intervalSeconds) || intervalSeconds <= 0) {
                return yield* Effect.fail(
                  new SchedulerError({
                    message: `interval 秒数无效: ${task.cron}`,
                  }),
                )
              }
              expression = `${intervalSeconds}s`
              cronExpr = intervalToCron(intervalSeconds)
            }
            if (!validateCronExpression(cronExpr)) {
              return yield* Effect.fail(
                new SchedulerError({ message: `cron 表达式无效: ${cronExpr}` }),
              )
            }

            const nowIso = new Date().toISOString()
            const nextRun =
              triggerType === "interval" && intervalSeconds > 0
                ? new Date(Date.now() + intervalSeconds * 1000).toISOString()
                : null

            // 持久化到 scheduled_task 表
            yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `INSERT INTO scheduled_task
                        (id, name, cron, expression, task_prompt, trigger_type,
                         created_at, next_run, enabled, lease_seconds)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  args: [
                    id,
                    task.name,
                    cronExpr,
                    expression,
                    task.taskPrompt,
                    triggerType,
                    nowIso,
                    nextRun,
                    enabledBool ? 1 : 0,
                    leaseSeconds,
                  ],
                }),
              catch: (e) =>
                new SchedulerError({
                  message: `创建任务失败: ${task.name}`,
                  cause: e,
                }),
            })

            // 若调度器运行中且任务启用 → 注册 node-cron
            const isRunning = yield* Ref.get(runningRef)
            if (isRunning && enabledBool) {
              yield* registerJob(id, cronExpr, task.name)
            }

            return id
          }),

        // -------------------------------------------------------------------
        // cancel: 删除任务
        // 对应 Python: SchedulerManager.delete_task
        // -------------------------------------------------------------------
        cancel: (id) =>
          Effect.gen(function* () {
            yield* unregisterJob(id)
            yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `DELETE FROM scheduled_task WHERE id = ?`,
                  args: [id],
                }),
              catch: (e) =>
                new SchedulerError({ message: `删除任务失败: ${id}`, cause: e }),
            })
          }),

        // -------------------------------------------------------------------
        // list: 列出所有任务
        // 对应 Python: SchedulerManager.list_tasks
        // -------------------------------------------------------------------
        list: () =>
          Effect.gen(function* () {
            const result = yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `SELECT * FROM scheduled_task ORDER BY created_at ASC`,
                  args: [],
                }),
              catch: (e) => new SchedulerError({ message: "列出任务失败", cause: e }),
            })
            return result.rows.map((row) =>
              rowToTask(row as unknown as TaskRow),
            )
          }),

        // -------------------------------------------------------------------
        // getTask: 获取单个任务
        // 对应 Python: SchedulerManager.get_task
        // -------------------------------------------------------------------
        getTask: (id) =>
          Effect.gen(function* () {
            const result = yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `SELECT * FROM scheduled_task WHERE id = ?`,
                  args: [id],
                }),
              catch: (e) =>
                new SchedulerError({ message: `查询任务失败: ${id}`, cause: e }),
            })
            if (result.rows.length === 0) return null
            return rowToTask(result.rows[0] as unknown as TaskRow)
          }),

        // -------------------------------------------------------------------
        // enable: 启用任务
        // 对应 Python: SchedulerManager.enable_task
        // -------------------------------------------------------------------
        enable: (id) =>
          Effect.gen(function* () {
            yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `UPDATE scheduled_task SET enabled = 1 WHERE id = ?`,
                  args: [id],
                }),
              catch: (e) =>
                new SchedulerError({ message: `启用任务失败: ${id}`, cause: e }),
            })
            // 若调度器运行中，注册 node-cron 句柄
            const isRunning = yield* Ref.get(runningRef)
            if (isRunning) {
              const jobs = yield* Ref.get(jobsRef)
              if (!jobs.has(id)) {
                const taskResult = yield* Effect.tryPromise({
                  try: async () =>
                    client.execute({
                      sql: `SELECT * FROM scheduled_task WHERE id = ? AND enabled = 1`,
                      args: [id],
                    }),
                  catch: (e) =>
                    new SchedulerError({
                      message: `查询任务失败: ${id}`,
                      cause: e,
                    }),
                })
                if (taskResult.rows.length > 0) {
                  const row = taskResult.rows[0] as unknown as TaskRow
                  yield* registerJob(id, row.cron, row.name)
                }
              }
            }
          }),

        // -------------------------------------------------------------------
        // disable: 禁用任务
        // 对应 Python: SchedulerManager.disable_task
        // -------------------------------------------------------------------
        disable: (id) =>
          Effect.gen(function* () {
            yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `UPDATE scheduled_task SET enabled = 0 WHERE id = ?`,
                  args: [id],
                }),
              catch: (e) =>
                new SchedulerError({ message: `禁用任务失败: ${id}`, cause: e }),
            })
            yield* unregisterJob(id)
          }),

        // -------------------------------------------------------------------
        // start: 启动调度器
        // 对应 Python: SchedulerManager.start
        // -------------------------------------------------------------------
        start: () =>
          Effect.gen(function* () {
            const isRunning = yield* Ref.get(runningRef)
            if (isRunning) return
            // 加载所有启用的任务并注册 node-cron
            const result = yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `SELECT * FROM scheduled_task WHERE enabled = 1`,
                  args: [],
                }),
              catch: (e) =>
                new SchedulerError({
                  message: "启动调度器失败: 查询任务出错",
                  cause: e,
                }),
            })
            for (const row of result.rows) {
              const r = row as unknown as TaskRow
              yield* registerJob(r.id, r.cron, r.name)
            }
            yield* Ref.set(runningRef, true)
          }),

        // -------------------------------------------------------------------
        // stop: 停止调度器
        // 对应 Python: SchedulerManager.stop
        // -------------------------------------------------------------------
        stop: () =>
          Effect.gen(function* () {
            const jobs = yield* Ref.get(jobsRef)
            for (const [, handle] of jobs) {
              handle.stop()
            }
            yield* Ref.set(jobsRef, new Map())
            yield* Ref.set(runningRef, false)
          }),
      })
    }),
  )

// ============================================================================
// 测试用 Layer
// ============================================================================

/** 测试用 SchedulerLive（内存库，每次新建独立实例）。 */
export const SchedulerTestLive = (
  options: Omit<SchedulerLiveOptions, "dbUrl"> = {},
): Layer.Layer<SchedulerService, SchedulerError, TaskRunnerTag> =>
  SchedulerLive({ ...options, dbUrl: "file::memory:" })

/**
 * Mock 任务执行器（记录调用，供测试用）。
 * 返回 `executed: <prompt 前 50 字符>`。
 */
export const MockTaskRunnerLive = (
  recorder?: { calls: string[] },
): Layer.Layer<TaskRunnerTag> =>
  Layer.succeed(TaskRunnerTag, {
    run: (prompt: string) =>
      Effect.gen(function* () {
        if (recorder) recorder.calls.push(prompt)
        return `executed: ${prompt.slice(0, 50)}`
      }),
  })

/**
 * 完整 SchedulerLive 装配（含 MockTaskRunner）。
 * 测试 / 独立使用时直接 `Effect.provide(SchedulerLiveFull(options, recorder))`。
 */
export const SchedulerLiveFull = (
  options: SchedulerLiveOptions = {},
  recorder?: { calls: string[] },
): Layer.Layer<SchedulerService, SchedulerError> =>
  Layer.provideMerge(SchedulerLive(options), MockTaskRunnerLive(recorder))
