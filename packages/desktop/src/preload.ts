// @codepilot/desktop - 预加载脚本 (Context Bridge)
//
// 参考: OpenCode packages/desktop/src/preload/index.ts (Electron 42.3.3)
// 设计: contextBridge.exposeInMainWorld("api", api) 向渲染进程暴露受限 API。
// 渲染进程只允许调用 window.api (per AGENTS.md), 主进程通过 ipcMain.handle 实现。
//
// 注意: 实际打包需 CI 环境 (electron 安装), 本文件仅为代码骨架。

import { contextBridge, ipcRenderer, webUtils } from 'electron';

import type { agent } from '@codepilot/core';

/**
 * AgentEvent 类型 (从 core 的 agent.AgentEvent 构造器返回类型派生)。
 * core 未直接导出 AgentEvent 类型联合，故用 ReturnType 派生。
 * 与 renderer/context/Platform.tsx 的 AgentEvent 定义一致 (用 type 字段, 非 _tag)。
 */
type AgentEvent = ReturnType<typeof agent.AgentEvent.textDelta>;

// ─── 类型定义 (与 OpenCode preload/types.ts 对齐) ──────────────────────────
export type ServerReadyData = {
  url: string;
  username: string | null;
  password: string | null;
};

export type TitlebarTheme = {
  mode: 'light' | 'dark';
};

export type FatalRendererError = {
  error: string;
  url: string;
  version?: string;
  platform: string;
  os?: string;
};

