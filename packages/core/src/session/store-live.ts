// SessionStoreLive — Drizzle SQLite 持久化 Layer（T1.D.4 修复）。
//
// 从 store.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
// 依赖 store-types.ts（类型 + 转换辅助函数）。
//
// 持久化策略:
// - create(): INSERT 到 session 表(即时持久化)
// - append(): INSERT 到 session_message 表 + UPDATE session.updatedAt(即时持久化)
// - save(): UPSERT session 表(含 tokens,确保元信息持久化;非 no-op)
// - get()/context(): SELECT 从 DB 读取
// - archive(): UPDATE session.archivedAt
// - stats(): 基于 context() 读取的消息估算(与 in-memory 版本一致)
//
// 重启恢复: 重新装配 Layer 后,通过 get(sid)/context(sid) 可读取历史数据。
import { randomUUID } from 'node:crypto';
import { Effect, Layer, Ref } from 'effect';
import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { DrizzleDbService, DrizzleDbError } from '../database';
import { session as sessionTable, sessionMessage as sessionMessageTable } from '../database';
import { TelemetryService } from '../telemetry';
import {
  type SessionId,
  type SessionMessage,
  type SessionInfo,
  SessionStore,
  makeSessionId,
  calculateStats,
  rowToMessage,
  rowToInfo,
} from './store-types';

// ============================================================================
// Task 1.8: 会话启动 metric 记录辅助 (可选, Telemetry 未装配时 no-op)
// ============================================================================

/** 记录会话启动 metric (可选, Telemetry 未装配时 no-op)。 */
function recordSessionMetric(): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(TelemetryService);
    if (opt._tag === 'Some') {
      yield* opt.value
        .recordSession()
        .pipe(
          Effect.catchAllCause((cause) =>
            Effect.logWarning('[SessionStore] telemetry.recordSession 失败', cause),
          ),
        );
    }
  });
}

// ============================================================================
// SessionStoreLive — Drizzle SQLite 持久化 Layer
// ============================================================================

interface LiveState {
  /** 每个 session 的 seqCounter(内存中维护,确保 append 时 seq 单调递增)。 */
  readonly seqCounters: Map<string, number>;
  /** 每个 session 的累积 tokens(内存缓存,save 时 UPSERT 到 DB)。 */
  readonly tokenCache: Map<
    string,
    {
      input: number;
      output: number;
      reasoning: number;
      cacheRead: number;
      cacheWrite: number;
    }
  >;
}

/**
 * SessionStoreLive — Drizzle SQLite 持久化实现。
 *
 * 依赖: DrizzleDbService (由 makeDrizzleDbLive 提供)
 */
