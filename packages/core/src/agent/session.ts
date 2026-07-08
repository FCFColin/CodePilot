/**
 * Session V2 — CodePilot 协议栈的会话管理（DP-09 决策）。
 *
 * 设计来源：opencode-temp/repo/packages/core/src/session/ (CodePilot 原版)
 * - Context.Tag + Service 模式
 * - SessionId branded 类型
 * - SessionMessage 类型化消息
 * - SessionStoreLive: Drizzle SQLite 持久化（T1.D.4 修复 P1-D04/K05）
 * - SessionStoreTestLive: in-memory 实现（测试与开发用）
 *
 * 全盘 Effect-TS（ADR-024）：所有方法返回 Effect。
 *
 * T1.D.4 修复（P1-D04 / P1-K05）:
 * - save() 不再是 no-op: UPSERT session 表(含 tokens/updatedAt)
 * - append() 即时写入 session_message 表(持久化)
 * - create() 即时写入 session 表(持久化)
 * - 重启后通过 get()/context() 可从数据库恢复会话
 * - 旧 in-memory 实现重命名为 SessionStoreTestLive
 */
import { Context, Effect, Layer, Ref } from "effect"
import { DrizzleDbService, DrizzleDbError } from "../db/drizzle-db-service"
import type { session as sessionTable, sessionMessage as sessionMessageTable } from "../db/schema"
import type { ToolCall, ToolResult } from "./types"

// ============================================================================
// Session ID（branded string）
// ============================================================================

declare const __SessionIdBrand: unique symbol
/** 会话标识符（branded string）。 */
export type SessionId = string & { readonly [__SessionIdBrand]: true }

/** 构造 SessionId（无运行时开销）。 */
export function makeSessionId(s: string): SessionId {
  return s as SessionId
}

// ============================================================================
// Session Message
// ============================================================================

/** 消息角色。 */
export type MessageRole = "user" | "assistant" | "system" | "tool"

/** Session 中存储的消息（结构化）。 */
export interface SessionMessage {
  readonly id: string
  readonly sessionId: SessionId
  readonly role: MessageRole
  readonly content: string
  readonly thinking?: string
  readonly toolCalls?: ReadonlyArray<ToolCall>
  readonly toolResults?: ReadonlyArray<ToolResult>
  /** 单调递增的序列号（用于 history 加载与 revert）。 */
  readonly seq: number
  readonly createdAt: number
}

/** Session 元信息。 */
export interface SessionInfo {
  readonly id: SessionId
  readonly title: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly archivedAt?: number
  /** 累积 token 使用。 */
  readonly tokens: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cacheRead: number
    readonly cacheWrite: number
  }
}

// ============================================================================
// SessionStore Service（CodePilot V2 Context.Tag 模式）
// ============================================================================

/** SessionStore 服务接口。 */
export interface SessionStoreInterface {
  /** 创建新 session，返回其 id。 */
  readonly create: () => Effect.Effect<SessionId>
  /** 获取 session 元信息。 */
  readonly get: (sessionId: SessionId) => Effect.Effect<SessionInfo | undefined>
  /** 追加一条消息。 */
  readonly append: (msg: Omit<SessionMessage, "id" | "seq" | "createdAt">) => Effect.Effect<SessionMessage>
  /** 获取 session 的全部消息（按 seq 升序，用于构建 LLM 上下文）。 */
  readonly context: (sessionId: SessionId) => Effect.Effect<ReadonlyArray<SessionMessage>>
  /** 获取 session 累积 token 统计。 */
  readonly stats: (sessionId: SessionId) => Effect.Effect<{ readonly totalTokens: number; readonly messageCount: number }>
  /** 持久化（Drizzle 版本 UPSERT session 表;in-memory 版本为 no-op）。 */
  readonly save: (sessionId: SessionId) => Effect.Effect<void>
  /** 归档 session。 */
  readonly archive: (sessionId: SessionId) => Effect.Effect<void>
}

/** SessionStore Service（CodePilot V2 Context.Tag 模式，全盘 Effect-TS）。 */
export class SessionStore extends Context.Tag("SessionStore")<
  SessionStore,
  SessionStoreInterface
