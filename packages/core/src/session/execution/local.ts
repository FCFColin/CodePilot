/**
 * SessionExecutionLocal — 进程内 Session 执行协调器（bridge-benchmark-gaps-v1 Task 4）。
 *
 * 职责：管理 SessionRunner 的并发执行约束
 * - 同一 session 不可并发运行（多个 resume 调用通过 Deferred join 串行化）
 * - 不同 session 间并发（Ref<Map<sessionID, SessionRunCoordinator>> 维护）
 * - interrupt 通过 Queue.dropping(1) 传递信号（Effect.race 取消活跃 run）
 * - wake 通过 Queue.dropping(1) 触发新 turn（coalesced，容量 1）
 * - drain 在 session 退出时清理资源（取消活跃 run + 清空队列 + 标记 idle + 移除 coordinator）
 *
 * 设计参考：opencode/packages/core/src/session/execution/local.ts + run-coordinator.ts
 * CodePilot 化简：
 * - 用 Context.Tag("SessionExecutionLocal")<Self, Interface>() 模式（AGENTS.md）
 * - 错误用 Schema.TaggedError（SessionExecutionError）
 * - Live 用 Layer.effect（内部 Ref/Queue 副作用，非 Layer.succeed）
 * - per-session Queue.dropping(1) 传递 interrupt/wake 信号（dropping 策略 coalesce）
 * - Deferred 实现 join 语义（多个 resume 调用共享同一 run 的完成信号）
 * - Effect.uninterruptibleMask 保护 setup/teardown，restore 使 runLoop 可中断
 * - Effect.ensuring 作为安全网，保证 Deferred 在外部中断时也能 resolve（joiner 不挂起）
 *
 * 与 Open Code 的差异：
 * - Open Code 用 Coordinator<Key, E> 泛型 + FiberSet；CodePilot 用 per-session SessionRunCoordinator
 * - Open Code 的 drain 是 run 函数；CodePilot 的 drain 是清理函数（取消 + 清空 + 标记 idle）
 * - Open Code 用 LocationServiceMap 做远程路由占位；CodePilot 暂不需要（进程内 local）
 *
 * - 错误通道类型显式声明（AGENTS.md）
 * - Effect.uninterruptibleMask + Effect.ensuring 保证资源清理
 */
import { Context, Deferred, Effect, Layer, Queue, Ref } from "effect"
import { Schema } from "@effect/schema"
import { SessionRunner } from "../runner"

// ============================================================================
// SessionExecutionError — Schema.TaggedError（AGENTS.md 强制约束）
// ============================================================================

/** SessionExecution 操作失败（含 sessionId 与 message）。 */
export class SessionExecutionError extends Schema.TaggedError<SessionExecutionError>()(
  "SessionExecutionError",
  {
    message: Schema.String,
    sessionId: Schema.String,
  },
) {}

// ============================================================================
// SessionRunState — per-session 执行状态
// ============================================================================

/**
 * Session 执行状态。
 *
 * - idle: 未运行（可接受 resume/wake 触发新 run）
 * - running: 正在运行（接受 turn，interrupt 可中断）
 * - interrupted: 被中断（可 resume 恢复）
 * - paused: 显式暂停（预留，本切片未使用）
 * - done: 完成（预留，本切片未使用）
 */
export type SessionRunState = "idle" | "running" | "interrupted" | "paused" | "done"

// ============================================================================
// SessionExecution 接口
// ============================================================================

/**
 * SessionExecution 服务接口 — 管理 SessionRunner 的并发与生命周期。
 *
 * - active(sessionID): 查询该 session 是否有活跃执行
 * - interrupt(sessionID): 中断活跃执行（idle 时为 no-op）
 * - resume(sessionID): 启动执行（idle 时启动 / running 时 join）
 * - wake(sessionID): 注册新 work（running 时 coalesce / idle 时触发新 run）
 * - drain(sessionID): 退出时清理（取消活跃 run + 清空队列 + 标记 idle + 移除 coordinator）
 */
