import { Context, Effect, Layer, Ref } from "effect"
import { ConfigManager } from "../config/service"

const DEFAULT_PROVIDER = "sensenova"
const DEFAULT_MODEL = "sensenova-6.7-flash-lite"

export interface ProviderState {
  readonly provider: string
  readonly model: string
}

export class ProviderService extends Context.Tag("ProviderService")<
  ProviderService,
  {
    readonly getProvider: () => Effect.Effect<string>
    readonly setProvider: (name: string) => Effect.Effect<void>
    readonly getModel: () => Effect.Effect<string>
    readonly setModel: (model: string) => Effect.Effect<void>
    readonly getState: () => Effect.Effect<ProviderState>
  }
>() {}

export const ProviderServiceLive = Layer.effect(
  ProviderService,
  Effect.gen(function* () {
    const config = yield* ConfigManager
    const initial: ProviderState = yield* config.getCurrent().pipe(
      Effect.map((cfg) => {
        const p = cfg.providers[cfg.provider]
        return { provider: cfg.provider, model: p?.model ?? "" }
      }),
      Effect.catchTag("ConfigValidationError", () =>
        Effect.succeed({ provider: DEFAULT_PROVIDER, model: DEFAULT_MODEL }),
      ),
    )
    const ref = yield* Ref.make<ProviderState>({
      provider: initial.provider,
      model: initial.model,
    })
    return ProviderService.of({
      getProvider: () => Ref.get(ref).pipe(Effect.map((s) => s.provider)),
      setProvider: (name: string) =>
        Ref.update(ref, (s) => ({ ...s, provider: name })),
      getModel: () => Ref.get(ref).pipe(Effect.map((s) => s.model)),
      setModel: (model: string) =>
        Ref.update(ref, (s) => ({ ...s, model })),
      getState: () => Ref.get(ref),
    })
  }),
)
