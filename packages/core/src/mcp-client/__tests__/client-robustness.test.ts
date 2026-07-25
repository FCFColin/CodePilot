// P3-B 测试: OAuth token 刷新 + 连接池/重连 + 健康检查
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  isUnauthorizedError,
  refreshTokenWithRetry,
  callWithOAuthRefresh,
  REFRESH_MAX_ATTEMPTS,
  getOAuthConfigForServer,
  type OAuthRefreshDeps,
} from '../oauth-refresh';
import {
  McpOAuthTokenError,
  type OAuthConfig,
  type OAuthTokens,
  type McpOAuthError,
} from '../oauth-internal';
import type { McpOAuthInterface } from '../oauth';
import { McpError, type McpToolInfo, type McpHealthReport } from '../types';
import { makeTestLayer, McpClientService } from '../client';
import { connectSchedule } from '../breaker';

// ─── 测试夹具 ──────────────────────────────────────────────────

const mockConfig: OAuthConfig = {
  clientId: 'test-client',
  authUrl: 'https://example.com/auth',
  tokenUrl: 'https://example.com/token',
  redirectUri: 'http://localhost:8765/callback',
  scopes: [],
};

const mockTokens: OAuthTokens = {
  accessToken: 'access-123',
  refreshToken: 'refresh-456',
  expiresAt: Date.now() + 3600_000,
};

const refreshedTokens: OAuthTokens = {
  accessToken: 'access-789',
  refreshToken: 'refresh-012',
  expiresAt: Date.now() + 3600_000,
};

interface MockOAuthBundle {
  readonly oauth: McpOAuthInterface;
  readonly stored: Array<{ serverName: string; tokens: OAuthTokens }>;
  readonly refreshCalls: string[];
}

function makeMockOAuth(opts: {
  loadTokens?: OAuthTokens | null;
  refresh?: Effect.Effect<OAuthTokens, McpOAuthError>;
} = {}): MockOAuthBundle {
  const stored: Array<{ serverName: string; tokens: OAuthTokens }> = [];
  const refreshCalls: string[] = [];
  const oauth: McpOAuthInterface = {
    authorize: () =>
      Effect.fail(new McpOAuthTokenError({ message: 'not implemented' })),
    refresh: (rt) =>
      Effect.gen(function* () {
        refreshCalls.push(rt);
        return yield* opts.refresh ?? Effect.succeed(refreshedTokens);
      }),
    storeTokens: (serverName, tokens) =>
      Effect.sync(() => {
        stored.push({ serverName, tokens });
      }),
    loadTokens: () => Effect.succeed(opts.loadTokens ?? null),
  };
  return { oauth, stored, refreshCalls };
}

function makeRefreshDeps(
  oauth: McpOAuthInterface,
  configs: Record<string, OAuthConfig> = { srv: mockConfig },
): OAuthRefreshDeps {
  return { oauthService: oauth, oauthConfigs: configs };
}

// ─── isUnauthorizedError ──────────────────────────────────────

describe('isUnauthorizedError', () => {
  it('detects 401 in error message', () => {
    expect(isUnauthorizedError(new Error('401 Unauthorized'))).toBe(true);
  });

  it('detects "unauthorized" (case-insensitive)', () => {
    expect(isUnauthorizedError(new Error('UNAUTHORIZED access'))).toBe(true);
  });

  it('detects "invalid_token" in message', () => {
    expect(isUnauthorizedError(new Error('invalid_token: expired'))).toBe(true);
  });

  it('detects "expired_token" in message', () => {
    expect(isUnauthorizedError(new Error('expired_token'))).toBe(true);
  });

  it('detects structured status === 401', () => {
    expect(isUnauthorizedError({ status: 401, message: 'forbidden' })).toBe(true);
  });

  it('detects structured errorCode invalid_token', () => {
    expect(isUnauthorizedError({ errorCode: 'invalid_token' })).toBe(true);
  });

  it('detects structured errorCode expired_token', () => {
    expect(isUnauthorizedError({ errorCode: 'expired_token' })).toBe(true);
  });

  it('returns false for non-401 errors', () => {
    expect(isUnauthorizedError(new Error('connection refused'))).toBe(false);
    expect(isUnauthorizedError(new Error('500 Internal Server Error'))).toBe(false);
  });

  it('returns false for null/undefined', () => {
    expect(isUnauthorizedError(null)).toBe(false);
    expect(isUnauthorizedError(undefined)).toBe(false);
  });

  it('returns false for status 500', () => {
    expect(isUnauthorizedError({ status: 500, message: 'server error' })).toBe(false);
  });
});

