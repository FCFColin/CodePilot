// sidecar-entry.ts — Sidecar 子进程入口 (utilityProcess IPC + HTTP Server)
//
// 升级要点：
// 1. 在 IPC 基础上同时启动 @codepilot/server HTTP Server
// 2. HTTP Server 提供 REST API + SSE，供 renderer 直接访问
// 3. IPC 保留用于进程管理（ready/exit 信号）
// 4. HTTP 端口通过 IPC 事件传递给 main 进程
//
// 模块结构:
//   sidecar-layer.ts       — Layer 构建 + ToolRegistry 桥接
//   sidecar-handlers.ts    — RPC handler 集合（保留用于 IPC 回退）
//   sidecar-entry.ts       — 主入口 (HTTP Server + IPC 生命周期 + parentPort 抽象)
//
// Task P2-9：原 sidecar-entry-utils.ts 已合并到本文件（getParentPort + ParentPort）。
// sidecar-handlers.ts 改为从本文件 import getParentPort（ES module 循环 import 安全：
// getParentPort 仅在 RPC handler 内部调用，模块顶层不访问）。

import { Effect } from 'effect';
import { provider } from '@codepilot/core';
import { createServer } from '@codepilot/server';

import type { SidecarRequest, SidecarResponse, SidecarEvent } from './sidecar-client';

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

  // 后台异步初始化
  Effect.runPromise(
    Effect.gen(function* () {
      const memoizedLayer = yield* Effect.promise(() =>
        buildSidecarLayer().then((layer) => memoizeSidecarLayer(layer)),
      );
      yield* Effect.promise(() => loadSidecarConfig(memoizedLayer));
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
      const httpServer = createServer(memoizedLayer as any, {
        hostname: '127.0.0.1',
        port: 0, // 自动分配端口
      });
      yield* Effect.promise(() => httpServer.start());
      const httpPort = httpServer.port();
      const httpUrl = httpServer.url();
      yield* Effect.log(`[sidecar] HTTP Server started at ${httpUrl}`);

      // 3. 通过 IPC 通知 main 进程 HTTP 端口
      const readyEvent: SidecarEvent = {
        event: 'ready',
        payload: {
          pid: process.pid,
          time: Date.now(),
          httpPort,
          httpUrl,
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
