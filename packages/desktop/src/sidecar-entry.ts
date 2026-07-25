// sidecar-entry.ts — Sidecar 子进程入口 (utilityProcess IPC + HTTP Server)

import { randomBytes } from 'node:crypto';
import { Effect } from 'effect';
import { provider, createServer } from '@codepilot/core';

import type { SidecarRequest, SidecarResponse, SidecarEvent } from './sidecar-client';

// ── P1-3: Sidecar IPC Token — 进程级随机 token，守护 HTTP Server 免受同机其他进程扫描调用 ──
// 32 字节随机数 → 64 hex 字符；仅存内存，不落盘（不写 fs），随进程退出销毁。
// 通过 ready IPC event 传给 main process，renderer 经 sidecar:getToken IPC 获取后注入
// Authorization: Basic base64(:token) 请求头（见 http-client.ts HttpClient）。
const SIDECAR_TOKEN = randomBytes(32).toString('hex');

// ── P1-4: OTLP Sidecar 接线 — 从 env 读取 main process 注入的 OTLP 配置 ──
// main process 在 fork sidecar 时，根据 Desktop settings (telemetry/enabled + telemetry/endpoint)
// 设置 CODEPILOT_OTLP_ENDPOINT / CODEPILOT_OTLP_HEADERS 环境变量（opt-in，ADR-001）。
// sidecar 据此条件装配 TelemetryOtlpLive（有 endpoint）或 TelemetryNoopLive（无）。
const SIDECAR_OTLP_ENDPOINT = (process.env.CODEPILOT_OTLP_ENDPOINT ?? '').trim();
const SIDECAR_OTLP_HEADERS: Readonly<Record<string, string>> = parseOtlpHeadersEnv(
  process.env.CODEPILOT_OTLP_HEADERS,
);

function parseOtlpHeadersEnv(raw: string | undefined): Readonly<Record<string, string>> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const pair of raw.split(',')) {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (k) out[k] = v;
    }
  }
  return out;
}

// ── parentPort 抽象（迁移自 sidecar-entry-utils.ts，供 sidecar-handlers.ts 共享）──

export interface ParentPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

export function getParentPort(): ParentPort | null {
  const p = process as unknown as { parentPort?: ParentPort };
  return p.parentPort ?? null;
}
import {
  buildSidecarLayer,
  memoizeSidecarLayer,
  loadSidecarConfig,
  initSidecarToolRegistry,
} from './sidecar-layer';
import { createSidecarHandlers } from './sidecar-handlers';

// Re-export for test imports
export {
  buildSidecarLayer,
  buildTestSidecarLayer,
  memoizeSidecarLayer,
  loadSidecarConfig,
  initSidecarToolRegistry,
} from './sidecar-layer';
export { createSidecarHandlers } from './sidecar-handlers';

type RpcHandler = (params: unknown) => Promise<unknown>;

