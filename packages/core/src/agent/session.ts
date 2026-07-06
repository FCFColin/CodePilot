/**
 * Session V2 — CodePilot 协议栈的会话管理（DP-09 决策）。
 *
 * 设计来源：opencode-temp/repo/packages/core/src/session/ (CodePilot 原版)
 * - Context.Tag + Service 模式
 * - SessionId branded 类型
 * - SessionMessage 类型化消息
 * - in-memory SessionStoreLayer（测试用；生产环境可替换为 D1/SQLite 实现）
 *
 * 全盘 Effect-TS（ADR-024）：所有方法返回 Effect。
 */
import { Context, Effect, Layer, Ref } from "effect"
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
  /** 获取 session 的全部消息（按 seq 升序）。 */
  readonly context: (sessionId: SessionId) => Effect.Effect<ReadonlyArray<SessionMessage>>
  /** 获取 session 累积 token 统计。 */
  readonly stats: (sessionId: SessionId) => Effect.Effect<{ readonly totalTokens: number; readonly messageCount: number }>
  /** 持久化（in-memory 实现为 no-op）。 */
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
// In-Memory SessionStore Layer（测试与开发用）
// ============================================================================

interface InMemoryState {
  readonly sessions: Map<string, { info: SessionInfo; messages: SessionMessage[]; seqCounter: number }>
  readonly idCounter: number
}

/** In-memory SessionStore 实现（用于测试与开发）。 */
export const SessionStoreLive = Layer.effect(
  SessionStore,
  Effect.gen(function* () {
    const state = yield* Ref.make<InMemoryState>({
      sessions: new Map(),
      idCounter: 0,
    })

    const create = Effect.fn("SessionStore.create")(function* () {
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

    const get = Effect.fn("SessionStore.get")(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state)
      return stateData.sessions.get(sessionId)?.info
    })

    const append = Effect.fn("SessionStore.append")(
      function* (msg: Omit<SessionMessage, "id" | "seq" | "createdAt">) {
        return yield* Ref.modify(state, (stateData) => {
          const entry = stateData.sessions.get(msg.sessionId)
          if (!entry) {
            // 不会 fail，因为 append 在 create 之后调用；返回 dummy message 不会发生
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

    const context = Effect.fn("SessionStore.context")(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state)
      return stateData.sessions.get(sessionId)?.messages ?? []
    })

    const stats = Effect.fn("SessionStore.stats")(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state)
      const entry = stateData.sessions.get(sessionId)
      if (!entry) return { totalTokens: 0, messageCount: 0 } as const
      const tokens = entry.messages.reduce(
        (acc, m) => {
          // 粗略估算：每字符 ~0.25 token
          const t = Math.ceil(m.content.length / 4)
          return m.role === "assistant" ? { ...acc, output: acc.output + t } : { ...acc, input: acc.input + t }
        },
        { input: 0, output: 0 },
      )
      return {
        totalTokens: tokens.input + tokens.output,
        messageCount: entry.messages.length,
      } as const
    })

    const save = Effect.fn("SessionStore.save")(function* (_sessionId: SessionId) {
      // in-memory 实现：no-op
    })

    const archive = Effect.fn("SessionStore.archive")(function* (sessionId: SessionId) {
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