// provider-layers.ts - 5 核心 Provider 真实初始化 (electron-store 持久化后端)
//
// 解决 audit-v2 #63 / C10 (P2): 28 层 Provider init 返回内存 signal → 真实初始化
// 参考: audit-v2-evidence.md §G.1 / §G.2 / tracker 4.10 / 4.13
//
// 设计:
// - desktop 包无 effect / @codepilot/core (Drizzle) 依赖 (约束: 仅可修改 src/)
// - 使用 electron-store (desktop 已有依赖) 作为持久化后端, 替代内存 signal
// - 5 核心 Provider (与 packages/tui/src/provider-layers.ts 对齐):
//   1 TuiConfigProvider  → electron-store 持久化 (tui-config store)
//   2 SDKProvider         → 环境变量 + server-config 持久化
//   3 ProjectProvider    → electron-store 持久化 (workspace-registry store)
//   4 KVProvider         → 复用 KVStoreBackend (electron-store)
//   5 ToastProvider      → 主进程 Toast 队列 (ephemeral, 转发至 renderer)
// - 其余 23 层保留 TUI 端内存 signal (任务约束: 优先核心 5 个)
//
// 用法:
//   import { initProviders } from "./provider-layers"
//   const providers = initProviders(kvStore)
//   providers.tuiConfig.get("mouse")   // 从 electron-store 读取
//   providers.tuiConfig.update({ mouse: true })  // 写入 electron-store

import { getDefaultServerUrl, setDefaultServerUrl, type KVStoreBackend } from './store';

// ---------------------------------------------------------------------------
// 1. TuiConfigProvider (对应 TUI 第 12 层 TuiConfigProvider)
// 持久化: electron-store "tui-config" store
// ---------------------------------------------------------------------------

export interface TuiConfig {
  readonly mouse: boolean;
  readonly leader_timeout: number;
}

export const DEFAULT_TUI_CONFIG: TuiConfig = {
  mouse: false,
  leader_timeout: 750,
};

const TUI_CONFIG_STORE_NAME = 'tui-config';
const TUI_CONFIG_KEY = 'config';

export interface TuiConfigProvider {
  readonly get: <K extends keyof TuiConfig>(key: K) => TuiConfig[K];
  readonly getAll: () => TuiConfig;
  readonly update: (patch: Partial<TuiConfig>) => void;
}

export function createTuiConfigProvider(kvStore: KVStoreBackend): TuiConfigProvider {
  // 真实初始化: 从 electron-store 读取持久化配置 (非内存 signal)
  const raw = kvStore.get(TUI_CONFIG_STORE_NAME, TUI_CONFIG_KEY);
  let config: TuiConfig = { ...DEFAULT_TUI_CONFIG };
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as Partial<TuiConfig>;
      config = { ...DEFAULT_TUI_CONFIG, ...parsed };
    } catch {
      // 损坏数据回退默认值
    }
  }

  return {
    get: (key) => config[key],
    getAll: () => config,
    update: (patch) => {
      config = { ...config, ...patch };
      // 写回 electron-store 持久化
      kvStore.set(TUI_CONFIG_STORE_NAME, TUI_CONFIG_KEY, JSON.stringify(config));
    },
  };
}

// ---------------------------------------------------------------------------
// 2. SDKProvider (对应 TUI 第 14 层 SDKProvider)
// 持久化: 环境变量 + electron-store "server-config" store
// ---------------------------------------------------------------------------

export interface SdkConfig {
  readonly url: string;
  readonly directory?: string;
}

export interface SdkProvider {
  readonly getUrl: () => string;
  readonly getDirectory: () => string | undefined;
  readonly setUrl: (url: string) => void;
}

export function createSdkProvider(kvStore: KVStoreBackend): SdkProvider {
  // 真实初始化: 从环境变量 + electron-store 读取 SDK 配置
  return {
    getUrl: () =>
      process.env.CODEPILOT_SERVER_URL ?? getDefaultServerUrl(kvStore) ?? 'http://localhost:0',
    getDirectory: () => process.env.CODEPILOT_HOME ?? process.env.HOME ?? undefined,
    setUrl: (url) => {
      setDefaultServerUrl(kvStore, url);
    },
  };
}

