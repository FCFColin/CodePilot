// store.ts - 持久化 KV 存储 (electron-store 后端, T3.7)
//
// 设计:
// - KVStoreBackend 接口: 与 IPC handler 对齐 (store-get/set/delete/clear/keys/length)
// - createMemoryKVStoreBackend(): 内存实现 (用于测试, 无 electron 依赖)
// - createElectronKVStoreBackend(): electron-store 实现 (用于主进程, 延迟导入)
// - createKVStoreWindowPersistence(): 从 KVStoreBackend 适配 WindowRegistryPersistence
// - getDefaultServerUrl / setDefaultServerUrl: 服务器地址持久化
//
// 参考: OpenCode packages/desktop/src/main/store.ts (electron-store 11 ESM)

import type { WindowRegistryPersistence } from './window-registry';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 窗口注册表持久化的 store 名称 */
export const WINDOW_REGISTRY_STORE_NAME = 'window-registry';
/** 窗口 ID 列表的 key */
export const WINDOW_IDS_KEY = 'window-ids';
/** 默认服务器 URL 的 store 名称 */
export const SERVER_URL_STORE_NAME = 'server-config';
/** 默认服务器 URL 的 key */
export const DEFAULT_SERVER_URL_KEY = 'default-server-url';

// ---------------------------------------------------------------------------
// KVStoreBackend 接口 (与 IPC handler 对齐)
// ---------------------------------------------------------------------------

export interface KVStoreBackend {
  get(name: string, key: string): string | null;
  set(name: string, key: string, value: string): void;
  delete(name: string, key: string): void;
  clear(name: string): void;
  keys(name: string): string[];
  length(name: string): number;
}

// ---------------------------------------------------------------------------
// 内存实现 (用于测试, 无 electron 依赖)
// ---------------------------------------------------------------------------

export function createMemoryKVStoreBackend(): KVStoreBackend {
  const stores = new Map<string, Map<string, string>>();

  const getStore = (name: string): Map<string, string> => {
    let store = stores.get(name);
    if (!store) {
      store = new Map();
      stores.set(name, store);
    }
    return store;
  };

  return {
    get(name, key) {
      return stores.get(name)?.get(key) ?? null;
    },
    set(name, key, value) {
      getStore(name).set(key, value);
    },
    delete(name, key) {
      stores.get(name)?.delete(key);
    },
    clear(name) {
      stores.delete(name);
    },
    keys(name) {
      const store = stores.get(name);
      return store ? [...store.keys()] : [];
    },
    length(name) {
      return stores.get(name)?.size ?? 0;
    },
  };
}

// ---------------------------------------------------------------------------
// electron-store 实现 (用于主进程, 延迟导入避免测试环境崩溃)
// ---------------------------------------------------------------------------

export async function createElectronKVStoreBackend(): Promise<KVStoreBackend> {
  const Store = (await import('electron-store')).default;
  const stores = new Map<string, InstanceType<typeof Store>>();

  const getStore = (name: string) => {
    let store = stores.get(name);
    if (!store) {
      store = new Store({ name });
      stores.set(name, store);
    }
    return store;
  };

  return {
    get(name, key) {
      const val = getStore(name).get(key);
      return typeof val === 'string' ? val : null;
    },
    set(name, key, value) {
      getStore(name).set(key, value);
    },
    delete(name, key) {
      getStore(name).delete(key);
    },
    clear(name) {
      getStore(name).clear();
    },
    keys(name) {
      return Object.keys(getStore(name).store);
    },
    length(name) {
      return getStore(name).size;
    },
  };
}

// ---------------------------------------------------------------------------
// WindowRegistryPersistence 适配器 (从 KVStoreBackend)
// ---------------------------------------------------------------------------

export function createKVStoreWindowPersistence(
  backend: KVStoreBackend,
  storeName: string = WINDOW_REGISTRY_STORE_NAME,
): WindowRegistryPersistence {
  return {
    read: () => {
      const raw = backend.get(storeName, WINDOW_IDS_KEY);
      if (raw === null) return [];
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },
    write: (ids: string[]) => {
      backend.set(storeName, WINDOW_IDS_KEY, JSON.stringify(ids));
    },
    cleanup: (_id: string) => {
      // window-state 文件由 electron-window-state 独立管理
      // registry 中的引用已在 write 中更新
    },
  };
}

// ---------------------------------------------------------------------------
// 默认服务器 URL 持久化辅助
// ---------------------------------------------------------------------------

export function getDefaultServerUrl(backend: KVStoreBackend): string | null {
  return backend.get(SERVER_URL_STORE_NAME, DEFAULT_SERVER_URL_KEY);
}

export function setDefaultServerUrl(backend: KVStoreBackend, url: string | null): void {
  if (url === null) {
    backend.delete(SERVER_URL_STORE_NAME, DEFAULT_SERVER_URL_KEY);
  } else {
    backend.set(SERVER_URL_STORE_NAME, DEFAULT_SERVER_URL_KEY, url);
  }
}
