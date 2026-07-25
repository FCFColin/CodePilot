// @codepilot/desktop — Electron 主进程入口
//
// 拆分后的模块结构 (main/ 目录):
//   state.ts        — 共享常量与 deep link 队列
//   lifecycle.ts    — app 路径配置 / 单实例锁 / 事件注册
//   ipc.ts          — 系统 IPC handlers (46 个)
//   ipc-business.ts — 业务 IPC handlers (13 个, 经 sidecar RPC 转发)
//   sidecar.ts      — sidecar 进程启动与事件转发
//   debug-capture.ts — --debug-bg 模式诊断采集

import { homedir } from 'node:os';
import { app, dialog } from 'electron';
import contextMenu from 'electron-context-menu';

import { createMenu } from './menu';
import {
  getLastFocusedWindow,
  registerRendererProtocol,
  setDockIcon,
  performRelaunch,
  restoreMainWindows,
  setWindowRegistryPersistence,
  setDebugBgMode,
} from './window';
import { createElectronKVStoreBackend, createKVStoreWindowPersistence } from './store';
import {
  createUpdater,
  createElectronUpdaterBackend,
  createMemoryUpdaterBackend,
  type UpdaterController,
} from './updater';
import { initProviders, type DesktopProviders } from './provider-layers';
import { configureLogging, getLogger, installStdioEpipeGuard } from './logging';

import { DEBUG_BG, DEBUG_OUTPUT, DEBUG_WAIT, CHANNEL } from './main/state';
import {
  configureAppPaths,
  requestSingleInstance,
  registerAppEventHandlers,
} from './main/lifecycle';
import { registerIpcHandlers } from './main/ipc';
import { startSidecar, type SidecarTelemetryConfig } from './main/sidecar';
import { runDebugCapture } from './main/debug-capture';

// P1-4: 从 electron-store 读取 telemetry 配置（namespace="telemetry"，keys: enabled/endpoint/headers）。
// renderer settings.tsx 已写入 enabled/endpoint；headers 为可选（前向兼容，UI 暂未提供）。
// 仅 enabled && endpoint 非空时启用 OTLP（opt-in，ADR-001）；否则 sidecar 装配 TelemetryNoopLive。
function readSidecarTelemetryConfig(
  kvStore: import('./store').KVStoreBackend,
): SidecarTelemetryConfig {
  const enabledRaw = kvStore.get('telemetry', 'enabled');
  const enabled = enabledRaw === '1' || enabledRaw === 'true';
  const endpoint = (kvStore.get('telemetry', 'endpoint') ?? '').trim();
  const headers = kvStore.get('telemetry', 'headers') ?? null;
  return { enabled, endpoint: endpoint || null, headers: headers || null };
}

function isEpipeError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string };
  return err.code === 'EPIPE' || (err.message?.includes('EPIPE') ?? false);
}

