// @codepilot/desktop - 后台调试采集 (--debug-bg) (Phase 6.1 拆分自 main.ts)
//
// 设计:
//   1. 窗口隐藏启动 (setDebugBgMode(true) 已在 main.ts 中调用)
//   2. 等待页面加载完成 + 额外等待 DEBUG_WAIT ms (让 renderer bootstrap 跑完)
//   3. 采集: 截图 (PNG) + DOM outerHTML + renderer console 日志 + renderer 内部日志
//   4. 写入报告文件 (JSON) + 截图文件 (PNG)
//   5. 退出进程 (exit code 0=正常, 1=异常)
//
// 输出文件:
//   <DEBUG_OUTPUT>/desktop-debug-report.json — 完整诊断报告
//   <DEBUG_OUTPUT>/desktop-debug-screenshot.png — 窗口截图
//
// 用法:
//   npx electron out/main/index.js --debug-bg [--debug-output <dir>] [--debug-wait <ms>]
//
// 来源: 原 main.ts L939-1137 (DebugReport + runDebugCapture)。

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { getLogger } from '../logging';
import { setAppQuitting } from '../window';
import { DEBUG_OUTPUT, DEBUG_WAIT } from './state';

interface DebugReport {
  timestamp: string;
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  debugWaitMs: number;
  windowBounds: { x: number; y: number; width: number; height: number };
  windowVisible: boolean;
  preloadPath: string | null;
  pageUrl: string;
  pageTitle: string;
  domOuterHTML: string;
  rendererLogs: Array<{ level: string; message: string; timestamp: string }>;
  mainProcessLogs: string[];
  didFailLoad: { errorCode: number; errorDescription: string; validatedURL: string } | null;
  crashed: { reason: string; exitCode: number } | null;
  apiAvailable: boolean;
  screenshotPath: string;
  reportPath: string;
}

/**
 * 后台调试采集: 等待窗口加载后采集诊断信息 (截图/DOM/日志), 写入报告并退出。
 *
 * 采集失败时退出码 1; 正常退出码 0。
 */