// ─── refreshTokenWithRetry ────────────────────────────────────

describe('refreshTokenWithRetry', () => {
  it('fails immediately when no tokens stored', async () => {
    const { oauth } = makeMockOAuth({ loadTokens: null });
    const either = await Effect.runPromise(
      Effect.either(refreshTokenWithRetry('srv', mockConfig, oauth)),
    );
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left).toBeInstanceOf(McpOAuthTokenError);
      expect(either.left.message).toContain('No refresh token');
    }
  });

  it('fails immediately when tokens have no refreshToken', async () => {
    const tokensWithoutRefresh: OAuthTokens = {
      accessToken: 'a',
      expiresAt: Date.now() + 1000,
    };
    const { oauth } = makeMockOAuth({ loadTokens: tokensWithoutRefresh });
    const either = await Effect.runPromise(
      Effect.either(refreshTokenWithRetry('srv', mockConfig, oauth)),
    );
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left).toBeInstanceOf(McpOAuthTokenError);
    }
  });

  it('refreshes and stores new tokens on success', async () => {
    const { oauth, stored, refreshCalls } = makeMockOAuth({
      loadTokens: mockTokens,
      refresh: Effect.succeed(refreshedTokens),
    });
    const result = await Effect.runPromise(
      refreshTokenWithRetry('srv', mockConfig, oauth),
    );
    expect(result.accessToken).toBe('access-789');
    expect(refreshCalls).toEqual(['refresh-456']);
    expect(stored).toEqual([{ serverName: 'srv', tokens: refreshedTokens }]);
  });
});

// ─── callWithOAuthRefresh ─────────────────────────────────────

describe('callWithOAuthRefresh', () => {
  it('returns result on first success (no refresh)', async () => {
    const { oauth } = makeMockOAuth({ loadTokens: mockTokens });
    let callCount = 0;
    const result = await Effect.runPromise(
      callWithOAuthRefresh({
        callEffect: () => {
          callCount++;
          return Effect.succeed({ value: 'ok' });
        },
        oauthConfig: mockConfig,
        oauthService: oauth,
        serverName: 'srv',
        reconnect: () => Effect.void,
        toolName: 'srv__tool',
      }),
    );
    expect(result).toEqual({ value: 'ok' });
    expect(callCount).toBe(1);
  });

  it('refreshes and retries on 401 then succeeds', async () => {
    const { oauth, stored, refreshCalls } = makeMockOAuth({
      loadTokens: mockTokens,
      refresh: Effect.succeed(refreshedTokens),
    });
    let callCount = 0;
    let reconnectCount = 0;
    const result = await Effect.runPromise(
      callWithOAuthRefresh({
        callEffect: () => {
          callCount++;
          if (callCount === 1) {
            return Effect.fail(
              McpError.execution('srv__tool', '401 Unauthorized'),
            );
          }
          return Effect.succeed({ value: 'ok-after-refresh' });
        },
        oauthConfig: mockConfig,
        oauthService: oauth,
        serverName: 'srv',
        reconnect: () =>
          Effect.sync(() => {
            reconnectCount++;
          }),
        toolName: 'srv__tool',
      }),
    );
    expect(result).toEqual({ value: 'ok-after-refresh' });
    expect(callCount).toBe(2);
    expect(refreshCalls).toEqual(['refresh-456']);
    expect(reconnectCount).toBe(1);
    expect(stored).toEqual([{ serverName: 'srv', tokens: refreshedTokens }]);
  });

  it('passes through non-401 errors without refresh', async () => {
    const { oauth, refreshCalls } = makeMockOAuth({
      loadTokens: mockTokens,
    });
    let callCount = 0;
    const either = await Effect.runPromise(
      Effect.either(
        callWithOAuthRefresh({
          callEffect: () => {
            callCount++;
            return Effect.fail(
              McpError.execution('srv__tool', 'connection refused'),
            );
          },
          oauthConfig: mockConfig,
          oauthService: oauth,
          serverName: 'srv',
          reconnect: () => Effect.void,
          toolName: 'srv__tool',
        }),
      ),
    );
    expect(either._tag).toBe('Left');
    expect(callCount).toBe(1);
    expect(refreshCalls).toHaveLength(0);
  });

  it('fails after max attempts when 401 persists', async () => {
    const { oauth } = makeMockOAuth({
      loadTokens: mockTokens,
      refresh: Effect.succeed(refreshedTokens),
    });
    let callCount = 0;
    const either = await Effect.runPromise(
      Effect.either(
        callWithOAuthRefresh({
          callEffect: () => {
            callCount++;
            return Effect.fail(
              McpError.execution('srv__tool', '401 Unauthorized'),
            );
          },
          oauthConfig: mockConfig,
          oauthService: oauth,
          serverName: 'srv',
          reconnect: () => Effect.void,
          toolName: 'srv__tool',
        }),
      ),
    );
    expect(either._tag).toBe('Left');
    // attempt 0..REFRESH_MAX_ATTEMPTS triggers refresh, then one final call
    expect(callCount).toBe(REFRESH_MAX_ATTEMPTS + 1);
  });

  it('fails when refresh fails (no stored token)', async () => {
    const { oauth } = makeMockOAuth({ loadTokens: null });
    let callCount = 0;
    const either = await Effect.runPromise(
      Effect.either(
        callWithOAuthRefresh({
          callEffect: () => {
            callCount++;
            return Effect.fail(
              McpError.execution('srv__tool', '401 Unauthorized'),
            );
          },
          oauthConfig: mockConfig,
          oauthService: oauth,
          serverName: 'srv',
          reconnect: () => Effect.void,
          toolName: 'srv__tool',
        }),
      ),
    );
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toContain('OAuth refresh failed');
    }
    expect(callCount).toBe(1);
  });

  it('continues even if reconnect fails (best-effort)', async () => {
    const { oauth } = makeMockOAuth({
      loadTokens: mockTokens,
      refresh: Effect.succeed(refreshedTokens),
    });
    let callCount = 0;
    let reconnectCount = 0;
    const result = await Effect.runPromise(
      callWithOAuthRefresh({
        callEffect: () => {
          callCount++;
          if (callCount === 1) {
            return Effect.fail(
              McpError.execution('srv__tool', '401 Unauthorized'),
            );
          }
          return Effect.succeed({ value: 'ok' });
        },
        oauthConfig: mockConfig,
        oauthService: oauth,
        serverName: 'srv',
        reconnect: () => {
          reconnectCount++;
          return Effect.fail(McpError.connection('srv', 'reconnect failed'));
        },
        toolName: 'srv__tool',
      }),
    );
    expect(result).toEqual({ value: 'ok' });
    expect(reconnectCount).toBe(1);
  });
});