>() {}

// ============================================================================
// 工具函数:SessionMessage ↔ DB row 转换
// ============================================================================

function calculateStats(messages: ReadonlyArray<{ role: string; content: string }>) {
  const tokens = messages.reduce(
    (acc, m) => {
      const t = Math.ceil(m.content.length / 4)
      return m.role === "assistant" ? { ...acc, output: acc.output + t } : { ...acc, input: acc.input + t }
    },
    { input: 0, output: 0 },
  )
  return { totalTokens: tokens.input + tokens.output, messageCount: messages.length } as const
}

function rowToMessage(
  row: typeof sessionMessageTable.$inferSelect,
): SessionMessage {
  return {
    id: row.id,
    sessionId: makeSessionId(row.sessionId),
    role: row.role as MessageRole,
    content: row.content,
    thinking: row.thinking ?? undefined,
    toolCalls: (row.toolCallsJson && row.toolCallsJson !== "[]")
      ? (JSON.parse(row.toolCallsJson) as ReadonlyArray<ToolCall>)
      : undefined,
    toolResults: (row.toolResultsJson && row.toolResultsJson !== "[]")
      ? (JSON.parse(row.toolResultsJson) as ReadonlyArray<ToolResult>)
      : undefined,
    seq: row.seq,
    createdAt: row.createdAt,
  }
}

function rowToInfo(row: typeof sessionTable.$inferSelect): SessionInfo {
  return {
    id: makeSessionId(row.id),
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    archivedAt: row.archivedAt ?? undefined,
    tokens: {
      input: row.tokensInput,
      output: row.tokensOutput,
      reasoning: row.tokensReasoning,
      cacheRead: row.tokensCacheRead,
      cacheWrite: row.tokensCacheWrite,
    },
  }
}

// ============================================================================
// SessionStoreLive — Drizzle SQLite 持久化 Layer（T1.D.4 修复）
// ============================================================================

interface LiveState {
  /** 每个 session 的 seqCounter(内存中维护,确保 append 时 seq 单调递增)。 */
  readonly seqCounters: Map<string, number>
  /** 每个 session 的累积 tokens(内存缓存,save 时 UPSERT 到 DB)。 */
  readonly tokenCache: Map<string, {
    input: number
    output: number
    reasoning: number
    cacheRead: number
    cacheWrite: number
  }>
}

/**
 * SessionStoreLive — Drizzle SQLite 持久化实现。
 *
 * 依赖: DrizzleDbService (由 makeDrizzleDbLive 提供)
 *
 * 持久化策略:
 * - create(): INSERT 到 session 表(即时持久化)
 * - append(): INSERT 到 session_message 表 + UPDATE session.updatedAt(即时持久化)
 * - save(): UPSERT session 表(含 tokens,确保元信息持久化;非 no-op)
 * - get()/context(): SELECT 从 DB 读取
 * - archive(): UPDATE session.archivedAt
 * - stats(): 基于 context() 读取的消息估算(与 in-memory 版本一致)
 *
 * 重启恢复: 重新装配 Layer 后,通过 get(sid)/context(sid) 可读取历史数据。
 */