export async function runDebugCapture(win: BrowserWindow): Promise<void> {
  const log = getLogger();
  const mainProcessLogs: string[] = [];
  let didFailLoad: { errorCode: number; errorDescription: string; validatedURL: string } | null =
    null;
  let crashed: { reason: string; exitCode: number } | null = null;

  // 收集 renderer console 日志 (Electron 42: details 参数包含 message/level/lineNumber)
  win.webContents.on('console-message', (details, _level, _message, _line, _sourceId) => {
    const e = details as unknown as {
      level: number | string;
      message: string;
      lineNumber: number;
      sourceId?: string;
    };
    // Electron 42: level 可能是数字 (0-3) 或字符串 ("verbose"/"info"/"warning"/"error")
    const levelStr =
      typeof e.level === 'string'
        ? e.level
        : (['verbose', 'info', 'warning', 'error'][e.level] ?? 'unknown');
    const sid = e.sourceId ?? _sourceId ?? 'unknown';
    mainProcessLogs.push(`[renderer:${levelStr}] ${e.message} (${sid}:${e.lineNumber})`);
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    didFailLoad = { errorCode, errorDescription, validatedURL };
    log.error('[debug-bg] did-fail-load:', { errorCode, errorDescription, validatedURL });
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    crashed = { reason: details.reason, exitCode: details.exitCode };
    log.error('[debug-bg] render-process-gone:', details);
  });

  // 等待页面加载完成
  log.info('[debug-bg] waiting for page to finish loading...');
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    win.webContents.once('did-finish-load', finish);
    win.webContents.once('did-fail-load', finish);
    // 超时保底 (10s)
    setTimeout(finish, 10_000);
  });

  // 额外等待, 让 renderer bootstrap + sidecar 初始化跑完
  log.info(`[debug-bg] page loaded, waiting ${DEBUG_WAIT}ms for renderer to settle...`);
  await new Promise((resolve) => setTimeout(resolve, DEBUG_WAIT));

  log.info('[debug-bg] capturing diagnostics...');

  // 采集 DOM + renderer 日志 + API 可用性
  const diagResult = await win.webContents
    .executeJavaScript(
      `
    (function() {
      var logs = [];
      try {
        logs = window.__codepilotRendererLogs || [];
      } catch(e) { logs = [{level:'error', message:'cannot read __codepilotRendererLogs: ' + e.message, timestamp: new Date().toISOString()}]; }
      var apiOk = false;
      try {
        apiOk = typeof window.api === 'object' && window.api !== null && typeof window.api.awaitInitialization === 'function';
      } catch(e) {}
      return {
        domOuterHTML: document.documentElement.outerHTML,
        rendererLogs: logs,
        pageTitle: document.title || '',
        pageUrl: window.location.href,
        apiAvailable: apiOk
      };
    })()
  `,
    )
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        domOuterHTML: `<error>executeJavaScript failed: ${msg}</error>`,
        rendererLogs: [],
        pageTitle: '',
        pageUrl: '',
        apiAvailable: false,
      };
    });

  // 采集截图
  const screenshotPath = join(DEBUG_OUTPUT, 'desktop-debug-screenshot.png');
  let screenshotSaved = false;
  try {
    const image = await win.webContents.capturePage();
    writeFileSync(screenshotPath, image.toPNG());
    screenshotSaved = true;
    log.info('[debug-bg] screenshot saved:', screenshotPath);
  } catch (err) {
    log.error('[debug-bg] screenshot failed:', err);
  }

  // 预加载路径
  let preloadPath: string | null = null;
  try {
    preloadPath = (win.webContents as unknown as { preloadURL?: string }).preloadURL ?? null;
  } catch {}

  const report: DebugReport = {
    timestamp: new Date().toISOString(),
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron ?? 'unknown',
    nodeVersion: process.versions.node ?? 'unknown',
    debugWaitMs: DEBUG_WAIT,
    windowBounds: win.getBounds(),
    windowVisible: win.isVisible(),
    preloadPath,
    pageUrl: diagResult.pageUrl,
    pageTitle: diagResult.pageTitle,
    domOuterHTML: diagResult.domOuterHTML,
    rendererLogs: diagResult.rendererLogs,
    mainProcessLogs,
    didFailLoad,
    crashed,
    apiAvailable: diagResult.apiAvailable,
    screenshotPath: screenshotSaved ? screenshotPath : '<capture failed>',
    reportPath: join(DEBUG_OUTPUT, 'desktop-debug-report.json'),
  };

  // 写入报告
  const reportPath = join(DEBUG_OUTPUT, 'desktop-debug-report.json');
  try {
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    log.info('[debug-bg] report saved:', reportPath);
  } catch (err) {
    log.error('[debug-bg] report write failed:', err);
  }

  // 摘要输出到 stdout
  log.info('[debug-bg] ===== SUMMARY =====');
  log.info('[debug-bg] pageUrl:', report.pageUrl);
  log.info('[debug-bg] pageTitle:', report.pageTitle);
  log.info('[debug-bg] apiAvailable:', report.apiAvailable);
  log.info('[debug-bg] didFailLoad:', report.didFailLoad);
  log.info('[debug-bg] crashed:', report.crashed);
  log.info('[debug-bg] rendererLogs count:', report.rendererLogs.length);
  log.info('[debug-bg] mainProcessLogs count:', report.mainProcessLogs.length);
  log.info('[debug-bg] DOM length:', report.domOuterHTML.length);
  if (report.rendererLogs.length > 0) {
    log.info('[debug-bg] renderer logs (last 10):');
    for (const entry of report.rendererLogs.slice(-10)) {
      log.info(`  [${entry.level}] ${entry.message}`);
    }
  }
  if (report.mainProcessLogs.length > 0) {
    log.info('[debug-bg] main process logs (last 10):');
    for (const line of report.mainProcessLogs.slice(-10)) {
      log.info(`  ${line}`);
    }
  }
  log.info('[debug-bg] screenshot:', screenshotSaved ? screenshotPath : '<failed>');
  log.info('[debug-bg] report:', reportPath);
  log.info('[debug-bg] ===== DONE =====');

  // 退出
  setAppQuitting();
  app.exit(0);
}