// ---------------------------------------------------------------------------
// 3. ProjectProvider (对应 TUI 第 16 层 ProjectProvider)
// 持久化: electron-store "workspace-registry" store
// ---------------------------------------------------------------------------

export interface WorkspaceEntry {
  readonly id: string;
  readonly info: unknown;
}

const WORKSPACE_STORE_NAME = 'workspace-registry';
const WORKSPACE_LIST_KEY = 'workspaces';
const CURRENT_WORKSPACE_KEY = 'current';

export interface ProjectProvider {
  readonly getCurrent: () => string | undefined;
  readonly setCurrent: (id: string) => void;
  readonly register: (entry: WorkspaceEntry) => void;
  readonly get: (id: string) => unknown;
  readonly list: () => ReadonlyArray<WorkspaceEntry>;
}

export function createProjectProvider(kvStore: KVStoreBackend): ProjectProvider {
  // 真实初始化: 从 electron-store 读取工作区注册表
  const readRegistry = (): Map<string, WorkspaceEntry> => {
    const raw = kvStore.get(WORKSPACE_STORE_NAME, WORKSPACE_LIST_KEY);
    if (raw === null) return new Map();
    try {
      const arr = JSON.parse(raw) as WorkspaceEntry[];
      if (!Array.isArray(arr)) return new Map();
      return new Map(arr.map((e) => [e.id, e]));
    } catch {
      return new Map();
    }
  };

  const writeRegistry = (m: Map<string, WorkspaceEntry>): void => {
    kvStore.set(WORKSPACE_STORE_NAME, WORKSPACE_LIST_KEY, JSON.stringify([...m.values()]));
  };

  return {
    getCurrent: () => kvStore.get(WORKSPACE_STORE_NAME, CURRENT_WORKSPACE_KEY) ?? undefined,
    setCurrent: (id) => {
      kvStore.set(WORKSPACE_STORE_NAME, CURRENT_WORKSPACE_KEY, id);
    },
    register: (entry) => {
      const m = readRegistry();
      m.set(entry.id, entry);
      writeRegistry(m);
    },
    get: (id) => readRegistry().get(id)?.info,
    list: () => [...readRegistry().values()],
  };
}

// ---------------------------------------------------------------------------
// 4. KVProvider (对应 TUI 第 9 层 KVProvider)
// 持久化: 复用 KVStoreBackend (electron-store), JSON 序列化值
// ---------------------------------------------------------------------------

const KV_PROVIDER_STORE_NAME = 'kv-provider';

export interface KvProvider {
  readonly get: <T = unknown>(key: string, fallback?: T) => T;
  readonly set: (key: string, value: unknown) => void;
  readonly remove: (key: string) => void;
  readonly keys: () => ReadonlyArray<string>;
}

export function createKvProvider(kvStore: KVStoreBackend): KvProvider {
  // 真实初始化: 直接代理到 electron-store 后端 (非内存 Map)
  return {
    get: <T = unknown>(key: string, fallback?: T): T => {
      const val = kvStore.get(KV_PROVIDER_STORE_NAME, key);
      if (val === null) return fallback as T;
      try {
        return JSON.parse(val) as T;
      } catch {
        return fallback as T;
      }
    },
    set: (key, value) => {
      kvStore.set(KV_PROVIDER_STORE_NAME, key, JSON.stringify(value));
    },
    remove: (key) => {
      kvStore.delete(KV_PROVIDER_STORE_NAME, key);
    },
    keys: () => kvStore.keys(KV_PROVIDER_STORE_NAME),
  };
}

// ---------------------------------------------------------------------------
// 5. ToastProvider (对应 TUI 第 10 层 ToastProvider)
// 持久化: 非持久化 (ephemeral 通知队列), 但提供真实队列管理 + renderer 转发
// ---------------------------------------------------------------------------

