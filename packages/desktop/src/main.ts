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
import { app } from 'electron';
import contextMenu from 'electron-context-menu';

import { createMenu } from './menu';
import {
  getLastFocusedWindow,
  registerRendererProtocol,
  setDockIcon,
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
import { getLogger } from './logging';

import { DEBUG_BG, DEBUG_OUTPUT, DEBUG_WAIT, CHANNEL } from './main/state';
import {
  configureAppPaths,
  requestSingleInstance,
  registerAppEventHandlers,
} from './main/lifecycle';
import { registerIpcHandlers } from './main/ipc';
import { startSidecar } from './main/sidecar';
import { runDebugCapture } from './main/debug-capture';

async function main(): Promise<void> {
  contextMenu({ showSaveImageAs: true, showLookUpSelection: false, showSearchWithGoogle: false });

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
  });

  if (!requestSingleInstance()) return;
  registerAppEventHandlers();

  await app.whenReady();

  // KV store + Providers
  const kvStore = await createElectronKVStoreBackend();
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
    const backend = app.isPackaged
      ? await createElectronUpdaterBackend()
      : createMemoryUpdaterBackend();
    updater = createUpdater(backend);
  } catch (err) {
    log.warn('[main] updater init failed, using memory backend:', String(err));
    updater = createUpdater(createMemoryUpdaterBackend());
  }

  app.setAsDefaultProtocolClient('codepilot');
  registerRendererProtocol();
  setDockIcon();

  setWindowRegistryPersistence(createKVStoreWindowPersistence(kvStore));
  registerIpcHandlers(kvStore, updater, providers);

  // Sidecar (utilityProcess.fork + IPC)
  startSidecar();

  // Restore windows + create menu
  if (DEBUG_BG) {
    setDebugBgMode(true);
    log.info('[main] debug-bg mode active', { output: DEBUG_OUTPUT, waitMs: DEBUG_WAIT });
  }

  const windows = restoreMainWindows();
  if (windows.length) {
    createMenu({
      trigger: (id: string) => {
        const win = getLastFocusedWindow();
        if (win) win.webContents.send('menu-command', id);
      },
      relaunch: () => {
        import('./window').then(({ setAppQuitting }) => {
          setAppQuitting();
          app.relaunch();
          app.exit(0);
        });
      },
    });
  }

  if (DEBUG_BG && windows.length > 0) {
    void runDebugCapture(windows[0]!).catch((err) => {
      log.error('[main] debug capture failed:', err);
      app.exit(1);
    });
  }
}

void main().catch((error) => {
  console.error('[main] fatal', error);
  app.exit(1);
});
