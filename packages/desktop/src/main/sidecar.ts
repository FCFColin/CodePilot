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
import { app, BrowserWindow, ipcMain } from 'electron';
import { getLogger } from '../logging';
import {
  clearSidecarEndpoint,
  createDefaultSidecarClient,
  getSidecarToken,
  setSidecarClient,
  setSidecarOtlp,
  setSidecarToken,
  type SidecarStatus,
} from '../sidecar-client';

// ── P1-4: Sidecar telemetry 配置（main → sidecar 经 env 注入） ──────────
// main process 从 Desktop settings (electron-store, namespace="telemetry") 读取
// enabled/endpoint，组装为 env 在 utilityProcess.fork 时传给 sidecar 子进程。
// sidecar-entry.ts 据此条件装配 TelemetryOtlpLive（有 endpoint）或 TelemetryNoopLive（无）。
export interface SidecarTelemetryConfig {
  /** telemetry/enabled === '1'/'true' 且 endpoint 非空时启用 OTLP。 */
  readonly enabled: boolean;
  /** OTLP/HTTP 端点（如 "http://localhost:4318"），opt-in。 */
  readonly endpoint: string | null;
  /** 额外 OTLP headers（"k=v,k2=v2" 格式字符串，对应 OTEL_EXPORTER_OTLP_HEADERS）。 */
  readonly headers?: string | null;
}

/** 将 telemetry 配置转换为 sidecar 子进程 env 变量（仅 enabled && endpoint 时注入）。 */
function buildSidecarEnv(config: SidecarTelemetryConfig | undefined): NodeJS.ProcessEnv {
  if (!config || !config.enabled || !config.endpoint) return {};
  const env: NodeJS.ProcessEnv = {
    CODEPILOT_OTLP_ENDPOINT: config.endpoint,
  };
  if (config.headers) env.CODEPILOT_OTLP_HEADERS = config.headers;
  return env;
}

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
export function startSidecar(telemetryConfig?: SidecarTelemetryConfig): void {
  const log = getLogger();
  const sidecarEntryPath = resolveSidecarEntryPath();
  if (!sidecarEntryPath) {
    log.warn('[main] sidecar-entry.js not found, sidecar disabled');
    clearSidecarEndpoint();
    return;
  }

  // P1-3: 注册 sidecar:getToken IPC handler，renderer 经此 bridge 获取 token 注入 HTTP 请求头。
  // handler 幂等可重复注册保护：若已注册先移除（dev 热重载场景）。
  ipcMain.removeHandler('sidecar:getToken');
  ipcMain.handle('sidecar:getToken', () => getSidecarToken());

  try {
    // P1-4: 将 telemetry 配置经 env 注入 sidecar 子进程（opt-in，ADR-001）。
    const sidecarEnv = { ...process.env, ...buildSidecarEnv(telemetryConfig) };
    const sidecarClient = createDefaultSidecarClient(sidecarEntryPath, {
      startTimeoutMs: 10_000,
      requestTimeoutMs: 30_000,
      env: sidecarEnv,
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
        // P1-3 + P1-4: 从 ready payload 提取 token 与 OTLP 配置，存入全局状态。
        const payload = event.payload as {
          httpPort?: number;
          httpUrl?: string;
          token?: string;
          otlp?: { endpoint?: string | null; headers?: Record<string, string> };
        } | undefined;
        if (payload?.token) {
          setSidecarToken(payload.token);
        }
        if (payload?.otlp) {
          setSidecarOtlp({
            endpoint: payload.otlp.endpoint ?? null,
            headers: payload.otlp.headers ?? {},
          });
        }
        log.info('[main] sidecar ready (utilityProcess IPC)', {
          httpPort: payload?.httpPort,
          httpUrl: payload?.httpUrl,
          hasToken: Boolean(payload?.token),
          otlpEndpoint: payload?.otlp?.endpoint ?? null,
        });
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
    // Telemetry 由 sidecar 内 buildSidecarLayer 装配（P1-4: 根据 telemetryConfig 条件注入
    // TelemetryOtlpLive 或 TelemetryNoopLive，配置经 env 传给 sidecar 子进程）。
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
