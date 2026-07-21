// wsl.test.ts - P8-2: WSL 子系统测试
//
// 测试范围:
// - policy.ts: 发行版名称校验 / 命令参数白名单 / sidecar 命令白名单
// - runtime.ts: decodeWslOutput (UTF-16LE 解码) / getWslExePath
// - servers.ts: parseWslListOutput (wsl --list --verbose 输出解析)
// - ipc.ts: registerWslIpc (IPC handler 注册验证, mock electron)
// - startup.ts: resetWslStartupState / getWslStartupStatus
//
// Mock 策略:
// - child_process: mock.module 注入伪 execFile (返回可控 Buffer)
// - electron: mock.module 注入伪 ipcMain (记录 handle 调用)
// - electron-log: mock.module 注入空日志 (logging.ts 依赖)
// - node:fs existsSync: mock 为 true (模拟 wsl.exe 存在)

import { describe, it, expect, beforeEach, mock } from 'bun:test';

// ─── Mock: electron 模块 (ipc.ts 依赖) ────────────────────────────────

const ipcHandlers = new Map<string, Function>();

mock.module('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Function) => {
      ipcHandlers.set(channel, handler);
    },
    on: () => {},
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

// ─── Mock: electron-log (logging.ts 依赖) ─────────────────────────────

mock.module('electron-log', () => ({
  default: {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
    transports: {
      file: {
        getFile: () => ({ path: '/tmp/test.log' }),
      },
      console: { level: 'info' },
    },
  },
}));

// ─── Mock: child_process (runtime.ts 依赖) ────────────────────────────

/** 伪 execFile 实现 (可控返回值)。 */
let execFileImpl: ((...args: unknown[]) => void) | null = null;

mock.module('node:child_process', () => ({
  execFile: (...args: unknown[]) => {
    if (execFileImpl) {
      (execFileImpl as (...a: unknown[]) => void)(...args);
    } else {
      // 默认: 调用回调返回空输出
      const callback = args[args.length - 1] as (
        err: Error | null,
        stdout: Buffer,
        stderr: Buffer,
      ) => void;
      callback(null, Buffer.alloc(0), Buffer.alloc(0));
    }
  },
  spawn: () => ({
    pid: 12345,
    killed: false,
    on: () => {},
    kill: () => {},
  }),
}));

// ─── 导入被测模块 (在 mock 注册后) ────────────────────────────────────

const {
  isValidDistroName,
  areWslArgsAllowed,
  isSidecarCommandAllowed,
  checkDistroOperation,
  checkWslCommand,
} = await import('../main/wsl/policy');

const { decodeWslOutput, getWslExePath } = await import('../main/wsl/runtime');

const { parseWslListOutput } = await import('../main/wsl/servers');

const { registerWslIpc } = await import('../main/wsl/ipc');

const { resetWslStartupState, getWslStartupStatus } = await import('../main/wsl/startup');

// ─── 工具: 构造 UTF-16LE Buffer (模拟 wsl.exe 输出) ───────────────────

/** 将字符串编码为 UTF-16LE Buffer (带 BOM, 模拟 wsl.exe 输出)。 */
function toUtf16LeBom(text: string): Buffer {
  const bom = Buffer.from([0xff, 0xfe]);
  const content = Buffer.from(text, 'utf16le');
  return Buffer.concat([bom, content]);
}

// ─── 测试用例 ─────────────────────────────────────────────────────────

describe('policy.ts - 发行版名称校验', () => {
  it('合法名称通过校验', () => {
    expect(isValidDistroName('Ubuntu')).toBe(true);
    expect(isValidDistroName('Ubuntu-22.04')).toBe(true);
    expect(isValidDistroName('Debian_11')).toBe(true);
    expect(isValidDistroName('kali-linux')).toBe(true);
  });

  it('拒绝包含 shell 元字符的名称', () => {
    expect(isValidDistroName('Ubuntu;rm -rf /')).toBe(false);
    expect(isValidDistroName('test&whoami')).toBe(false);
    expect(isValidDistroName('a`b`c')).toBe(false);
    expect(isValidDistroName('a$b')).toBe(false);
    expect(isValidDistroName('a|b')).toBe(false);
  });

  it('拒绝空名和超长名称', () => {
    expect(isValidDistroName('')).toBe(false);
    expect(isValidDistroName('a'.repeat(65))).toBe(false);
  });

  it('拒绝含空格的名称', () => {
    expect(isValidDistroName('Ubuntu 22.04')).toBe(false);
  });
});

