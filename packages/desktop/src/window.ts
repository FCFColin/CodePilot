// @codepilot/desktop - 窗口管理 + OpenTUI dylib 加载 (ADR-026 + ADR-023)
//
// 参考: OpenCode packages/desktop/src/main/windows.ts (Electron 42.3.3)
// 设计:
//   - BrowserWindow 创建 (preload + sandbox + contextIsolation)
//   - 自定义协议 codepilot://renderer 注册 (T2.6 §1.4)
//   - 窗口状态持久化 (electron-window-state)
//   - OpenTUI 8 平台 dylib 加载路径解析 (ADR-023 FFI+Zig 全量)
//
// 注意: 实际打包需 CI 环境 (electron + electron-window-state 安装), 本文件仅为代码骨架。

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, nativeImage, protocol, net } from 'electron';
import windowState from 'electron-window-state';
import { getLogger } from './logging';
import {
  createWindowRegistry,
  type WindowRegistry,
  type WindowRegistryPersistence,
} from './window-registry';

if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

if (process.env.CODEPILOT_DISABLE_GPU) {
  app.disableHardwareAcceleration();
}

// ─── 路径常量 ─────────────────────────────────────────────────────────
const root = dirname(fileURLToPath(import.meta.url));
const rendererRoot = join(root, '../renderer');
const rendererProtocol = 'codepilot';
const rendererHost = 'renderer';

// ─── 协议注册 (T2.6 §1.4: 自定义协议 oc://renderer → codepilot://renderer) ──
// 特权说明:
//   - secure / standard / supportFetchAPI: 基础能力, 允许 fetch API 与 secure context
//   - corsEnabled: 允许跨域资源加载 (修复 node:* 模块被 CORS 拦截的问题)
//   - bypassCSP: 绕过 CSP 限制 (renderer 加载本地资源不受 CSP 干扰)
//   - stream: 允许流式响应 (SSE / 大文件分块传输)
protocol.registerSchemesAsPrivileged([
  {
    scheme: rendererProtocol,
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      corsEnabled: true,
      bypassCSP: true,
      stream: true,
    },
  },
]);

// ─── 状态 ─────────────────────────────────────────────────────────────
let backgroundColor: string | undefined;

export function performRelaunch() {
  setAppQuitting();
  if (!app.isPackaged) {
    app.relaunch({
      execPath: process.execPath,
      args: process.argv.slice(1),
    });
  } else {
    app.relaunch();
  }
  app.exit(0);
}

let relaunchHandler = () => {
  performRelaunch();
};
const windowIDs = new WeakMap<BrowserWindow, string>();

// 可替换的持久化后端 (T3.7: 默认内存 stub, main.ts 启动时替换为 electron-store)
let registryPersistence: WindowRegistryPersistence = {
  read: () => [],
  write: () => {},
  cleanup: () => {},
};

/** 替换窗口注册表的持久化后端 (在 app.whenReady 后由 main.ts 调用) */
export function setWindowRegistryPersistence(p: WindowRegistryPersistence) {
  registryPersistence = p;
}

const registry: WindowRegistry<BrowserWindow> = createWindowRegistry<BrowserWindow>({
  read: () => registryPersistence.read(),
  write: (ids) => registryPersistence.write(ids),
  cleanup: (id) => registryPersistence.cleanup(id),
});

// ─── 公开 API ─────────────────────────────────────────────────────────
export function setRelaunchHandler(handler: () => void) {
  relaunchHandler = handler;
}

export function setAppQuitting(quitting = true) {
  registry.setQuitting(quitting);
}

export function setBackgroundColor(color: string) {
  backgroundColor = color;
  BrowserWindow.getAllWindows().forEach((win) => win.setBackgroundColor(color));
}

// ─── Titlebar Overlay (Windows) ─────────────────────────────────────
// 参考: opencode packages/desktop/src/main/windows.ts (setTitlebar / updateTitlebar)
// titleBarOverlay 让 frameless 窗口在 Windows 上保留原生最小化/最大化/关闭按钮,
// 颜色与符号色随应用主题切换; updateTitlebar 在 zoom 变化等场景下重新应用当前主题。
const titlebarThemes = new WeakMap<BrowserWindow, { mode?: 'dark' | 'light' }>();

export function setTitlebar(win: BrowserWindow, theme: { mode?: 'dark' | 'light' }) {
  titlebarThemes.set(win, theme);
  if (process.platform === 'win32') {
    win.setTitleBarOverlay({
      symbolColor: theme.mode === 'dark' ? 'white' : 'black',
    });
  }
}

