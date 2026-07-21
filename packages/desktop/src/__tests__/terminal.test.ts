// terminal.test.ts - P3-6: 桌面端终端集成 (PTY IPC) 测试
//
// 测试范围:
// - getDefaultShell: 平台默认 shell 解析
// - loadNodePty: node-pty 平台二进制加载 (mock 模块)
// - createPty: PTY 创建 + session 注册 (mock node-pty spawn)
// - writePty / resizePty / killPty: PTY 会话管理
// - registerTerminalIpcHandlers: IPC handler 注册验证
//
// Mock 策略:
// - electron: mock.module 注入伪 ipcMain (记录 handle/on 调用)
// - @lydell/node-pty-*: mock.module 注入伪 spawn (返回可控 Terminal 实例)
// - webContents sender: 手动构造 mock (记录 send / once 调用)

import { describe, it, expect, beforeEach, mock } from 'bun:test';

// ─── Mock: electron 模块 ──────────────────────────────────────────────
// terminal.ts 顶部 `import { ipcMain } from "electron"` 需要 mock,
// 否则 bun test 环境无 electron 运行时会报错。

const ipcHandlers = new Map<string, Function>();
const ipcOnCallbacks: Array<{ channel: string; cb: Function }> = [];

mock.module('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Function) => {
      ipcHandlers.set(channel, handler);
    },
    on: (channel: string, cb: Function) => {
      ipcOnCallbacks.push({ channel, cb });
    },
    removeAllListeners: () => {},
  },
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => [],
  },
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getAppPath: () => '.',
  },
}));

// ─── Mock: @lydell/node-pty 平台包 ────────────────────────────────────
// createRequire(import.meta.url) 加载 @lydell/node-pty-<platform>-<arch>
// mock.module 拦截该加载, 返回可控的伪 spawn 函数。

/** 伪 PTY 实例 (模拟 node-pty Terminal)。 */
function createMockPty(pid: number) {
  const dataListeners: Array<(data: string) => void> = [];
  const exitListeners: Array<(e: { exitCode: number; signal?: number }) => void> = [];
  const calls: string[] = [];

  return {
    pid,
    cols: 80,
    rows: 24,
    onData: (cb: (data: string) => void) => {
      dataListeners.push(cb);
      return { dispose: () => {} };
    },
    onExit: (cb: (e: { exitCode: number; signal?: number }) => void) => {
      exitListeners.push(cb);
      return { dispose: () => {} };
    },
    write: (data: string) => calls.push(`write:${data}`),
    resize: (cols: number, rows: number) => calls.push(`resize:${cols}x${rows}`),
    kill: () => calls.push('kill'),
    // 测试辅助: 触发数据/退出事件
    _emitData: (data: string) => dataListeners.forEach((cb) => cb(data)),
    _emitExit: (exitCode: number, signal?: number) =>
      exitListeners.forEach((cb) => cb({ exitCode, signal })),
    _calls: calls,
  };
}

let mockSpawnImpl:
  ((file: string, args: string[], opts?: unknown) => ReturnType<typeof createMockPty>) | null =
  null;
const mockSpawn = mock((file: string, args: string[], opts?: unknown) => {
  if (mockSpawnImpl) return mockSpawnImpl(file, args, opts);
  return createMockPty(12345);
});

const ptyPkgName = `@lydell/node-pty-${process.platform}-${process.arch}`;
mock.module(ptyPkgName, () => ({
  spawn: mockSpawn,
}));

// ─── 导入被测模块 (在 mock 注册后) ────────────────────────────────────

const {
  getDefaultShell,
  loadNodePty,
  createPty,
  writePty,
  resizePty,
  killPty,
  hasPty,
  getActivePtyCount,
  registerTerminalIpcHandlers,
} = await import('../terminal');

// ─── Mock: webContents sender ─────────────────────────────────────────

function createMockSender() {
  const sentEvents: Array<{ channel: string; data: unknown }> = [];
  const onceEvents: Array<{ event: string; cb: () => void }> = [];
  let destroyed = false;

  return {
    isDestroyed: () => destroyed,
    send: (channel: string, data: unknown) => {
      sentEvents.push({ channel, data });
    },
    once: (event: string, cb: () => void) => {
      onceEvents.push({ event, cb });
    },
    _destroy: () => {
      destroyed = true;
      onceEvents.filter((e) => e.event === 'destroyed').forEach((e) => e.cb());
    },
    _sentEvents: sentEvents,
    _onceEvents: onceEvents,
  };
}

// ─── 测试用例 ─────────────────────────────────────────────────────────

