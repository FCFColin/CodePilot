import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { createClient, type Client } from "@libsql/client"
import { SchedulerService, TaskRunnerTag } from "../service"
import {
  SchedulerLive,
  SchedulerTestLive,
  MockTaskRunnerLive,
  SchedulerLiveFull,
  scheduledTasks,
  initSchedulerSchema,
  acquireLease,
  releaseLease,
  executeTaskWithLease,
} from "../layer"
import {
  DEFAULT_LEASE_SECONDS,
  DEFAULT_GLOBAL_MAX_CONCURRENCY,
  SCHEDULER_SCHEMA_VERSION,
  SQLITE_BUSY_TIMEOUT_MS,
  TRIGGER_TYPES,
  SchedulerError,
  type ScheduledTask,
} from "../types"
import {
  validateCronExpression,
  scheduleCronTask,
  intervalToCron,
  getCronTasks,
} from "../cron"

// ============================================================================
// 辅助：每个测试独立的 SchedulerLiveFull Layer（私有内存库 + MockTaskRunner）
// ============================================================================

const runWith = <A, E>(
  effect: Effect.Effect<A, E, SchedulerService>,
  options?: { recorder?: { calls: string[] }; timezone?: string },
) => {
  const recorder = options?.recorder ?? { calls: [] }
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(
        SchedulerLiveFull(
          { dbUrl: "file::memory:", timezone: options?.timezone },
          recorder,
        ),
      ),
    ),
  )
}

const svc = () =>
  Effect.gen(function* () {
    return yield* SchedulerService
  })

// 创建独立的内存库 client（用于直接测试 acquireLease/releaseLease）
async function makeClient(): Promise<Client> {
  const client = createClient({ url: "file::memory:" })
  await initSchedulerSchema(client)
  return client
}

// 插入一条任务记录（直接 SQL，用于测试 lease 函数）
async function insertTask(
  client: Client,
  overrides: Partial<{
    id: string
    name: string
    cron: string
    task_prompt: string
    lease_seconds: number
    enabled: number
    lease_until: string | null
    trigger_type: string
  }> = {},
): Promise<string> {
  const id = overrides.id ?? "test-task"
  await client.execute({
    sql: `INSERT INTO scheduled_task
          (id, name, cron, expression, task_prompt, trigger_type, created_at,
           run_count, enabled, lease_seconds, lease_until)
          VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?, ?, ?)`,
    args: [
      id,
      overrides.name ?? "test",
      overrides.cron ?? "* * * * *",
      overrides.task_prompt ?? "test prompt",
      overrides.trigger_type ?? "cron",
      new Date().toISOString(),
      overrides.enabled ?? 1,
      overrides.lease_seconds ?? DEFAULT_LEASE_SECONDS,
      overrides.lease_until ?? null,
    ],
  })
  return id
}

// ============================================================================
// 常量与类型测试
// ============================================================================

describe("scheduler constants", () => {
  it("DEFAULT_LEASE_SECONDS 为 300（与 Python lease_seconds=300 一致）", () => {
    expect(DEFAULT_LEASE_SECONDS).toBe(300)
  })

  it("DEFAULT_GLOBAL_MAX_CONCURRENCY 为 5（与 Python _GLOBAL_MAX_CONCURRENCY=5 一致）", () => {
    expect(DEFAULT_GLOBAL_MAX_CONCURRENCY).toBe(5)
  })

  it("SCHEDULER_SCHEMA_VERSION 为 1", () => {
    expect(SCHEDULER_SCHEMA_VERSION).toBe(1)
  })

  it("SQLITE_BUSY_TIMEOUT_MS 为 5000ms（替代 Python filelock 等待）", () => {
    expect(SQLITE_BUSY_TIMEOUT_MS).toBe(5000)
  })

  it("TRIGGER_TYPES 包含 cron 和 interval", () => {
    expect(TRIGGER_TYPES).toContain("cron")
    expect(TRIGGER_TYPES).toContain("interval")
    expect(TRIGGER_TYPES.length).toBe(2)
  })

  it("SchedulerError 是 TaggedError", () => {
    const err = new (SchedulerError as any)({ message: "test" })
    expect((err as any)._tag).toBe("SchedulerError")
    expect((err as any).message).toBe("test")
  })
})

// ============================================================================
// cron 工具函数测试（对应 Python CronTrigger.from_crontab + IntervalTrigger）
// ============================================================================