export function updateTitlebar(win: BrowserWindow) {
  const theme = titlebarThemes.get(win);
  if (theme) setTitlebar(win, theme);
}

export function getBackgroundColor(): string | undefined {
  return backgroundColor;
}

export function getLastFocusedWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused) return focused;
  const win = registry.lastFocused();
  if (!win || win.isDestroyed()) return null;
  return win;
}

export function restoreMainWindows(): BrowserWindow[] {
  const ids = registry.persisted();
  return (ids.length ? ids : [randomUUID()]).map((id) => createMainWindow(id));
}

export function setDockIcon() {
  if (process.platform !== 'darwin') return;
  const icon = nativeImage.createFromPath(join(iconsDir(), 'dock.png'));
  if (!icon.isEmpty()) app.dock?.setIcon(icon);
}

/** 后台调试模式: 窗口隐藏, 不抢焦点, 不触发 ready-to-show show() */
let debugBgMode = false;

export function setDebugBgMode(enabled: boolean): void {
  debugBgMode = enabled;
}

export function isDebugBgMode(): boolean {
  return debugBgMode;
}

export function createMainWindow(id: string = randomUUID()): BrowserWindow {
  const log = getLogger();
  log.info('[window] creating main window', { id });

  const state = windowState({
    file: `window-state-${id.replace(/[^a-zA-Z0-9._-]/g, '-')}.json`,
    defaultWidth: 1280,
    defaultHeight: 800,
  });

  log.info('[window] window state loaded', {
    id,
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
  });

  const preloadPath = resolvePreloadPath();
  log.info('[window] preload path resolved', { id, preloadPath });

  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    show: false,
    autoHideMenuBar: true,
    title: 'CodePilot',
    icon: iconPath(),
    backgroundColor: backgroundColor ?? '#0d1117',
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hidden' as const,
          trafficLightPosition: { x: 12, y: 14 },
        }
      : {}),
    ...(process.platform === 'win32'
      ? {
          frame: false,
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: 'white',
            height: 40,
          },
        }
      : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  log.info('[window] BrowserWindow created', { id, webContentsId: win.webContents.id });

  state.manage(win);
  registerWindow(win, id);

  win.on('unresponsive', () => {
    log.error('[window] window unresponsive', { id });
    console.error('[window] window unresponsive', { id });
  });

  win.on('responsive', () => {
    log.info('[window] window responsive again', { id });
    console.log('[window] window responsive again', { id });
  });

  win.on('show', () => {
    log.info('[window] window shown', { id });
    console.log('[window] window shown', { id });
  });

  win.webContents.on('preload-error', (event, preloadPath, error) => {
    log.error('[window] preload-error', { id, preloadPath, error: error.message, stack: error.stack });
    console.error('[window] preload-error', { id, preloadPath, error });
  });

  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    const levelMap: Record<number, 'error' | 'warn' | 'info'> = {
      3: 'error',
      2: 'warn',
      1: 'info',
      0: 'info',
    };
    const logLevel = levelMap[level] ?? 'info';
    if (logLevel === 'error') {
      log.error('[window] renderer console:', { id, level: logLevel, message, line, sourceId });
      console.error('[window] renderer console.error:', message, `(${sourceId}:${line})`);
    } else if (logLevel === 'warn') {
      log.warn('[window] renderer console:', { id, level: logLevel, message, line, sourceId });
    }
  });

  win.once('ready-to-show', () => {
    log.info('[window] ready-to-show event', { id, debugBgMode });
    console.log('[window] ready-to-show', { id, debugBgMode });
    if (!debugBgMode) {
      log.info('[window] calling win.show()', { id });
      win.show();
      log.info('[window] win.show() called', { id });
    } else {
      log.info('[window] debugBgMode active, not showing window', { id });
    }
  });

  win.webContents.on('did-fail-load', (_event, code, desc, url) => {
    log.error('[window] did-fail-load', { id, code, desc, url });
    console.error('[window] did-fail-load', { code, desc, url });
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    log.error('[window] render-process-gone', { id, ...details });
    console.error('[window] render-process-gone', details);
  });

  log.info('[window] loading window content', { id });
  loadWindow(win, 'index.html');

  return win;
}