// ─── getOAuthConfigForServer ──────────────────────────────────

describe('getOAuthConfigForServer', () => {
  it('returns config for known server', () => {
    const deps = makeRefreshDeps(makeMockOAuth().oauth);
    expect(getOAuthConfigForServer(deps, 'srv')).toBe(mockConfig);
  });

  it('returns undefined for unknown server', () => {
    const deps = makeRefreshDeps(makeMockOAuth().oauth);
    expect(getOAuthConfigForServer(deps, 'unknown')).toBeUndefined();
  });
});

// ─── connectSchedule (P3-B-2) ─────────────────────────────────

describe('connectSchedule', () => {
  it('is exported as a Schedule', () => {
    expect(connectSchedule).toBeDefined();
    // Schedule objects in Effect-TS are functions with step/etc; just verify existence
    expect(typeof connectSchedule).toBe('object');
  });
});

// ─── healthCheck — Test Layer (P3-B-3) ────────────────────────

const mockTool: McpToolInfo = {
  server: 'srv',
  name: 'srv__tool',
  description: 'test tool',
  inputSchema: { type: 'object' },
  originalName: 'tool',
};

describe('makeTestLayer healthCheck', () => {
  it('returns reachable for all configured servers', async () => {
    const layer = makeTestLayer({ srv: [mockTool] });
    const program = Effect.gen(function* () {
      const svc = yield* McpClientService;
      return yield* svc.healthCheck();
    });
    const report = await Effect.runPromise(
      program.pipe(Effect.provide(layer)),
    ) as McpHealthReport;
    expect(report.servers['srv']).toBeDefined();
    expect(report.servers['srv'].reachable).toBe(true);
    expect(report.servers['srv'].latencyMs).toBe(1);
  });

  it('returns empty report when no servers configured', async () => {
    const layer = makeTestLayer({});
    const program = Effect.gen(function* () {
      const svc = yield* McpClientService;
      return yield* svc.healthCheck();
    });
    const report = await Effect.runPromise(
      program.pipe(Effect.provide(layer)),
    ) as McpHealthReport;
    expect(Object.keys(report.servers)).toHaveLength(0);
  });
});

// ─── REFRESH_MAX_ATTEMPTS constant ────────────────────────────

describe('REFRESH_MAX_ATTEMPTS', () => {
  it('is set to 3', () => {
    expect(REFRESH_MAX_ATTEMPTS).toBe(3);
  });
});
