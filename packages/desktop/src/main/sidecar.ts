// @codepilot/desktop - Sidecar 进程启动与事件转发 (Phase 6.1 拆分自 main.ts)
//
// 职责:
//   - startSidecar: 解析 sidecar-entry.js 路径, 创建 sidecar 客户端, 注册状态/事件监听,
//                   转发 agent 流式事件与会话状态变更到所有 renderer (全局广播),
//                   异步启动 sidecar (不阻塞主进程窗口创建)。
//   - resolveSidecarEntryPath: 开发/打包模式路径解析。
//
// 来源: 原 main.ts L799-937 (main() 中 sidecar 启动块 + resolveSidecarEntryPath)。
// 设计: T5.3 utilityProcess.fork + 原生 IPC, 替代 HTTP + Basic Auth (audit-v2 #24)。

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';
import { getLogger } from '../logging';
import {
  clearSidecarEndpoint,
  createDefaultSidecarClient,
  setSidecarClient,
  type SidecarStatus,
} from '../sidecar-client';

/**
 * 解析 sidecar-entry.js 绝对路径 (T5.3).
 *
 * 优先级:
 * 1. 开发模式: __dirname + '/sidecar-entry.js' (electron-vite out/main/)
 * 2. 打包模式: app.getAppPath() + '/out/main/sidecar-entry.js'
 *
 * @returns sidecar-entry.js 绝对路径, 不存在返回 null
 */
function resolveSidecarEntryPath(): string | null {
  // __dirname 在 ESM 中可用 (electron-vite 编译为 CJS 风格)
  // 注: 本模块经 electron-vite 打包进 out/main/index.js, __dirname = out/main/,
  //     与原 main.ts 行为一致 (sidecar-entry.js 同位于 out/main/)。
  const devPath = join(__dirname, 'sidecar-entry.js');
  if (existsSync(devPath)) return devPath;
  // 打包模式 fallback (app.asar 内)
  const prodPath = join(app.getAppPath(), 'out', 'main', 'sidecar-entry.js');
  if (existsSync(prodPath)) return prodPath;
  return null;
}

/**
 * 启动 sidecar 子进程并注册事件转发。
 *
 * 流程:
 *   1. 解析 sidecar-entry.js 路径; 不存在则禁用 sidecar (清空 endpoint)。
 *   2. 创建 sidecar 客户端 (utilityProcess.fork + RPC)。
 *   3. onStatusChange: 日志 + crashed 时清空全局客户端。
 *   4. onEvent (ready/error): 日志。
 *   5. onEvent (agent/session 流式事件): 全局广播到所有 BrowserWindow。
 *   6. setSidecarClient 注入全局, 使 callSidecar/isSidecarReady 可用。
 *   7. 异步 start (不阻塞窗口创建); 失败时清空全局。
 *
 * sidecar 启动失败时主进程不阻塞, 业务 IPC handler 优雅降级 (返回空值)。
 */
export function startSidecar(): void {
  const log = getLogger();
  const sidecarEntryPath = resolveSidecarEntryPath();
  if (!sidecarEntryPath) {
    log.warn('[main] sidecar-entry.js not found, sidecar disabled');
    clearSidecarEndpoint();
    return;
  }
  try {
    const sidecarClient = createDefaultSidecarClient(sidecarEntryPath, {
      startTimeoutMs: 10_000,
      requestTimeoutMs: 30_000,
    });
    sidecarClient.onStatusChange((status: SidecarStatus) => {
      log.info('[main] sidecar status:', status);
      if (status === 'crashed') {
        // sidecar 崩溃, 清除全局状态以便 await-initialization 返回错误
        setSidecarClient(null);
      }
    });
    sidecarClient.onEvent((event) => {
      if (event.event === 'ready') {
        log.info('[main] sidecar ready (utilityProcess IPC)', event.payload);
      } else if (event.event === 'error') {
        log.error('[main] sidecar error event:', event.payload);
      }
    });
    // P1-2.2: 转发 sidecar agent 流式事件到所有 renderer (全局广播)
    // sidecar agent:run RPC 立即返回, AgentEvent 流通过 parentPort 异步推送;
    // 此处监听 sidecar 事件, 转发为 webContents.send 到所有打开的 BrowserWindow。
    // 全局广播策略 (非 per-renderer 监听):
    //   - 单窗口场景下无歧义 (spec P1-2.2 允许此简化)
    //   - 无需管理监听器生命周期 (无内存泄漏风险)
    //   - sidecar 事件无 correlation ID, 多窗口并发流会交错 (已知限制, P1 阶段可接受)
    sidecarClient.onEvent((event) => {
      if (event.event === 'agent:delta') {
        const agentEvent = event.payload;
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('agent:stream:delta', agentEvent);
          }
        }
      } else if (event.event === 'agent:end') {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('agent:stream:end');
          }
        }
      } else if (event.event === 'agent:error') {
        const payload = event.payload as { message?: string } | undefined;
        const message = payload?.message ?? 'unknown agent error';
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('agent:stream:error', message);
          }
        }
      } else if (event.event === 'session:status:change') {
        // P5-6: 转发会话状态变更到所有 renderer (全局广播, 与 agent:stream 同策略)
        const payload = event.payload as { sessionId?: string; status?: string } | undefined;
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('session:status:change', payload);
          }
        }
      }
    });
    // 注册到全局, 使 callSidecar / isSidecarReady / killSidecar 可用
    //
    // Task 1.3.2 (S3 可观测性): 主进程不装配 core Effect Layer (纯 Electron IPC),
    // Telemetry 由 sidecar 内 buildSidecarLayer 显式合并的 TelemetryNoopLive 提供
    // (Phase 1.1 装配: sidecar-entry.ts buildSidecarLayer Layer.mergeAll 含 TelemetryNoopLive)。
    // TODO(telemetry): wire real Telemetry when Desktop DB sink / OTLP 后端就绪 — 届时在 sidecar
    // 装配处改为 Layer.provide(TelemetryLive(), RealBackendLive) 并接入 export pipeline。
    // P5-8 evaluated (2026-07): keep — depends on ADR-001 (OTLP allowed for desktop with user opt-in) + Desktop DB sink infrastructure.
    setSidecarClient(sidecarClient);
    // 异步启动 sidecar (不阻塞主进程窗口创建)
    void sidecarClient.start().catch((err) => {
      log.error('[main] sidecar start failed:', err);
      setSidecarClient(null);
    });
  } catch (err) {
    log.error('[main] sidecar client init failed:', err);
    clearSidecarEndpoint();
  }
}