describe('policy.ts - 命令参数白名单', () => {
  it('允许白名单内的参数', () => {
    expect(areWslArgsAllowed(['--list', '--verbose'])).toBe(true);
    expect(areWslArgsAllowed(['--status'])).toBe(true);
    expect(areWslArgsAllowed(['--terminate', 'Ubuntu'])).toBe(true);
    expect(areWslArgsAllowed(['--distribution', 'Ubuntu', '--exec', '/bin/true'])).toBe(true);
  });

  it('拒绝非白名单参数', () => {
    expect(areWslArgsAllowed(['--inject'])).toBe(false);
    expect(areWslArgsAllowed(['--malicious-flag'])).toBe(false);
  });

  it('非 flag 参数不校验 (由调用方单独校验)', () => {
    expect(areWslArgsAllowed(['--list', 'any-value'])).toBe(true);
  });
});

describe('policy.ts - sidecar 命令白名单', () => {
  it('允许白名单内命令', () => {
    expect(isSidecarCommandAllowed('node')).toBe(true);
    expect(isSidecarCommandAllowed('bun')).toBe(true);
    expect(isSidecarCommandAllowed('python3')).toBe(true);
    expect(isSidecarCommandAllowed('bash')).toBe(true);
  });

  it('拒绝非白名单命令', () => {
    expect(isSidecarCommandAllowed('rm')).toBe(false);
    expect(isSidecarCommandAllowed('wget')).toBe(false);
    expect(isSidecarCommandAllowed('curl')).toBe(false);
  });

  it('提取 basename (防路径绕过)', () => {
    expect(isSidecarCommandAllowed('/usr/bin/node')).toBe(true);
    expect(isSidecarCommandAllowed('C:\\Windows\\rm.exe')).toBe(false);
    expect(isSidecarCommandAllowed('/bin/bash')).toBe(true);
  });
});

describe('policy.ts - 综合校验', () => {
  it('checkDistroOperation 合法名称通过', () => {
    const result = checkDistroOperation('Ubuntu');
    expect(result.allowed).toBe(true);
  });

  it('checkDistroOperation 非法名称拒绝', () => {
    const result = checkDistroOperation('test;evil');
    expect(result.allowed).toBe(false);
    expect(result.reason).toBeDefined();
  });

  it('checkWslCommand 参数 + 发行版名称综合校验', () => {
    expect(checkWslCommand(['--terminate'], 'Ubuntu').allowed).toBe(true);
    expect(checkWslCommand(['--inject'], 'Ubuntu').allowed).toBe(false);
    expect(checkWslCommand(['--terminate'], 'evil;rm').allowed).toBe(false);
    expect(checkWslCommand(['--terminate'], 'Ubuntu;rm -rf /').allowed).toBe(false);
  });
});

describe('runtime.ts - decodeWslOutput', () => {
  it('解码 UTF-16LE BOM 输出', () => {
    const text = 'NAME STATE VERSION\r\n* Ubuntu Running 2';
    const buf = toUtf16LeBom(text);
    expect(decodeWslOutput(buf)).toBe(text);
  });

  it('解码无 BOM 的 UTF-16LE (启发式检测)', () => {
    // "AB" 的 UTF-16LE: 41 00 42 00
    const buf = Buffer.from([0x41, 0x00, 0x42, 0x00]);
    expect(decodeWslOutput(buf)).toBe('AB');
  });

  it('解码 UTF-8 输出', () => {
    const buf = Buffer.from('hello world', 'utf8');
    expect(decodeWslOutput(buf)).toBe('hello world');
  });

  it('空 Buffer 返回空字符串', () => {
    expect(decodeWslOutput(Buffer.alloc(0))).toBe('');
  });
});

describe('runtime.ts - getWslExePath', () => {
  it('非 Windows 返回 null', () => {
    // 测试环境可能非 Windows, 验证不抛错
    const path = getWslExePath();
    if (process.platform !== 'win32') {
      expect(path).toBeNull();
    } else {
      expect(path).toContain('wsl.exe');
    }
  });
});

