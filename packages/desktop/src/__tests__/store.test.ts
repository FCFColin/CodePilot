// store.test.ts - T3.7 / T5.5: electron-store 持久化接入测试
//
// 测试 createMemoryKVStoreBackend (KV 操作) + createKVStoreWindowPersistence (窗口注册表适配)
// + getDefaultServerUrl / setDefaultServerUrl (服务器 URL 持久化)
// + createElectronKVStoreBackend (mock electron-store 模块, 验证真实持久化调用链)
//
// 注意: createElectronKVStoreBackend 通过 mock.module 注入伪 electron-store,
// 验证 createElectronKVStoreBackend 真实调用 electron-store 的 get/set/delete/clear/store/size API,
// 而非空函数占位 (audit-v2 §G.4 / C9 / tracker 4.6)。

import { describe, it, expect, beforeEach, mock } from 'bun:test';
import {
  createMemoryKVStoreBackend,
  createKVStoreWindowPersistence,
  createElectronKVStoreBackend,
  getDefaultServerUrl,
  setDefaultServerUrl,
  WINDOW_REGISTRY_STORE_NAME,
  WINDOW_IDS_KEY,
  SERVER_URL_STORE_NAME,
  DEFAULT_SERVER_URL_KEY,
  type KVStoreBackend,
} from '../store';
import { createWindowRegistry } from '../window-registry';

// ---------------------------------------------------------------------------
// createMemoryKVStoreBackend - KV 存储操作
// ---------------------------------------------------------------------------