describe('getDefaultShell - 平台默认 shell', () => {
  it('Windows 返回 COMSPEC 或 cmd.exe', () => {
    const shell = getDefaultShell();
    if (process.platform === 'win32') {
      expect(shell).toBe(process.env.COMSPEC ?? 'cmd.exe');
    } else {
      expect(shell).toBe(process.env.SHELL ?? '/bin/bash');
    }
  });

  it('返回非空字符串', () => {
    expect(getDefaultShell().length).toBeGreaterThan(0);
  });
});

describe('loadNodePty - 平台二进制加载', () => {
  it('成功加载 mock 的 node-pty 模块', () => {
    const mod = loadNodePty();
    expect(mod).not.toBeNull();
    expect(typeof mod!.spawn).toBe('function');
  });

  it('第二次调用返回缓存值 (同一引用)', () => {
    const first = loadNodePty();
    const second = loadNodePty();
    expect(first).toBe(second);
  });
});

describe('createPty - PTY 创建与会话管理', () => {
  beforeEach(() => {
    // 清理所有活跃 session
    const count = getActivePtyCount();
    // killPty 是幂等的, 不会报错
    for (let i = 0; i < count; i++) {
      // 无法遍历 sessionId, 但 createPty 会先 kill 同 sessionId 的旧 session
    }
    mockSpawn.mockClear();
  });

  it('创建 PTY 并注册 session', () => {
    const sender = createMockSender();
    const result = createPty({ sessionId: 'test-1', cols: 100, rows: 30 }, sender as never);

    expect(result.pid).toBe(12345);
    expect(hasPty('test-1')).toBe(true);
    expect(getActivePtyCount()).toBeGreaterThan(0);
    expect(mockSpawn).toHaveBeenCalledTimes(1);

    // 清理
    killPty('test-1');
  });

  it('使用默认值 (cols/rows/cwd/shell)', () => {
    const sender = createMockSender();
    mockSpawnImpl = (file, _args, opts) => {
      // 验证传入 spawn 的参数
      expect(file).toBe(getDefaultShell());
      const o = opts as { cols: number; rows: number; name: string };
      expect(o.cols).toBe(80);
      expect(o.rows).toBe(24);
      expect(o.name).toBe('xterm-color');
      return createMockPty(999);
    };

    createPty({ sessionId: 'test-defaults' }, sender as never);
    mockSpawnImpl = null;

    killPty('test-defaults');
  });

  it('使用自定义 shell 和尺寸', () => {
    const sender = createMockSender();
    mockSpawnImpl = (file, _args, opts) => {
      expect(file).toBe('/bin/zsh');
      const o = opts as { cols: number; rows: number };
      expect(o.cols).toBe(120);
      expect(o.rows).toBe(40);
      return createMockPty(888);
    };

    const result = createPty(
      { sessionId: 'test-custom', shell: '/bin/zsh', cols: 120, rows: 40 },
      sender as never,
    );
    expect(result.pid).toBe(888);
    mockSpawnImpl = null;

    killPty('test-custom');
  });

  it('同 sessionId 重复创建时先 kill 旧 session', () => {
    const sender = createMockSender();
    createPty({ sessionId: 'test-reuse' }, sender as never);
    expect(getActivePtyCount()).toBeGreaterThanOrEqual(1);

    // 再创建同 sessionId: 应先 kill 旧的
    createPty({ sessionId: 'test-reuse' }, sender as never);
    expect(hasPty('test-reuse')).toBe(true);

    killPty('test-reuse');
  });

  it("PTY 数据通过 sender.send('terminal:data') 推送", () => {
    const sender = createMockSender();
    const mockPty = createMockPty(777);
    mockSpawnImpl = () => mockPty;

    createPty({ sessionId: 'test-data' }, sender as never);

    // 模拟 PTY 输出数据
    mockPty._emitData('hello world\r\n');

    const dataEvent = sender._sentEvents.find((e) => e.channel === 'terminal:data');
    expect(dataEvent).toBeDefined();
    expect(dataEvent!.data).toEqual({
      sessionId: 'test-data',
      data: 'hello world\r\n',
    });

    mockSpawnImpl = null;
    killPty('test-data');
  });

  it("PTY 退出通过 sender.send('terminal:exit') 推送并清理 session", () => {
    const sender = createMockSender();
    const mockPty = createMockPty(666);
    mockSpawnImpl = () => mockPty;

    createPty({ sessionId: 'test-exit' }, sender as never);
    expect(hasPty('test-exit')).toBe(true);

    // 模拟 PTY 退出
    mockPty._emitExit(0);

    const exitEvent = sender._sentEvents.find((e) => e.channel === 'terminal:exit');
    expect(exitEvent).toBeDefined();
    expect(exitEvent!.data).toEqual({
      sessionId: 'test-exit',
      exitCode: 0,
      signal: undefined,
    });

    // 退出后 session 应已清理
    expect(hasPty('test-exit')).toBe(false);

    mockSpawnImpl = null;
  });

  it('renderer destroyed 时自动 kill PTY', () => {
    const sender = createMockSender();
    const mockPty = createMockPty(555);
    mockSpawnImpl = () => mockPty;

    createPty({ sessionId: 'test-destroy' }, sender as never);
    expect(hasPty('test-destroy')).toBe(true);

    // 模拟 renderer 关闭
    sender._destroy();

    // PTY 应被 kill
    expect(mockPty._calls).toContain('kill');
    expect(hasPty('test-destroy')).toBe(false);

    mockSpawnImpl = null;
  });
});

