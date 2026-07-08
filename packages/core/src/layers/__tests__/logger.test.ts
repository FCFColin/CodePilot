import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { LoggerService, LoggerLive } from "../logger-layer"

describe("LoggerService", () => {
  it("should log structured message", async () => {
    const program = Effect.gen(function* () {
      const logger = yield* LoggerService
      yield* logger.log({ component: "test" }, "test message")
    })
    const result = await Effect.runPromise(Effect.provide(program, LoggerLive))
    expect(result).toBeUndefined()
  })
})