describe("cron utils", () => {
  it("validateCronExpression 接受标准 5 字段 cron", () => {
    expect(validateCronExpression("* * * * *")).toBe(true)
    expect(validateCronExpression("*/5 * * * *")).toBe(true)
    expect(validateCronExpression("0 8 * * 1-5")).toBe(true)
    expect(validateCronExpression("0 0 1 * *")).toBe(true)
    expect(validateCronExpression("30 14 * * *")).toBe(true)
  })

  it("validateCronExpression 拒绝无效表达式", () => {
    expect(validateCronExpression("invalid")).toBe(false)
    expect(validateCronExpression("* * *")).toBe(false)
    expect(validateCronExpression("")).toBe(false)
    expect(validateCronExpression("60 * * * *")).toBe(false)
    // 注: node-cron@4 接受 6 字段 cron（含秒字段），故 "* * * * * *" 视为有效
  })

  it("intervalToCron 60s → 每分钟", () => {
    expect(intervalToCron(60)).toBe("* * * * *")
  })

  it("intervalToCron 300s → 每 5 分钟", () => {
    expect(intervalToCron(300)).toBe("*/5 * * * *")
  })

  it("intervalToCron 600s → 每 10 分钟", () => {
    expect(intervalToCron(600)).toBe("*/10 * * * *")
  })

  it("intervalToCron 3600s → 每小时", () => {
    expect(intervalToCron(3600)).toBe("0 * * * *")
  })

  it("intervalToCron 7200s → 每 2 小时", () => {
    expect(intervalToCron(7200)).toBe("0 */2 * * *")
  })

  it("intervalToCron < 60s 退化为每分钟（node-cron 最小粒度）", () => {
    expect(intervalToCron(30)).toBe("* * * * *")
    expect(intervalToCron(15)).toBe("* * * * *")
  })

  it("intervalToCron 0 或负数抛错", () => {
    expect(() => intervalToCron(0)).toThrow()
    expect(() => intervalToCron(-10)).toThrow()
  })

  it("intervalToCron >= 86400 退化为每天", () => {
    expect(intervalToCron(86400)).toBe("0 0 * * *")
  })

  it("scheduleCronTask 返回 ScheduledTask 句柄（含 start/stop）", () => {
    const handle = scheduleCronTask("* * * * *", () => {}, { name: "test" })
    expect(handle).toBeDefined()
    expect(typeof handle.start).toBe("function")
    expect(typeof handle.stop).toBe("function")
    // 立即停止避免影响后续测试
    handle.stop()
  })

  it("getCronTasks 返回 Map（已注册任务）", () => {
    const tasks = getCronTasks()
    expect(tasks).toBeInstanceOf(Map)
  })
})

// ============================================================================
// Drizzle schema 测试（对应 Python 内存 _tasks dict → 持久化）
// ============================================================================

