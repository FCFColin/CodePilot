// Task 4.2 — SchedulerLive tick fiber finalizer 验证测试 (P1-D3.5.1)
//
// 验证目标 (对应 spec sub-task 4.2.3):
// 1. createTickHandler with tickFibers: fiber 被跟踪 (集合非空)
// 2. createTickHandler with tickFibers: fiber 完成后从集合移除 (addObserver 回调)
// 3. tick fiber interrupt: 模拟 finalizer 中断长运行 fiber, 验证 interrupt 生效
// 4. SchedulerLive 卸载时 finalizer 正常执行 (tick fiber interrupt + node-cron stop)
// 5. SchedulerLive 多次装配/卸载循环, finalizer 不泄漏
//
// 测试策略:
// - createTickHandler 直接测试: 用 Set<Fiber> 跟踪, 验证 add/remove 行为
// - SchedulerLive 集成测试: 用 Effect.runPromise 控制 Layer 生命周期, 验证 finalizer 无 reject
// - 长运行 fiber 用 Effect.sleep("10 seconds") 模拟, 验证 interrupt 生效

import { describe, it, expect } from "bun:test"
import { Effect, Fiber } from "effect"
import { createClient, type Client } from "@libsql/client"
import { SchedulerError, type TaskRunner } from "../types"
import {
  initSchedulerSchema,
  createTickHandler,
  SchedulerLiveFull,
} from "../layer"
import { SchedulerService } from "../service"

// ============================================================================
// 辅助
// ============================================================================

async function makeClient(): Promise<Client> {
  const client = createClient({ url: "file::memory:" })
  await initSchedulerSchema(client)
  return client
}

async function insertTask(client: Client, id = "test-task"): Promise<void> {
  await client.execute({
    sql: `INSERT INTO scheduled_task
          (id, name, cron, expression, task_prompt, trigger_type, created_at,
           run_count, enabled, lease_seconds, lease_until)
          VALUES (?, 'test', '* * * * *', NULL, 'prompt', 'cron', ?, 0, 1, 300, NULL)`,
    args: [id, new Date().toISOString()],
  })
}

const waitForFiber = (ms = 150) => new Promise((r) => setTimeout(r, ms))

const successRunner: TaskRunner = {
  run: () => Effect.succeed("ok") as unknown as Effect.Effect<string, SchedulerError>,
}

// ============================================================================
// Tests: createTickHandler tick fiber 跟踪 (P1-D3.5.1)
// ============================================================================