describe('writePty / resizePty / killPty - 会话操作', () => {
  it('writePty 向 PTY 写入数据', () => {
    const sender = createMockSender();
    const mockPty = createMockPty(444);
    mockSpawnImpl = () => mockPty;

    createPty({ sessionId: 'test-write' }, sender as never);
    writePty('test-write', 'ls -la\r');

    expect(mockPty._calls).toContain('write:ls -la\r');

    mockSpawnImpl = null;
    killPty('test-write');
  });

  it('resizePty 调整 PTY 尺寸', () => {
    const sender = createMockSender();
    const mockPty = createMockPty(333);
    mockSpawnImpl = () => mockPty;

    createPty({ sessionId: 'test-resize' }, sender as never);
    resizePty('test-resize', 200, 50);

    expect(mockPty._calls).toContain('resize:200x50');

    mockSpawnImpl = null;
    killPty('test-resize');
  });

  it('killPty 终止 PTY 并清理 session', () => {
    const sender = createMockSender();
    const mockPty = createMockPty(222);
    mockSpawnImpl = () => mockPty;

    createPty({ sessionId: 'test-kill' }, sender as never);
    expect(hasPty('test-kill')).toBe(true);

    killPty('test-kill');
    expect(hasPty('test-kill')).toBe(false);
    expect(mockPty._calls).toContain('kill');

    mockSpawnImpl = null;
  });

  it('writePty 对不存在的 session 抛错', () => {
    expect(() => writePty('nonexistent', 'data')).toThrow('session not found');
  });

  it('resizePty 对不存在的 session 抛错', () => {
    expect(() => resizePty('nonexistent', 80, 24)).toThrow('session not found');
  });

  it('killPty 对不存在的 session 幂等返回 (不抛错)', () => {
    expect(() => killPty('nonexistent')).not.toThrow();
  });
});

describe('registerTerminalIpcHandlers - IPC handler 注册', () => {
  it('注册 4 个 terminal IPC channel', () => {
    // 清理之前的注册
    ipcHandlers.clear();
    ipcOnCallbacks.length = 0;

    registerTerminalIpcHandlers();

    // terminal:create / terminal:resize / terminal:kill 用 ipcMain.handle
    expect(ipcHandlers.has('terminal:create')).toBe(true);
    expect(ipcHandlers.has('terminal:resize')).toBe(true);
    expect(ipcHandlers.has('terminal:kill')).toBe(true);

    // terminal:input 用 ipcMain.on
    expect(ipcOnCallbacks.some((e) => e.channel === 'terminal:input')).toBe(true);
  });

  it('terminal:create handler 调用 createPty 并返回 { pid }', async () => {
    ipcHandlers.clear();
    registerTerminalIpcHandlers();

    const createHandler = ipcHandlers.get('terminal:create')!;
    const sender = createMockSender();

    const result = await createHandler(
      { sender: sender as never },
      { sessionId: 'ipc-test', cols: 80, rows: 24 },
    );

    expect(result).toEqual({ pid: 12345 });
    expect(hasPty('ipc-test')).toBe(true);

    killPty('ipc-test');
  });

  it('terminal:input handler 调用 writePty', async () => {
    // 先创建一个 session
    const sender = createMockSender();
    const mockPty = createMockPty(111);
    mockSpawnImpl = () => mockPty;
    createPty({ sessionId: 'ipc-input-test' }, sender as never);

    // 触发 input handler
    const inputCb = ipcOnCallbacks.find((e) => e.channel === 'terminal:input')!.cb;
    inputCb({}, { sessionId: 'ipc-input-test', data: 'echo hi\r' });

    expect(mockPty._calls).toContain('write:echo hi\r');

    mockSpawnImpl = null;
    killPty('ipc-input-test');
  });

  it('terminal:kill handler 调用 killPty', async () => {
    // 先创建一个 session
    const sender = createMockSender();
    const mockPty = createMockPty(101);
    mockSpawnImpl = () => mockPty;
    createPty({ sessionId: 'ipc-kill-test' }, sender as never);

    const killHandler = ipcHandlers.get('terminal:kill')!;
    await killHandler({}, { sessionId: 'ipc-kill-test' });

    expect(hasPty('ipc-kill-test')).toBe(false);
    mockSpawnImpl = null;
  });
});