export type ElectronAPI = {
  killSidecar: () => Promise<void>;
  awaitInitialization: () => Promise<ServerReadyData>;
  // P1-3: renderer 经此 bridge 获取 sidecar HTTP token，注入 Authorization 请求头。
  // sidecar 启动后 token 由 ready IPC event 回传 main，存于 sidecar-client 全局状态。
  getSidecarToken: () => Promise<string | null>;
  consumeInitialDeepLinks: () => Promise<string[]>;
  getDefaultServerUrl: () => Promise<string | null>;
  setDefaultServerUrl: (url: string | null) => Promise<void>;
  storeGet: (name: string, key: string) => Promise<string | null>;
  storeSet: (name: string, key: string, value: string) => Promise<void>;
  storeDelete: (name: string, key: string) => Promise<void>;
  storeClear: (name: string) => Promise<void>;
  storeKeys: (name: string) => Promise<string[]>;
  storeLength: (name: string) => Promise<number>;

  getWindowCount: () => Promise<number>;
  getWindowID: () => Promise<string>;
  onMenuCommand: (cb: (id: string) => void) => () => void;
  onDeepLink: (cb: (urls: string[]) => void) => () => void;

  openDirectoryPicker: (opts?: {
    multiple?: boolean;
    title?: string;
    defaultPath?: string;
  }) => Promise<string | string[] | null>;
  openFilePicker: (opts?: {
    multiple?: boolean;
    title?: string;
    defaultPath?: string;
    extensions?: string[];
  }) => Promise<{ token: string; files: { path: string; name: string; size: number }[] } | null>;
  readPickedFile: (token: string, path: string) => Promise<ArrayBuffer>;
  releasePickedFiles: (token: string) => Promise<void>;
  getPathForFile: (file: File) => string;
  saveFilePicker: (opts?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  openLink: (url: string) => void;
  openPath: (path: string, app?: string) => Promise<void>;
  // ─── File System (P1-8: 文件树遍历 + 文件读取) ──────────────────────
  listDir: (path: string) => Promise<Array<{ name: string; path: string; type: 'file' | 'dir' }>>;
  readFile: (path: string) => Promise<string>;
  showNotification: (title: string, body?: string) => void;
  getWindowFocused: () => Promise<boolean>;
  setWindowFocus: () => Promise<void>;
  showWindow: () => Promise<void>;
  runDesktopMenuAction: (action: string) => Promise<void>;
  relaunch: () => void;
  getZoomFactor: () => Promise<number>;
  setZoomFactor: (factor: number) => Promise<void>;
  getPinchZoomEnabled: () => Promise<boolean>;
  setPinchZoomEnabled: (enabled: boolean) => Promise<void>;
  onPinchZoomEnabledChanged: (cb: (enabled: boolean) => void) => () => void;
  onZoomFactorChanged: (cb: (factor: number) => void) => () => void;
  setTitlebar: (theme: TitlebarTheme) => Promise<void>;
  setBackgroundColor: (color: string) => Promise<void>;
  exportDebugLogs: () => Promise<string>;
  recordFatalRendererError: (error: FatalRendererError) => Promise<void>;

  // ─── CodePilot 业务 API (与 sidecar 通信, T1.K.1 后完整实现) ──────────
  listSessions: () => Promise<Array<{ id: string; title?: string; updatedAt?: string }>>;
  createSession: (title?: string) => Promise<{ id: string }>;
  deleteSession: (id: string) => Promise<void>;
  updateSession: (id: string, updates: { title?: string }) => Promise<void>;
  getConfig: (key?: string) => Promise<string | null | undefined>;
  setConfig: (key: string, value: unknown) => Promise<void>;
  resetConfig: () => Promise<void>;
  listProviders: () => Promise<Array<{ id: string; name: string; enabled: boolean }>>;
  testProvider: (id: string) => Promise<{ ok: boolean; error?: string }>;
  setDefaultProvider: (id: string) => Promise<void>;
  // ─── Task 7: Provider 配置 CRUD ──────────────────────────────────
  // setProvider: 新增/更新 provider 配置（写回 config 文件）
  // deleteProvider: 删除 provider 配置（写回 config 文件）
  // listProviderConfigs: 返回完整 providers 对象 Record<id, ProviderConfig>
  setProvider: (id: string, config: Record<string, unknown>) => Promise<void>;
  deleteProvider: (id: string) => Promise<void>;
  listProviderConfigs: () => Promise<Record<string, Record<string, unknown>>>;
  listTools: () => Promise<Array<{ name: string; description: string }>>;
  llmComplete: (prompt: string, opts?: { model?: string; provider?: string }) => Promise<string>;

  // ─── Auto Updater (T3.8) ────────────────────────────────────────────
  updaterCheck: () => Promise<void>;
  updaterDownload: () => Promise<void>;
  updaterInstall: () => Promise<void>;
  updaterGetStatus: () => Promise<unknown>;
  onUpdaterStatus: (cb: (status: unknown) => void) => () => void;

  // ─── Agent Stream (P1-2.3: 流式 AI 回复 API) ──────────────────────
  // agentStreamStart: 发起流式请求, 立即返回; 后续事件通过 onAgentStream* 订阅
  // onAgentStreamDelta: 订阅 AgentEvent 流 (text_delta / tool_call / tool_result / usage / ...)
  // onAgentStreamEnd: 订阅流结束 (turn_end 后 sidecar 推送 agent:end)
  // onAgentStreamError: 订阅流错误 (AgentLoop 抛错时 sidecar 推送 agent:error)
  // 每个订阅返回 unsubscribe 函数, 在 SolidJS onCleanup 中调用以避免内存泄漏
  agentStreamStart: (params: {
    prompt: string;
    sessionId: string;
    goalMode?: boolean;
    goal?: string;
  }) => Promise<void>;
  onAgentStreamDelta: (cb: (event: AgentEvent) => void) => () => void;
  onAgentStreamEnd: (cb: () => void) => () => void;
  onAgentStreamError: (cb: (error: string) => void) => () => void;
};

// ─── API 实现 (精简版, 来自 OpenCode preload/index.ts) ──────────────────────
const api: ElectronAPI = {
  killSidecar: () => ipcRenderer.invoke('kill-sidecar'),
  awaitInitialization: () => ipcRenderer.invoke('await-initialization'),
  getSidecarToken: () => ipcRenderer.invoke('sidecar:getToken'),
  consumeInitialDeepLinks: () => ipcRenderer.invoke('consume-initial-deep-links'),
  getDefaultServerUrl: () => ipcRenderer.invoke('get-default-server-url'),
  setDefaultServerUrl: (url) => ipcRenderer.invoke('set-default-server-url', url),
  storeGet: (name, key) => ipcRenderer.invoke('store-get', name, key),
  storeSet: (name, key, value) => ipcRenderer.invoke('store-set', name, key, value),
  storeDelete: (name, key) => ipcRenderer.invoke('store-delete', name, key),
  storeClear: (name) => ipcRenderer.invoke('store-clear', name),
  storeKeys: (name) => ipcRenderer.invoke('store-keys', name),
  storeLength: (name) => ipcRenderer.invoke('store-length', name),

  getWindowCount: () => ipcRenderer.invoke('get-window-count'),
  getWindowID: () => ipcRenderer.invoke('get-window-id'),
  onMenuCommand: (cb) => {
    const handler = (_: unknown, id: string) => cb(id);
    ipcRenderer.on('menu-command', handler);
    return () => ipcRenderer.removeListener('menu-command', handler);
  },
  onDeepLink: (cb) => {
    const handler = (_: unknown, urls: string[]) => cb(urls);
    ipcRenderer.on('deep-link', handler);
    return () => ipcRenderer.removeListener('deep-link', handler);
  },

  openDirectoryPicker: (opts) =>
    ipcRenderer.invoke('open-directory-picker', {
      multiple: opts?.multiple ?? false,
      title: opts?.title ?? 'Choose folder',
      defaultPath: opts?.defaultPath,
    }),
  openFilePicker: (opts) =>
    ipcRenderer.invoke('open-file-picker', {
      multiple: opts?.multiple ?? false,
      title: opts?.title ?? 'Choose file',
      defaultPath: opts?.defaultPath,
      extensions: opts?.extensions ?? [],
    }),
  readPickedFile: (token, path) => ipcRenderer.invoke('read-picked-file', token, path),
  releasePickedFiles: (token) => ipcRenderer.invoke('release-picked-files', token),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  saveFilePicker: (opts) =>
    ipcRenderer.invoke('save-file-picker', {
      title: opts?.title ?? 'Save file',
      defaultPath: opts?.defaultPath,
    }),
  openLink: (url) => ipcRenderer.send('open-link', url),
  openPath: (path, app) => ipcRenderer.invoke('open-path', path, app),
  // ─── File System (P1-8: 文件树遍历 + 文件读取) ──────────────────────
  listDir: (path) => ipcRenderer.invoke('fs:list', path),
  readFile: (path) => ipcRenderer.invoke('fs:read', path),
  showNotification: (title, body) => ipcRenderer.send('show-notification', title, body),
  getWindowFocused: () => ipcRenderer.invoke('get-window-focused'),
  setWindowFocus: () => ipcRenderer.invoke('set-window-focus'),
  showWindow: () => ipcRenderer.invoke('show-window'),
  runDesktopMenuAction: (action: string) => ipcRenderer.invoke('run-desktop-menu-action', action),
  relaunch: () => ipcRenderer.send('relaunch'),
  getZoomFactor: () => ipcRenderer.invoke('get-zoom-factor'),
  setZoomFactor: (factor) => ipcRenderer.invoke('set-zoom-factor', factor),
  getPinchZoomEnabled: () => ipcRenderer.invoke('get-pinch-zoom-enabled'),
  setPinchZoomEnabled: (enabled) => ipcRenderer.invoke('set-pinch-zoom-enabled', enabled),
  onPinchZoomEnabledChanged: (cb) => {
    const handler = (_: unknown, enabled: boolean) => cb(enabled);
    ipcRenderer.on('pinch-zoom-enabled-changed', handler);
    return () => ipcRenderer.removeListener('pinch-zoom-enabled-changed', handler);
  },
  onZoomFactorChanged: (cb) => {
    const handler = (_: unknown, factor: number) => cb(factor);
    ipcRenderer.on('zoom-factor-changed', handler);
    return () => ipcRenderer.removeListener('zoom-factor-changed', handler);
  },
  setTitlebar: (theme) => ipcRenderer.invoke('set-titlebar', theme),
  setBackgroundColor: (color) => ipcRenderer.invoke('set-background-color', color),
  exportDebugLogs: () => ipcRenderer.invoke('export-debug-logs'),
  recordFatalRendererError: (error) => ipcRenderer.invoke('record-fatal-renderer-error', error),

  // ─── CodePilot 业务 API (与 sidecar 通信, T1.K.1 后完整实现) ──────────
  listSessions: () => ipcRenderer.invoke('session:list'),
  createSession: (title) => ipcRenderer.invoke('session:create', title),
  deleteSession: (id) => ipcRenderer.invoke('session:delete', id),
  updateSession: (id, updates) => ipcRenderer.invoke('session:update', id, updates),
  getConfig: (key) => ipcRenderer.invoke('config:get', key),
  setConfig: (key, value) => ipcRenderer.invoke('config:set', key, value),
  resetConfig: () => ipcRenderer.invoke('config:reset'),
  listProviders: () => ipcRenderer.invoke('provider:list'),
  testProvider: (id) => ipcRenderer.invoke('provider:test', id),
  setDefaultProvider: (id) => ipcRenderer.invoke('provider:set-default', id),
  // ─── Task 7: Provider 配置 CRUD ──────────────────────────────────
  setProvider: (id, config) => ipcRenderer.invoke('provider:set', id, config),
  deleteProvider: (id) => ipcRenderer.invoke('provider:delete', id),
  listProviderConfigs: () => ipcRenderer.invoke('provider:list-configs'),
  listTools: () => ipcRenderer.invoke('tool:list'),
  llmComplete: (prompt, opts) => ipcRenderer.invoke('llm:complete', prompt, opts),

  // ─── Auto Updater (T3.8) ────────────────────────────────────────────
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterDownload: () => ipcRenderer.invoke('updater:download'),
  updaterInstall: () => ipcRenderer.invoke('updater:install'),
  updaterGetStatus: () => ipcRenderer.invoke('updater:get-status'),
  onUpdaterStatus: (cb) => {
    const handler = (_: unknown, status: unknown) => cb(status);
    ipcRenderer.on('updater:status', handler);
    void ipcRenderer.invoke('updater:subscribe');
    return () => ipcRenderer.removeListener('updater:status', handler);
  },

  // ─── Agent Stream (P1-2.3: 流式 AI 回复 API) ──────────────────────
  agentStreamStart: (params) => ipcRenderer.invoke('agent:stream:start', params),
  onAgentStreamDelta: (cb) => {
    const handler = (_: unknown, event: AgentEvent) => cb(event);
    ipcRenderer.on('agent:stream:delta', handler);
    return () => ipcRenderer.removeListener('agent:stream:delta', handler);
  },
  onAgentStreamEnd: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('agent:stream:end', handler);
    return () => ipcRenderer.removeListener('agent:stream:end', handler);
  },
  onAgentStreamError: (cb) => {
    const handler = (_: unknown, error: string) => cb(error);
    ipcRenderer.on('agent:stream:error', handler);
    return () => ipcRenderer.removeListener('agent:stream:error', handler);
  },
};

// ─── Context Bridge ───────────────────────────────────────────────────
// 将 api 对象挂载到渲染进程 window.api (contextIsolation: true, sandbox: true)
contextBridge.exposeInMainWorld('api', api);

// TypeScript: 确保 window.api 类型可用 (渲染进程侧)
declare global {
  interface Window {
    api: ElectronAPI;
  }
}
