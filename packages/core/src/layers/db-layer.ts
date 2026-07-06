import { Context, Effect, Layer } from "effect"
import type { Database } from "../db/sql"

export class DbError {
  readonly _tag = "DbError"
  constructor(readonly message: string) {}
}

export class DbService extends Context.Tag("DbService")<
  DbService,
  {
    readonly db: Database
    readonly query: <T>(sql: string, params?: unknown[]) => Effect.Effect<T[], DbError>
  }
>() {}

export const DbLive = Layer.effect(
  DbService,
  Effect.sync(() => {
    throw new Error("DbLive not implemented - see T1.5 Drizzle Schema")
  })
)