describe('servers.ts - parseWslListOutput', () => {
  it('解析标准输出 (含默认发行版标记)', () => {
    const output = `  NAME                   STATE           VERSION
* Ubuntu                 Running         2
  Debian                 Stopped         2
  kali-linux             Stopped         1`;

    const distros = parseWslListOutput(output);

    expect(distros).toHaveLength(3);
    expect(distros[0]).toEqual({
      name: 'Ubuntu',
      state: 'Running',
      version: 2,
      defaultDistro: true,
    });
    expect(distros[1]).toEqual({
      name: 'Debian',
      state: 'Stopped',
      version: 2,
      defaultDistro: false,
    });
    expect(distros[2]).toEqual({
      name: 'kali-linux',
      state: 'Stopped',
      version: 1,
      defaultDistro: false,
    });
  });

  it('解析 UTF-16LE 编码输出', () => {
    const text = `NAME                   STATE           VERSION
* Ubuntu                 Running         2`;
    // 模拟 wsl.exe 的 UTF-16LE BOM 输出已解码为字符串
    const distros = parseWslListOutput(text);
    expect(distros).toHaveLength(1);
    expect(distros[0]!.name).toBe('Ubuntu');
    expect(distros[0]!.state).toBe('Running');
  });

  it('空输出返回空数组', () => {
    expect(parseWslListOutput('')).toEqual([]);
  });

  it('仅表头无数据行返回空数组', () => {
    const output = 'NAME                   STATE           VERSION';
    expect(parseWslListOutput(output)).toEqual([]);
  });

  it('跳过空行', () => {
    const output = `NAME                   STATE           VERSION

* Ubuntu                 Running         2

  Debian                 Stopped         2`;
    const distros = parseWslListOutput(output);
    expect(distros).toHaveLength(2);
  });

  it('处理未知状态', () => {
    const output = `NAME                   STATE           VERSION
  TestDistro             Installing      2`;
    const distros = parseWslListOutput(output);
    expect(distros[0]!.state).toBe('Installing');
  });
});

describe('ipc.ts - registerWslIpc', () => {
  beforeEach(() => {
    ipcHandlers.clear();
  });

  it('注册 4 个 WSL IPC channel (Windows 平台)', () => {
    // 此测试仅在 Windows 验证 handler 注册
    // 非 Windows 平台 registerWslIpc 不注册 (仅 log.warn)
    registerWslIpc();

    if (process.platform === 'win32') {
      expect(ipcHandlers.has('wsl:detect')).toBe(true);
      expect(ipcHandlers.has('wsl:list')).toBe(true);
      expect(ipcHandlers.has('wsl:start')).toBe(true);
      expect(ipcHandlers.has('wsl:stop')).toBe(true);
    } else {
      // 非 Windows: 不注册任何 handler
      expect(ipcHandlers.has('wsl:detect')).toBe(false);
    }
  });

  it('wsl:list handler 返回数组', async () => {
    registerWslIpc();

    if (process.platform === 'win32') {
      const listHandler = ipcHandlers.get('wsl:list')!;
      const result = await listHandler({});
      expect(Array.isArray(result)).toBe(true);
    }
  });

  it('wsl:start handler 返回 { ok, error? }', async () => {
    registerWslIpc();

    if (process.platform === 'win32') {
      const startHandler = ipcHandlers.get('wsl:start')!;
      const result = await startHandler({}, 'Ubuntu');
      expect(result).toHaveProperty('ok');
    }
  });
});

describe('startup.ts - 启动状态管理', () => {
  it('getWslStartupStatus 初始状态为 pending', () => {
    resetWslStartupState();
    const status = getWslStartupStatus();
    expect(status.state).toBe('pending');
    expect(status.detection).toBeNull();
    expect(status.distros).toEqual([]);
    expect(status.autoStartedDistro).toBeNull();
  });

  it('resetWslStartupState 重置后状态为 pending', () => {
    resetWslStartupState();
    const status = getWslStartupStatus();
    expect(status.state).toBe('pending');
  });
});
