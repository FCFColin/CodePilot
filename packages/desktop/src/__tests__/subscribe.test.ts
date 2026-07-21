// subscribe.test.ts - P8-7: IPC subscribe 标准化测试
//
// 测试范围:
// - createSubscribe 工厂: 懒订阅 + 引用计数 + 错误隔离 + 幂等 unsubscribe
// - onFirstSubscribe / onLastUnsubscribe 钩子 (0→1 / 1→0 转换)
// - 多 channel 独立性 / 重新订阅后重新懒注册
//
// 测试策略:
// - createSubscribe 位于独立模块 ./subscribe (不依赖 electron),
//   测试直接 import, 无需 mock electron 模块 (避免与其他测试文件的 electron mock 冲突)。
// - 每个测试用例创建独立的 mock ipc 实例, 通过 createSubscribe(mockIpc) 隔离状态。

import { describe, it, expect } from 'bun:test';
import { createSubscribe } from '../subscribe';

// ─── Mock ipc 工厂: 记录 on/removeListener 调用 + 提供 emit ──────────

interface MockIpcCall {
  channel: string;
  listener: (...args: any[]) => void;
}

function createMockIpc() {
  const onCalls: MockIpcCall[] = [];
  const removeCalls: MockIpcCall[] = [];
  // channel → 当前注册的 listeners (便于 emit 触发)
  const listeners = new Map<string, Set<(...args: any[]) => void>>();

  return {
    on: (channel: string, listener: (...args: any[]) => void) => {
      onCalls.push({ channel, listener });
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel)!.add(listener);
    },
    removeListener: (channel: string, listener: (...args: any[]) => void) => {
      removeCalls.push({ channel, listener });
      listeners.get(channel)?.delete(listener);
    },
    // 测试辅助: 向 channel 的所有已注册 listener 发射事件
    emit: (channel: string, ...args: any[]) => {
      const subs = listeners.get(channel);
      if (subs) Array.from(subs).forEach((l) => l(...args));
    },
    // 测试辅助: 当前 channel 上 ipcRenderer.on 注册的 listener 数量
    listenerCount: (channel: string): number => listeners.get(channel)?.size ?? 0,
    _onCalls: onCalls,
    _removeCalls: removeCalls,
  };
}

// ─── 测试用例 ─────────────────────────────────────────────────────────

describe('createSubscribe - 基础订阅', () => {
  it('导出的 createSubscribe 是函数', () => {
    expect(typeof createSubscribe).toBe('function');
  });

  it('subscribe 返回 unsubscribe 函数', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    const unsub = subscribe('ch', () => {});
    expect(typeof unsub).toBe('function');
    unsub();
  });

  it('订阅后收到 payload (单 payload 约定: args[1])', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    const received: string[] = [];
    subscribe('menu-command', (id: string) => received.push(id));

    // Electron IPC: listener(event, payload)
    ipc.emit('menu-command', {/* event */}, 'file.open');

    expect(received).toEqual(['file.open']);
  });

  it('无 payload channel (void) 收到 undefined', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    let called = 0;
    let payload: unknown = 'sentinel';
    subscribe<void>('agent:stream:end', (p) => {
      called++;
      payload = p;
    });

    // 主进程 send("agent:stream:end") 无 payload → listener(event)
    ipc.emit('agent:stream:end', {/* event only */});

    expect(called).toBe(1);
    expect(payload).toBeUndefined();
  });
});