async function main(): Promise<void> {
  const port = getParentPort();
  if (!port) {
    console.error('[sidecar-entry] not running in utilityProcess (process.parentPort undefined)');
    return;
  }

  let handlers: Record<string, RpcHandler> = { ping: async () => ({ pong: true }) };
  // fix-sidecar-exit: 将 httpServer 提升到 main() 作用域，防止 Effect.gen 完成后引用丢失被 GC。
  // 原代码 httpServer 是 Effect.gen 内部的 const，Effect.runPromise 完成后引用消失，
  // 导致 utilityProcess event loop 空闲后 exit code=0 退出。
  let httpServerRef: ReturnType<typeof createServer> | null = null;

  // fix-sidecar-exit: Electron utilityProcess 在 event loop 空闲时会自动退出（exit code=0）。
  // HTTP Server 的 listen() 和 parentPort.on('message') 在 utilityProcess 中不足以保持 event loop alive。
  // 必须在 Effect.runPromise 之前注册 keepalive timer，否则 event loop 可能在 .then() 微任务执行前退出。
  const keepAlive = setInterval(() => {}, 60_000);

  // 后台异步初始化
  Effect.runPromise(
    Effect.gen(function* () {
      const memoizedLayer = yield* Effect.promise(() =>
        buildSidecarLayer({
          otlp: SIDECAR_OTLP_ENDPOINT
            ? { endpoint: SIDECAR_OTLP_ENDPOINT, headers: SIDECAR_OTLP_HEADERS }
            : undefined,
        }).then((layer) => memoizeSidecarLayer(layer)),
      );
      yield* Effect.promise(() => loadSidecarConfig(memoizedLayer));
      // 配置加载后刷新 provider 注册表（LLMProviderRegistryLive 构建时 config 尚未加载）
      yield* Effect.gen(function* () {
        const registry = yield* provider.LLMProviderRegistry;
        yield* registry.reloadFromConfig();
      }).pipe(Effect.provide(memoizedLayer));
      yield* Effect.promise(() => initSidecarToolRegistry(memoizedLayer));
      yield* Effect.gen(function* () {
        const registry = yield* provider.LLMProviderRegistry;
        const names = yield* registry.list();
        yield* Effect.log(`Registered ${names.length} providers`);
      }).pipe(
        Effect.provide(memoizedLayer),
        Effect.catchAllCause((cause) =>
          Effect.logError('[sidecar] Failed to log provider count', cause),
        ),
      );

      // 1. IPC handlers（保留用于回退）
      handlers = createSidecarHandlers(memoizedLayer);

      // 2. 启动 HTTP Server（核心升级：提供 REST + SSE）
      // P1-3: 注入 SIDECAR_TOKEN 作为 Basic Auth password，server.ts checkAuth 拒绝无 Authorization header 的请求。
      const httpServer = createServer(memoizedLayer as any, {
        hostname: '127.0.0.1',
        port: 0, // 自动分配端口
        password: SIDECAR_TOKEN,
      });
      httpServerRef = httpServer; // 保持引用防止 GC
      yield* Effect.promise(() => httpServer.start());
      const httpPort = httpServer.port();
      const httpUrl = httpServer.url();
      yield* Effect.log(`[sidecar] HTTP Server started at ${httpUrl}`);

      // 3. 通过 IPC 通知 main 进程 HTTP 端口 + token + OTLP 配置（P1-3 + P1-4）
      const readyEvent: SidecarEvent = {
        event: 'ready',
        payload: {
          pid: process.pid,
          time: Date.now(),
          httpPort,
          httpUrl,
          token: SIDECAR_TOKEN,
          otlp: {
            endpoint: SIDECAR_OTLP_ENDPOINT || null,
            headers: SIDECAR_OTLP_HEADERS,
          },
        },
      } as any;
      port.postMessage(readyEvent);

      // 4. 注册进程退出时清理 HTTP Server
      for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        process.on(signal, () => {
          httpServer.stop().finally(() => process.exit(0));
        });
      }
    }),
  ).catch((err) => {
    const msg = `sidecar init error: ${err instanceof Error ? err.message : String(err)}`;
    console.error(`[sidecar-entry] ${msg}`);
    try {
      port.postMessage({
        event: 'error',
        payload: { message: msg },
      });
    } catch {}
    process.exit(1);
  });

  // RPC 消息路由（保留 IPC 回退路径）
  port.on('message', async (event: { data: unknown }) => {
    const request = event.data as SidecarRequest | undefined;
    if (!request || typeof request.id !== 'string' || typeof request.method !== 'string') return;
    const handler = handlers[request.method];
    let response: SidecarResponse;
    if (!handler) {
      response = { id: request.id, ok: false, error: `unknown method: ${request.method}` };
    } else {
      try {
        const result = await handler(request.params);
        response = { id: request.id, ok: true, result };
      } catch (err) {
        response = {
          id: request.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
    port.postMessage(response);
  });

  process.on('uncaughtException', (err) => {
    try {
      port.postMessage({ event: 'error', payload: { message: err.message, stack: err.stack } });
    } catch {}
    process.exit(1);
  });
}

if (getParentPort() !== null) {
  void main().catch((err) => {
    Effect.runSync(Effect.logError('[sidecar-entry] fatal', err));
    process.exit(1);
  });
}
