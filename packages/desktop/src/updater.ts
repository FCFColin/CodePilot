// updater.ts - 自动更新控制器 (electron-updater 接入, T3.8)
//
// 设计:
// - UpdaterBackend 接口: 抽象 electron-updater 的 autoUpdater (便于测试)
// - UpdaterController 接口: 对外公开的 check/download/install/status API
// - createUpdater(backend): 工厂函数, 绑定事件 → 状态机 → 通知监听器
// - createMemoryUpdaterBackend(): 内存 mock (用于测试, 无 electron 依赖)
// - createElectronUpdaterBackend(): electron-updater 实现 (动态导入)
//
// 参考: OpenCode packages/desktop/src/main/updater.ts
// electron-updater API: https://www.electron.build/auto-update

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export interface UpdateInfo {
  readonly version: string;
  readonly releaseDate?: string;
  readonly releaseNotes?: string | unknown;
}

export type UpdateStatus =
  | { readonly state: 'idle' }
  | { readonly state: 'checking' }
  | { readonly state: 'available'; readonly version: string }
  | { readonly state: 'not-available' }
  | { readonly state: 'downloading'; readonly percent: number }
  | { readonly state: 'downloaded'; readonly version: string }
  | { readonly state: 'error'; readonly message: string };

export type StatusListener = (status: UpdateStatus) => void;

export type UpdaterEvent =
  | 'checking-for-update'
  | 'update-available'
  | 'update-not-available'
  | 'error'
  | 'download-progress'
  | 'update-downloaded';

// ---------------------------------------------------------------------------
// UpdaterBackend 接口 (抽象 electron-updater autoUpdater)
// ---------------------------------------------------------------------------

export interface UpdaterBackend {
  checkForUpdates(): Promise<{ info: UpdateInfo | null }>;
  downloadUpdate(): Promise<string[]>;
  quitAndInstall(): void;
  on(event: UpdaterEvent, listener: (...args: unknown[]) => void): void;
  setAutoDownload(enabled: boolean): void;
  setAutoInstallOnAppQuit(enabled: boolean): void;
}

// ---------------------------------------------------------------------------
// UpdaterController 接口 (对外公开 API)
// ---------------------------------------------------------------------------

export interface UpdaterController {
  checkForUpdates(): Promise<void>;
  downloadUpdate(): Promise<void>;
  quitAndInstall(): void;
  getStatus(): UpdateStatus;
  onStatusChange(cb: StatusListener): () => void;
}

// ---------------------------------------------------------------------------
// createUpdater - 工厂函数, 绑定事件 → 状态机 → 通知
// ---------------------------------------------------------------------------