describe('createSubscribe - 懒订阅 + 引用计数', () => {
  it('首次订阅才调用 ipcRenderer.on (懒订阅)', () => {
    const ipc = createMockIpc();
    const { subscribe, getActiveChannelCount } = createSubscribe(ipc);
    expect(ipc._onCalls).toHaveLength(0);
    expect(getActiveChannelCount()).toBe(0);

    subscribe('ch', () => {});
    expect(ipc._onCalls).toHaveLength(1);
    expect(ipc._onCalls[0].channel).toBe('ch');
    expect(getActiveChannelCount()).toBe(1);
  });

  it('多个订阅者共享同一个 ipcRenderer.on (引用计数)', () => {
    const ipc = createMockIpc();
    const { subscribe, getSubscriberCount } = createSubscribe(ipc);

    subscribe('ch', () => {});
    subscribe('ch', () => {});
    subscribe('ch', () => {});

    // 只调用一次 ipcRenderer.on
    expect(ipc._onCalls).toHaveLength(1);
    expect(getSubscriberCount('ch')).toBe(3);
    // ipc 层只有一个 listener
    expect(ipc.listenerCount('ch')).toBe(1);
  });

  it('取消一个订阅者不影响其他订阅者 (引用计数未归零)', () => {
    const ipc = createMockIpc();
    const { subscribe, getSubscriberCount } = createSubscribe(ipc);

    const unsub1 = subscribe('ch', () => {});
    subscribe('ch', () => {});

    unsub1();
    expect(getSubscriberCount('ch')).toBe(1);
    // 不应调用 removeListener (仍有订阅者)
    expect(ipc._removeCalls).toHaveLength(0);
    expect(ipc.listenerCount('ch')).toBe(1);
  });

  it('最后一个订阅者取消时调用 ipcRenderer.removeListener 并清理 channel', () => {
    const ipc = createMockIpc();
    const { subscribe, getActiveChannelCount, getSubscriberCount } = createSubscribe(ipc);

    const unsub1 = subscribe('ch', () => {});
    const unsub2 = subscribe('ch', () => {});

    unsub1();
    expect(ipc._removeCalls).toHaveLength(0);

    unsub2();
    // 引用计数归零 → removeListener
    expect(ipc._removeCalls).toHaveLength(1);
    expect(ipc._removeCalls[0].channel).toBe('ch');
    expect(ipc.listenerCount('ch')).toBe(0);
    expect(getSubscriberCount('ch')).toBe(0);
    expect(getActiveChannelCount()).toBe(0);
  });

  it('全部取消后重新订阅会再次懒注册 ipcRenderer.on', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);

    const unsub = subscribe('ch', () => {});
    unsub();
    expect(ipc._onCalls).toHaveLength(1);

    // 重新订阅 → 新的 ipcRenderer.on
    const unsub2 = subscribe('ch', () => {});
    expect(ipc._onCalls).toHaveLength(2);
    expect(ipc.listenerCount('ch')).toBe(1);

    unsub2();
  });

  it('多个 channel 互不影响', () => {
    const ipc = createMockIpc();
    const { subscribe, getSubscriberCount } = createSubscribe(ipc);

    subscribe('a', () => {});
    subscribe('b', () => {});
    subscribe('a', () => {});

    expect(ipc._onCalls.map((c) => c.channel)).toEqual(['a', 'b']);
    expect(getSubscriberCount('a')).toBe(2);
    expect(getSubscriberCount('b')).toBe(1);
    expect(ipc.listenerCount('a')).toBe(1);
    expect(ipc.listenerCount('b')).toBe(1);
  });
});

describe('createSubscribe - 多订阅者分发', () => {
  it('同一 channel 的所有订阅者都收到 payload', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);

    const received1: number[] = [];
    const received2: number[] = [];
    subscribe<number>('zoom', (f) => received1.push(f));
    subscribe<number>('zoom', (f) => received2.push(f));

    ipc.emit('zoom', {/* event */}, 2);
    ipc.emit('zoom', {/* event */}, 3);

    expect(received1).toEqual([2, 3]);
    expect(received2).toEqual([2, 3]);
  });

  it('已取消的订阅者不再收到 payload', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);

    const received: number[] = [];
    const unsub = subscribe<number>('zoom', (f) => received.push(f));
    subscribe<number>('zoom', (f) => received.push(f * 10));

    ipc.emit('zoom', {/* event */}, 1);
    expect(received).toEqual([1, 10]);

    unsub();
    received.length = 0;
    ipc.emit('zoom', {/* event */}, 2);
    // 只剩第二个订阅者
    expect(received).toEqual([20]);
  });
});

describe('createSubscribe - 错误隔离', () => {
  it('单个订阅者抛错不影响其他订阅者', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);

    // 抑制 console.error 噪音
    const originalError = console.error;
    console.error = () => {};
    try {
      const received: string[] = [];
      subscribe('ch', () => {
        throw new Error('boom');
      });
      subscribe('ch', (p: string) => received.push(p));

      expect(() => ipc.emit('ch', {/* event */}, 'ok')).not.toThrow();
      expect(received).toEqual(['ok']);
    } finally {
      console.error = originalError;
    }
  });

  it('订阅者抛错后共享 listener 仍可用 (后续事件继续分发)', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);

    const originalError = console.error;
    console.error = () => {};
    try {
      const received: number[] = [];
      let callCount = 0;
      subscribe('ch', () => {
        callCount++;
        if (callCount === 1) throw new Error('first fails');
      });
      subscribe('ch', (p: number) => received.push(p));

      ipc.emit('ch', {}, 1); // 第一个订阅者首次抛错
      ipc.emit('ch', {}, 2); // 第二次: 第一个订阅者不再抛错

      expect(received).toEqual([1, 2]);
      expect(callCount).toBe(2);
    } finally {
      console.error = originalError;
    }
  });
});