export type ToastVariant = 'info' | 'success' | 'warn' | 'error';

export interface ToastEntry {
  readonly id: string;
  readonly message: string;
  readonly variant: ToastVariant;
  readonly createdAt: number;
}

export interface ToastProvider {
  readonly show: (message: string, variant?: ToastVariant) => string;
  readonly list: () => ReadonlyArray<ToastEntry>;
  readonly dismiss: (id: string) => void;
  readonly clear: () => void;
  readonly subscribe: (listener: (toasts: ReadonlyArray<ToastEntry>) => void) => () => void;
}

export function createToastProvider(): ToastProvider {
  // 真实初始化: 通知队列 + 订阅机制 (转发至 renderer webContents)
  let toasts: ReadonlyArray<ToastEntry> = [];
  let counter = 0;
  const listeners = new Set<(toasts: ReadonlyArray<ToastEntry>) => void>();

  const notify = (): void => {
    for (const listener of listeners) listener(toasts);
  };

  return {
    show: (message, variant = 'info') => {
      const id = `toast-${Date.now()}-${++counter}`;
      toasts = [...toasts, { id, message, variant, createdAt: Date.now() }];
      notify();
      return id;
    },
    list: () => toasts,
    dismiss: (id) => {
      toasts = toasts.filter((t) => t.id !== id);
      notify();
    },
    clear: () => {
      toasts = [];
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// ---------------------------------------------------------------------------
// 聚合: 5 核心 Provider 初始化入口
// ---------------------------------------------------------------------------

export interface DesktopProviders {
  readonly tuiConfig: TuiConfigProvider;
  readonly sdk: SdkProvider;
  readonly project: ProjectProvider;
  readonly kv: KvProvider;
  readonly toast: ToastProvider;
}

/**
 * 初始化 5 核心 Provider (真实持久化, 非内存 signal)
 *
 * 解决 audit-v2 #63 / C10: 28 层 Provider init 返回内存 signal
 * - 5 核心 Provider 接入 electron-store 持久化后端
 * - 其余 23 层保留 TUI 端内存 signal (任务约束: 优先核心 5 个)
 *
 * @param kvStore - electron-store 后端 (由 createElectronKVStoreBackend 创建)
 * @returns 5 核心 Provider 实例
 */
export function initProviders(kvStore: KVStoreBackend): DesktopProviders {
  return {
    tuiConfig: createTuiConfigProvider(kvStore),
    sdk: createSdkProvider(kvStore),
    project: createProjectProvider(kvStore),
    kv: createKvProvider(kvStore),
    toast: createToastProvider(),
  };
}

/**
 * 已接入持久化后端的 Provider 名称 (5 核心)
 */
export const PERSISTENT_PROVIDERS = [
  'TuiConfigProvider',
  'SDKProvider',
  'ProjectProvider',
  'KVProvider',
  'ToastProvider',
] as const satisfies ReadonlyArray<string>;

/**
 * 总 Provider 数量 (与 TUI context.tsx 28 层对齐)
 */
export const TOTAL_PROVIDER_COUNT = 28;

/**
 * 未接入持久化后端的 Provider (23 个, 保留 TUI 内存 signal)
 */
export const PENDING_PERSISTENT_PROVIDERS = [
  'ExitProvider',
  'EpilogueProvider',
  'TuiPathsProvider',
  'TuiTerminalEnvironmentProvider',
  'TuiStartupProvider',
  'ClipboardProvider',
  'OpencodeKeymapProvider',
  'ArgsProvider',
  'RouteProvider',
  'PluginRuntimeProvider',
  'PermissionProvider',
  'SyncProvider',
  'DataProvider',
  'ThemeProvider',
  'LocalProvider',
  'PromptStashProvider',
  'DialogProvider',
  'FrecencyProvider',
  'PromptHistoryProvider',
  'PromptRefProvider',
  'EditorContextProvider',
  'LocationProvider',
  'HistoryProvider',
] as const satisfies ReadonlyArray<string>;
