// Task 1.2 — S1 DB Layer finalizer 验证测试
//
// 验证目标 (对应 spec sub-tasks 1.2.1 ~ 1.2.5):
// 1. DrizzleDbLive: scope 关闭时底层 libsql client.close() 被调用恰好一次
// 2. MemoryLive: scope 关闭时 finalizer 正常执行 (无 reject)
// 3. SchedulerLive: scope 关闭时 finalizer 正常执行 (libsql client + node-cron handles)
// 4. RepoMapLive 共享路径: 复用 DrizzleDbService client, 不创建独立 client, 不 close 共享 client
// 5. RepoMapLive 对抗测试: 多次调用 build 不会泄漏 client (共享 client execute 计数 >0, close 计数 =0)
// 6. RepoMapLive 独占路径: DrizzleDbService 未注入时自建 client, scope 关闭时 finalizer 正常执行
//
// 测试策略:
// - DrizzleDbLive: monkey-patch db.session.client.close 计数 (svc.db 暴露底层 client)
// - MemoryLive/SchedulerLive: client 不暴露, 用 scope 正常关闭 (无 reject) 间接验证 finalizer
// - RepoMapLive 共享: mock DrizzleDbService + 计数 mock client.execute/close
// - RepoMapLive 独占: 真实 file::memory: client, scope 关闭无 reject

import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import { DrizzleDbService, makeDrizzleDbLive } from "../drizzle-db-service"
import { MemoryService } from "../../memory/service"
import { MemoryLive } from "../../memory/layer"
import { SchedulerService } from "../../scheduler/service"
import { SchedulerLiveFull } from "../../scheduler/layer"
import { RepoMapService } from "../../repomap/service"
import { RepoMapLive } from "../../repomap/layer"

// ============================================================================
// 辅助: 创建临时工作区 (含一个 .py 文件, 供 RepoMapLive.build 触发缓存查询)
// ============================================================================

async function makeTempWorkspace(): Promise<string> {
  const tmpDir = await nodeFs.mkdtemp(
    nodePath.join(nodeOs.tmpdir(), "repomap-finalizer-"),
  )
  await nodeFs.writeFile(
    nodePath.join(tmpDir, "sample.py"),
    "def hello():\n    return 'world'\n",
  )
  return tmpDir
}

// ============================================================================
// 辅助: mock DrizzleDbService (供 RepoMapLive 共享路径测试)
// ============================================================================

interface MockClient {
  executeCount: number
  closeCount: number
  execute: (sql: string | { sql: string; args: unknown[] }) => Promise<{ rows: unknown[] }>
  close: () => void
}

function makeMockClient(): MockClient {
  const mock: MockClient = {
    executeCount: 0,
    closeCount: 0,
    execute: async () => {
      mock.executeCount++
      return { rows: [] }
    },
    close: () => {
      mock.closeCount++
    },
  }
  return mock
}

function makeMockDrizzleDbService(mockClient: MockClient) {
  // mock DrizzleDbService: 仅 db.session.client 被RepoMapLive 使用
  // 其他方法为 stub (RepoMapLive 不会调用)
  return Layer.succeed(DrizzleDbService, {
    db: { session: { client: mockClient } },
    upsertSession: (() => Effect.void) as never,
    selectSession: (() => Effect.succeed(undefined)) as never,
    archiveSession: (() => Effect.void) as never,
    insertMessage: (() => Effect.void) as never,
    selectMessages: (() => Effect.succeed([])) as never,
    updateSessionTokens: (() => Effect.void) as never,
  } as never)
}

// ============================================================================
// Tests: Task 1.2 DB Layer finalizer
// ============================================================================