export function createUpdater(backend: UpdaterBackend): UpdaterController {
  let status: UpdateStatus = { state: 'idle' };
  const listeners = new Set<StatusListener>();

  const notify = (newStatus: UpdateStatus) => {
    status = newStatus;
    for (const cb of listeners) {
      try {
        cb(newStatus);
      } catch (err) {
        // 监听器错误不影响状态机，但记录便于诊断（P2-D2.6.x）
        console.warn('[updater] status listener error', err);
      }
    }
  };

  // 默认: 不自动下载 (由用户确认)
  backend.setAutoDownload(false);
  // 默认: 应用退出时自动安装已下载的更新
  backend.setAutoInstallOnAppQuit(true);

  backend.on('checking-for-update', () => {
    notify({ state: 'checking' });
  });

  backend.on('update-available', (info: unknown) => {
    const version = (info as UpdateInfo)?.version ?? 'unknown';
    notify({ state: 'available', version });
  });

  backend.on('update-not-available', () => {
    notify({ state: 'not-available' });
  });

  backend.on('error', (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    notify({ state: 'error', message });
  });

  backend.on('download-progress', (progress: unknown) => {
    const percent = (progress as { percent?: number })?.percent ?? 0;
    notify({ state: 'downloading', percent: Math.round(percent) });
  });

  backend.on('update-downloaded', (info: unknown) => {
    const version = (info as UpdateInfo)?.version ?? 'unknown';
    notify({ state: 'downloaded', version });
  });

  return {
    async checkForUpdates() {
      try {
        await backend.checkForUpdates();
      } catch (error) {
        notify({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
    async downloadUpdate() {
      try {
        await backend.downloadUpdate();
      } catch (error) {
        notify({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
    quitAndInstall() {
      backend.quitAndInstall();
    },
    getStatus() {
      return status;
    },
    onStatusChange(cb: StatusListener) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}

// ---------------------------------------------------------------------------
// createMemoryUpdaterBackend - 内存 mock (用于测试)
// ---------------------------------------------------------------------------

export interface MemoryUpdaterBackend extends UpdaterBackend {
  // 测试辅助: 手动触发事件
  emit(event: UpdaterEvent, ...args: unknown[]): void;
  // 测试辅助: 设置 checkForUpdates 返回值
  setNextCheckResult(info: UpdateInfo | null): void;
  // 测试辅助: 设置 checkForUpdates/downloadUpdate 是否抛错
  setCheckError(error: Error | null): void;
  setDownloadError(error: Error | null): void;
  // 测试辅助: 查询调用记录
  readonly checkCallCount: number;
  readonly downloadCallCount: number;
  readonly installCallCount: number;
  readonly autoDownload: boolean;
  readonly autoInstallOnAppQuit: boolean;
}

export function createMemoryUpdaterBackend(): MemoryUpdaterBackend {
  const handlers = new Map<UpdaterEvent, Array<(...args: unknown[]) => void>>();
  let nextCheckResult: UpdateInfo | null = null;
  let checkError: Error | null = null;
  let downloadError: Error | null = null;
  let autoDownload = false;
  let autoInstallOnAppQuit = true;
  let checkCount = 0;
  let downloadCount = 0;
  let installCount = 0;

  return {
    async checkForUpdates() {
      checkCount++;
      if (checkError) throw checkError;
      return { info: nextCheckResult };
    },
    async downloadUpdate() {
      downloadCount++;
      if (downloadError) throw downloadError;
      return [];
    },
    quitAndInstall() {
      installCount++;
    },
    on(event, listener) {
      const list = handlers.get(event) ?? [];
      list.push(listener);
      handlers.set(event, list);
    },
    setAutoDownload(enabled) {
      autoDownload = enabled;
    },
    setAutoInstallOnAppQuit(enabled) {
      autoInstallOnAppQuit = enabled;
    },
    emit(event, ...args) {
      const list = handlers.get(event) ?? [];
      for (const h of list) h(...args);
    },
    setNextCheckResult(info) {
      nextCheckResult = info;
    },
    setCheckError(error) {
      checkError = error;
    },
    setDownloadError(error) {
      downloadError = error;
    },
    get checkCallCount() {
      return checkCount;
    },
    get downloadCallCount() {
      return downloadCount;
    },
    get installCallCount() {
      return installCount;
    },
    get autoDownload() {
      return autoDownload;
    },
    get autoInstallOnAppQuit() {
      return autoInstallOnAppQuit;
    },
  };
}

// ---------------------------------------------------------------------------
// createElectronUpdaterBackend - electron-updater 实现 (动态导入)
// ---------------------------------------------------------------------------

export async function createElectronUpdaterBackend(): Promise<UpdaterBackend> {
  const { autoUpdater } = await import('electron-updater');

  return {
    async checkForUpdates() {
      const result = await autoUpdater.checkForUpdates();
      const info = result?.updateInfo
        ? {
            version: result.updateInfo.version,
            releaseDate: result.updateInfo.releaseDate,
            releaseNotes: result.updateInfo.releaseNotes,
          }
        : null;
      return { info };
    },
    async downloadUpdate() {
      return autoUpdater.downloadUpdate();
    },
    quitAndInstall() {
      autoUpdater.quitAndInstall();
    },
    on(event, listener) {
      autoUpdater.on(event, listener as (...args: unknown[]) => void);
    },
    setAutoDownload(enabled) {
      autoUpdater.autoDownload = enabled;
    },
    setAutoInstallOnAppQuit(enabled) {
      autoUpdater.autoInstallOnAppQuit = enabled;
    },
  };
}
