// @codepilot/desktop - 系统 IPC handlers (Phase 6.1 拆分自 main.ts)
//
// 职责: 注册非业务类 IPC handler:
//   - sidecar 生命周期 (kill-sidecar / await-initialization)
//   - deep link / server url / 5 核心 Provider (T5.6) / electron-store
//   - window / dialog / fs / shell / notification / relaunch
//   - zoom / titlebar / background / debug 日志
//   - auto-updater (T3.8)
// 业务 handler (session/config/provider/tool/llm/agent) 委托给 ipc-business.ts。
//
// 来源: 原 main.ts L117-434 + L644-669 (registerIpcHandlers 系统分支)。
// 注: 59 个 IPC handler 中, 此处注册 46 个 (含 5 updater); 13 个业务在 ipc-business.ts。

import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, Notification, shell } from 'electron';
import { getLogger } from '../logging';
import { getLastFocusedWindow, setBackgroundColor, setAppQuitting, setTitlebar } from '../window';
import { getDefaultServerUrl, setDefaultServerUrl, type KVStoreBackend } from '../store';
import { type UpdaterController, type UpdateStatus } from '../updater';
import { type DesktopProviders, type TuiConfig } from '../provider-layers';
import { getSidecarEndpoint, isSidecarReady, killSidecar } from '../sidecar-client';
import { pendingDeepLinks } from './state';
import { registerBusinessIpcHandlers } from './ipc-business';

// ─── IPC handler 局部状态 (仅本模块内读写, 不跨模块共享) ──────────────
const pickedFileTokens = new Map<string, Array<{ path: string; name: string; size: number }>>();
let pinchZoomEnabled = true;
let zoomFactor = 1.0;