export interface SessionExecution {
  readonly active: (sessionID: string) => Effect.Effect<boolean>
  readonly interrupt: (sessionID: string) => Effect.Effect<void>
  readonly resume: (sessionID: string) => Effect.Effect<void, SessionExecutionError, SessionRunner>
  readonly wake: (sessionID: string) => Effect.Effect<void, never, SessionRunner>
  readonly drain: (sessionID: string) => Effect.Effect<void, SessionExecutionError>
}

// ============================================================================
// SessionExecutionLocal Service（Context.Tag 模式，AGENTS.md）
// ============================================================================

/**
 * SessionExecutionLocal — 进程内 Session 执行协调器 Service。
 *
 * Context.Tag 标识符 "SessionExecutionLocal" 项目内唯一（AGENTS.md）。
 * Live 实现见 SessionExecutionLocalLive（Layer.effect）。
 */
export class SessionExecutionLocal extends Context.Tag("SessionExecutionLocal")<
  SessionExecutionLocal,
  SessionExecution
>() {}

// ============================================================================
// SessionRunCoordinator — per-session 协调器
// ============================================================================

/**
 * Per-session 运行协调器。
 *
 * - state: 当前执行状态（Ref 包裹，原子读写）
 * - interruptQueue: dropping 容量 1，传递 interrupt 信号（coalesced）
 * - wakeQueue: dropping 容量 1，传递 wake 信号（coalesced，触发新 turn）
 * - make(): 启动一次 run（idle 时启动 / running 时 join 当前 run）
 *
 * join 语义：多个并发 make() 调用共享同一活跃 run 的 Deferred，
 * 首个调用执行 run loop，后续调用 await Deferred 完成后返回。
 */
export interface SessionRunCoordinator {
  readonly state: Ref.Ref<SessionRunState>
  readonly interruptQueue: Queue.Queue<void>
  readonly wakeQueue: Queue.Queue<void>
  readonly make: () => Effect.Effect<void, SessionExecutionError>
}

// ============================================================================
// makeSessionRunCoordinator — 创建 per-session 协调器
// ============================================================================

/**
 * 创建 per-session SessionRunCoordinator。
 *
 * 从环境解析 SessionRunner（捕获到闭包），创建 state/interruptQueue/wakeQueue。
 * make() 内部用 Deferred 实现 join 语义，用 Effect.race(run, interruptQueue.take)
 * 实现可中断的 run loop。
 *
 * R 通道为 SessionRunner（捕获 runner 服务）。
 */
