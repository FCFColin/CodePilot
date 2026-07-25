// breaker.ts — MCP 客户端熔断器 + 工具列表验证

import { Effect, Ref, Schedule } from 'effect';
import { buildMcpToolName, McpError, isMcpError, type McpToolInfo } from './types';

// ─── 常量 ───────────────────────────────────────────────────────

export const BREAKER_FAIL_MAX = 3;
export const BREAKER_RESET_MS = 30_000;
export const DEFAULT_CALL_TIMEOUT_MS = 30_000;
export const CLIENT_NAME = 'codepilot';
export const CLIENT_VERSION = '0.1.0';

// ─── 工具列表验证 ───────────────────────────────────────────────

interface RemoteToolInfo {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: unknown;
}

export function validateToolList(
  server: string,
  tools: ReadonlyArray<RemoteToolInfo>,
): ReadonlyArray<McpToolInfo> {
  const out: McpToolInfo[] = [];
  for (const tool of tools) {
    let schema = tool.inputSchema;
    if (schema == null || typeof schema !== 'object') continue;
    const s = schema as Record<string, unknown>;
    if (!('type' in s)) {
      schema = { type: 'object', properties: s };
    }
    out.push({
      server,
      name: buildMcpToolName(server, tool.name),
      description: tool.description ?? '',
      inputSchema: schema as Record<string, unknown>,
      originalName: tool.name,
    });
  }
  return out;
}

// ─── 熔断器 ─────────────────────────────────────────────────────

interface BreakerState {
  failures: number;
  openedAt: number;
  lastError?: string;
}

export interface BreakerStore {
  readonly get: (server: string) => Effect.Effect<BreakerState, never>;
  readonly recordSuccess: (server: string) => Effect.Effect<void, never>;
  readonly recordFailure: (server: string, err: string) => Effect.Effect<BreakerState, never>;
  readonly checkOpen: (server: string, toolName: string) => Effect.Effect<void, McpError>;
}

export const makeBreakerStore = (): Effect.Effect<BreakerStore, never, never> =>
  Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, BreakerState>>(new Map());
    return {
      get: (server) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(ref);
          return m.get(server) ?? { failures: 0, openedAt: 0 };
        }),
      recordSuccess: (server) =>
        Effect.gen(function* () {
          yield* Ref.update(ref, (m) => {
            const next = new Map(m);
            next.set(server, { failures: 0, openedAt: 0 });
            return next;
          });
        }),
      recordFailure: (server, err) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(ref);
          const prev = m.get(server) ?? { failures: 0, openedAt: 0 };
          const failures = prev.failures + 1;
          const openedAt = failures >= BREAKER_FAIL_MAX ? Date.now() : 0;
          const next: BreakerState = { failures, openedAt, lastError: err };
          yield* Ref.update(ref, (mm) => {
            const nn = new Map(mm);
            nn.set(server, next);
            return nn;
          });
          return next;
        }),
      checkOpen: (server, toolName) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(ref);
          const session = m.get(server);
          if (!session || session.openedAt === 0) return;
          const elapsed = Date.now() - session.openedAt;
          if (elapsed < BREAKER_RESET_MS) {
            return yield* Effect.fail(McpError.circuitOpen(toolName, server));
          }
        }),
    };
  });

// ─── 重试 ───────────────────────────────────────────────────────

export function isRetryable(err: unknown): boolean {
  if (isMcpError(err)) {
    return err._tag === 'McpTimeoutError' || err._tag === 'McpConnectionError';
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /timeout|conn|network|econnreset|epipe|econnrefused/i.test(msg);
}

export const retrySchedule = Schedule.exponential('1 seconds').pipe(
  Schedule.upTo('5 seconds'),
  Schedule.intersect(Schedule.recurs(2)),
);

/** 连接 (含重连) 的 exponential backoff schedule，最多 3 次尝试 (P3-B-2)。 */
export const connectSchedule = Schedule.exponential('1 seconds').pipe(
  Schedule.upTo('10 seconds'),
  Schedule.intersect(Schedule.recurs(2)),
);
