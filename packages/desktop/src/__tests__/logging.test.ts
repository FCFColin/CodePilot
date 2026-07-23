// logging.test.ts - P6-7: electron-log 配置测试
//
// 测试 configureLogging (选项处理 / 幂等 / 默认值) + getLogger + 文件输出.
//
// 注意: electron-log 在 bun:test 环境加载的是 node 变体 (process.type !== 'browser'),
//       无需 electron 即可工作 (file + console transport 可用).
//       每个用例通过 _resetForTesting() 重置配置标志, 并使用独立 tempdir 避免文件缓存冲突.

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { configureLogging, getLogger, _resetForTesting, installStdioEpipeGuard, type LogLevel } from '../logging';

// 辅助: 生成今日日期字符串 (与 logging.ts resolvePathFn 一致)
function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

// 辅助: 创建唯一临时目录
function uniqueTempDir(prefix = 'codepilot-log-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

// 辅助: 创建 mock writable stream (基于 EventEmitter, 实现 NodeJS.WritableStream 接口的最小子集)
// 仅用于 installStdioEpipeGuard 测试 — 需要 .on / .emit / .listenerCount, 不需要真实 write/end.
function createMockStream(): NodeJS.WritableStream {
  return new EventEmitter() as unknown as NodeJS.WritableStream;
}

describe('configureLogging - 基本配置', () => {
  let tempDir: string;

  beforeEach(() => {
    _resetForTesting();
    tempDir = uniqueTempDir();
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('返回 electron-log 实例 (含 info/error/warn 等方法)', () => {
    const log = configureLogging({ logDir: tempDir });
    expect(typeof log.info).toBe('function');
    expect(typeof log.error).toBe('function');
    expect(typeof log.warn).toBe('function');
    expect(typeof log.debug).toBe('function');
    expect(typeof log.verbose).toBe('function');
  });

  it('默认日志级别为 info', () => {
    const log = configureLogging({ logDir: tempDir });
    expect(log.transports.file.level).toBe('info');
    expect(log.transports.console.level).toBe('info');
  });

  it('自定义日志级别 (debug)', () => {
    const log = configureLogging({ logDir: tempDir, level: 'debug' });
    expect(log.transports.file.level).toBe('debug');
  });

  it('自定义日志级别 (error)', () => {
    const log = configureLogging({ logDir: tempDir, level: 'error' });
    expect(log.transports.file.level).toBe('error');
  });

  it('enableConsole=true 时控制台 transport 级别跟随 level', () => {
    const log = configureLogging({
      logDir: tempDir,
      level: 'debug',
      enableConsole: true,
    });
    expect(log.transports.console.level).toBe('debug');
  });

  it('enableConsole=false 时控制台 transport 禁用 (level=false)', () => {
    const log = configureLogging({
      logDir: tempDir,
      enableConsole: false,
    });
    expect(log.transports.console.level).toBe(false);
  });
});

describe('configureLogging - 文件路径与轮转', () => {
  let tempDir: string;

  beforeEach(() => {
    _resetForTesting();
    tempDir = uniqueTempDir();
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('resolvePathFn 生成按日期命名的文件 (main-YYYY-MM-DD.log)', () => {
    const log = configureLogging({ logDir: tempDir, fileName: 'main.log' });
    const fileTransport = log.transports.file;
    // 触发 pathVariables 初始化 (getFile 会调用 initializeOnFirstAccess)
    const file = fileTransport.getFile();
    const expected = join(tempDir, `main-${todayDate()}.log`);
    expect(file.path).toBe(expected);
  });

  it('自定义 fileName 反映在路径中 (去 .log 后缀 + 日期)', () => {
    const log = configureLogging({
      logDir: tempDir,
      fileName: 'renderer.log',
    });
    const file = log.transports.file.getFile();
    const expected = join(tempDir, `renderer-${todayDate()}.log`);
    expect(file.path).toBe(expected);
  });

  it('maxSize 默认 1MB (1024*1024)', () => {
    const log = configureLogging({ logDir: tempDir });
    expect(log.transports.file.maxSize).toBe(1024 * 1024);
  });

  it('自定义 maxSize', () => {
    const log = configureLogging({ logDir: tempDir, maxSize: 512 * 1024 });
    expect(log.transports.file.maxSize).toBe(512 * 1024);
  });

  it('maxSize=0 禁用大小轮转', () => {
    const log = configureLogging({ logDir: tempDir, maxSize: 0 });
    expect(log.transports.file.maxSize).toBe(0);
  });
});

describe('configureLogging - 幂等性', () => {
  let tempDir: string;

  beforeEach(() => {
    _resetForTesting();
    tempDir = uniqueTempDir();
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('重复调用 configureLogging 不重置配置 (返回同一实例, level 不变)', () => {
    const first = configureLogging({ logDir: tempDir, level: 'debug' });
    const second = configureLogging({ logDir: tempDir, level: 'error' });
    // 幂等: 第二次调用不应覆盖第一次的配置
    expect(second).toBe(first);
    expect(second.transports.file.level).toBe('debug');
  });

  it('_resetForTesting 后可重新配置', () => {
    configureLogging({ logDir: tempDir, level: 'debug' });
    _resetForTesting();
    const log = configureLogging({ logDir: tempDir, level: 'error' });
    expect(log.transports.file.level).toBe('error');
  });
});

describe('getLogger', () => {
  let tempDir: string;

  beforeEach(() => {
    _resetForTesting();
    tempDir = uniqueTempDir();
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('返回与 configureLogging 相同的实例', () => {
    const configured = configureLogging({ logDir: tempDir });
    const got = getLogger();
    expect(got).toBe(configured);
  });

  it('configureLogging 之前调用 getLogger 返回未配置实例 (不抛错)', () => {
    expect(() => getLogger()).not.toThrow();
  });
});

describe('configureLogging - 文件写入集成', () => {
  let tempDir: string;

  beforeEach(() => {
    _resetForTesting();
    tempDir = uniqueTempDir();
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('log.info 写入文件, 文件路径符合日期命名', () => {
    const log = configureLogging({
      logDir: tempDir,
      fileName: 'main.log',
      enableConsole: false,
    });
    const testMessage = `[test] info write ${Date.now()}`;
    log.info(testMessage);
    const expectedPath = join(tempDir, `main-${todayDate()}.log`);
    expect(existsSync(expectedPath)).toBe(true);
    const content = readFileSync(expectedPath, 'utf-8');
    expect(content).toContain(testMessage);
  });

  it('log.error 写入文件且包含 error 级别标记', () => {
    const log = configureLogging({
      logDir: tempDir,
      fileName: 'main.log',
      enableConsole: false,
    });
    const testMessage = `[test] error write ${Date.now()}`;
    log.error(testMessage);
    const expectedPath = join(tempDir, `main-${todayDate()}.log`);
    const content = readFileSync(expectedPath, 'utf-8');
    expect(content).toContain(testMessage);
    expect(content.toLowerCase()).toContain('error');
  });

  it('级别过滤: level=warn 时 info 日志不写入文件', () => {
    const log = configureLogging({
      logDir: tempDir,
      level: 'warn' as LogLevel,
      fileName: 'main.log',
      enableConsole: false,
    });
    const infoMessage = `[test] filtered info ${Date.now()}`;
    const warnMessage = `[test] kept warn ${Date.now()}`;
    log.info(infoMessage);
    log.warn(warnMessage);
    const expectedPath = join(tempDir, `main-${todayDate()}.log`);
    const content = readFileSync(expectedPath, 'utf-8');
    expect(content).not.toContain(infoMessage);
    expect(content).toContain(warnMessage);
  });
});

describe('installStdioEpipeGuard', () => {
  // 注意: installStdioEpipeGuard 使用模块级 installedStreams Set 追踪幂等性.
  // 每个用例通过 createMockStream() 创建独立 mock 流, 避免跨用例污染.

  it('幂等性: 多次调用不会为同一流叠加 error 监听器', () => {
    const stream = createMockStream();
    const before = stream.listenerCount('error');
    expect(before).toBe(0);

    installStdioEpipeGuard([stream]);
    const afterFirst = stream.listenerCount('error');
    expect(afterFirst).toBe(1);

    // 第二次调用 — 同一流, 不应增加监听器数量
    installStdioEpipeGuard([stream]);
    const afterSecond = stream.listenerCount('error');
    expect(afterSecond).toBe(1);
  });

  it('EPIPE 错误被吞掉 (不抛出异常)', () => {
    const stream = createMockStream();
    installStdioEpipeGuard([stream]);

    const epipeErr = Object.assign(new Error('write EPIPE'), {
      code: 'EPIPE',
      message: 'EPIPE: broken pipe',
    });

    // emit('error', ...) 在有监听器时不会抛出默认 "Unhandled error"
    // 我们的监听器对 EPIPE return (吞掉), 因此 emit 不应抛出
    expect(() => stream.emit('error', epipeErr)).not.toThrow();
  });

  it('EPIPE 错误 (仅 message 含 EPIPE, 无 code 字段) 也被吞掉', () => {
    const stream = createMockStream();
    installStdioEpipeGuard([stream]);

    const epipeErr = new Error('something EPIPE happened');
    // 无 code 字段, 但 message 包含 EPIPE
    expect(() => stream.emit('error', epipeErr)).not.toThrow();
  });

  it('非 EPIPE 错误不被吞掉 (重新抛出, 触发正常错误处理)', () => {
    const stream = createMockStream();
    installStdioEpipeGuard([stream]);

    const enoentErr = Object.assign(new Error('no such file'), {
      code: 'ENOENT',
    });

    // 监听器对非 EPIPE 错误执行 throw err, 因此 emit 应抛出该错误
    expect(() => stream.emit('error', enoentErr)).toThrow(enoentErr);
  });

  it('可为多个流安装守卫 (批量传入)', () => {
    const streamA = createMockStream();
    const streamB = createMockStream();

    installStdioEpipeGuard([streamA, streamB]);

    expect(streamA.listenerCount('error')).toBe(1);
    expect(streamB.listenerCount('error')).toBe(1);
  });

  it('空数组参数不抛错', () => {
    expect(() => installStdioEpipeGuard([])).not.toThrow();
  });
});
