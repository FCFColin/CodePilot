import { Context, Effect, Layer } from "effect"

export class ConfigError {
  readonly _tag = "ConfigError"
  constructor(readonly message: string) {}
}

export class ConfigService extends Context.Tag("ConfigService")<
  ConfigService,
  {
    readonly get: (key: string) => Effect.Effect<string, ConfigError>
    readonly set: (key: string, value: string) => Effect.Effect<void, ConfigError>
  }
>() {}

export const ConfigLive = Layer.succeed(
  ConfigService,
  {
    get: (key) => Effect.fail(new ConfigError("Not implemented: " + key)),
    set: (key) => Effect.fail(new ConfigError("Not implemented: " + key)),
  }
)