describe('createMemoryKVStoreBackend - KV 存储操作', () => {
  let backend: KVStoreBackend;

  beforeEach(() => {
    backend = createMemoryKVStoreBackend();
  });

  it('get 在空 store 返回 null', () => {
    expect(backend.get('mystore', 'key1')).toBeNull();
  });

  it('set + get 基本读写', () => {
    backend.set('mystore', 'key1', 'value1');
    expect(backend.get('mystore', 'key1')).toBe('value1');
  });

  it('不同 name 的 store 隔离', () => {
    backend.set('store-a', 'key', 'value-a');
    backend.set('store-b', 'key', 'value-b');
    expect(backend.get('store-a', 'key')).toBe('value-a');
    expect(backend.get('store-b', 'key')).toBe('value-b');
  });

  it('set 覆盖已有值', () => {
    backend.set('mystore', 'key', 'old');
    backend.set('mystore', 'key', 'new');
    expect(backend.get('mystore', 'key')).toBe('new');
  });

  it('delete 删除已有 key', () => {
    backend.set('mystore', 'key1', 'value1');
    backend.delete('mystore', 'key1');
    expect(backend.get('mystore', 'key1')).toBeNull();
  });

  it('delete 不存在的 key 不抛错', () => {
    expect(() => backend.delete('mystore', 'nonexistent')).not.toThrow();
  });

  it('clear 清空指定 store 的所有 key', () => {
    backend.set('mystore', 'key1', 'value1');
    backend.set('mystore', 'key2', 'value2');
    backend.clear('mystore');
    expect(backend.get('mystore', 'key1')).toBeNull();
    expect(backend.get('mystore', 'key2')).toBeNull();
    expect(backend.length('mystore')).toBe(0);
  });

  it('clear 不影响其他 store', () => {
    backend.set('store-a', 'key1', 'value1');
    backend.set('store-b', 'key2', 'value2');
    backend.clear('store-a');
    expect(backend.get('store-b', 'key2')).toBe('value2');
    expect(backend.length('store-b')).toBe(1);
  });

  it('keys 返回指定 store 的所有 key', () => {
    backend.set('mystore', 'key1', 'v1');
    backend.set('mystore', 'key2', 'v2');
    backend.set('mystore', 'key3', 'v3');
    const keys = backend.keys('mystore');
    expect(keys).toHaveLength(3);
    expect(keys).toContain('key1');
    expect(keys).toContain('key2');
    expect(keys).toContain('key3');
  });

  it('keys 空 store 返回空数组', () => {
    expect(backend.keys('nonexistent')).toEqual([]);
  });

  it('length 返回指定 store 的 key 数量', () => {
    backend.set('mystore', 'key1', 'v1');
    backend.set('mystore', 'key2', 'v2');
    expect(backend.length('mystore')).toBe(2);
  });

  it('length 空 store 返回 0', () => {
    expect(backend.length('nonexistent')).toBe(0);
  });

  it('clear 不存在的 store 不抛错', () => {
    expect(() => backend.clear('nonexistent')).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// createKVStoreWindowPersistence - 窗口注册表持久化适配
// ---------------------------------------------------------------------------

describe('createKVStoreWindowPersistence - 窗口注册表持久化', () => {
  let backend: KVStoreBackend;

  beforeEach(() => {
    backend = createMemoryKVStoreBackend();
  });

  it('read 在空 store 返回空数组', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    expect(persistence.read()).toEqual([]);
  });

  it('write + read 持久化窗口 ID 列表', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    persistence.write(['window-1', 'window-2']);
    expect(persistence.read()).toEqual(['window-1', 'window-2']);
  });

  it('write 覆盖已有列表', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    persistence.write(['a', 'b']);
    persistence.write(['c']);
    expect(persistence.read()).toEqual(['c']);
  });

  it('write 空数组后 read 返回空数组', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    persistence.write(['a', 'b']);
    persistence.write([]);
    expect(persistence.read()).toEqual([]);
  });

  it('read 恢复 JSON 格式正确 (模拟重启)', () => {
    persistence_write_direct(backend);
    // 模拟重启: 用新 persistence 包装同一 backend
    const newPersistence = createKVStoreWindowPersistence(backend);
    expect(newPersistence.read()).toEqual(['win-restart']);
  });

  it('read 处理损坏的 JSON (返回空数组)', () => {
    backend.set(WINDOW_REGISTRY_STORE_NAME, WINDOW_IDS_KEY, '{invalid json}');
    const persistence = createKVStoreWindowPersistence(backend);
    expect(persistence.read()).toEqual([]);
  });

  it('read 处理非数组 JSON (返回空数组)', () => {
    backend.set(WINDOW_REGISTRY_STORE_NAME, WINDOW_IDS_KEY, '"not-an-array"');
    const persistence = createKVStoreWindowPersistence(backend);
    expect(persistence.read()).toEqual([]);
  });

  it('read 处理 null 值 (返回空数组)', () => {
    backend.set(WINDOW_REGISTRY_STORE_NAME, WINDOW_IDS_KEY, 'null');
    const persistence = createKVStoreWindowPersistence(backend);
    expect(persistence.read()).toEqual([]);
  });

  it('cleanup 不抛错 (window-state 由 electron-window-state 独立管理)', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    persistence.write(['a', 'b']);
    expect(() => persistence.cleanup('a')).not.toThrow();
    // cleanup 不影响 registry 中的列表 (write 已处理)
    expect(persistence.read()).toEqual(['a', 'b']);
  });

  it('自定义 storeName 使用不同的 store', () => {
    const persistence = createKVStoreWindowPersistence(backend, 'custom-store');
    persistence.write(['x']);
    // 默认 storeName 的 persistence 不应看到数据
    const defaultPersistence = createKVStoreWindowPersistence(backend);
    expect(defaultPersistence.read()).toEqual([]);
    expect(persistence.read()).toEqual(['x']);
  });

  it('与 createWindowRegistry 集成: register 后持久化, 重启后恢复', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    const registry = createWindowRegistry<{ name: string }>(persistence);
    registry.register('win-1', { name: 'window 1' });
    registry.register('win-2', { name: 'window 2' });

    // 模拟重启: 用新 registry + 同一 persistence
    const restartedPersistence = createKVStoreWindowPersistence(backend);
    const restartedRegistry = createWindowRegistry<{ name: string }>(restartedPersistence);
    expect(restartedRegistry.persisted()).toEqual(['win-1', 'win-2']);
  });

  it('与 createWindowRegistry 集成: closed 后从持久化移除 (非退出)', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    const registry = createWindowRegistry<{ name: string }>(persistence);
    registry.register('a', { name: 'a' });
    registry.register('b', { name: 'b' });
    registry.closed('a'); // 非退出关闭
    expect(persistence.read()).toEqual(['b']);
  });
});

// 辅助: 直接写入 window-ids (模拟之前会话写入)
function persistence_write_direct(backend: KVStoreBackend) {
  backend.set(WINDOW_REGISTRY_STORE_NAME, WINDOW_IDS_KEY, JSON.stringify(['win-restart']));
}

// ---------------------------------------------------------------------------
// getDefaultServerUrl / setDefaultServerUrl - 服务器 URL 持久化
// ---------------------------------------------------------------------------