async function main(): Promise<void> {
  configureLogging({ enableConsole: !app.isPackaged });
  installStdioEpipeGuard();

  console.log('[main] process starting', {
    pid: process.pid,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    argv: process.argv,
    cwd: process.cwd(),
    execPath: process.execPath,
  });

  process.on('uncaughtException', (error: Error) => {
    if (isEpipeError(error)) {
      // EPIPE on stdout/stderr is non-fatal (parent terminal closed the pipe).
      // Best-effort file log, do NOT show dialog (dialog itself may trigger more EPIPE).
      try {
        getLogger().error('[main] EPIPE (non-fatal, swallowed):', error.message);
      } catch {}
      return;
    }

    try {
      const log = getLogger();
      log.error('[main] uncaughtException:', error);
      log.error('[main] uncaughtException stack:', error.stack);
      console.error('[main] uncaughtException:', error);
    } catch {}

    if (app.isReady()) {
      dialog.showErrorBox(
        'CodePilot Fatal Error',
        `An unexpected error occurred:\n\n${error.message}\n\n${error.stack ?? ''}`,
      );
    }
  });

  process.on('unhandledRejection', (reason: unknown) => {
    const log = getLogger();
    const error = reason instanceof Error ? reason : new Error(String(reason));
    log.error('[main] unhandledRejection:', error);
    log.error('[main] unhandledRejection stack:', error.stack);
    console.error('[main] unhandledRejection:', error);
  });

  app.on('render-process-gone', (event, webContents, details) => {
    const log = getLogger();
    log.error('[main] app:render-process-gone', {
      reason: details.reason,
      exitCode: details.exitCode,
      url: webContents.getURL(),
    });
    console.error('[main] app:render-process-gone', details);
  });

  app.on('child-process-gone', (event, details) => {
    const log = getLogger();
    log.error('[main] app:child-process-gone', {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      serviceName: details.serviceName,
      name: details.name,
    });
    console.error('[main] app:child-process-gone', details);

    if (details.type === 'GPU') {
      log.error('[main] GPU process crashed', {
        reason: details.reason,
        exitCode: details.exitCode,
      });
    }
  });

  contextMenu({ showSaveImageAs: true, showLookUpSelection: false, showSearchWithGoogle: false });

  console.log('[main] contextMenu initialized, configuring app paths');

  // macOS apps run in `/` which can break ripgrep path resolution.
  try {
    process.chdir(homedir());
  } catch {}

  process.env.CODEPILOT_DISABLE_EMBEDDED_WEB_UI = 'true';

  const log = getLogger();

  configureAppPaths();

  log.info('[main] app starting', {
    version: app.getVersion(),
    packaged: app.isPackaged,
    channel: CHANNEL,
    pid: process.pid,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
  });

  log.info('[main] requesting single instance lock');
  if (!requestSingleInstance()) {
    log.warn('[main] another instance is running, exiting');
    return;
  }
  log.info('[main] registering app event handlers');
  registerAppEventHandlers();

  log.info('[main] waiting for app.whenReady()');
  await app.whenReady();
  log.info('[main] app is ready');

  // KV store + Providers
  log.info('[main] initializing KV store backend');
  const kvStore = await createElectronKVStoreBackend();
  log.info('[main] initializing 5 core providers');
  const providers = initProviders(kvStore);
  log.info('[main] 5 core providers initialized', {
    tuiConfig: providers.tuiConfig.getAll(),
    sdkUrl: providers.sdk.getUrl(),
    workspaceCount: providers.project.list().length,
    kvKeys: providers.kv.keys().length,
  });

  // Auto-updater (packaged only; dev falls back to memory backend)
  let updater: UpdaterController;
  try {
    log.info('[main] initializing updater backend', { packaged: app.isPackaged });
    const backend = app.isPackaged
      ? await createElectronUpdaterBackend()
      : createMemoryUpdaterBackend();
    updater = createUpdater(backend);
    log.info('[main] updater initialized successfully');
  } catch (err) {
    log.warn('[main] updater init failed, using memory backend:', String(err));
    updater = createUpdater(createMemoryUpdaterBackend());
  }

  log.info('[main] registering protocol and dock icon');
  app.setAsDefaultProtocolClient('codepilot');
  registerRendererProtocol();
  setDockIcon();

  log.info('[main] setting window registry persistence');
  setWindowRegistryPersistence(createKVStoreWindowPersistence(kvStore));
  log.info('[main] registering IPC handlers');
  registerIpcHandlers(kvStore, updater, providers);

  // Sidecar (utilityProcess.fork + IPC)
  // P1-4: 读取 telemetry 配置，经 env 注入 sidecar 子进程（opt-in OTLP，ADR-001）。
  log.info('[main] starting sidecar process');
  const sidecarTelemetryConfig = readSidecarTelemetryConfig(kvStore);
  startSidecar(sidecarTelemetryConfig);
  log.info('[main] sidecar started', {
    telemetryEnabled: sidecarTelemetryConfig.enabled,
    hasOtlpEndpoint: Boolean(sidecarTelemetryConfig.endpoint),
  });

  // Restore windows + create menu
  if (DEBUG_BG) {
    setDebugBgMode(true);
    log.info('[main] debug-bg mode active', { output: DEBUG_OUTPUT, waitMs: DEBUG_WAIT });
  }

  log.info('[main] restoring main windows');
  const windows = restoreMainWindows();
  log.info('[main] windows restored', { count: windows.length });
  if (windows.length) {
    log.info('[main] creating menu');
    createMenu({
      trigger: (id: string) => {
        const win = getLastFocusedWindow();
        if (win) win.webContents.send('menu-command', id);
      },
      relaunch: () => {
        performRelaunch();
      },
    });
    log.info('[main] menu created');
  }

  if (DEBUG_BG && windows.length > 0) {
    log.info('[main] starting debug capture');
    void runDebugCapture(windows[0]!).catch((err) => {
      log.error('[main] debug capture failed:', err);
      app.exit(1);
    });
  }

  log.info('[main] startup complete');
}

void main().catch((error: Error) => {
  try {
    const log = getLogger();
    log.error('[main] fatal startup error:', error);
    log.error('[main] fatal startup error stack:', error.stack);
    console.error('[main] fatal startup error:', error);
  } catch {}

  const showErrorAndExit = () => {
    dialog.showErrorBox(
      'CodePilot Fatal Error',
      `A fatal error occurred during startup:\n\n${error.message}\n\n${error.stack ?? ''}`,
    );
    app.exit(1);
  };

  if (app.isReady()) {
    showErrorAndExit();
  } else {
    app.on('ready', showErrorAndExit);
  }
});