export const SessionStoreLive = Layer.effect(
  SessionStore,
  Effect.gen(function* () {
    const dbService = yield* DrizzleDbService;
    const state = yield* Ref.make<LiveState>({
      seqCounters: new Map(),
      tokenCache: new Map(),
    });

    const db = <A>(effect: Effect.Effect<A, DrizzleDbError>): Effect.Effect<A, DrizzleDbError> =>
      effect;

    const zeroTokens = () => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 });

    const upsertSession = (id: string, tokens: ReturnType<typeof zeroTokens>, updatedAt: number) =>
      db(
        dbService.upsertSession({
          id,
          title: `Session ${id}`,
          provider: '',
          model: '',
          tokensInput: tokens.input,
          tokensOutput: tokens.output,
          tokensReasoning: tokens.reasoning,
          tokensCacheRead: tokens.cacheRead,
          tokensCacheWrite: tokens.cacheWrite,
          archivedAt: null,
          updatedAt,
        }),
      );

    const create = Effect.fn('SessionStore.create')(function* () {
      const id = makeSessionId(`sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      const now = Date.now();
      // P1-A-2: 生成 per-session trace_id (crypto.randomUUID()), 贯穿全部 audit_log。
      const traceId = randomUUID();

      yield* db(
        dbService.upsertSession({
          id,
          title: `Session ${now}`,
          provider: '',
          model: '',
          tokensInput: 0,
          tokensOutput: 0,
          tokensReasoning: 0,
          tokensCacheRead: 0,
          tokensCacheWrite: 0,
          archivedAt: null,
          traceId,
          createdAt: now,
          updatedAt: now,
        }),
      );

      yield* Ref.update(state, (s) => {
        const seqCounters = new Map(s.seqCounters);
        seqCounters.set(id, 0);
        const tokenCache = new Map(s.tokenCache);
        tokenCache.set(id, zeroTokens());
        return { ...s, seqCounters, tokenCache };
      });

      // Task 1.8: 记录会话启动 metric (Telemetry 未装配时 no-op)
      yield* recordSessionMetric();

      return id;
    });

    const get = Effect.fn('SessionStore.get')(function* (sessionId: SessionId) {
      const row = yield* db(dbService.selectSession(sessionId));
      if (!row) return undefined;
      return rowToInfo(row);
    });

    const append = Effect.fn('SessionStore.append')(function* (
      msg: Omit<SessionMessage, 'id' | 'seq' | 'createdAt'>,
    ) {
      // 重启恢复:若 seqCounters 中无此 session,从 DB 读取最大 seq 初始化
      // (确保 seq 跨 Layer 重启仍单调递增)
      const currentState = yield* Ref.get(state);
      if (!currentState.seqCounters.has(msg.sessionId)) {
        const existingMsgs = yield* db(dbService.selectMessages(msg.sessionId));
        const maxSeq = existingMsgs.reduce((max, m) => Math.max(max, m.seq), 0);
        yield* Ref.update(state, (s) => {
          const seqCounters = new Map(s.seqCounters);
          seqCounters.set(msg.sessionId, maxSeq);
          return { ...s, seqCounters };
        });
      }

      const seq = yield* Ref.modify(state, (s) => {
        const current = s.seqCounters.get(msg.sessionId) ?? 0;
        const next = current + 1;
        const seqCounters = new Map(s.seqCounters);
        seqCounters.set(msg.sessionId, next);
        return [next, { ...s, seqCounters }] as const;
      });

      const now = Date.now();
      const newMsg: SessionMessage = {
        ...msg,
        id: `msg-${seq}-${now}-${Math.random().toString(36).slice(2, 6)}`,
        seq,
        createdAt: now,
      };

      // 即时持久化: INSERT session_message
      yield* db(
        dbService.insertMessage({
          id: newMsg.id,
          sessionId: msg.sessionId,
          role: msg.role,
          content: msg.content,
          thinking: msg.thinking ?? null,
          partsJson: msg.parts ? JSON.stringify(msg.parts) : '[]',
          toolCallsJson: msg.toolCalls ? JSON.stringify(msg.toolCalls) : '[]',
          toolResultsJson: msg.toolResults ? JSON.stringify(msg.toolResults) : '[]',
          seq,
          createdAt: now,
        }),
      );

      // 更新内存中的 token 缓存(粗略估算:每字符 ~0.25 token)
      const msgTokens = Math.ceil(msg.content.length / 4);
      yield* Ref.update(state, (s) => {
        const tokenCache = new Map(s.tokenCache);
        const current = tokenCache.get(msg.sessionId) ?? zeroTokens();
        if (msg.role === 'assistant') {
          tokenCache.set(msg.sessionId, { ...current, output: current.output + msgTokens });
        } else {
          tokenCache.set(msg.sessionId, { ...current, input: current.input + msgTokens });
        }
        return { ...s, tokenCache };
      });

      const tokenCache = yield* Ref.get(state);
      const tokens = tokenCache.tokenCache.get(msg.sessionId) ?? zeroTokens();
      yield* upsertSession(msg.sessionId, tokens, now);

      return newMsg;
    });

    const context = Effect.fn('SessionStore.context')(function* (sessionId: SessionId) {
      const rows = yield* db(dbService.selectMessages(sessionId));
      return rows.map(rowToMessage);
    });

    const stats = Effect.fn('SessionStore.stats')(function* (sessionId: SessionId) {
      const messages = yield* context(sessionId);
      return calculateStats(messages);
    });

    const save = Effect.fn('SessionStore.save')(function* (sessionId: SessionId) {
      const stateData = yield* Ref.get(state);
      const tokens = stateData.tokenCache.get(sessionId) ?? zeroTokens();
      yield* upsertSession(sessionId, tokens, Date.now());
    });

    const archive = Effect.fn('SessionStore.archive')(function* (sessionId: SessionId) {
      yield* db(dbService.archiveSession(sessionId, Date.now()));
    });

    const listSessions = Effect.fn('SessionStore.listSessions')(function* () {
      const dbInstance = dbService.db;
      const rows = yield* Effect.tryPromise({
        try: async () =>
          dbInstance
            .select()
            .from(sessionTable)
            .where(sql`${sessionTable.archivedAt} IS NULL`)
            .orderBy(desc(sessionTable.updatedAt))
            .all(),
        catch: (e) =>
          new DrizzleDbError({
            message: `listSessions failed: ${e instanceof Error ? e.message : String(e)}`,
            cause: e,
          }),
      });
      return rows.map(rowToInfo);
    });

    const updateTitle = Effect.fn('SessionStore.updateTitle')(function* (
      sessionId: SessionId,
      title: string,
    ) {
      const dbInstance = dbService.db;
      yield* Effect.tryPromise({
        try: async () =>
          dbInstance
            .update(sessionTable)
            .set({ title, updatedAt: Date.now() })
            .where(eq(sessionTable.id, sessionId))
            .run(),
        catch: (e) =>
          new DrizzleDbError({
            message: `updateTitle failed: ${e instanceof Error ? e.message : String(e)}`,
            cause: e,
          }),
      });
      // 更新内存中的 token cache 不需要, title 不影响 tokens
    });

    const deleteMessagesAfter = Effect.fn('SessionStore.deleteMessagesAfter')(function* (
      sessionId: SessionId,
      seq: number,
    ) {
      const dbInstance = dbService.db;
      const result = yield* Effect.tryPromise({
        try: async () =>
          dbInstance
            .delete(sessionMessageTable)
            .where(
              and(eq(sessionMessageTable.sessionId, sessionId), gt(sessionMessageTable.seq, seq)),
            )
            .run(),
        catch: (e) =>
          new DrizzleDbError({
            message: `deleteMessagesAfter failed: ${e instanceof Error ? e.message : String(e)}`,
            cause: e,
          }),
      });
      // 返回删除的行数 (libsql ResultSet 使用 rowsAffected)
      return (result as { rowsAffected?: number }).rowsAffected ?? 0;
    });

    const deleteMessagesBefore = Effect.fn('SessionStore.deleteMessagesBefore')(function* (
      sessionId: SessionId,
      seq: number,
    ) {
      const dbInstance = dbService.db;
      const result = yield* Effect.tryPromise({
        try: async () =>
          dbInstance
            .delete(sessionMessageTable)
            .where(
              and(eq(sessionMessageTable.sessionId, sessionId), lt(sessionMessageTable.seq, seq)),
            )
            .run(),
        catch: (e) =>
          new DrizzleDbError({
            message: `deleteMessagesBefore failed: ${e instanceof Error ? e.message : String(e)}`,
            cause: e,
          }),
      });
      return (result as { rowsAffected?: number }).rowsAffected ?? 0;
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
