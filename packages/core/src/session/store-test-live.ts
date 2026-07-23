// SessionStoreTestLive — In-Memory 实现（测试与开发用,T1.D.4 修复后从 SessionStoreLive 重命名）。
//
// 从 store.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
// 依赖 store-types.ts（类型 + calculateStats 辅助函数）。
import { Effect, Layer, Ref } from 'effect';
import {
  type SessionId,
  type SessionMessage,
  type SessionInfo,
  SessionStore,
  makeSessionId,
  calculateStats,
} from './store-types';

// ============================================================================
// SessionStoreTestLive — In-Memory 实现
// ============================================================================

interface InMemoryState {
  readonly sessions: Map<
    string,
    { info: SessionInfo; messages: SessionMessage[]; seqCounter: number }
  >;
  readonly idCounter: number;
}

/** In-memory SessionStore 实现（用于测试与开发）。 */
export const SessionStoreTestLive = Layer.effect(
  SessionStore,
  Effect.gen(function* () {
    const state = yield* Ref.make<InMemoryState>({
      sessions: new Map(),
      idCounter: 0,
    });

    const create = Effect.fn('SessionStoreTest.create')(function* () {
      return yield* Ref.modify(state, (stateData) => {
        const idCounter = stateData.idCounter + 1;
        const id = makeSessionId(`sess-${idCounter}-${Date.now()}`);
        const now = Date.now();
        const info: SessionInfo = {
          id,
          title: `Session ${idCounter}`,
          createdAt: now,
          updatedAt: now,
          tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
        };
        const sessions = new Map(stateData.sessions);
        sessions.set(id, { info, messages: [], seqCounter: 0 });
        return [id, { sessions, idCounter }] as const;
      });
    });

    const get = Effect.fn('SessionStoreTest.get')(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state);
      return stateData.sessions.get(sessionId)?.info;
    });

    const append = Effect.fn('SessionStoreTest.append')(function* (
      msg: Omit<SessionMessage, 'id' | 'seq' | 'createdAt'>,
    ) {
      return yield* Ref.modify(state, (stateData) => {
        const entry = stateData.sessions.get(msg.sessionId);
        if (!entry) {
          throw new Error(`session not found: ${msg.sessionId}`);
        }
        const seq = entry.seqCounter + 1;
        const newMsg: SessionMessage = {
          ...msg,
          id: `msg-${seq}-${Date.now()}`,
          seq,
          createdAt: Date.now(),
        };
        const messages = [...entry.messages, newMsg];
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
        };
        const sessions = new Map(stateData.sessions);
        sessions.set(msg.sessionId, { info, messages, seqCounter: seq });
        return [newMsg, { ...stateData, sessions }] as const;
      });
    });

    const context = Effect.fn('SessionStoreTest.context')(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state);
      return stateData.sessions.get(sessionId)?.messages ?? [];
    });

    const stats = Effect.fn('SessionStoreTest.stats')(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state);
      const entry = stateData.sessions.get(sessionId);
      if (!entry) return { totalTokens: 0, messageCount: 0 } as const;
      return calculateStats(entry.messages);
    });

    const save = Effect.fn('SessionStoreTest.save')(function* (_sessionId: SessionId) {
      // in-memory 实现:no-op(测试用,无持久化需求)
    });

    const archive = Effect.fn('SessionStoreTest.archive')(function* (sessionId: SessionId) {
      return yield* Ref.update(state, (stateData) => {
        const entry = stateData.sessions.get(sessionId);
        if (!entry) return stateData;
        const sessions = new Map(stateData.sessions);
        sessions.set(sessionId, {
          ...entry,
          info: { ...entry.info, archivedAt: Date.now() },
        });
        return { ...stateData, sessions };
      });
    });

    const listSessions = Effect.fn('SessionStoreTest.listSessions')(function* () {
      const stateData = yield* Ref.get(state);
      const result: SessionInfo[] = [];
      for (const entry of stateData.sessions.values()) {
        if (!entry.info.archivedAt) {
          result.push(entry.info);
        }
      }
      // 按 updatedAt 降序排序
      result.sort((a, b) => b.updatedAt - a.updatedAt);
      return result;
    });

    const updateTitle = Effect.fn('SessionStoreTest.updateTitle')(function* (
      sessionId: SessionId,
      title: string,
    ) {
      yield* Ref.update(state, (stateData) => {
        const entry = stateData.sessions.get(sessionId);
        if (!entry) return stateData;
        const sessions = new Map(stateData.sessions);
        sessions.set(sessionId, {
          ...entry,
          info: { ...entry.info, title, updatedAt: Date.now() },
        });
        return { ...stateData, sessions };
      });
    });

    const deleteMessagesAfter = Effect.fn('SessionStoreTest.deleteMessagesAfter')(function* (
      sessionId: SessionId,
      seq: number,
    ) {
      let deleted = 0;
      yield* Ref.update(state, (stateData) => {
        const entry = stateData.sessions.get(sessionId);
        if (!entry) return stateData;
        const before = entry.messages.length;
        const messages = entry.messages.filter((m) => m.seq <= seq);
        deleted = before - messages.length;
        // 更新 seqCounter 到保留的最大 seq
        const seqCounter = messages.length > 0 ? Math.max(...messages.map((m) => m.seq)) : 0;
        const sessions = new Map(stateData.sessions);
        sessions.set(sessionId, { ...entry, messages, seqCounter });
        return { ...stateData, sessions };
      });
      return deleted;
    });

    const deleteMessagesBefore = Effect.fn('SessionStoreTest.deleteMessagesBefore')(function* (
      sessionId: SessionId,
      seq: number,
    ) {
      let deleted = 0;
      yield* Ref.update(state, (stateData) => {
        const entry = stateData.sessions.get(sessionId);
        if (!entry) return stateData;
        const before = entry.messages.length;
        // 保留 seq >= 指定值的消息（删除 seq < 指定值的早期消息）
        const messages = entry.messages.filter((m) => m.seq >= seq);
        deleted = before - messages.length;
        const sessions = new Map(stateData.sessions);
        // seqCounter 保持不变（不重置，确保后续 append 的 seq 仍单调递增）
        sessions.set(sessionId, { ...entry, messages });
        return { ...stateData, sessions };
      });
      return deleted;
    });

    return SessionStore.of({
      create,
      get,
      append,
      context,
      stats,
      save,
      archive,
      listSessions,
      updateTitle,
      deleteMessagesAfter,
      deleteMessagesBefore,
    });
  }),
);