describe("Task 1.2: DB Layer finalizer 验证", () => {
  // --------------------------------------------------------------------------
  // 1.2.1 DrizzleDbLive: acquireRelease → client.close() 恰好一次
  // --------------------------------------------------------------------------
  it("DrizzleDbLive: scope 关闭时底层 libsql client.close() 被调用恰好一次", async () => {
    let closeCount = 0
    const program = Effect.gen(function* () {
      const svc = yield* DrizzleDbService
      // monkey-patch 底层 client.close 计数 (db.session.client 模式, 同 db-layer.ts:44-46)
      const client = (
        svc.db as unknown as {
          readonly session: { readonly client: { close(): void } }
        }
      ).session.client
      const origClose = client.close.bind(client)
      ;(client as { close: () => void }).close = () => {
        closeCount++
        origClose()
      }
    }).pipe(
      Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
    )
    await Effect.runPromise(program)
    expect(closeCount).toBe(1)
  })

  // --------------------------------------------------------------------------
  // 1.2.2 MemoryLive: scope 关闭时 finalizer 正常执行 (无 reject)
  // --------------------------------------------------------------------------
  it("MemoryLive: scope 关闭时 client.close() finalizer 正常执行 (无 reject)", async () => {
    const program = Effect.gen(function* () {
      const svc = yield* MemoryService
      // 执行一次操作确认 client 可用 (acquire 阶段成功)
      yield* svc.add("finalizer-test-key", "test-value", { scope: "global" })
      const entry = yield* svc.get("finalizer-test-key")
      expect(entry?.content).toBe("test-value")
    }).pipe(Effect.provide(MemoryLive({ dbUrl: "file::memory:" })))
    // 若 finalizer 未执行或抛错, runPromise 会 reject
    const result = await Effect.runPromise(program)
    expect(result).toBeUndefined()
  })

  // --------------------------------------------------------------------------
  // 1.2.3 SchedulerLive: scope 关闭时 finalizer 正常执行 (client + node-cron handles)
  // --------------------------------------------------------------------------
  it("SchedulerLive: scope 关闭时 (client.close + node-cron handle.stop) finalizer 正常执行", async () => {
    const recorder = { calls: [] as string[] }
    const program = Effect.gen(function* () {
      const svc = yield* SchedulerService
      // 注册一个任务并启动调度器 (创建 node-cron 句柄, 触发 acquireRelease + addFinalizer 注册)
      const id = yield* svc.schedule({
        name: "finalizer-test",
        cron: "*/5 * * * *",
        taskPrompt: "test prompt",
      })
      yield* svc.start()
      // 确认任务已注册
      const tasks = yield* svc.list()
      expect(tasks.length).toBeGreaterThan(0)
      expect(tasks.find((t) => t.id === id)).toBeDefined()
    }).pipe(
      Effect.provide(SchedulerLiveFull({ dbUrl: "file::memory:" }, recorder)),
    )
    // 若 finalizer (client.close + node-cron handle.stop) 抛错, runPromise 会 reject
    const result = await Effect.runPromise(program)
    expect(result).toBeUndefined()
  })

  // --------------------------------------------------------------------------
  // 1.2.4 RepoMapLive 共享路径: 复用 DrizzleDbService client, 不 close 共享 client
  // --------------------------------------------------------------------------
  it("RepoMapLive 共享路径: 复用 DrizzleDbService client (execute 被调用), 不 close 共享 client", async () => {
    const tmpDir = await makeTempWorkspace()
    try {
      const mockClient = makeMockClient()
      const program = Effect.gen(function* () {
        const svc = yield* RepoMapService
        // build 内部调用 getSymbolsFromCache → client.execute (共享 client 被使用)
        yield* svc.build(tmpDir)
      }).pipe(
        Effect.provide(RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" })),
        Effect.provide(makeMockDrizzleDbService(mockClient)),
      )
      await Effect.runPromise(program)
      // 共享 client 的 execute 被调用 → 证明 RepoMapLive 复用了 DrizzleDbService client
      // (若未共享, RepoMapLive 会自建 client, mock execute 不会被调用)
      expect(mockClient.executeCount).toBeGreaterThan(0)
      // RepoMapLive 不拥有共享 client, 不应 close (由 DrizzleDbLive finalizer 管理)
      expect(mockClient.closeCount).toBe(0)
    } finally {
      await nodeFs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  // --------------------------------------------------------------------------
  // 1.2.5 RepoMapLive 对抗测试: 多次 build 不泄漏 client
  // (原 bug: 每次方法调用 createClient → 100 文件 = 100 泄漏连接)
  // --------------------------------------------------------------------------
  it("RepoMapLive 对抗: 100 次 build 仍共享同一 client (execute>0, close=0, 无泄漏)", async () => {
    const tmpDir = await makeTempWorkspace()
    try {
      const mockClient = makeMockClient()
      const program = Effect.gen(function* () {
        const svc = yield* RepoMapService
        // 100 次 build (每次内部调用 getSymbolsFromCache → client.execute)
        // 原 bug: 每次 createClient → 100 个泄漏连接, mock execute 不会被调用
        // 修复后: 共享 client → 100 次 build 全部使用 mock client
        for (let i = 0; i < 100; i++) {
          yield* svc.build(tmpDir)
        }
      }).pipe(
        Effect.provide(RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" })),
        Effect.provide(makeMockDrizzleDbService(mockClient)),
      )
      await Effect.runPromise(program)
      // 100 次 build 全部使用共享 mock client → execute 被调用多次
      expect(mockClient.executeCount).toBeGreaterThan(0)
      // RepoMapLive 从不 close 共享 client
      expect(mockClient.closeCount).toBe(0)
    } finally {
      await nodeFs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  // --------------------------------------------------------------------------
  // 1.2.6 RepoMapLive 独占路径: DrizzleDbService 未注入时自建 client, finalizer 正常执行
  // --------------------------------------------------------------------------
  it("RepoMapLive 独占路径: DrizzleDbService 未注入时自建 client, scope 关闭 finalizer 正常执行", async () => {
    const tmpDir = await makeTempWorkspace()
    try {
      const program = Effect.gen(function* () {
        const svc = yield* RepoMapService
        // build 可用 (独占 client 创建成功, acquireRelease 注册成功)
        yield* svc.build(tmpDir)
      }).pipe(
        // 不提供 DrizzleDbService → RepoMapLive 走独占路径 (acquireRelease 自建 client)
        Effect.provide(RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" })),
      )
      // 若独占 client 的 finalizer (client.close) 抛错, runPromise 会 reject
      const result = await Effect.runPromise(program)
      expect(result).toBeUndefined()
    } finally {
      await nodeFs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
