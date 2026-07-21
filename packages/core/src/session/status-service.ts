/**
 * SessionStatusService — 会话状态管理服务。
 *
 * 跟踪每个会话的当前执行状态（idle / running / error）。
 * 供 HTTP Server 的 agent.run handler 使用，向客户端报告会话状态。
 */
import { Context, Effect, Layer, Ref } from 'effect';

// ============================================================================
// 类型定义
// ============================================================================

export type SessionStatus = 'idle' | 'running' | 'error' | 'cancelled';

export interface SessionStatusServiceInterface {
  readonly getStatus: (sessionId: string) => Effect.Effect<SessionStatus, never, never>;
  readonly setStatus: (
    sessionId: string,
    status: SessionStatus,
  ) => Effect.Effect<void, never, never>;
  readonly getStatuses: () => Effect.Effect<ReadonlyMap<string, SessionStatus>, never, never>;
  readonly subscribe: (
    sessionId: string,
    callback: (status: SessionStatus) => void,
  ) => Effect.Effect<void, never, never>;
}

// ============================================================================
// Service Tag
// ============================================================================

export class SessionStatusService extends Context.Tag('SessionStatusService')<
  SessionStatusService,
  SessionStatusServiceInterface
>() {}

// ============================================================================
// Live 实现
// ============================================================================

export const SessionStatusLive = Layer.effect(
  SessionStatusService,
  Effect.gen(function* () {
    const statuses = yield* Ref.make<Map<string, SessionStatus>>(new Map());
    const subscribers = yield* Ref.make<Map<string, Set<(status: SessionStatus) => void>>>(
      new Map(),
    );

    return SessionStatusService.of({
      getStatus: (sessionId: string) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(statuses);
          return map.get(sessionId) ?? 'idle';
        }),

      setStatus: (sessionId: string, status: SessionStatus) =>
        Effect.gen(function* () {
          yield* Ref.update(statuses, (map) => {
            const next = new Map(map);
            next.set(sessionId, status);
            return next;
          });
          const subs = yield* Ref.get(subscribers);
          const set = subs.get(sessionId);
          if (set) {
            for (const cb of set) {
              try {
                cb(status);
              } catch {
                // 回调异常不阻塞状态传播
              }
            }
          }
        }),

      getStatuses: () =>
        Effect.gen(function* () {
          return yield* Ref.get(statuses);
        }),

      subscribe: (sessionId: string, callback: (status: SessionStatus) => void) =>
        Effect.gen(function* () {
          yield* Ref.update(subscribers, (map) => {
            const next = new Map(map);
            const set = next.get(sessionId) ?? new Set();
            set.add(callback);
            next.set(sessionId, set);
            return next;
          });
        }),
    });
  }),
);