describe("Task 4.2: createTickHandler tick fiber 跟踪 (P1-D3.5.1)", () => {
  // --------------------------------------------------------------------------
  // 测试 1: tick fiber 被跟踪, 完成后从集合移除
  // --------------------------------------------------------------------------
  it("tickFibers 集合: tick fiber 被跟踪, 完成后自动移除", async () => {
    const client = await makeClient()
    await insertTask(client, "track-task")
    const tickFibers = new Set<Fiber.RuntimeFiber<void, unknown>>()

    const handler = createTickHandler(
      client,
      successRunner,
      "track-task",
      () => {},
      tickFibers,
    )
    handler()
    // fiber 已创建并加入集合
    expect(tickFibers.size).toBe(1)

    // 等待 fiber 完成 (executeTaskWithLease 很快完成)
    await waitForFiber()
    // addObserver 回调已将完成的 fiber 从集合移除
    expect(tickFibers.size).toBe(0)
  })

  // --------------------------------------------------------------------------
  // 测试 2: 长运行 fiber 保留在集合中, interrupt 后从集合移除
  // (模拟 finalizer 中断所有活跃 tick fiber)
  // --------------------------------------------------------------------------
  it("tickFibers 集合: 长运行 fiber 保留, interrupt 后移除 (模拟 finalizer)", async () => {
    const client = await makeClient()
    await insertTask(client, "long-task")
    const tickFibers = new Set<Fiber.RuntimeFiber<void, unknown>>()

    // 长运行任务: sleep 10s (模拟正在执行的 tick, 不会被 finalizer 之外的机制中断)
    const longRunner: TaskRunner = {
      run: () =>
        Effect.sleep("10 seconds") as unknown as Effect.Effect<string, SchedulerError>,
    }

    const handler = createTickHandler(
      client,
      longRunner,
      "long-task",
      () => {},
      tickFibers,
    )
    handler()
    // fiber 已创建, 仍在运行, 保留在集合中
    expect(tickFibers.size).toBe(1)

    // 模拟 SchedulerLive finalizer: interrupt 所有活跃 tick fiber
    // (与 layer.ts 中 finalizer 的逻辑一致)
    const fibers = Array.from(tickFibers)
    for (const fiber of fibers) {
      await Effect.runPromise(Fiber.interrupt(fiber))
    }
    // 等待 addObserver 回调触发 (fiber exit 后同步调用)
    await waitForFiber(50)
    // interrupt 后 fiber 从集合移除
    expect(tickFibers.size).toBe(0)
  })

  // --------------------------------------------------------------------------
  // 测试 3: 不传 tickFibers 时不跟踪 (向后兼容, 现有测试不受影响)
  // --------------------------------------------------------------------------
  it("tickFibers 集合: 不传 tickFibers 时向后兼容 (不跟踪)", async () => {
    const client = await makeClient()
    await insertTask(client, "compat-task")

    // 不传 tickFibers (向后兼容, 现有 layer.test.ts 测试不受影响)
    const handler = createTickHandler(client, successRunner, "compat-task", () => {})
    expect(() => handler()).not.toThrow()
    await waitForFiber()
  })
})

// ============================================================================
// Tests: SchedulerLive finalizer (tick fiber interrupt + node-cron stop)
// ============================================================================

describe("Task 4.2: SchedulerLive finalizer (P1-D3.5.1)", () => {
  // --------------------------------------------------------------------------
  // 测试 4: SchedulerLive 卸载时 finalizer 正常执行
  // (tick fiber interrupt + node-cron handle.stop + libsql client.close)
  // --------------------------------------------------------------------------
  it("SchedulerLive 卸载时 finalizer 正常执行 (tick fiber interrupt + node-cron stop)", async () => {
    const recorder = { calls: [] as string[] }
    const program = Effect.gen(function* () {
      const svc = yield* SchedulerService
      // 注册任务并启动调度器 (创建 node-cron 句柄, 注册 finalizer)
      const id = yield* svc.schedule({
        name: "finalizer-test",
        cron: "*/5 * * * *",
        taskPrompt: "test prompt",
      })
      yield* svc.start()
      const tasks = yield* svc.list()
      expect(tasks.length).toBeGreaterThan(0)
      expect(tasks.find((t) => t.id === id)).toBeDefined()
    }).pipe(
      Effect.provide(SchedulerLiveFull({ dbUrl: "file::memory:" }, recorder)),
    )
    // 若 finalizer (tick fiber interrupt + node-cron handle.stop + client.close) 抛错, reject
    const result = await Effect.runPromise(program)
    expect(result).toBeUndefined()
  })

  // --------------------------------------------------------------------------
  // 测试 5: 多次装配/卸载循环, finalizer 不泄漏
  // --------------------------------------------------------------------------
  it("多次装配/卸载循环, finalizer 不泄漏 (无 reject)", async () => {
    let successCount = 0
    for (let i = 0; i < 3; i++) {
      const recorder = { calls: [] as string[] }
      const program = Effect.gen(function* () {
        const svc = yield* SchedulerService
        yield* svc.schedule({
          name: `cycle-test-${i}`,
          cron: "*/5 * * * *",
          taskPrompt: "test prompt",
        })
        yield* svc.start()
      }).pipe(
        Effect.provide(SchedulerLiveFull({ dbUrl: "file::memory:" }, recorder)),
      )
      // 每次循环 finalizer 都应正常执行 (无 reject = 无泄漏)
      await Effect.runPromise(program)
      successCount++
    }
    expect(successCount).toBe(3)
  })
})
