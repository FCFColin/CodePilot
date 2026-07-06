import { Context, Effect, Layer } from "effect"

export class LoggerService extends Context.Tag("LoggerService")<
  LoggerService,
  {
    readonly info: (msg: string) => Effect.Effect<void>
    readonly error: (msg: string) => Effect.Effect<void>
    readonly debug: (msg: string) => Effect.Effect<void>
  }
>() {}

export const LoggerLive = Layer.succeed(
  LoggerService,
  {
    info: (msg) => Effect.sync(() => console.log("[INFO] " + msg)),
    error: (msg) => Effect.sync(() => console.error("[ERROR] " + msg)),
    debug: (msg) => Effect.sync(() => console.debug("[DEBUG] " + msg)),
  }
)