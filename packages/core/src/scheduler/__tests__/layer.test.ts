// T1.E.1 — makeOnTick 错误处理单测
// 验证: 调度循环中 Effect.runFork 的错误被捕获并记录，不传播到调度循环外
import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { createClient, type Client } from "@libsql/client"
import { SchedulerError, type TaskRunner } from "../types"
import { initSchedulerSchema, createTickHandler } from "../service"

// ============================================================================
// 辅助：独立的内存库 client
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

const successRunner: TaskRunner = {
  run: () => Effect.succeed("ok") as unknown as Effect.Effect<string, SchedulerError>,
}

// 等待 fiber 完成（Effect.runFork 非阻塞，测试需轮询等待）
const waitForFiber = (ms = 150) => new Promise((r) => setTimeout(r, ms))

// ============================================================================
// createTickHandler — makeOnTick 错误处理验证
// ============================================================================

describe("createTickHandler (makeOnTick 错误处理)", () => {
  it("任务执行成功时不调用 onError", async () => {
    const client = await makeClient()
    await insertTask(client, "ok-task")
    let errorCalled = false
    const handler = createTickHandler(client, successRunner, "ok-task", () => {
      errorCalled = true
    })
    handler()
    await waitForFiber()
    expect(errorCalled).toBe(false)
  })

  it("DB 错误被捕获并传递给 onError（不传播到调度循环外）", async () => {
    const client = await makeClient()
    await insertTask(client, "fail-task")
    // 删除表触发 DB 错误（SELECT 失败 → SchedulerError）
    await client.execute(`DROP TABLE scheduled_task;`)

    let capturedTaskId: string | null = null
    let capturedError: unknown = null
    const handler = createTickHandler(
      client,
      successRunner,
      "fail-task",
      (taskId, error) => {
        capturedTaskId = taskId
        capturedError = error
      },
    )
    // 关键：调用 handler 不应抛错（错误不传播到调度循环外）
    expect(() => handler()).not.toThrow()
    await waitForFiber()
    expect(capturedTaskId!).toBe("fail-task")
    expect(capturedError).toBeInstanceOf(SchedulerError)
  })

  it("使用默认 onError（console.error）时不抛错", async () => {
    const client = await makeClient()
    await insertTask(client, "default-task")
    await client.execute(`DROP TABLE scheduled_task;`)
    // 不传 onError → 使用默认 console.error 记录
    const handler = createTickHandler(client, successRunner, "default-task")
    expect(() => handler()).not.toThrow()
    await waitForFiber()
  })

  it("不存在的任务 id 静默返回（不调用 onError）", async () => {
    const client = await makeClient()
    let errorCalled = false
    const handler = createTickHandler(client, successRunner, "nonexistent", () => {
      errorCalled = true
    })
    handler()
    await waitForFiber()
    // 不存在的任务 → SELECT 返回 0 行 → return（不报错）
    expect(errorCalled).toBe(false)
  })

  it("handler 是同步函数（返回 void，非 Promise）", async () => {
    const client = await makeClient()
    await insertTask(client, "sync-task")
    const handler = createTickHandler(client, successRunner, "sync-task", () => {})
    // makeOnTick 必须是同步函数（node-cron 回调不接受 Promise）
    const result = handler()
    expect(result).toBeUndefined()
    await waitForFiber()
  })
})