export const makeSessionRunCoordinator = (
  sessionID: string,
): Effect.Effect<SessionRunCoordinator, never, SessionRunner> =>
  Effect.gen(function* () {
    const runner = yield* SessionRunner
    const state = yield* Ref.make<SessionRunState>("idle")
    const interruptQueue = yield* Queue.dropping<void>(1)
    const wakeQueue = yield* Queue.dropping<void>(1)

    // 活跃 run 的完成信号（undefined = idle；Deferred = running，joiner await 它）
    const activeDeferred = yield* Ref.make<
      Deferred.Deferred<void, SessionExecutionError> | undefined
    >(undefined)

    // ── runLoop：drain 一个 session 的 pending work，可被 interrupt 中断 ──────
    // 返回 "done"（自然完成）或 "interrupted"（被 interrupt 信号中断）。
    const runLoop: Effect.Effect<"done" | "interrupted", never> = Effect.gen(function* () {
      // 清除上一次 run 残留的 interrupt 信号（避免 stale interrupt 立即中断新 run）
      yield* Queue.poll(interruptQueue)

      // 循环：run 一轮 → 检查 wake（有 pending 则继续，否则结束）
      while (true) {
        // race：run 完成 vs interrupt 信号（loser 被 Effect.race 中断）
        const winner = yield* runner
          .run({ sessionID, force: false })
          .pipe(
            // either：将 RunError 转为 Left（run 失败不阻断 race，视为 "done"）
            Effect.either,
            Effect.as("done" as const),
            Effect.race(
              Queue.take(interruptQueue).pipe(Effect.as("interrupted" as const)),
            ),
          )

        if (winner === "interrupted") return "interrupted"

        // run 自然完成 → 检查 wakeQueue（dropping 容量 1，coalesced）
        const wakeOpt = yield* Queue.poll(wakeQueue)
        if (wakeOpt._tag === "None") return "done"
        // wake pending → 循环再 run 一轮（force=false，SessionRunner 自行判断是否有 pending）
      }
    })

    // ── make：启动或 join 一次 run ──────────────────────────────────────────
    const make = (): Effect.Effect<void, SessionExecutionError> =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          // join：若已有活跃 run，await 其完成（Ref.get/Deferred.make/Ref.set 均同步，
          // uninterruptibleMask 保证 check-and-claim 原子，无 fiber 交错）
          const existing = yield* Ref.get(activeDeferred)
          if (existing !== undefined) {
            return yield* restore(Deferred.await(existing))
          }

          // claim：创建 Deferred 并标记 running
          const done = yield* Deferred.make<void, SessionExecutionError>()
          yield* Ref.set(activeDeferred, done)
          yield* Ref.set(state, "running")

          // run（restorable — 可被 interrupt 中断）
          const outcome = yield* restore(runLoop).pipe(
            Effect.catchAllCause((cause) =>
              Effect.gen(function* () {
                yield* Effect.logError(
                  `[SessionExecution] run loop crashed (sessionId=${sessionID})`,
                  cause,
                ).pipe(Effect.annotateLogs({ sessionID }))
                return "interrupted" as const
              }),
            ),
          )

          // settle：更新 state + 清除 activeDeferred + resolve Deferred
          yield* Ref.set(
            state,
            outcome === "interrupted" ? "interrupted" : "idle",
          )
          yield* Ref.set(activeDeferred, undefined)
          yield* Deferred.succeed(done, undefined)
        }),
      ).pipe(
        // 安全网：外部中断（Fiber.interrupt）时保证 Deferred resolve，joiner 不挂起
        Effect.ensuring(
          Effect.gen(function* () {
            const current = yield* Ref.get(activeDeferred)
            if (current !== undefined) {
              yield* Ref.set(activeDeferred, undefined)
              yield* Ref.set(state, "idle")
              yield* Deferred.succeed(current, undefined).pipe(
                Effect.catchAllCause(() => Effect.void),
              )
            }
          }),
        ),
      )

    return { state, interruptQueue, wakeQueue, make }
  })

// ============================================================================
// SessionExecutionLocalLive — Live Layer（Layer.effect）
// ============================================================================

/**
 * SessionExecutionLocalLive — 进程内 Session 执行协调器 Live Layer。
 *
 * 用 Layer.effect（非 Layer.succeed，因为内部有 Ref/Queue 副作用）。
 *
 * 内部状态：Ref<Map<sessionID, SessionRunCoordinator>>（多 session 并发，per-session 串行）。
 *
 * 路由策略：process-global routing for implicit-local Locations
 * - 同一 sessionID 的多个 resume 调用串行化（Deferred join）
 * - 不同 sessionID 并行（各自独立 coordinator）
 *
 * Layer 依赖（R）: SessionRunner（makeSessionRunCoordinator 需要解析 SessionRunner 服务）。
 */
export const SessionExecutionLocalLive: Layer.Layer<
  SessionExecutionLocal,
  never,
  SessionRunner