export const SessionStoreLive = Layer.effect(
  SessionStore,
  Effect.gen(function* () {
    const dbService = yield* DrizzleDbService
    const state = yield* Ref.make<LiveState>({
      seqCounters: new Map(),
      tokenCache: new Map(),
    })

    const db = <A>(effect: Effect.Effect<A, DrizzleDbError>): Effect.Effect<A, DrizzleDbError> => effect

    const zeroTokens = () => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })

    const upsertSession = (id: string, tokens: ReturnType<typeof zeroTokens>, updatedAt: number) =>
      db(dbService.upsertSession({
        id,
        title: `Session ${id}`,
        provider: "",
        model: "",
        tokensInput: tokens.input,
        tokensOutput: tokens.output,
        tokensReasoning: tokens.reasoning,
        tokensCacheRead: tokens.cacheRead,
        tokensCacheWrite: tokens.cacheWrite,
        archivedAt: null,
        updatedAt,
      }))

    const create = Effect.fn("SessionStore.create")(function* () {
      const id = makeSessionId(`sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      const now = Date.now()

      yield* db(dbService.upsertSession({
        id,
        title: `Session ${now}`,
        provider: "",
        model: "",
        tokensInput: 0,
        tokensOutput: 0,
        tokensReasoning: 0,
        tokensCacheRead: 0,
        tokensCacheWrite: 0,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      }))

      yield* Ref.update(state, (s) => {
        const seqCounters = new Map(s.seqCounters)
        seqCounters.set(id, 0)
        const tokenCache = new Map(s.tokenCache)
        tokenCache.set(id, zeroTokens())
        return { ...s, seqCounters, tokenCache }
      })

      return id
    })

    const get = Effect.fn("SessionStore.get")(function* (sessionId: SessionId) {
      const row = yield* db(dbService.selectSession(sessionId))
      if (!row) return undefined
      return rowToInfo(row)
    })

    const append = Effect.fn("SessionStore.append")(
      function* (msg: Omit<SessionMessage, "id" | "seq" | "createdAt">) {
        // 重启恢复:若 seqCounters 中无此 session,从 DB 读取最大 seq 初始化
        // (确保 seq 跨 Layer 重启仍单调递增)
        const currentState = yield* Ref.get(state)
        if (!currentState.seqCounters.has(msg.sessionId)) {
          const existingMsgs = yield* db(dbService.selectMessages(msg.sessionId))
          const maxSeq = existingMsgs.reduce((max, m) => Math.max(max, m.seq), 0)
          yield* Ref.update(state, (s) => {
            const seqCounters = new Map(s.seqCounters)
            seqCounters.set(msg.sessionId, maxSeq)
            return { ...s, seqCounters }
          })
        }

        const seq = yield* Ref.modify(state, (s) => {
          const current = s.seqCounters.get(msg.sessionId) ?? 0
          const next = current + 1
          const seqCounters = new Map(s.seqCounters)
          seqCounters.set(msg.sessionId, next)
          return [next, { ...s, seqCounters }] as const
        })

        const now = Date.now()
        const newMsg: SessionMessage = {
          ...msg,
          id: `msg-${seq}-${now}-${Math.random().toString(36).slice(2, 6)}`,
          seq,
          createdAt: now,
        }

        // 即时持久化: INSERT session_message
        yield* db(dbService.insertMessage({
          id: newMsg.id,
          sessionId: msg.sessionId,
          role: msg.role,
          content: msg.content,
          thinking: msg.thinking ?? null,
          toolCallsJson: msg.toolCalls ? JSON.stringify(msg.toolCalls) : "[]",
          toolResultsJson: msg.toolResults ? JSON.stringify(msg.toolResults) : "[]",
          seq,
          createdAt: now,
        }))

        // 更新内存中的 token 缓存(粗略估算:每字符 ~0.25 token)
        const msgTokens = Math.ceil(msg.content.length / 4)
        yield* Ref.update(state, (s) => {
          const tokenCache = new Map(s.tokenCache)
          const current = tokenCache.get(msg.sessionId) ?? zeroTokens()
          if (msg.role === "assistant") {
            tokenCache.set(msg.sessionId, { ...current, output: current.output + msgTokens })
          } else {
            tokenCache.set(msg.sessionId, { ...current, input: current.input + msgTokens })
          }
          return { ...s, tokenCache }
        })

        const tokenCache = yield* Ref.get(state)
        const tokens = tokenCache.tokenCache.get(msg.sessionId) ?? zeroTokens()
        yield* upsertSession(msg.sessionId, tokens, now)

        return newMsg
      },
    )

    const context = Effect.fn("SessionStore.context")(function* (sessionId: SessionId) {
      const rows = yield* db(dbService.selectMessages(sessionId))
      return rows.map(rowToMessage)
    })

    const stats = Effect.fn("SessionStore.stats")(function* (sessionId: SessionId) {
      const messages = yield* context(sessionId)
      return calculateStats(messages)
    })

    const save = Effect.fn("SessionStore.save")(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state)
      const tokens = stateData.tokenCache.get(sessionId) ?? zeroTokens()
      yield* upsertSession(sessionId, tokens, Date.now())
    })

    const archive = Effect.fn("SessionStore.archive")(function* (sessionId: SessionId) {
      yield* db(dbService.archiveSession(sessionId, Date.now()))
    })

    return SessionStore.of({ create, get, append, context, stats, save, archive })
  }),
)

// ============================================================================
// SessionStoreTestLive — In-Memory 实现（测试与开发用,T1.D.4 修复后从 SessionStoreLive 重命名）
// ============================================================================

interface InMemoryState {
  readonly sessions: Map<string, { info: SessionInfo; messages: SessionMessage[]; seqCounter: number }>
  readonly idCounter: number
}

/** In-memory SessionStore 实现（用于测试与开发）。 */
export const SessionStoreTestLive = Layer.effect(
  SessionStore,
  Effect.gen(function* () {
    const state = yield* Ref.make<InMemoryState>({
      sessions: new Map(),
      idCounter: 0,
    })

    const create = Effect.fn("SessionStoreTest.create")(function* () {
      return yield* Ref.modify(state, (stateData) => {
        const idCounter = stateData.idCounter + 1
        const id = makeSessionId(`sess-${idCounter}-${Date.now()}`)
        const now = Date.now()
        const info: SessionInfo = {
          id,
          title: `Session ${idCounter}`,
          createdAt: now,
          updatedAt: now,
          tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        }
        const sessions = new Map(stateData.sessions)
        sessions.set(id, { info, messages: [], seqCounter: 0 })
        return [id, { sessions, idCounter }] as const
      })
    })

    const get = Effect.fn("SessionStoreTest.get")(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state)
      return stateData.sessions.get(sessionId)?.info
    })

    const append = Effect.fn("SessionStoreTest.append")(
      function* (msg: Omit<SessionMessage, "id" | "seq" | "createdAt">) {
        return yield* Ref.modify(state, (stateData) => {
          const entry = stateData.sessions.get(msg.sessionId)
          if (!entry) {
            throw new Error(`session not found: ${msg.sessionId}`)
          }
          const seq = entry.seqCounter + 1
          const newMsg: SessionMessage = {
            ...msg,
            id: `msg-${seq}-${Date.now()}`,
            seq,
            createdAt: Date.now(),
          }
          const messages = [...entry.messages, newMsg]
          const info: SessionInfo = {
            ...entry.info,
            updatedAt: newMsg.createdAt,
            tokens: {
              input: entry.info.tokens.input,
              output: entry.info.tokens.output,
              reasoning: entry.info.tokens.reasoning,
              cacheRead: entry.info.tokens.cacheRead,
              cacheWrite: entry.info.tokens.cacheWrite,
            },
          }
          const sessions = new Map(stateData.sessions)
          sessions.set(msg.sessionId, { info, messages, seqCounter: seq })
          return [newMsg, { ...stateData, sessions }] as const
        })
      },
    )

    const context = Effect.fn("SessionStoreTest.context")(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state)
      return stateData.sessions.get(sessionId)?.messages ?? []
    })

    const stats = Effect.fn("SessionStoreTest.stats")(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state)
      const entry = stateData.sessions.get(sessionId)
      if (!entry) return { totalTokens: 0, messageCount: 0 } as const
      return calculateStats(entry.messages)
    })

    const save = Effect.fn("SessionStoreTest.save")(function* (_sessionId: SessionId) {
      // in-memory 实现:no-op(测试用,无持久化需求)
    })

    const archive = Effect.fn("SessionStoreTest.archive")(function* (sessionId: SessionId) {
      return yield* Ref.update(state, (stateData) => {
        const entry = stateData.sessions.get(sessionId)
        if (!entry) return stateData
        const sessions = new Map(stateData.sessions)
        sessions.set(sessionId, {
          ...entry,
          info: { ...entry.info, archivedAt: Date.now() },
        })
        return { ...stateData, sessions }
      })
    })

    return SessionStore.of({ create, get, append, context, stats, save, archive })
  }),
)

