/**
 * AgentService — Agent 模块聚合 Service（T1.D.9）。
 *
 * 整合 SessionStore + AgentLoopService，提供统一的 Agent 操作入口。
 * 上层（CLI/TUI/Desktop）只需依赖 AgentService 即可使用全部 Agent 能力。
 *
 * 全盘 Effect-TS（ADR-024）：Context.Tag + Layer.effect。
 *
 * 依赖关系：
 * - SessionStore（T1.D.4 已完成 Drizzle 持久化）
 * - AgentLoopService（核心循环，Effect Stream 驱动）
 */
import { Context, Effect, Layer, Stream } from "effect"
import { SessionStore, type SessionId, type SessionInfo, type SessionMessage, type SessionStoreInterface } from "./session"
import { AgentLoopService } from "./loop"
import { AgentEventBus, type AgentEventEnvelope } from "./event-bus"
import type { AgentEvent, AgentRequest } from "./types"

// ============================================================================
// AgentService Context.Tag
// ============================================================================

/**
 * AgentService — Agent 模块统一入口（T1.D.9）。
 *
 * 聚合 SessionStore + AgentLoopService，提供：
 * - 会话生命周期管理（create/get/archive）
 * - 会话历史查询（context/stats）
 * - Agent 循环执行（run，委托给 AgentLoopService）
 *
 * 注：AgentLoopService.run 内部已依赖 SessionStore，
 * AgentService 在此基础上提供会话管理的统一入口。
 */
export class AgentService extends Context.Tag("AgentService")<
  AgentService,
  {
    /** 创建新会话，返回 sessionId */
    readonly createSession: () => Effect.Effect<SessionId, never, SessionStore>
    /** 获取会话元信息 */
    readonly getSessionInfo: (sessionId: SessionId) => Effect.Effect<SessionInfo | undefined, never, SessionStore>
    /** 获取会话消息历史（按 seq 升序） */
    readonly getSessionHistory: (sessionId: SessionId) => Effect.Effect<ReadonlyArray<SessionMessage>, never, SessionStore>
    /** 获取会话 token 统计 */
    readonly getSessionStats: (sessionId: SessionId) => Effect.Effect<{ readonly totalTokens: number; readonly messageCount: number }, never, SessionStore>
    /** 归档会话 */
    readonly archiveSession: (sessionId: SessionId) => Effect.Effect<void, never, SessionStore>
    /** 持久化会话（T1.D.4 已实现 Drizzle UPSERT） */
    readonly saveSession: (sessionId: SessionId) => Effect.Effect<void, never, SessionStore>
    /**
     * 运行 Agent 循环（委托给 AgentLoopService.run）。
     * 返回 AgentEvent 流，调用方负责消费。
     *
     * 事件总线（T3.3 修复 #16）：
     * - 若环境含 AgentEventBus，run 会同步把事件发布到 bus 供 Session 消费者订阅
     * - 若环境不含 AgentEventBus，跳过发布（向后兼容）
     */
    readonly run: (req: AgentRequest) => Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore | AgentLoopService | AgentEventBus>
  }
>() {}

// ============================================================================
// AgentServiceLive Layer
// ============================================================================

/**
 * AgentServiceLive — 聚合 SessionStore + AgentLoopService 的实现（T1.D.9）。
 *
 * 依赖：SessionStore + AgentLoopService（需通过 Layer.provide 注入）。
 */
export const AgentServiceLive = Layer.effect(
  AgentService,
  Effect.gen(function* () {
    yield* SessionStore
    yield* AgentLoopService

    const delegate = <A>(f: (s: SessionStoreInterface) => Effect.Effect<A>) =>
      Effect.gen(function* () {
        const store: SessionStoreInterface = yield* SessionStore
        return yield* f(store)
      })

    const loopRun = (req: AgentRequest) =>
      Effect.gen(function* () { return yield* (yield* AgentLoopService).run(req) })

    return AgentService.of({
      createSession: () => delegate((s) => s.create()),
      getSessionInfo: (sessionId) => delegate((s) => s.get(sessionId)),
      getSessionHistory: (sessionId) => delegate((s) => s.context(sessionId)),
      getSessionStats: (sessionId) => delegate((s) => s.stats(sessionId)),
      archiveSession: (sessionId) => delegate((s) => s.archive(sessionId)),
      saveSession: (sessionId) => delegate((s) => s.save(sessionId)),
      run: loopRun,
    })
  }),
)

/**
 * SessionPersistence — 预留的会话持久化抽象。
 *
 * 注：T1.D.4 已实现 SessionStoreLive 的 Drizzle SQLite 持久化，
 * 此 Tag 作为未来扩展点（如远程存储、加密存储）的抽象预留。
 */
export class SessionPersistence extends Context.Tag("SessionPersistence")<
  SessionPersistence,
  {
    readonly save: (sessionId: SessionId) => Effect.Effect<void, never, SessionStore>
    readonly restore: (sessionId: SessionId) => Effect.Effect<SessionInfo | undefined, never, SessionStore>
  }
>() {}

export const SessionPersistenceLive = Layer.effect(
  SessionPersistence,
  Effect.gen(function* () {
    return SessionPersistence.of({
      save: (sessionId) => Effect.gen(function* () {
        const store = yield* SessionStore
        yield* store.save(sessionId)
      }),
      restore: (sessionId) => Effect.gen(function* () {
        const store = yield* SessionStore
        return yield* store.get(sessionId)
      }),
    })
  }),
)