> = Layer.effect(
  SessionExecutionLocal,
  Effect.gen(function* () {
    // per-session 协调器注册表（Map<sessionID, SessionRunCoordinator>）
    const coordinators = yield* Ref.make<Map<string, SessionRunCoordinator>>(
      new Map(),
    )

    // ── getOrCreate：获取或创建 per-session coordinator ─────────────────────
    const getOrCreate = (
      sessionID: string,
    ): Effect.Effect<SessionRunCoordinator, never, SessionRunner> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(coordinators)
        const existing = map.get(sessionID)
        if (existing) return existing
        const coord = yield* makeSessionRunCoordinator(sessionID)
        yield* Ref.update(coordinators, (m) => {
          const next = new Map(m)
          next.set(sessionID, coord)
          return next
        })
        return coord
      })

    // ── active：查询 session 是否有活跃执行 ──────────────────────────────────
    const active = (sessionID: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(coordinators)
        const coord = map.get(sessionID)
        if (!coord) return false
        const s = yield* Ref.get(coord.state)
        return s === "running" || s === "interrupted"
      })

    // ── interrupt：中断活跃执行（idle 时为 no-op）────────────────────────────
    // 通过 interruptQueue 传递信号，runLoop 的 Effect.race 会取消活跃 run。
    const interrupt = (sessionID: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(coordinators)
        const coord = map.get(sessionID)
        if (!coord) return // idle — no-op
        // dropping 容量 1：多次 interrupt 自动 coalesce
        yield* Queue.offer(coord.interruptQueue, undefined).pipe(
          Effect.catchAllCause(() => Effect.void),
        )
      })

    // ── resume：启动执行（idle 时启动 / running 时 join）────────────────────
    const resume = (
      sessionID: string,
    ): Effect.Effect<void, SessionExecutionError, SessionRunner> =>
      Effect.gen(function* () {
        const coord = yield* getOrCreate(sessionID)
        yield* coord.make()
      })

    // ── wake：注册新 work（触发新 turn）──────────────────────────────────────
    // running 时：offer 到 wakeQueue，runLoop 在当前 turn 后检查并继续。
    // idle/interrupted 时：offer 到 wakeQueue + forkDaemon 触发新 run。
    const wake = (sessionID: string): Effect.Effect<void, never, SessionRunner> =>
      Effect.gen(function* () {
        const coord = yield* getOrCreate(sessionID)
        // dropping 容量 1：多次 wake 自动 coalesce
        yield* Queue.offer(coord.wakeQueue, undefined).pipe(
          Effect.catchAllCause(() => Effect.void),
        )
        // 若 idle/interrupted，fire-and-forget 触发新 run
        const s = yield* Ref.get(coord.state)
        if (s === "idle" || s === "interrupted") {
          yield* coord
            .make()
            .pipe(
              Effect.catchAllCause((cause) =>
                Effect.logError(
                  `[SessionExecution] wake-triggered run failed (sessionId=${sessionID})`,
                  cause,
                ).pipe(Effect.annotateLogs({ sessionID })),
              ),
              Effect.forkDaemon,
            )
        }
      })

    // ── drain：退出时清理（取消活跃 run + 清空队列 + 标记 idle + 移除 coordinator）──
    const drain = (
      sessionID: string,
    ): Effect.Effect<void, SessionExecutionError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(coordinators)
        const coord = map.get(sessionID)
        if (!coord) return
        // 1. 取消活跃 run（interrupt 信号触发 race 中断）
        yield* Queue.offer(coord.interruptQueue, undefined).pipe(
          Effect.catchAllCause(() => Effect.void),
        )
        // 2. 清空 wake queue（避免 stale wake 触发新 run）
        yield* Queue.poll(coord.wakeQueue)
        // 3. 标记 state = idle
        yield* Ref.set(coord.state, "idle")
        // 4. 移除 coordinator（释放引用，后续 active 返回 false）
        yield* Ref.update(coordinators, (m) => {
          const next = new Map(m)
          next.delete(sessionID)
          return next
        })
      })

    return SessionExecutionLocal.of({
      active,
      interrupt,
      resume,
      wake,
      drain,
    })
  }),
)
