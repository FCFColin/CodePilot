// SchedulerService Effect Service + SchedulerLive Layer 实现
// 对应 Python: codepilot/scheduler/manager.py (SchedulerManager)
// 全盘 Effect-TS（ADR-024）：Layer.scoped + acquireRelease + Ref 状态 + 闭包
// 全盘 Drizzle（ADR-027）：scheduled_task 表持久化
import { Context, Effect, Fiber, Layer, Ref } from "effect"
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { createClient, type Client } from "@libsql/client"
import { randomUUID } from "node:crypto"
import {
  DEFAULT_LEASE_SECONDS,
  SCHEDULER_SCHEMA_VERSION,
  SchedulerError,
  TRIGGER_TYPES,
  type ScheduleTaskDef,
  type ScheduledTask,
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
// Drizzle Schema
// ============================================================================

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

const SQLITE_BUSY_TIMEOUT_MS = 5000

// ============================================================================
// 数据库初始化
// ============================================================================

function createSchedulerClient(url = "file::memory:"): Client {
  return createClient({ url })
}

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

function rowToTask(row: TaskRow): ScheduledTask {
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
// 租约机制
// ============================================================================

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

export function executeTaskWithLease(
  client: Client,
  taskRunner: TaskRunner,
  taskId: string,
): Effect.Effect<void, SchedulerError> {
  return Effect.gen(function* () {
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

    const acquired = yield* acquireLease(client, taskId, row.lease_seconds)
    if (!acquired) return

    yield* taskRunner.run(row.task_prompt).pipe(Effect.either)

    yield* releaseLease(client, taskId)
  })
}

function defaultTickErrorHandler(taskId: string, error: unknown): void {
  const msg = error instanceof Error ? error.message : String(error)
  console.error(`[scheduler] tick 执行失败 task=${taskId}: ${msg}`)
}

export function createTickHandler(
  client: Client,
  taskRunner: TaskRunner,
  taskId: string,
  onError: (taskId: string, error: unknown) => void = defaultTickErrorHandler,
  tickFibers?: Set<Fiber.RuntimeFiber<void, unknown>>,
): () => void {
  return () => {
    const fiber = Effect.runFork(
      executeTaskWithLease(client, taskRunner, taskId).pipe(
        Effect.catchAll((error) =>
          Effect.sync(() => {
            onError(taskId, error)
          }),
        ),
      ),
    )
    if (tickFibers) {
      tickFibers.add(fiber)
      fiber.addObserver(() => {
        tickFibers.delete(fiber)
      })
    }
  }
}

// ============================================================================
// TaskRunnerTag
// ============================================================================

export class TaskRunnerTag extends Context.Tag("TaskRunnerTag")<
  TaskRunnerTag,
  TaskRunner
>() {}

// ============================================================================
// SchedulerService
// ============================================================================

export class SchedulerService extends Context.Tag("SchedulerService")<
  SchedulerService,
  {
    readonly schedule: (
      task: ScheduleTaskDef,
    ) => Effect.Effect<string, SchedulerError>

    readonly cancel: (id: string) => Effect.Effect<void, SchedulerError>

    readonly list: () => Effect.Effect<ReadonlyArray<ScheduledTask>, SchedulerError>

    readonly getTask: (
      id: string,
    ) => Effect.Effect<ScheduledTask | null, SchedulerError>

    readonly enable: (id: string) => Effect.Effect<void, SchedulerError>

    readonly disable: (id: string) => Effect.Effect<void, SchedulerError>

    readonly start: () => Effect.Effect<void, SchedulerError>

    readonly stop: () => Effect.Effect<void, SchedulerError>
  }
>() {}

// ============================================================================
// SchedulerLive Layer
// ============================================================================

export interface SchedulerLiveOptions {
  readonly dbUrl?: string
  readonly timezone?: string
  readonly onTickError?: (taskId: string, error: unknown) => void
}

export const SchedulerLive = (
  options: SchedulerLiveOptions = {},
): Layer.Layer<SchedulerService, SchedulerError, TaskRunnerTag> =>
  Layer.scoped(
    SchedulerService,
    Effect.gen(function* () {
      const taskRunner = yield* TaskRunnerTag
      const dbUrl = options.dbUrl ?? "file::memory:"
      const timezone = options.timezone

      const client = yield* Effect.acquireRelease(
        Effect.sync(() => createSchedulerClient(dbUrl)),
        (client) => Effect.sync(() => client.close()),
      )
      yield* Effect.tryPromise({
        try: () => initSchedulerSchema(client),
        catch: (e) =>
          new SchedulerError({ message: "Scheduler 数据库初始化失败", cause: e }),
      })

      const runningRef = yield* Ref.make(false)
      const jobsRef = yield* Ref.make<Map<string, NodeCronTask>>(new Map())
      const onTickError = options.onTickError ?? defaultTickErrorHandler
      const tickFibers = new Set<Fiber.RuntimeFiber<void, unknown>>()

      yield* Effect.addFinalizer(() =>
        Ref.get(jobsRef).pipe(
          Effect.flatMap((jobs) =>
            Effect.forEach(
              Array.from(jobs.values()),
              (handle) => Effect.sync(() => handle.stop()),
              { concurrency: "unbounded" },
            ),
          ),
          Effect.catchAllCause(() => Effect.void),
        ),
      )

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const fiber of tickFibers) {
            Effect.runFork(Fiber.interrupt(fiber))
          }
          tickFibers.clear()
        }).pipe(Effect.catchAllCause(() => Effect.void)),
      )

      const makeOnTick = (taskId: string) =>
        createTickHandler(client, taskRunner, taskId, onTickError, tickFibers)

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
        schedule: (task) =>
          Effect.gen(function* () {
            const id = randomUUID().slice(0, 8)
            const triggerType: TriggerType = task.triggerType ?? "cron"
            const leaseSeconds = task.leaseSeconds ?? DEFAULT_LEASE_SECONDS
            const enabledBool = task.enabled ?? true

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

            const isRunning = yield* Ref.get(runningRef)
            if (isRunning && enabledBool) {
              yield* registerJob(id, cronExpr, task.name)
            }

            return id
          }),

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

        start: () =>
          Effect.gen(function* () {
            const isRunning = yield* Ref.get(runningRef)
            if (isRunning) return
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

export const SchedulerTestLive = (
  options: Omit<SchedulerLiveOptions, "dbUrl"> = {},
): Layer.Layer<SchedulerService, SchedulerError, TaskRunnerTag> =>
  SchedulerLive({ ...options, dbUrl: "file::memory:" })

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

export const SchedulerLiveFull = (
  options: SchedulerLiveOptions = {},
  recorder?: { calls: string[] },
): Layer.Layer<SchedulerService, SchedulerError> =>
  Layer.provideMerge(SchedulerLive(options), MockTaskRunnerLive(recorder))
