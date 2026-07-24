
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
    expect(persistence.read()).toEqual(['a', 'b']);
  });

  it('自定义 storeName 使用不同的 store', () => {
    const persistence = createKVStoreWindowPersistence(backend, 'custom-store');
    persistence.write(['x']);
    const defaultPersistence = createKVStoreWindowPersistence(backend);
    expect(defaultPersistence.read()).toEqual([]);
    expect(persistence.read()).toEqual(['x']);
  });

  it('与 createWindowRegistry 集成: register 后持久化, 重启后恢复', () => {
    const persistence = createKVStoreWindowPersistence(backend);
    const registry = createWindowRegistry<{ name: string }>(persistence);
    registry.register('win-1', { name: 'window 1' });
    registry.register('win-2', { name: 'window 2' });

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

function persistence_write_direct(backend: KVStoreBackend) {
  backend.set(WINDOW_REGISTRY_STORE_NAME, WINDOW_IDS_KEY, JSON.stringify(['win-restart']));
}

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
    expect(backend.get(SERVER_URL_STORE_NAME, DEFAULT_SERVER_URL_KEY)).toBe(
      'https://api.example.com',
    );
    expect(backend.length(WINDOW_REGISTRY_STORE_NAME)).toBe(0);
  });
});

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
  const mockInstances = new Map<string, ReturnType<typeof createMockStoreInstance>>();
  let constructorCalls: Array<{ name: string }> = [];

  function resetMockState() {
    mockInstances.clear();
    constructorCalls = [];
  }

  beforeEach(() => {
    resetMockState();
    mock.module('electron-store', () => {
      return {
        default: class MockElectronStore {
          constructor(options: { name?: string } = {}) {
            const name = options.name ?? 'config';
            constructorCalls.push({ name });
            const existing = mockInstances.get(name);
            if (existing) {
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
    backend.set('test-store', 'key1', 'value1');
    const store = mockInstances.get('test-store')!;
    store.calls.length = 0;

    const result = backend.get('test-store', 'key1');
    expect(result).toBe('value1');
    expect(store.calls.some((c) => c.method === 'get' && c.key === 'key1')).toBe(true);
  });

  it('get 对非字符串值返回 null (KVStoreBackend 接口约束)', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('obj-store', '__init__', 'init');
    const store = mockInstances.get('obj-store')!;
    store.data.set('num', 42);
    store.data.set('obj', { a: 1 });
    store.data.set('bool', true);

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
    expect(
      store.calls.some((c) => c.method === 'set' && c.key === 'key1' && c.value === 'value1'),
    ).toBe(true);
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
    expect(store.calls.some((c) => c.method === 'store-getter')).toBe(true);
  });

  it('length 调用 electron-store.size getter 返回 key 数量', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('len-store', 'k1', 'v1');
    backend.set('len-store', 'k2', 'v2');

    expect(backend.length('len-store')).toBe(2);
    const store = mockInstances.get('len-store')!;
    expect(store.calls.some((c) => c.method === 'size-getter')).toBe(true);
  });

  it('不同 name 的 store 隔离 (多个 electron-store 实例)', async () => {
    const backend = await createElectronKVStoreBackend();
    backend.set('store-a', 'key', 'value-a');
    backend.set('store-b', 'key', 'value-b');

    expect(constructorCalls.filter((c) => c.name === 'store-a')).toHaveLength(1);
    expect(constructorCalls.filter((c) => c.name === 'store-b')).toHaveLength(1);

    expect(backend.get('store-a', 'key')).toBe('value-a');
    expect(backend.get('store-b', 'key')).toBe('value-b');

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

    expect(constructorCalls.filter((c) => c.name === 'singleton-store')).toHaveLength(1);
  });

  it('与 createKVStoreWindowPersistence 集成: 真实持久化窗口 ID 列表', async () => {
    const backend = await createElectronKVStoreBackend();
    const persistence = createKVStoreWindowPersistence(backend);

    persistence.write(['win-1', 'win-2', 'win-3']);
    expect(persistence.read()).toEqual(['win-1', 'win-2', 'win-3']);

    const store = mockInstances.get(WINDOW_REGISTRY_STORE_NAME)!;
    expect(store.data.has(WINDOW_IDS_KEY)).toBe(true);
    expect(store.calls.some((c) => c.method === 'set' && c.key === WINDOW_IDS_KEY)).toBe(true);
  });

  it('与 getDefaultServerUrl/setDefaultServerUrl 集成: 真实持久化服务器 URL', async () => {
    const backend = await createElectronKVStoreBackend();
    setDefaultServerUrl(backend, 'http://localhost:3000');
    expect(getDefaultServerUrl(backend)).toBe('http://localhost:3000');

    const store = mockInstances.get(SERVER_URL_STORE_NAME)!;
    expect(store.data.get(DEFAULT_SERVER_URL_KEY)).toBe('http://localhost:3000');

    setDefaultServerUrl(backend, null);
    expect(getDefaultServerUrl(backend)).toBeNull();
    expect(store.calls.some((c) => c.method === 'delete' && c.key === DEFAULT_SERVER_URL_KEY)).toBe(
      true,
    );
  });

  it('模拟重启场景: 持久化数据在新 backend 实例间保留 (mock 行为对齐 electron-store 文件持久化语义)', async () => {
    const backend1 = await createElectronKVStoreBackend();
    backend1.set('persist-store', 'key1', 'value1');
    backend1.set('persist-store', 'key2', 'value2');

    const backend2 = await createElectronKVStoreBackend();
    expect(backend2.get('persist-store', 'key1')).toBe('value1');
    expect(backend2.get('persist-store', 'key2')).toBe('value2');
    expect(backend2.length('persist-store')).toBe(2);
  });
});