describe('createSubscribe - 幂等 unsubscribe', () => {
  it('重复调用 unsubscribe 安全 (无副作用)', () => {
    const ipc = createMockIpc();
    const { subscribe, getSubscriberCount } = createSubscribe(ipc);

    const unsub = subscribe('ch', () => {});
    unsub();
    expect(getSubscriberCount('ch')).toBe(0);
    expect(ipc._removeCalls).toHaveLength(1);

    // 重复调用不应再触发 removeListener
    unsub();
    unsub();
    expect(ipc._removeCalls).toHaveLength(1);
  });
});

describe('createSubscribe - 懒注册钩子', () => {
  it('onFirstSubscribe 在 0→1 转换时触发一次', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    const firstCalls: string[] = [];
    const lastCalls: string[] = [];

    const unsub1 = subscribe('updater', () => {}, {
      onFirstSubscribe: () => firstCalls.push('first'),
      onLastUnsubscribe: () => lastCalls.push('last'),
    });
    expect(firstCalls).toEqual(['first']);
    expect(lastCalls).toEqual([]);

    // 第二个订阅者不重复触发 onFirstSubscribe
    const unsub2 = subscribe('updater', () => {}, {
      onFirstSubscribe: () => firstCalls.push('first2'),
      onLastUnsubscribe: () => lastCalls.push('last2'),
    });
    expect(firstCalls).toEqual(['first']);

    unsub1();
    expect(lastCalls).toEqual([]); // 仍有订阅者

    unsub2();
    expect(lastCalls).toHaveLength(1); // 1→0 触发一次
  });

  it('onLastUnsubscribe 在 1→0 转换时触发', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    const lastCalls: string[] = [];

    const unsub = subscribe('ch', () => {}, {
      onLastUnsubscribe: () => lastCalls.push('done'),
    });
    expect(lastCalls).toEqual([]);

    unsub();
    expect(lastCalls).toEqual(['done']);
  });

  it('重新订阅后 onFirstSubscribe 再次触发 (新 0→1 转换)', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    const firstCalls: number[] = [];
    let n = 0;

    const unsub = subscribe('ch', () => {}, {
      onFirstSubscribe: () => firstCalls.push(++n),
    });
    unsub();
    const unsub2 = subscribe('ch', () => {}, {
      onFirstSubscribe: () => firstCalls.push(++n),
    });
    expect(firstCalls).toEqual([1, 2]);

    unsub2();
  });

  it('钩子抛错被隔离 (不影响订阅注册与分发)', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    const originalError = console.error;
    console.error = () => {};
    try {
      const received: string[] = [];
      const unsub = subscribe('ch', (p: string) => received.push(p), {
        onFirstSubscribe: () => {
          throw new Error('hook boom');
        },
      });
      // 钩子抛错不影响订阅本身
      expect(typeof unsub).toBe('function');
      ipc.emit('ch', {}, 'data');
      expect(received).toEqual(['data']);

      unsub();
    } finally {
      console.error = originalError;
    }
  });
});

describe('createSubscribe - 内存泄漏防护', () => {
  it('全部取消后 channel 状态被完全清理', () => {
    const ipc = createMockIpc();
    const { subscribe, getSubscriberCount, getActiveChannelCount } = createSubscribe(ipc);

    const unsubs = [subscribe('a', () => {}), subscribe('b', () => {}), subscribe('a', () => {})];
    expect(getActiveChannelCount()).toBe(2);

    unsubs.forEach((u) => u());
    expect(getActiveChannelCount()).toBe(0);
    expect(getSubscriberCount('a')).toBe(0);
    expect(getSubscriberCount('b')).toBe(0);
    // ipc 层 listener 全部移除
    expect(ipc._onCalls).toHaveLength(2); // a, b 各一次
    expect(ipc._removeCalls).toHaveLength(2);
  });

  it('订阅者内部取消自身订阅不影响当次分发迭代', () => {
    const ipc = createMockIpc();
    const { subscribe } = createSubscribe(ipc);
    const received: number[] = [];

    let selfUnsub: () => void = () => {};
    selfUnsub = subscribe('ch', (p: number) => {
      received.push(p);
      // 在回调中取消自身 → 不应破坏当前迭代
      selfUnsub();
    });
    const otherReceived: number[] = [];
    subscribe('ch', (p: number) => otherReceived.push(p));

    ipc.emit('ch', {}, 1);
    expect(received).toEqual([1]);
    expect(otherReceived).toEqual([1]);

    // 第二次发射: 自身已取消, 只剩 other
    ipc.emit('ch', {}, 2);
    expect(received).toEqual([1]);
    expect(otherReceived).toEqual([1, 2]);
  });
});