export function registerRendererProtocol() {
  if (protocol.isProtocolHandled(rendererProtocol)) return;

  protocol.handle(rendererProtocol, async (request) => {
    const url = new URL(request.url);
    if (url.host !== rendererHost) {
      return new Response('Not found', { status: 404 });
    }

    const file = resolve(rendererRoot, `.${decodeURIComponent(url.pathname)}`);
    const rel = relative(rendererRoot, file);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      return new Response('Not found', { status: 404 });
    }

    try {
      // Task 5.2 (P2-D9.5.2): 本地文件 URL (file:// 协议)，非网络 URL，无需 SSRF 校验。
      // pathToFileURL 将本地渲染器资源路径转为 file:// URL，已通过 rel.startsWith("..") 防穿越。
      return await net.fetch(pathToFileURL(file).toString());
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

// ─── 内部辅助 ─────────────────────────────────────────────────────────

/**
 * 解析 preload 脚本路径。
 *
 * electron-vite 默认输出 CJS 格式 (`.js`), 但早期代码引用了 `.mjs`。
 * 此函数依次尝试 `.js` → `.mjs`，确保无论构建配置如何都能找到 preload。
 */
function resolvePreloadPath(): string {
  const base = join(root, '../preload');
  for (const name of ['index.js', 'index.mjs']) {
    const candidate = join(base, name);
    if (existsSync(candidate)) return candidate;
  }
  // 兜底: 返回 .js 路径 (electron 会在控制台报错, 便于排查)
  return join(base, 'index.js');
}

function registerWindow(win: BrowserWindow, id: string) {
  windowIDs.set(win, id);
  registry.register(id, win);

  win.on('focus', () => registry.focused(id));
  win.on('closed', () => registry.closed(id));
}

function iconsDir() {
  return app.isPackaged
    ? join(process.resourcesPath, 'icons')
    : join(root, '../../resources/icons');
}

function iconPath() {
  const ext = process.platform === 'win32' ? 'ico' : 'png';
  return join(iconsDir(), `icon.${ext}`);
}

function loadWindow(win: BrowserWindow, html: string) {
  const log = getLogger();
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  const winId = windowIDs.get(win);
  const url = devUrl ? new URL(html, devUrl).toString() : `${rendererProtocol}://${rendererHost}/${html}`;
  log.info('[window] loadWindow', { id: winId, html, devUrl: devUrl ?? '(none)', url });
  console.log('[window] loadWindow', { id: winId, html, url });
  void win.loadURL(url);
}

// ─── OpenTUI dylib 加载 (ADR-023 FFI+Zig 全量路径) ──────────────────────
// OpenTUI v0.4.3 通过 npm optionalDependencies 发布 8 平台预编译 dylib:
//   - darwin-arm64 / darwin-x64  → libopentui.dylib
//   - linux-arm64-glibc / linux-arm64-musl / linux-x64-glibc / linux-x64-musl → libopentui.so
//   - win32-arm64 / win32-x64 → opentui.dll
//
// 加载策略:
//   - 开发环境: node_modules/@opentui/native-platform-<platform>/...
//   - 打包后: process.resourcesPath/opentui/native-platform-<platform>/...
//   - FFI 后端: ADR-022 Bun+Node 双栈, Node 26+ 子进程通过 node:ffi 加载 (ADR-023 R3 限制)

export type OpenTuiPlatform =
  | 'darwin-arm64'
  | 'darwin-x64'
  | 'linux-arm64-glibc'
  | 'linux-arm64-musl'
  | 'linux-x64-glibc'
  | 'linux-x64-musl'
  | 'win32-arm64'
  | 'win32-x64';

export type OpenTuiDylibInfo = {
  platform: OpenTuiPlatform;
  path: string;
  exists: boolean;
  fileName: string;
};

/**
 * 解析当前平台的 OpenTUI dylib 路径。
 * - 开发环境: 从 node_modules/@opentui/native-platform-<key> 解析
 * - 打包后: 从 process.resourcesPath/opentui/native-platform-<key> 解析
 */
export function resolveOpentuiDylib(): OpenTuiDylibInfo {
  const platform = detectOpenTuiPlatform();
  const fileName = opentuiDylibFileName(platform);
  const searchPaths = [
    // 打包后优先 (electron-builder extraResources)
    app.isPackaged
      ? join(process.resourcesPath, 'opentui', `native-platform-${platform}`, 'build', 'Release')
      : null,
    // 开发环境: node_modules/@opentui/native-platform-<key>/build/Release
    join(root, '../../node_modules/@opentui', `native-platform-${platform}`, 'build', 'Release'),
    // Workspace 包路径 (monorepo)
    join(
      root,
      '../../../../node_modules/@opentui',
      `native-platform-${platform}`,
      'build',
      'Release',
    ),
    // process.cwd() 相对路径兜底 (e.g. 从项目根目录启动时)
    join(process.cwd(), 'node_modules/@opentui', `native-platform-${platform}`, 'build', 'Release'),
    join(process.cwd(), `node_modules/@opentui/native-platform-${platform}`, 'build', 'Release'),
  ].filter((p): p is string => p !== null);

  for (const dir of searchPaths) {
    const fullPath = join(dir, fileName);
    if (existsSync(fullPath)) {
      return { platform, path: fullPath, exists: true, fileName };
    }
  }

  // 未找到, 返回第一个候选路径 (供错误消息使用)
  const fallbackDir = searchPaths[0] ?? '';
  return {
    platform,
    path: join(fallbackDir, fileName),
    exists: false,
    fileName,
  };
}

/**
 * 检测当前平台对应的 OpenTUI 平台 key (与 npm optionalDependencies 一致)。
 */
export function detectOpenTuiPlatform(): OpenTuiPlatform {
  const platform = process.platform;
  const arch = process.arch;

  if (platform === 'darwin') {
    return arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
  }
  if (platform === 'win32') {
    return arch === 'arm64' ? 'win32-arm64' : 'win32-x64';
  }
  if (platform === 'linux') {
    const libc = detectLinuxLibc();
    return arch === 'arm64'
      ? (`linux-arm64-${libc}` as OpenTuiPlatform)
      : (`linux-x64-${libc}` as OpenTuiPlatform);
  }
  throw new Error(`Unsupported platform: ${platform}-${arch}`);
}

/**
 * 返回平台对应的 dylib 文件名。
 */
export function opentuiDylibFileName(platform: OpenTuiPlatform): string {
  if (platform.startsWith('darwin')) return 'libopentui.dylib';
  if (platform.startsWith('linux')) return 'libopentui.so';
  if (platform.startsWith('win32')) return 'opentui.dll';
  throw new Error(`Unknown platform: ${platform}`);
}

/**
 * 检测 Linux libc 变体 (glibc vs musl)。
 * 简化版: 通过 ldd 输出判断; 失败时默认 glibc (与 OpenCode 默认一致)。
 */
function detectLinuxLibc(): 'glibc' | 'musl' {
  try {
    // Node 22+ 提供 process.report?.header?.glibcVersion / musl
    const report = process.report;
    if (report) {
      const header = (
        report as unknown as { getHeader?: () => { glibcVersion?: string } | undefined }
      ).getHeader?.();
      if (header?.glibcVersion) return 'glibc';
    }
  } catch {}
  // 兜底: Alpine (musl) 检测
  if (existsSync('/etc/alpine-release')) return 'musl';
  return 'glibc';
}

/**
 * @lydell/node-pty 平台二进制路径解析 (ADR-026 平台二进制处理)。
 * 与 OpenTUI 同策略: 优先打包后路径, 否则 node_modules。
 */
export function resolveNodePtyBinary(): string | null {
  const platformKey = `${process.platform}-${process.arch}`;
  const searchPaths = [
    app.isPackaged
      ? join(process.resourcesPath, 'native', `@lydell/node-pty-${platformKey}`)
      : null,
    join(root, '../../node_modules/@lydell', `node-pty-${platformKey}`),
  ].filter((p): p is string => p !== null);

  for (const dir of searchPaths) {
    const candidate = join(dir, 'build', 'Release', 'pty.node');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * @parcel/watcher 平台二进制路径解析。
 * @parcel/watcher 已是 @effect/platform-node-shared 的传递依赖 (bun.lock 已有),
 * 此函数仅提供打包后路径解析, 不重复声明 optionalDependencies。
 */
export function resolveParcelWatcherBinary(): string | null {
  const platformKey = `${process.platform}-${process.arch}`;
  const libcSuffix = process.platform === 'linux' ? `-${detectLinuxLibc()}` : '';
  const packageName = `@parcel/watcher-${platformKey}${libcSuffix}`;
  const searchPaths = [
    app.isPackaged ? join(process.resourcesPath, 'native', packageName) : null,
    join(root, '../../node_modules', packageName),
  ].filter((p): p is string => p !== null);

  for (const dir of searchPaths) {
    const candidate = join(dir, 'build', 'Release', 'watcher.node');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
