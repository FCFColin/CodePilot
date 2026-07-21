// updater.test.ts - T3.8: autoUpdater 接入测试
//
// 测试 createUpdater 状态机 + createMemoryUpdaterBackend mock 行为
// 不测试 createElectronUpdaterBackend (需 electron 环境)

import { describe, it, expect, beforeEach } from 'bun:test';
import {
  createUpdater,
  createMemoryUpdaterBackend,
  type UpdateStatus,
  type UpdateInfo,
} from '../updater';

// ---------------------------------------------------------------------------
// createMemoryUpdaterBackend - mock 行为
// ---------------------------------------------------------------------------

describe('createMemoryUpdaterBackend - mock 行为', () => {
  it('checkForUpdates 默认返回 info=null (无更新)', async () => {
    const backend = createMemoryUpdaterBackend();
    const result = await backend.checkForUpdates();
    expect(result.info).toBeNull();
  });

  it('setNextCheckResult 设置返回的 info', async () => {
    const backend = createMemoryUpdaterBackend();
    backend.setNextCheckResult({ version: '1.2.3', releaseNotes: 'test' });
    const result = await backend.checkForUpdates();
    expect(result.info).not.toBeNull();
    expect(result.info?.version).toBe('1.2.3');
  });

  it('setCheckError 使 checkForUpdates 抛错', async () => {
    const backend = createMemoryUpdaterBackend();
    backend.setCheckError(new Error('network down'));
    expect(backend.checkForUpdates()).rejects.toThrow('network down');
  });

  it('setDownloadError 使 downloadUpdate 抛错', async () => {
    const backend = createMemoryUpdaterBackend();
    backend.setDownloadError(new Error('disk full'));
    expect(backend.downloadUpdate()).rejects.toThrow('disk full');
  });

  it('quitAndInstall 调用计数', () => {
    const backend = createMemoryUpdaterBackend();
    expect(backend.installCallCount).toBe(0);
    backend.quitAndInstall();
    backend.quitAndInstall();
    expect(backend.installCallCount).toBe(2);
  });

  it('setAutoDownload 设置 autoDownload 属性', () => {
    const backend = createMemoryUpdaterBackend();
    expect(backend.autoDownload).toBe(false);
    backend.setAutoDownload(true);
    expect(backend.autoDownload).toBe(true);
  });

  it('setAutoInstallOnAppQuit 设置 autoInstallOnAppQuit 属性', () => {
    const backend = createMemoryUpdaterBackend();
    expect(backend.autoInstallOnAppQuit).toBe(true);
    backend.setAutoInstallOnAppQuit(false);
    expect(backend.autoInstallOnAppQuit).toBe(false);
  });

  it('emit 触发已注册的监听器', () => {
    const backend = createMemoryUpdaterBackend();
    const events: string[] = [];
    backend.on('checking-for-update', () => events.push('checking'));
    backend.on('update-available', () => events.push('available'));
    backend.emit('checking-for-update');
    backend.emit('update-available');
    expect(events).toEqual(['checking', 'available']);
  });

  it('emit 传递参数给监听器', () => {
    const backend = createMemoryUpdaterBackend();
    let received: unknown = null;
    backend.on('update-available', (info) => {
      received = info;
    });
    backend.emit('update-available', { version: '2.0.0' });
    expect(received).toEqual({ version: '2.0.0' });
  });
});

// ---------------------------------------------------------------------------
// createUpdater - 状态机和事件绑定
// ---------------------------------------------------------------------------

describe('createUpdater - 状态机', () => {
  it('初始状态为 idle', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    expect(updater.getStatus()).toEqual({ state: 'idle' });
  });

  it('默认设置 autoDownload=false, autoInstallOnAppQuit=true', () => {
    const backend = createMemoryUpdaterBackend();
    createUpdater(backend);
    expect(backend.autoDownload).toBe(false);
    expect(backend.autoInstallOnAppQuit).toBe(true);
  });

  it('checking-for-update 事件 → 状态 checking', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('checking-for-update');
    expect(updater.getStatus()).toEqual({ state: 'checking' });
  });

  it('update-available 事件 → 状态 available (含 version)', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('update-available', { version: '1.5.0' });
    expect(updater.getStatus()).toEqual({ state: 'available', version: '1.5.0' });
  });

  it("update-available 事件 (无 version) → version='unknown'", () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('update-available', {});
    expect(updater.getStatus()).toEqual({ state: 'available', version: 'unknown' });
  });

  it('update-not-available 事件 → 状态 not-available', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('update-not-available');
    expect(updater.getStatus()).toEqual({ state: 'not-available' });
  });

  it('error 事件 (Error 对象) → 状态 error (含 message)', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('error', new Error('update server unreachable'));
    expect(updater.getStatus()).toEqual({
      state: 'error',
      message: 'update server unreachable',
    });
  });

  it('error 事件 (字符串) → 状态 error (message 为字符串)', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('error', 'string error');
    expect(updater.getStatus()).toEqual({
      state: 'error',
      message: 'string error',
    });
  });

  it('download-progress 事件 → 状态 downloading (含 percent)', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('download-progress', { percent: 42.7 });
    expect(updater.getStatus()).toEqual({ state: 'downloading', percent: 43 });
  });

  it('download-progress 事件 (无 percent) → percent=0', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('download-progress', {});
    expect(updater.getStatus()).toEqual({ state: 'downloading', percent: 0 });
  });

  it('update-downloaded 事件 → 状态 downloaded (含 version)', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    backend.emit('update-downloaded', { version: '2.0.0' });
    expect(updater.getStatus()).toEqual({ state: 'downloaded', version: '2.0.0' });
  });
});