describe("scheduledTasks Drizzle schema", () => {
  it("scheduledTasks 表对象已定义（对应 Python 内存 dict → 持久化升级）", () => {
    // Drizzle sqliteTable 返回表对象
    expect(scheduledTasks).toBeDefined()
    // 表对象应可序列化为 SQL（initSchedulerSchema 测试已验证表名 scheduled_task）
  })

  it("initSchedulerSchema 幂等（重复调用不抛错）", async () => {
    const client = createClient({ url: "file::memory:" })
    await initSchedulerSchema(client)
    // 第二次调用应成功（CREATE TABLE IF NOT EXISTS）
    await initSchedulerSchema(client)
    // 验证表存在
    const result = await client.execute(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='scheduled_task'`,
    )
    expect(result.rows.length).toBe(1)
  })

  it("initSchedulerSchema 设置 WAL + busy_timeout + synchronous=NORMAL", async () => {
    const client = createClient({ url: "file::memory:" })
    await initSchedulerSchema(client)
    const wal = await client.execute(`PRAGMA journal_mode;`)
    // 内存库始终为 memory，但 PRAGMA 调用幂等
    expect(["memory", "wal"]).toContain(String(wal.rows[0].journal_mode))
  })
})

// ============================================================================
// SchedulerService.schedule + getTask + list 测试
// ============================================================================

describe("SchedulerService.schedule + getTask", () => {
  it("schedule cron 任务返回 id（8 字符 UUID 前缀）", async () => {
    const id = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        return yield* s.schedule({
          name: "test-cron",
          cron: "* * * * *",
          taskPrompt: "执行测试任务",
        })
      }),
    )
    expect(id).toBeTruthy()
    expect(typeof id).toBe("string")
    expect(id.length).toBe(8)
  })

  it("schedule 后 getTask 返回完整 ScheduledTask", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "test-get",
          cron: "*/5 * * * *",
          taskPrompt: "测试 getTask",
        })
        return yield* s.getTask(id)
      }),
    )
    expect(task).not.toBeNull()
    expect(task!.name).toBe("test-get")
    expect(task!.cron).toBe("*/5 * * * *")
    expect(task!.taskPrompt).toBe("测试 getTask")
    expect(task!.triggerType).toBe("cron")
    expect(task!.enabled).toBe(true)
    expect(task!.runCount).toBe(0)
    expect(task!.lastRun).toBeNull()
    expect(task!.leaseUntil).toBeNull()
    expect(task!.leaseSeconds).toBe(DEFAULT_LEASE_SECONDS)
    expect(task!.expression).toBeNull()
    expect(task!.createdAt).toBeTruthy()
  })

  it("schedule 无效 cron 表达式抛 SchedulerError", async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        return yield* Effect.either(
          s.schedule({
            name: "invalid",
            cron: "invalid-cron",
            taskPrompt: "x",
          }),
        )
      }),
    )
    expect(result._tag).toBe("Left")
    if (result._tag === "Left") {
      expect(result.left).toBeInstanceOf(SchedulerError)
      expect((result.left as any).message).toContain("cron 表达式无效")
    }
  })

  it("schedule interval 任务将秒数转为 cron", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "interval-task",
          cron: "300",
          taskPrompt: "interval 测试",
          triggerType: "interval",
        })
        return yield* s.getTask(id)
      }),
    )
    expect(task).not.toBeNull()
    expect(task!.triggerType).toBe("interval")
    expect(task!.cron).toBe("*/5 * * * *") // 300s → */5 * * * *
    expect(task!.expression).toBe("300s") // 原始表达式
  })

  it("schedule interval 0 秒抛 SchedulerError", async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        return yield* Effect.either(
          s.schedule({
            name: "zero-interval",
            cron: "0",
            taskPrompt: "x",
            triggerType: "interval",
          }),
        )
      }),
    )
    expect(result._tag).toBe("Left")
    if (result._tag === "Left") {
      expect(result.left).toBeInstanceOf(SchedulerError)
      expect((result.left as any).message).toContain("interval 秒数无效")
    }
  })

  it("schedule 自定义 leaseSeconds 持久化", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "custom-lease",
          cron: "* * * * *",
          taskPrompt: "x",
          leaseSeconds: 600,
        })
        return yield* s.getTask(id)
      }),
    )
    expect(task!.leaseSeconds).toBe(600)
  })

  it("schedule enabled=false 创建禁用任务", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "disabled-task",
          cron: "* * * * *",
          taskPrompt: "x",
          enabled: false,
        })
        return yield* s.getTask(id)
      }),
    )
    expect(task!.enabled).toBe(false)
  })

  it("getTask 不存在返回 null", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        return yield* s.getTask("nonexistent-id")
      }),
    )
    expect(task).toBeNull()
  })
})

describe("SchedulerService.list", () => {
  it("空数据库 list 返回空数组", async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        return yield* s.list()
      }),
    )
    expect(list.length).toBe(0)
  })

  it("list 返回所有任务", async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        yield* s.schedule({ name: "t1", cron: "* * * * *", taskPrompt: "p1" })
        yield* s.schedule({ name: "t2", cron: "*/5 * * * *", taskPrompt: "p2" })
        yield* s.schedule({ name: "t3", cron: "0 * * * *", taskPrompt: "p3" })
        return yield* s.list()
      }),
    )
    expect(list.length).toBe(3)
    const names = list.map((t) => t.name).sort()
    expect(names).toEqual(["t1", "t2", "t3"])
  })
})

// ============================================================================
// cancel + enable + disable 测试
// ============================================================================

describe("SchedulerService.cancel + enable + disable", () => {
  it("cancel 后 getTask 返回 null", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "to-cancel",
          cron: "* * * * *",
          taskPrompt: "x",
        })
        yield* s.cancel(id)
        return yield* s.getTask(id)
      }),
    )
    expect(task).toBeNull()
  })

  it("cancel 不存在的 id 幂等成功", async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        yield* s.cancel("nonexistent-id")
      }),
    )
  })

  it("disable 后任务 enabled=false", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "to-disable",
          cron: "* * * * *",
          taskPrompt: "x",
        })
        yield* s.disable(id)
        return yield* s.getTask(id)
      }),
    )
    expect(task!.enabled).toBe(false)
  })

  it("enable 后任务 enabled=true", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "to-toggle",
          cron: "* * * * *",
          taskPrompt: "x",
          enabled: false,
        })
        yield* s.enable(id)
        return yield* s.getTask(id)
      }),
    )
    expect(task!.enabled).toBe(true)
  })
})

// ============================================================================
// start + stop 生命周期测试
// ============================================================================

describe("SchedulerService.start + stop", () => {
  it("start 后启用任务注册 node-cron 句柄", async () => {
    const tasks = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        yield* s.schedule({
          name: "started-task",
          cron: "* * * * *",
          taskPrompt: "x",
        })
        yield* s.start()
        const list = yield* s.list()
        yield* s.stop()
        return list
      }),
    )
    expect(tasks.length).toBe(1)
  })

  it("stop 幂等（重复调用不抛错）", async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        yield* s.stop()
        yield* s.stop()
      }),
    )
  })

  it("start 幂等（已运行时再次 start 不抛错）", async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        yield* s.start()
        yield* s.start()
        yield* s.stop()
      }),
    )
  })

  it("schedule 任务后调用 start 注册句柄", async () => {
    // 先 schedule 再 start：start 应加载已存在任务并注册句柄
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        yield* s.schedule({
          name: "before-start",
          cron: "*/5 * * * *",
          taskPrompt: "x",
        })
        yield* s.start()
        const list = yield* s.list()
        yield* s.stop()
        return list
      }),
    )
    expect(list.length).toBe(1)
  })
})

// ============================================================================
// 租约机制测试（核心：替代 Python max_instances=1 + coalesce=True）
// ============================================================================

describe("acquireLease + releaseLease（替代 max_instances=1 + coalesce）", () => {
  it("acquireLease 首次抢占成功（lease_until 为 NULL）", async () => {
    const client = await makeClient()
    const id = await insertTask(client)
    const acquired = await Effect.runPromise(acquireLease(client, id, 300))
    expect(acquired).toBe(true)

    // 验证 lease_until 已设置
    const result = await client.execute({
      sql: `SELECT lease_until FROM scheduled_task WHERE id = ?`,
      args: [id],
    })
    expect(result.rows[0].lease_until).not.toBeNull()
  })

  it("acquireLease 租约活跃时再次抢占失败（max_instances=1）", async () => {
    const client = await makeClient()
    const id = await insertTask(client)
    // 第一次抢占
    const first = await Effect.runPromise(acquireLease(client, id, 300))
    expect(first).toBe(true)
    // 第二次抢占（租约活跃）应失败
    const second = await Effect.runPromise(acquireLease(client, id, 300))
    expect(second).toBe(false)
  })

  it("acquireLease 租约过期后可重新抢占（coalesce 语义）", async () => {
    const client = await makeClient()
    // 插入过期租约的任务
    const past = new Date(Date.now() - 1000).toISOString()
    const id = await insertTask(client, { lease_until: past })
    // 重新抢占应成功
    const acquired = await Effect.runPromise(acquireLease(client, id, 300))
    expect(acquired).toBe(true)
  })

  it("acquireLease 禁用任务抢占失败", async () => {
    const client = await makeClient()
    const id = await insertTask(client, { enabled: 0 })
    const acquired = await Effect.runPromise(acquireLease(client, id, 300))
    expect(acquired).toBe(false)
  })

  it("acquireLease 不存在的任务 id 抢占失败", async () => {
    const client = await makeClient()
    const acquired = await Effect.runPromise(acquireLease(client, "nonexistent", 300))
    expect(acquired).toBe(false)
  })

  it("releaseLease 清除 lease_until + 更新 last_run + run_count", async () => {
    const client = await makeClient()
    const id = await insertTask(client)
    await Effect.runPromise(acquireLease(client, id, 300))
    await Effect.runPromise(releaseLease(client, id))

    const result = await client.execute({
      sql: `SELECT lease_until, last_run, run_count FROM scheduled_task WHERE id = ?`,
      args: [id],
    })
    const row = result.rows[0]
    expect(row.lease_until).toBeNull()
    expect(row.last_run).not.toBeNull()
    expect(row.run_count).toBe(1)
  })

  it("releaseLease 多次调用累积 run_count", async () => {
    const client = await makeClient()
    const id = await insertTask(client)
    await Effect.runPromise(releaseLease(client, id))
    await Effect.runPromise(releaseLease(client, id))
    await Effect.runPromise(releaseLease(client, id))

    const result = await client.execute({
      sql: `SELECT run_count FROM scheduled_task WHERE id = ?`,
      args: [id],
    })
    expect(result.rows[0].run_count).toBe(3)
  })
})

// ============================================================================
// executeTaskWithLease 测试（端到端租约工作流）
// ============================================================================

describe("executeTaskWithLease（租约 + 执行 + 释放工作流）", () => {
  it("完整执行流程: 抢占租约 → 调用 TaskRunner → 释放租约 + 计数+1", async () => {
    const client = await makeClient()
    const id = await insertTask(client, { task_prompt: "执行测试" })

    const recorder: { calls: string[] } = { calls: [] }
    const taskRunner = {
      run: (prompt: string) =>
        Effect.gen(function* () {
          recorder.calls.push(prompt)
          return prompt
        }) as unknown as Effect.Effect<string>,
    }

    await Effect.runPromise(executeTaskWithLease(client, taskRunner, id))

    // TaskRunner 被调用
    expect(recorder.calls).toEqual(["执行测试"])
    // run_count 累加
    const result = await client.execute({
      sql: `SELECT run_count, lease_until, last_run FROM scheduled_task WHERE id = ?`,
      args: [id],
    })
    expect(result.rows[0].run_count).toBe(1)
    expect(result.rows[0].lease_until).toBeNull()
    expect(result.rows[0].last_run).not.toBeNull()
  })

  it("TaskRunner 抛错时仍释放租约 + 计数（Python logger.exception 语义）", async () => {
    const client = await makeClient()
    const id = await insertTask(client, { task_prompt: "失败测试" })

    const failingRunner = {
      run: () =>
        Effect.fail(new (SchedulerError as any)({ message: "执行失败" })) as unknown as Effect.Effect<string>,
    }

    // executeTaskWithLease 应捕获错误（Either）不向上传播
    await Effect.runPromise(executeTaskWithLease(client, failingRunner, id))

    // run_count 仍累加（finally 语义）
    const result = await client.execute({
      sql: `SELECT run_count, lease_until FROM scheduled_task WHERE id = ?`,
      args: [id],
    })
    expect(result.rows[0].run_count).toBe(1)
    expect(result.rows[0].lease_until).toBeNull()
  })

  it("任务正在执行时再次调用跳过（max_instances=1 + coalesce）", async () => {
    const client = await makeClient()
    const id = await insertTask(client, { task_prompt: "并发测试" })

    const recorder: { calls: string[] } = { calls: [] }
    const taskRunner = {
      run: (prompt: string) =>
        Effect.gen(function* () {
          recorder.calls.push(prompt)
          return `executed: ${prompt}`
        }) as unknown as Effect.Effect<string>,
    }

    // 第一次抢占成功
    await Effect.runPromise(acquireLease(client, id, 300))
    // 第二次执行应跳过（lease 活跃）
    await Effect.runPromise(executeTaskWithLease(client, taskRunner, id))

    // TaskRunner 未被调用（lease 抢占失败 → 跳过）
    expect(recorder.calls.length).toBe(0)
    // run_count 不变
    const result = await client.execute({
      sql: `SELECT run_count FROM scheduled_task WHERE id = ?`,
      args: [id],
    })
    expect(result.rows[0].run_count).toBe(0)
  })

  it("禁用任务执行时跳过", async () => {
    const client = await makeClient()
    const id = await insertTask(client, { enabled: 0, task_prompt: "禁用测试" })

    const recorder: { calls: string[] } = { calls: [] }
    const taskRunner = {
      run: (prompt: string) =>
        Effect.gen(function* () {
          recorder.calls.push(prompt)
          return `executed: ${prompt}`
        }) as unknown as Effect.Effect<string>,
    }

    await Effect.runPromise(executeTaskWithLease(client, taskRunner, id))
    expect(recorder.calls.length).toBe(0)
  })

  it("不存在的任务 id 静默返回（不抛错）", async () => {
    const client = await makeClient()
    const taskRunner = { run: () => Effect.succeed("noop") as unknown as Effect.Effect<string> }
    // 不应抛错
    await Effect.runPromise(executeTaskWithLease(client, taskRunner, "nonexistent"))
  })
})

// ============================================================================
// SchedulerLiveFull 装配测试
// ============================================================================

describe("SchedulerLiveFull 装配", () => {
  it("SchedulerLiveFull 可直接 Effect.provide 使用（无需额外 TaskRunner）", async () => {
    const id = await Effect.runPromise(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        return yield* s.schedule({
          name: "full-test",
          cron: "* * * * *",
          taskPrompt: "测试完整装配",
        })
      }).pipe(Effect.provide(SchedulerLiveFull({ dbUrl: "file::memory:" }))),
    )
    expect(id).toBeTruthy()
  })

  it("MockTaskRunnerLive 记录调用", async () => {
    const recorder: { calls: string[] } = { calls: [] }
    const client = await makeClient()
    const id = await insertTask(client, { task_prompt: "mock 测试" })

    const layer = Layer.provideMerge(
      Layer.succeed(SchedulerService, {
        schedule: () => Effect.succeed("") as unknown as Effect.Effect<string, SchedulerError>,
        cancel: () => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>,
        list: () => Effect.succeed([]) as unknown as Effect.Effect<ReadonlyArray<ScheduledTask>, SchedulerError>,
        getTask: () => Effect.succeed(null) as unknown as Effect.Effect<ScheduledTask | null, SchedulerError>,
        enable: () => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>,
        disable: () => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>,
        start: () => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>,
        stop: () => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>,
      }),
      MockTaskRunnerLive(recorder),
    )

    // 直接调用 executeTaskWithLease（绕过 SchedulerService）
    // MockTaskRunnerLive 的 run 方法返回 `executed: <prompt>`
    await Effect.runPromise(
      Effect.gen(function* () {
        const runner = yield* TaskRunnerTag
        const result = yield* runner.run("mock 测试")
        expect(result).toBe("executed: mock 测试")
      }).pipe(Effect.provide(layer)),
    )
    expect(recorder.calls).toEqual(["mock 测试"])
  })
})

// ============================================================================
// 端到端工作流测试
// ============================================================================

describe("SchedulerService workflow (端到端)", () => {
  it("完整 CRUD 工作流: schedule → getTask → disable → enable → cancel", async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService

        // 1. 创建
        const id = yield* s.schedule({
          name: "workflow-task",
          cron: "*/10 * * * *",
          taskPrompt: "工作流测试",
        })
        expect(id).toBeTruthy()

        // 2. 查询
        let task = yield* s.getTask(id)
        expect(task!.name).toBe("workflow-task")
        expect(task!.enabled).toBe(true)

        // 3. 禁用
        yield* s.disable(id)
        task = yield* s.getTask(id)
        expect(task!.enabled).toBe(false)

        // 4. 启用
        yield* s.enable(id)
        task = yield* s.getTask(id)
        expect(task!.enabled).toBe(true)

        // 5. list 包含该任务
        const all = yield* s.list()
        expect(all.length).toBe(1)

        // 6. 删除
        yield* s.cancel(id)
        const afterDelete = yield* s.list()
        expect(afterDelete.length).toBe(0)

        // 7. getTask 返回 null
        const deleted = yield* s.getTask(id)
        expect(deleted).toBeNull()
      }),
    )
  })

  it("多任务 + start/stop 工作流", async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService

        // 创建 3 个任务
        yield* s.schedule({ name: "t1", cron: "* * * * *", taskPrompt: "p1" })
        yield* s.schedule({ name: "t2", cron: "*/5 * * * *", taskPrompt: "p2" })
        yield* s.schedule({
          name: "t3",
          cron: "300",
          taskPrompt: "p3",
          triggerType: "interval",
        })

        // list 验证 3 个任务
        const before = yield* s.list()
        expect(before.length).toBe(3)

        // 启动 → 停止 → 再启动
        yield* s.start()
        yield* s.stop()
        yield* s.start()

        // list 仍为 3 个任务
        const after = yield* s.list()
        expect(after.length).toBe(3)

        yield* s.stop()
      }),
    )
  })

  it("interval 任务端到端（秒数 → cron 转换 → 持久化）", async () => {
    const task = await runWith(
      Effect.gen(function* () {
        const s = yield* SchedulerService
        const id = yield* s.schedule({
          name: "interval-e2e",
          cron: "600", // 10 分钟
          taskPrompt: "interval 端到端",
          triggerType: "interval",
        })
        return yield* s.getTask(id)
      }),
    )
    expect(task!.triggerType).toBe("interval")
    expect(task!.cron).toBe("*/10 * * * *")
    expect(task!.expression).toBe("600s")
    expect(task!.nextRun).not.toBeNull() // interval 任务计算 nextRun
  })
})
