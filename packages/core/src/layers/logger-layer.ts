// LoggerService (Layer 装配) — 结构化日志 console 实现
//
// 设计要点 (T3.5 #87 对齐 OpenCode 上游 Service/Layer 模式):
// - Context.Tag + Layer.effect + Service.of 三段式范式 (对齐 config-layer / db-layer)
// - 旧版 Layer.succeed 已改为 Layer.effect (audit-v2 §D.1 差异 3)
// - 末尾声明 node = makeGlobalNode(...) (audit-v2 §D.1 差异 2, 对齐 OpenCode 上游)
// - P2-D10.3.1: 接口升级为结构化日志 (fields + msg), 实现输出 JSON 单行
import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "./layer-node"

export class LoggerService extends Context.Tag("LoggerService")<
  LoggerService,
  {
    readonly log: (fields: Record<string, unknown>, msg: string) => Effect.Effect<void>
    readonly warn: (fields: Record<string, unknown>, msg: string) => Effect.Effect<void>
    readonly error: (fields: Record<string, unknown>, msg: string) => Effect.Effect<void>
    readonly debug: (fields: Record<string, unknown>, msg: string) => Effect.Effect<void>
  }
>() {}

/**
 * LoggerLive — 结构化 JSON console 实现 (P2-D10.3.1)。
 *
 * - 输出格式: 每行一个 JSON 对象 ({ level, msg, ...fields, ts })
 * - 旧版使用 Layer.succeed (无 Effect 上下文, 无法 yield* 其他 Service)
 * - 新版使用 Layer.effect + LoggerService.of, 与 config-layer / db-layer 一致
 * - 无外部依赖 (deps: []), 可作为依赖图叶子节点
 */
export const LoggerLive = Layer.effect(
  LoggerService,
  Effect.gen(function* () {
    const emit = (level: string, fields: Record<string, unknown>, msg: string) =>
      Effect.sync(() =>
        console[({ error: "error", warn: "warn" } as Record<string, "error" | "warn" | "log">)[level] ?? "log"](
          JSON.stringify({ level, msg, ...fields, ts: Date.now() }),
        ),
      )
    return LoggerService.of({
      log: (fields, msg) => emit("info", fields, msg),
      warn: (fields, msg) => emit("warn", fields, msg),
      error: (fields, msg) => emit("error", fields, msg),
      debug: (fields, msg) => emit("debug", fields, msg),
    })
  }),
)

/**
 * LoggerNode — 依赖图节点声明 (T3.5 #88 对齐 OpenCode makeGlobalNode 范式)。
 *
 * - service: LoggerService (Context.Tag 标识)
 * - layer: LoggerLive (内部自动 pipe Layer.orDie)
 * - deps: [] (无外部依赖, 叶子节点)
 */
export const LoggerNode = makeGlobalNode({
  service: LoggerService,
  layer: LoggerLive,
  deps: [],
})