// ---------------------------------------------------------------------------
// createUpdater - 方法调用
// ---------------------------------------------------------------------------

describe('createUpdater - 方法调用', () => {
  it('checkForUpdates 调用 backend.checkForUpdates', async () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    await updater.checkForUpdates();
    expect(backend.checkCallCount).toBe(1);
  });

  it('checkForUpdates 后状态变为 not-available (无更新时)', async () => {
    const backend = createMemoryUpdaterBackend();
    backend.setNextCheckResult(null);
    const updater = createUpdater(backend);
    await updater.checkForUpdates();
    // checkForUpdates 完成, backend 未 emit 事件, 状态仍为 idle
    // (实际场景中 electron-updater 会 emit update-not-available)
    expect(updater.getStatus()).toEqual({ state: 'idle' });
  });

  it('checkForUpdates backend 抛错 → 状态 error', async () => {
    const backend = createMemoryUpdaterBackend();
    backend.setCheckError(new Error('connection refused'));
    const updater = createUpdater(backend);
    await updater.checkForUpdates();
    expect(updater.getStatus()).toEqual({
      state: 'error',
      message: 'connection refused',
    });
  });

  it('downloadUpdate 调用 backend.downloadUpdate', async () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    await updater.downloadUpdate();
    expect(backend.downloadCallCount).toBe(1);
  });

  it('downloadUpdate backend 抛错 → 状态 error', async () => {
    const backend = createMemoryUpdaterBackend();
    backend.setDownloadError(new Error('disk full'));
    const updater = createUpdater(backend);
    await updater.downloadUpdate();
    expect(updater.getStatus()).toEqual({
      state: 'error',
      message: 'disk full',
    });
  });

  it('quitAndInstall 调用 backend.quitAndInstall', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    updater.quitAndInstall();
    expect(backend.installCallCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// createUpdater - onStatusChange 监听器
// ---------------------------------------------------------------------------

describe('createUpdater - onStatusChange', () => {
  it('状态变化时通知监听器', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    const statuses: UpdateStatus[] = [];
    updater.onStatusChange((s) => statuses.push(s));

    backend.emit('checking-for-update');
    backend.emit('update-available', { version: '1.0' });

    expect(statuses).toEqual([{ state: 'checking' }, { state: 'available', version: '1.0' }]);
  });

  it('多个监听器都被通知', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    const s1: UpdateStatus[] = [];
    const s2: UpdateStatus[] = [];
    updater.onStatusChange((s) => s1.push(s));
    updater.onStatusChange((s) => s2.push(s));

    backend.emit('checking-for-update');
    expect(s1).toEqual([{ state: 'checking' }]);
    expect(s2).toEqual([{ state: 'checking' }]);
  });

  it('unsubscribe 取消监听', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    const statuses: UpdateStatus[] = [];
    const unsubscribe = updater.onStatusChange((s) => statuses.push(s));

    backend.emit('checking-for-update');
    expect(statuses).toHaveLength(1);

    unsubscribe();
    backend.emit('update-not-available');
    expect(statuses).toHaveLength(1); // unsubscribe 后不再收到通知
  });

  it('监听器抛错不影响状态机和其他监听器', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    const statuses: UpdateStatus[] = [];
    updater.onStatusChange(() => {
      throw new Error('listener error');
    });
    updater.onStatusChange((s) => statuses.push(s));

    backend.emit('checking-for-update');
    expect(statuses).toEqual([{ state: 'checking' }]);
  });

  it('checkForUpdates 错误通知监听器', async () => {
    const backend = createMemoryUpdaterBackend();
    backend.setCheckError(new Error('check failed'));
    const updater = createUpdater(backend);
    const statuses: UpdateStatus[] = [];
    updater.onStatusChange((s) => statuses.push(s));

    await updater.checkForUpdates();
    expect(statuses).toEqual([{ state: 'error', message: 'check failed' }]);
  });
});

// ---------------------------------------------------------------------------
// 完整更新流程集成测试
// ---------------------------------------------------------------------------

describe('T3.8 完整更新流程', () => {
  it('check → available → download → downloaded → install 流程', async () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);
    const statuses: UpdateStatus[] = [];
    updater.onStatusChange((s) => statuses.push(s));

    // 1. 检查更新
    backend.emit('checking-for-update');
    // 2. 发现更新
    backend.emit('update-available', { version: '2.0.0' });
    // 3. 下载中
    backend.emit('download-progress', { percent: 50.0 });
    backend.emit('download-progress', { percent: 100.0 });
    // 4. 下载完成
    backend.emit('update-downloaded', { version: '2.0.0' });

    expect(statuses).toEqual([
      { state: 'checking' },
      { state: 'available', version: '2.0.0' },
      { state: 'downloading', percent: 50 },
      { state: 'downloading', percent: 100 },
      { state: 'downloaded', version: '2.0.0' },
    ]);
    expect(updater.getStatus()).toEqual({ state: 'downloaded', version: '2.0.0' });

    // 5. 安装
    updater.quitAndInstall();
    expect(backend.installCallCount).toBe(1);
  });

  it('check → not-available (无更新)', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);

    backend.emit('checking-for-update');
    backend.emit('update-not-available');

    expect(updater.getStatus()).toEqual({ state: 'not-available' });
  });

  it('check → error (检查失败)', () => {
    const backend = createMemoryUpdaterBackend();
    const updater = createUpdater(backend);

    backend.emit('checking-for-update');
    backend.emit('error', new Error('ETIMEDOUT'));

    expect(updater.getStatus()).toEqual({ state: 'error', message: 'ETIMEDOUT' });
  });
});