describe('getDefaultServerUrl / setDefaultServerUrl - 服务器 URL 持久化', () => {
  let backend: KVStoreBackend;

  beforeEach(() => {
    backend = createMemoryKVStoreBackend();
  });

  it('getDefaultServerUrl 在空 store 返回 null', () => {
    expect(getDefaultServerUrl(backend)).toBeNull();
  });

  it('setDefaultServerUrl + getDefaultServerUrl 读写', () => {
    setDefaultServerUrl(backend, 'http://localhost:3000');
    expect(getDefaultServerUrl(backend)).toBe('http://localhost:3000');
  });

  it('setDefaultServerUrl 覆盖已有值', () => {
    setDefaultServerUrl(backend, 'http://old:3000');
    setDefaultServerUrl(backend, 'http://new:4000');
    expect(getDefaultServerUrl(backend)).toBe('http://new:4000');
  });

  it('setDefaultServerUrl(null) 删除 URL', () => {
    setDefaultServerUrl(backend, 'http://localhost:3000');
    setDefaultServerUrl(backend, null);
    expect(getDefaultServerUrl(backend)).toBeNull();
  });

  it('setDefaultServerUrl(null) 在空 store 不抛错', () => {
    expect(() => setDefaultServerUrl(backend, null)).not.toThrow();
  });

  it('URL 持久化数据存储在正确的 store 和 key', () => {
    setDefaultServerUrl(backend, 'https://api.example.com');
    // 验证存储在正确的位置
    expect(backend.get(SERVER_URL_STORE_NAME, DEFAULT_SERVER_URL_KEY)).toBe(
      'https://api.example.com',
    );
    // 验证不影响其他 store
    expect(backend.length(WINDOW_REGISTRY_STORE_NAME)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// createElectronKVStoreBackend - 真实 electron-store 调用链验证 (T5.5 / #62 / C9)
// ---------------------------------------------------------------------------
// 通过 mock.module 注入伪 electron-store, 验证 createElectronKVStoreBackend 真实调用
// electron-store 的 get/set/delete/clear/store/size API, 而非空函数占位。
// 验证维度: 6 个 KVStoreBackend 方法 × 真实 electron-store API 调用 × 多 store 实例隔离

// 伪 electron-store 实例记录所有调用, 供断言
type MockStoreCall =
  | { method: 'constructor'; name: string }
  | { method: 'get'; key: string }
  | { method: 'set'; key: string; value: unknown }
  | { method: 'delete'; key: string }
  | { method: 'clear' }
  | { method: 'store-getter' }
  | { method: 'size-getter' };

function createMockStoreInstance(initialData: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initialData));
  const calls: MockStoreCall[] = [];
  const instance = {
    get(key: string) {
      calls.push({ method: 'get', key });
      return data.has(key) ? data.get(key) : undefined;
    },
    set(key: string, value: unknown) {
      calls.push({ method: 'set', key, value });
      data.set(key, value);
    },
    delete(key: string) {
      calls.push({ method: 'delete', key });
      data.delete(key);
    },
    clear() {
      calls.push({ method: 'clear' });
      data.clear();
    },
    get store() {
      calls.push({ method: 'store-getter' });
      return Object.fromEntries(data.entries());
    },
    get size() {
      calls.push({ method: 'size-getter' });
      return data.size;
    },
  };
  return { instance, calls, data };
}

describe('createElectronKVStoreBackend - 真实 electron-store 调用链 (T5.5 / #62 / C9)', () => {
  // mock 状态: name → instance
  const mockInstances = new Map<string, ReturnType<typeof createMockStoreInstance>>();
  let constructorCalls: Array<{ name: string }> = [];

  function resetMockState() {
    mockInstances.clear();
    constructorCalls = [];
  }

  beforeEach(() => {
    resetMockState();
    // 注入 mock electron-store 模块 (createElectronKVStoreBackend 内部 await import("electron-store"))
    mock.module('electron-store', () => {
      return {
        default: class MockElectronStore {
          constructor(options: { name?: string } = {}) {
            const name = options.name ?? 'config';
            constructorCalls.push({ name });
            const existing = mockInstances.get(name);
            if (existing) {
              // 同名 store 复用实例 (与 electron-store 实际行为一致: 同路径文件)
              return existing.instance;
            }
            const wrapped = createMockStoreInstance();
            mockInstances.set(name, wrapped);
            return wrapped.instance;
          }
        },
      };
    });
  });

  it('初始化时延迟加载 electron-store (非空函数占位)', async () => {
    // 关键验证: createElectronKVStoreBackend 真实 await import("electron-store")
    // 若是空函数占位, 不会触发 import, 也不会构造 Store 实例
    const backend = await createElectronKVStoreBackend();
    expect(typeof backend.get).toBe('function');
    expect(typeof backend.set).toBe('function');
    expect(typeof backend.delete).toBe('function');
    expect(typeof backend.clear).toBe('function');
    expect(typeof backend.keys).toBe('function');
    expect(typeof backend.length).toBe('function');
  });

  it('get 调用 electron-store.get 并返回字符串值', async () => {
    const backend = await createElectronKVStoreBackend();
    // 先通过 backend.set 触发 store 创建并预置数据
    backend.set('test-store', 'key1', 'value1');
    const store = mockInstances.get('test-store')!;
    // 清空调用记录, 仅观察 get 行为
    store.calls.length = 0;

    const result = backend.get('test-store', 'key1');
    expect(result).toBe('value1');
    // 验证真实调用 electron-store.get
    expect(store.calls.some((c) => c.method === 'get' && c.key === 'key1')).toBe(true);
  });

  it('get 对非字符串值返回 null (KVStoreBackend 接口约束)', async () => {
    const backend = await createElectronKVStoreBackend();
    // 先触发 store 创建
    backend.set('obj-store', '__init__', 'init');
    const store = mockInstances.get('obj-store')!;
    // 直接操作 mock data 预置非字符串值 (模拟 electron-store 文件中已有非字符串数据)
    store.data.set('num', 42);
    store.data.set('obj', { a: 1 });
    store.data.set('bool', true);

    // 非字符串值统一返回 null (KVStoreBackend 接口为 string-only)
    expect(backend.get('obj-store', 'num')).toBeNull();
    expect(backend.get('obj-store', 'obj')).toBeNull();
    expect(backend.get('obj-store', 'bool')).toBeNull();
  });

  it('get 不存在的 key 返回 null', async () => {
    const backend = await createElectronKVStoreBackend();
    expect(backend.get('any-store', 'nonexistent')).toBeNull();
  });

  it('set 调用 electron-store.set 持久化数据', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('my-store', 'key1', 'value1');

    const store = mockInstances.get('my-store')!;
    // 验证真实调用 electron-store.set
    expect(
      store.calls.some((c) => c.method === 'set' && c.key === 'key1' && c.value === 'value1'),
    ).toBe(true);
    // 验证数据已持久化到 store
    expect(store.data.get('key1')).toBe('value1');
  });

  it('set 后 get 可读取 (读写一致)', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('rw-store', 'k1', 'v1');
    backend.set('rw-store', 'k2', 'v2');

    expect(backend.get('rw-store', 'k1')).toBe('v1');
    expect(backend.get('rw-store', 'k2')).toBe('v2');
  });

  it('set 覆盖已有值', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('cov-store', 'key', 'old');
    backend.set('cov-store', 'key', 'new');
    expect(backend.get('cov-store', 'key')).toBe('new');
  });

  it('delete 调用 electron-store.delete', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('del-store', 'key1', 'v1');
    backend.delete('del-store', 'key1');

    const store = mockInstances.get('del-store')!;
    expect(store.calls.some((c) => c.method === 'delete' && c.key === 'key1')).toBe(true);
    expect(backend.get('del-store', 'key1')).toBeNull();
  });

  it('clear 调用 electron-store.clear 清空所有 key', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('clr-store', 'k1', 'v1');
    backend.set('clr-store', 'k2', 'v2');
    backend.clear('clr-store');

    const store = mockInstances.get('clr-store')!;
    expect(store.calls.some((c) => c.method === 'clear')).toBe(true);
    expect(backend.length('clr-store')).toBe(0);
  });

  it('keys 调用 electron-store.store getter 返回所有 key', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('keys-store', 'k1', 'v1');
    backend.set('keys-store', 'k2', 'v2');
    backend.set('keys-store', 'k3', 'v3');

    const keys = backend.keys('keys-store');
    expect(keys).toHaveLength(3);
    expect(keys).toContain('k1');
    expect(keys).toContain('k2');
    expect(keys).toContain('k3');

    const store = mockInstances.get('keys-store')!;
    // 验证真实访问 store getter (而非 size 或其他 API)
    expect(store.calls.some((c) => c.method === 'store-getter')).toBe(true);
  });

  it('length 调用 electron-store.size getter 返回 key 数量', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('len-store', 'k1', 'v1');
    backend.set('len-store', 'k2', 'v2');

    expect(backend.length('len-store')).toBe(2);
    const store = mockInstances.get('len-store')!;
    // 验证真实访问 size getter
    expect(store.calls.some((c) => c.method === 'size-getter')).toBe(true);
  });

  it('不同 name 的 store 隔离 (多个 electron-store 实例)', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('store-a', 'key', 'value-a');
    backend.set('store-b', 'key', 'value-b');

    // 验证两个不同的 Store 实例被创建
    expect(constructorCalls.filter((c) => c.name === 'store-a')).toHaveLength(1);
    expect(constructorCalls.filter((c) => c.name === 'store-b')).toHaveLength(1);

    // 验证数据隔离
    expect(backend.get('store-a', 'key')).toBe('value-a');
    expect(backend.get('store-b', 'key')).toBe('value-b');

    // 验证 clear 不影响其他 store
    backend.clear('store-a');
    expect(backend.length('store-a')).toBe(0);
    expect(backend.length('store-b')).toBe(1);
    expect(backend.get('store-b', 'key')).toBe('value-b');
  });

  it('同名 store 复用 electron-store 实例 (单例)', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('singleton-store', 'k1', 'v1');
    backend.set('singleton-store', 'k2', 'v2');
    backend.get('singleton-store', 'k1');
    backend.keys('singleton-store');

    // 同名 store 仅构造一次 (复用 Map 缓存)
    expect(constructorCalls.filter((c) => c.name === 'singleton-store')).toHaveLength(1);
  });

  it('与 createKVStoreWindowPersistence 集成: 真实持久化窗口 ID 列表', async () => {
    const backend = await createElectronKVStoreBackend();
    const persistence = createKVStoreWindowPersistence(backend);

    persistence.write(['win-1', 'win-2', 'win-3']);
    expect(persistence.read()).toEqual(['win-1', 'win-2', 'win-3']);

    // 验证数据真实写入 electron-store (通过 WINDOW_IDS_KEY)
    const store = mockInstances.get(WINDOW_REGISTRY_STORE_NAME)!;
    expect(store.data.has(WINDOW_IDS_KEY)).toBe(true);
    expect(store.calls.some((c) => c.method === 'set' && c.key === WINDOW_IDS_KEY)).toBe(true);
  });

  it('与 getDefaultServerUrl/setDefaultServerUrl 集成: 真实持久化服务器 URL', async () => {
    const backend = await createElectronKVStoreBackend();
    setDefaultServerUrl(backend, 'http://localhost:3000');
    expect(getDefaultServerUrl(backend)).toBe('http://localhost:3000');

    // 验证数据真实写入 electron-store 的 server-config store
    const store = mockInstances.get(SERVER_URL_STORE_NAME)!;
    expect(store.data.get(DEFAULT_SERVER_URL_KEY)).toBe('http://localhost:3000');

    // setDefaultServerUrl(null) 删除
    setDefaultServerUrl(backend, null);
    expect(getDefaultServerUrl(backend)).toBeNull();
    expect(store.calls.some((c) => c.method === 'delete' && c.key === DEFAULT_SERVER_URL_KEY)).toBe(
      true,
    );
  });

  it('模拟重启场景: 持久化数据在新 backend 实例间保留 (mock 行为对齐 electron-store 文件持久化语义)', async () => {
    // electron-store 实际从磁盘文件加载, 这里 mock 通过同名 store 复用 instance 模拟
    // 第一次"会话": 写入数据
    const backend1 = await createElectronKVStoreBackend();
    backend1.set('persist-store', 'key1', 'value1');
    backend1.set('persist-store', 'key2', 'value2');

    // 第二次"会话": 新 backend 实例, 同名 store 复用 mock instance (模拟磁盘文件)
    const backend2 = await createElectronKVStoreBackend();
    expect(backend2.get('persist-store', 'key1')).toBe('value1');
    expect(backend2.get('persist-store', 'key2')).toBe('value2');
    expect(backend2.length('persist-store')).toBe(2);
  });
});
