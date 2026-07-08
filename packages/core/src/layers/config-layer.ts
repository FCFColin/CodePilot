// ConfigService (Layer 装配) — 轻量内存实现
//
// 设计要点 (T3.5 #87 对齐 OpenCode 上游 Service/Layer 模式):
// - 历史 Layer 装配入口, 与 config/layer.ts 的 ConfigManager (完整配置加载) 区分
// - ConfigLive 为内存 Map 实现, 适用测试与默认装配; 生产请使用 ConfigManagerLive
// - T2.J.3: 由骨架 (Not implemented) 完善为可运行的内存实现
// - T3.5 #87: Context.Tag + Layer.effect + Service.of 三段式范式 (已具备)
// - T3.5 #88: 末尾声明 node = makeGlobalNode(...) (对齐 OpenCode 上游)
import { Context, Effect, Layer, Ref, Schema } from "effect"
import { makeGlobalNode } from "./layer-node"

export class ConfigError extends Schema.TaggedError<ConfigError>()("ConfigError", {
  message: Schema.String,
}) {}

export class ConfigService extends Context.Tag("ConfigService")<
  ConfigService,
  {
    readonly get: (key: string) => Effect.Effect<string, ConfigError>
    readonly set: (key: string, value: string) => Effect.Effect<void, ConfigError>
  }
>() {}

/**
 * ConfigLive — 内存 Map 实现 (T2.J.3 完善骨架)。
 *
 * - get: key 不存在时返回 ConfigError
 * - set: 写入内存 Map (无副作用持久化)
 * - 适用: 测试与默认装配; 生产请使用 ConfigManagerLive (config/layer.ts)
 */
export const ConfigLive = Layer.effect(
  ConfigService,
  Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, string>>(new Map())
    return ConfigService.of({
      get: (key) =>
        Ref.get(ref).pipe(
          Effect.flatMap((map) => {
            const v = map.get(key)
            if (v === undefined) return Effect.fail(new ConfigError({ message: `key not found: ${key}` }))
            return Effect.succeed(v)
          }),
        ),
      set: (key, value) =>
        Ref.update(ref, (map) => {
          const next = new Map(map)
          next.set(key, value)
          return next
        }),
    })
  }),
)

/**
 * ConfigNode — 依赖图节点声明 (T3.5 #88 对齐 OpenCode makeGlobalNode 范式)。
 *
 * - service: ConfigService (Context.Tag 标识)
 * - layer: ConfigLive (内部自动 pipe Layer.orDie)
 * - deps: [] (无外部依赖, 内存 Map 叶子节点)
 */
export const ConfigNode = makeGlobalNode({
  service: ConfigService,
  layer: ConfigLive,
  deps: [],
})
