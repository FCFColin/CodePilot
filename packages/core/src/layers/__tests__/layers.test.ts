// Layer 装配单测 — T2.J.3
// 验证 layers/ 目录内三个 Live Layer 与 AppBaseLive 聚合装配可运行
import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { ConfigService, ConfigLive, ConfigError } from "../config-layer"
import { LoggerService, LoggerLive } from "../logger-layer"
import { DbService, DbLive, DbError } from "../db-layer"
import { AppBaseLive } from "../index"

describe("ConfigLive (T2.J.3 完善骨架)", () => {
  it("set/get 可读写内存配置", async () => {
    const program = Effect.gen(function* () {
      const cfg = yield* ConfigService
      yield* cfg.set("k1", "v1")
      return yield* cfg.get("k1")
    })
    const result = await Effect.runPromise(Effect.provide(program, ConfigLive))
    expect(result).toBe("v1")
  })

  it("get 不存在的 key 返回 ConfigError", async () => {
    const program = Effect.gen(function* () {
      const cfg = yield* ConfigService
      return yield* cfg.get("missing")
    })
    // 注意: ConfigError 是普通 class (非 Schema.TaggedErrorClass), 用 fail 捕获 _tag
    const result = await Effect.runPromiseExit(Effect.provide(program, ConfigLive))
    expect(result._tag).toBe("Failure")
    if (result._tag === "Failure") {
      expect(result.cause._tag).toBe("Fail")
    }
  })
})

describe("LoggerLive", () => {
  it("log/warn/error/debug 不抛错", async () => {
    const program = Effect.gen(function* () {
      const logger = yield* LoggerService
      yield* logger.log({}, "test info")
      yield* logger.warn({}, "test warn")
      yield* logger.error({}, "test error")
      yield* logger.debug({}, "test debug")
    })
    const result = await Effect.runPromise(Effect.provide(program, LoggerLive))
    expect(result).toBeUndefined()
  })
})

describe("DbLive (T2.J.3 完善骨架)", () => {
  it("db 字段为 Drizzle Database 实例", async () => {
    const program = Effect.gen(function* () {
      const db = yield* DbService
      return typeof db.db
    })
    const result = await Effect.runPromise(Effect.provide(program, DbLive))
    expect(result).toBe("object")
  })

  it("query 执行 SELECT 1 返回行", async () => {
    const program = Effect.gen(function* () {
      const db = yield* DbService
      const rows = yield* db.query<{ "1": number }>("SELECT 1")
      return rows
    })
    const rows = await Effect.runPromise(Effect.provide(program, DbLive))
    expect(Array.isArray(rows)).toBe(true)
    expect(rows.length).toBeGreaterThan(0)
  })

  it("query 执行 DDL + INSERT + SELECT 完整流程", async () => {
    const program = Effect.gen(function* () {
      const db = yield* DbService
      yield* db.query("CREATE TABLE IF NOT EXISTS t2j3_test (id INTEGER PRIMARY KEY, val TEXT)")
      yield* db.query("INSERT INTO t2j3_test (val) VALUES (?)", ["hello"])
      const rows = yield* db.query<{ val: string }>("SELECT val FROM t2j3_test")
      return rows
    })
    const rows = await Effect.runPromise(Effect.provide(program, DbLive))
    expect(Array.isArray(rows)).toBe(true)
    // 容错: 不同驱动返回行结构不同, 至少应返回非空数组或含 hello 的行
    const flat = JSON.stringify(rows)
    expect(flat.includes("hello")).toBe(true)
  })
})

describe("AppBaseLive 聚合装配 (T2.J.3)", () => {
  it("三个 Service 同时装配可运行", async () => {
    const program = Effect.gen(function* () {
      const cfg = yield* ConfigService
      const logger = yield* LoggerService
      const db = yield* DbService
      yield* cfg.set("app", "codepilot")
      yield* logger.log({}, "app base live initialized")
      const cfgVal = yield* cfg.get("app")
      const dbType = typeof db.db
      return { cfgVal, dbType }
    })
    const result = await Effect.runPromise(Effect.provide(program, AppBaseLive))
    expect(result.cfgVal).toBe("codepilot")
    expect(result.dbType).toBe("object")
  })
})