// ─── IPC handlers (来自 OpenCode ipc.ts, 与 preload.ts 暴露 API 完全对齐) ──
// 注册 59 个 handler (56 ipcMain.handle + 3 ipcMain.on), 满足 P1-F03 ≥35 要求。
// (#25 修复, 2026-07-07: 38 → 43; T5.4 修复, 2026-07-07: 43 → 50; T5.6 修复, 2026-07-07: 50 → 59, 补齐 9 Provider init handler)
// 分类: sidecar/store/window/dialog/shell/zoom/titlebar/debug/CodePilot 业务。
// 实现策略: sidecar HTTP 通信经 sidecar-client 模块; sidecar 未就绪时优雅降级。
export function registerIpcHandlers(
  kvStore: KVStoreBackend,
  updater: UpdaterController,
  providers: DesktopProviders,
): void {
  const log = getLogger();

  // ─── Sidecar 生命周期管理 (T5.4: kill-sidecar 真实实现) ──────────────
  ipcMain.handle('kill-sidecar', () => {
    const result = killSidecar();
    log.info('[main] kill-sidecar', result);
  });
  ipcMain.handle(
    'await-initialization',
    async (): Promise<{
      url: string;
      username: string | null;
      password: string | null;
    }> => {
      // T5.3: 轮询等待 sidecar 就绪 (utilityProcess IPC, 替代 HTTP+Basic Auth)
      // sidecar 启动后由 setSidecarClient 注入全局, isSidecarReady() 返回 true
      const deadline = Date.now() + 30_000;
      while (!isSidecarReady() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const endpoint = getSidecarEndpoint();
      if (endpoint.port === null) {
        throw new Error('sidecar startup timeout (T5.2 utilityProcess.fork 未落地)');
      }
      // IPC 模式: endpoint.port = 0 (占位值, 表示 IPC 直连, 无 HTTP 端口)
      // 返回 ipc:// 协议标识, 渲染进程据此判断通信方式
      return {
        url: endpoint.port === 0 ? 'ipc://sidecar' : `http://127.0.0.1:${endpoint.port}`,
        username: null,
        password: endpoint.password,
      };
    },
  );

  // ─── Deep Links ────────────────────────────────────────────────────
  ipcMain.handle('consume-initial-deep-links', () => pendingDeepLinks.splice(0));

  // ─── Server URL (electron-store persistence, T3.7) ──────────────────
  ipcMain.handle('get-default-server-url', () => {
    // 环境变量优先, 其次 electron-store 持久化值
    return process.env.CODEPILOT_SERVER_URL ?? getDefaultServerUrl(kvStore);
  });
  ipcMain.handle('set-default-server-url', (_event, url: string | null) => {
    setDefaultServerUrl(kvStore, url);
  });

  // ─── T5.6: 5 核心 Provider 本地持久化 IPC (非内存 signal) ──────────
  // TuiConfig / SDK / Project / KV / Toast — electron-store 持久化后端
  ipcMain.handle('tui-config:get', (_event, key?: string): unknown => {
    return key ? providers.tuiConfig.get(key as keyof TuiConfig) : providers.tuiConfig.getAll();
  });
  ipcMain.handle('tui-config:update', (_event, patch: Record<string, unknown>): void => {
    providers.tuiConfig.update(patch as Partial<{ mouse: boolean; leader_timeout: number }>);
  });
  ipcMain.handle('workspace:list', (): Array<{ id: string; info: unknown }> => {
    return providers.project.list() as Array<{ id: string; info: unknown }>;
  });
  ipcMain.handle('workspace:register', (_event, id: string, info: unknown): void => {
    providers.project.register({ id, info });
  });
  ipcMain.handle('workspace:get-current', (): string | undefined => {
    return providers.project.getCurrent();
  });
  ipcMain.handle('workspace:set-current', (_event, id: string): void => {
    providers.project.setCurrent(id);
  });
  ipcMain.handle(
    'toast:show',
    (_event, message: string, variant?: 'info' | 'success' | 'warn' | 'error'): string => {
      return providers.toast.show(message, variant);
    },
  );
  ipcMain.handle('toast:list', () => providers.toast.list());
  ipcMain.handle('toast:dismiss', (_event, id: string): void => {
    providers.toast.dismiss(id);
  });

  // ─── Store (electron-store 持久化, T3.7) ─────────────────────────────
  ipcMain.handle('store-get', (_event, name: string, key: string): string | null => {
    return kvStore.get(name, key);
  });
  ipcMain.handle('store-set', (_event, name: string, key: string, value: string) => {
    kvStore.set(name, key, value);
  });
  ipcMain.handle('store-delete', (_event, name: string, key: string) => {
    kvStore.delete(name, key);
  });
  ipcMain.handle('store-clear', (_event, name: string) => {
    kvStore.clear(name);
  });
  ipcMain.handle('store-keys', (_event, name: string): string[] => {
    return kvStore.keys(name);
  });
  ipcMain.handle('store-length', (_event, name: string): number => {
    return kvStore.length(name);
  });

  // ─── Window ────────────────────────────────────────────────────────
  ipcMain.handle('get-window-count', () => BrowserWindow.getAllWindows().length);
  ipcMain.handle('get-window-id', () => randomUUID());
  ipcMain.handle('get-window-focused', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win?.isFocused() ?? false;
  });
  ipcMain.handle('set-window-focus', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    win?.focus();
  });
  ipcMain.handle('show-window', () => {
    const win = getLastFocusedWindow();
    if (win) {
      win.show();
      win.focus();
    }
  });
  // ─── Desktop Menu Action (Task 5: Windows 自绘菜单 / macOS 原生菜单复用) ──
  ipcMain.handle('run-desktop-menu-action', async (event, action: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    switch (action) {
      case 'window.minimize': win.minimize(); break;
      case 'window.zoom':
      case 'window.maximize': win.isMaximized() ? win.unmaximize() : win.maximize(); break;
      case 'window.close':
      case 'file.close': win.close(); break;
      case 'view.reload': win.reload(); break;
      case 'view.force-reload': win.webContents.reloadIgnoringCache(); break;
      case 'view.devtools': win.webContents.toggleDevTools(); break;
      case 'view.zoom-in': win.webContents.setZoomFactor(Math.min(3, win.webContents.getZoomFactor() + 0.1)); break;
      case 'view.zoom-out': win.webContents.setZoomFactor(Math.max(0.5, win.webContents.getZoomFactor() - 0.1)); break;
      case 'view.reset-zoom': win.webContents.setZoomFactor(1); break;
      case 'view.fullscreen': win.setFullScreen(!win.isFullScreen()); break;
      case 'app.relaunch': app.relaunch(); app.exit(0); break;
      case 'app.quit': app.quit(); break;
      case 'app.settings': win.webContents.send('menu-command', 'settings'); break;
      case 'app.about': {
        void dialog.showMessageBox(win, {
          type: 'info',
          title: 'About CodePilot',
          message: 'CodePilot Desktop',
          detail: `Version: ${app.getVersion()}\nElectron: ${process.versions.electron}\nNode: ${process.versions.node}`,
        });
        break;
      }
      case 'file.new-window': /* TODO: 多窗口支持 */ break;
      case 'file.open-folder': {
        const result = await dialog.showOpenDialog(win, {
          properties: ['openDirectory'],
          title: 'Open Folder',
        });
        if (!result.canceled && result.filePaths.length > 0) {
          win.webContents.send('menu-command', 'file.open-folder', result.filePaths[0]);
        }
        break;
      }
      case 'help.check-updates': {
        try {
          await updater.checkForUpdates();
        } catch (err) {
          console.warn('[ipc] check-updates failed:', err);
        }
        break;
      }
      case 'edit.copy': win.webContents.copy(); break;
      case 'edit.cut': win.webContents.cut(); break;
      case 'edit.paste': win.webContents.paste(); break;
      case 'edit.undo': win.webContents.undo(); break;
      case 'edit.redo': win.webContents.redo(); break;
      case 'edit.select-all': win.webContents.selectAll(); break;
      default:
        console.warn('[ipc] Unknown menu action:', action);
    }
  });

  // ─── Dialogs (T2.6 §1.4: 文件/目录选择器) ──────────────────────────
  ipcMain.handle(
    'open-directory-picker',
    async (_event, opts?: { multiple?: boolean; title?: string; defaultPath?: string }) => {
      const result = await dialog.showOpenDialog({
        properties: [opts?.multiple ? 'multiSelections' : 'openDirectory'].filter(
          Boolean,
        ) as never[],
        title: opts?.title ?? 'Choose folder',
        defaultPath: opts?.defaultPath,
      });
      if (result.canceled) return null;
      if (opts?.multiple) return result.filePaths;
      return result.filePaths[0] ?? null;
    },
  );

  ipcMain.handle(
    'open-file-picker',
    async (
      _event,
      opts?: { multiple?: boolean; title?: string; defaultPath?: string; extensions?: string[] },
    ): Promise<{
      token: string;
      files: Array<{ path: string; name: string; size: number }>;
    } | null> => {
      const { statSync } = await import('node:fs');
      const result = await dialog.showOpenDialog({
        properties: [opts?.multiple ? 'multiSelections' : 'openFile'].filter(Boolean) as never[],
        title: opts?.title ?? 'Choose file',
        defaultPath: opts?.defaultPath,
        filters: opts?.extensions?.length
          ? [{ name: 'Custom', extensions: opts.extensions }]
          : undefined,
      });
      if (result.canceled) return null;
      const token = randomUUID();
      const files = result.filePaths.map((path) => {
        const stat = statSync(path);
        return { path, name: path.split(/[\\/]/).pop() ?? path, size: stat.size };
      });
      pickedFileTokens.set(token, files);
      return { token, files };
    },
  );

  ipcMain.handle(
    'read-picked-file',
    async (_event, _token: string, path: string): Promise<ArrayBuffer> => {
      const { readFile } = await import('node:fs/promises');
      const buffer = await readFile(path);
      return buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer;
    },
  );

  ipcMain.handle('release-picked-files', (_event, token: string) => {
    pickedFileTokens.delete(token);
  });

  // ─── File System (P1-8: 文件树遍历 + 文件读取) ──────────────────────
  // fs:list  — 列出目录内容 (目录优先, 隐藏文件/node_modules 过滤)
  // fs:read  — 读取文件内容为 utf-8 文本 (只读预览)
  ipcMain.handle(
    'fs:list',
    async (
      _event,
      dirPath: string,
    ): Promise<Array<{ name: string; path: string; type: 'file' | 'dir' }>> => {
      const { readdir } = await import('node:fs/promises');
      try {
        const entries = await readdir(dirPath, { withFileTypes: true });
        const result: Array<{ name: string; path: string; type: 'file' | 'dir' }> = [];
        for (const entry of entries) {
          // 过滤隐藏文件 (以 . 开头) 和 node_modules / .git 等
          if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
          const fullPath = join(dirPath, entry.name);
          const isDir = entry.isDirectory();
          result.push({
            name: entry.name,
            path: fullPath,
            type: isDir ? 'dir' : 'file',
          });
        }
        // 目录优先, 然后按名称排序 (大小写不敏感)
        result.sort((a, b) => {
          if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        });
        return result;
      } catch (error) {
        log.error('[main] fs:list failed', { dirPath, error });
        return [];
      }
    },
  );

  ipcMain.handle('fs:read', async (_event, filePath: string): Promise<string> => {
    const { readFile } = await import('node:fs/promises');
    try {
      return await readFile(filePath, 'utf-8');
    } catch (error) {
      log.error('[main] fs:read failed', { filePath, error });
      throw error;
    }
  });

  ipcMain.handle(
    'save-file-picker',
    async (_event, opts?: { title?: string; defaultPath?: string }): Promise<string | null> => {
      const result = await dialog.showSaveDialog({
        title: opts?.title ?? 'Save file',
        defaultPath: opts?.defaultPath,
      });
      if (result.canceled) return null;
      return result.filePath ?? null;
    },
  );

  // ─── Shell / Notification ──────────────────────────────────────────
  ipcMain.on('open-link', (_event, url: string) => {
    void shell.openExternal(url);
  });

  ipcMain.handle('open-path', async (_event, path: string, _app?: string): Promise<void> => {
    await shell.openPath(path);
  });

  ipcMain.on('show-notification', (_event, title: string, body?: string) => {
    // T5.4: 使用 electron Notification API 显示系统通知 (非仅 console.log)
    if (!Notification.isSupported()) {
      log.warn('[main] notification not supported, falling back to log', { title, body });
      return;
    }
    const notification = new Notification({ title, body });
    notification.show();
  });

  // ─── Relaunch ──────────────────────────────────────────────────────
  ipcMain.on('relaunch', () => {
    setAppQuitting();
    app.relaunch();
    app.exit(0);
  });

  // ─── Zoom (与 pinch-zoom-enabled-changed / zoom-factor-changed 事件配合) ─
  ipcMain.handle('get-zoom-factor', (event) => event.sender.getZoomFactor());
  ipcMain.handle('set-zoom-factor', (event, factor: number) => {
    event.sender.setZoomFactor(factor);
    zoomFactor = factor;
    event.sender.send('zoom-factor-changed', factor);
  });
  ipcMain.handle('get-pinch-zoom-enabled', () => pinchZoomEnabled);
  ipcMain.handle('set-pinch-zoom-enabled', (event, enabled: boolean) => {
    pinchZoomEnabled = enabled;
    event.sender.send('pinch-zoom-enabled-changed', enabled);
  });

  // ─── Titlebar / Background ─────────────────────────────────────────
  ipcMain.handle('set-titlebar', (event, theme: { mode: 'light' | 'dark' }) => {
    // T5.4: 应用主题到原生 title bar (非仅丢弃参数)
    const win = BrowserWindow.fromWebContents(event.sender);
    // 设置原生主题源 (影响 macOS title bar + Windows title bar overlay 颜色)
    nativeTheme.themeSource = theme.mode;
    // Windows: 更新 title bar overlay (frameless 窗口); 主题状态由 window.ts 内部 WeakMap 维护
    if (!win) return;
    setTitlebar(win, theme);
  });
  ipcMain.handle('set-background-color', (_event, color: string) => {
    setBackgroundColor(color);
  });

  // ─── Debug / Fatal Errors ──────────────────────────────────────────
  ipcMain.handle('export-debug-logs', async (): Promise<string> => {
    // T5.4 / P6-7: 收集 debug 日志 (从 electron-log 当前日志文件读取)
    // 日志路径由 logging.ts 配置: ~/.codepilot/logs/main-YYYY-MM-DD.log
    try {
      const { readFile } = await import('node:fs/promises');
      const logFile = getLogger().transports.file.getFile().path;
      const content = await readFile(logFile, 'utf-8');
      // 返回最后 1000 行日志 (避免过大)
      const lines = content.split('\n').slice(-1000);
      return JSON.stringify({
        logFile,
        lines,
        timestamp: new Date().toISOString(),
        appVersion: app.getVersion(),
        platform: process.platform,
      });
    } catch (error) {
      return JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString(),
        appVersion: app.getVersion(),
        platform: process.platform,
      });
    }
  });
  ipcMain.handle(
    'record-fatal-renderer-error',
    (
      _event,
      error: { error: string; url: string; version?: string; platform: string; os?: string },
    ) => {
      log.error('[main] fatal renderer error', error);
    },
  );

  // ─── Auto Updater (T3.8: electron-updater IPC) ─────────────────────
  ipcMain.handle('updater:check', async () => {
    await updater.checkForUpdates();
    return updater.getStatus();
  });
  ipcMain.handle('updater:download', async () => {
    await updater.downloadUpdate();
    return updater.getStatus();
  });
  ipcMain.handle('updater:install', () => {
    updater.quitAndInstall();
  });
  ipcMain.handle('updater:get-status', () => {
    return updater.getStatus();
  });
  // 订阅状态变化: 立即发送当前状态 + 后续变化通过 event.sender.send 推送
  ipcMain.handle('updater:subscribe', (event) => {
    event.sender.send('updater:status', updater.getStatus());
    const unsubscribe = updater.onStatusChange((status: UpdateStatus) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('updater:status', status);
      }
    });
    // 窗口关闭时取消订阅
    event.sender.once('destroyed', unsubscribe);
  });

  // ─── 业务 handler (session/config/provider/tool/llm/agent) ──────────
  registerBusinessIpcHandlers();
}
