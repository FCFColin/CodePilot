// @codepilot/desktop - Electron app 生命周期与路径配置 (Phase 6.1 拆分自 main.ts)
//
// 职责:
//   - configureAppPaths: app 名称/ID/userData 路径 + onboarding 测试沙箱
//   - requestSingleInstance: 单实例锁 + second-instance 处理 (deep link 转发)
//   - registerAppEventHandlers: open-url / before-quit / will-quit / SIGINT / SIGTERM
//
// 来源: 原 main.ts L683-746 (app 初始化 + 事件注册)。
// 时序: 所有事件处理器须在 app.whenReady() 之前注册 (open-url 可在 ready 前触发)。

import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import { getLogger } from '../logging';
import { getLastFocusedWindow, setAppQuitting } from '../window';
import { APP_IDS, APP_NAMES, CHANNEL, TEST_ONBOARDING, emitDeepLinks } from './state';

/**
 * 配置 app 名称 / AppUserModelId / userData 路径。
 *
 * TEST_ONBOARDING 模式下创建临时沙箱目录并重定向 XDG_* 环境变量,
 * 供 onboarding 端到端测试使用 (不污染用户主目录)。
 *
 * @returns 是否启用了 onboarding 测试沙箱
 */
export function configureAppPaths(): boolean {
  const appId = app.isPackaged ? APP_IDS[CHANNEL] : APP_IDS.dev;
  const onboardingTestRoot = ((): string | undefined => {
    if (!TEST_ONBOARDING) return;
    const root = join(tmpdir(), `codepilot-onboarding-${randomUUID()}`);
    rmSync(root, { recursive: true, force: true });
    for (const dir of ['data', 'config', 'cache', 'state', 'desktop', 'session']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    process.env.CODEPILOT_DB = ':memory:';
    process.env.XDG_DATA_HOME = join(root, 'data');
    process.env.XDG_CONFIG_HOME = join(root, 'config');
    process.env.XDG_CACHE_HOME = join(root, 'cache');
    process.env.XDG_STATE_HOME = join(root, 'state');
    return root;
  })();

  app.setName(app.isPackaged ? APP_NAMES[CHANNEL] : APP_NAMES.dev);
  app.setAppUserModelId(appId);
  app.setPath(
    'userData',
    onboardingTestRoot ? join(onboardingTestRoot, 'desktop') : join(app.getPath('appData'), appId),
  );
  if (onboardingTestRoot) app.setPath('sessionData', join(onboardingTestRoot, 'session'));

  return Boolean(onboardingTestRoot);
}

/**
 * 请求单实例锁。获取失败 (已有实例运行) 时退出当前进程。
 *
 * 获取成功后注册 second-instance 处理器: 转发 deep link + 激活已有窗口。
 *
 * @returns true=当前进程为主实例, 可继续启动; false=应退出
 */
export function requestSingleInstance(): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  const log = getLogger();
  app.on('second-instance', (_event, argv: string[]) => {
    const urls = argv.filter((arg) => arg.startsWith('codepilot://'));
    if (urls.length) {
      log.info('[main] deep link received via second-instance', { urls });
      emitDeepLinks(urls);
    }
    const win = getLastFocusedWindow();
    if (win) {
      win.show();
      win.focus();
    }
  });
  return true;
}

/**
 * 注册 app 级事件处理器: open-url / before-quit / will-quit / SIGINT / SIGTERM。
 *
 * 须在 app.whenReady() 之前调用 (open-url 在 macOS 可在 ready 前触发)。
 */
export function registerAppEventHandlers(): void {
  const log = getLogger();

  app.on('open-url', (event, url: string) => {
    event.preventDefault();
    log.info('[main] deep link received via open-url', { url });
    emitDeepLinks([url]);
  });

  app.on('before-quit', () => setAppQuitting());
  app.on('will-quit', () => setAppQuitting());

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      setAppQuitting();
      void app.exit(0);
    });
  }
}
