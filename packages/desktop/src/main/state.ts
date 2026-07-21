// @codepilot/desktop - 主进程共享常量与状态 (Phase 6.1 拆分自 main.ts)
//
// 职责: 集中存放被多个模块 (lifecycle/ipc/main) 共享的启动常量与可变状态,
//       避免模块间循环依赖。IPC handler 局部状态仍保留在 ipc.ts 内。
//
// 来源: 原 main.ts L64-115 (常量 + emitDeepLinks)。

import { isAbsolute, resolve } from 'node:path';
import { getLastFocusedWindow } from '../window';

// ─── 常量 (来自 OpenCode constants.ts, 与 ADR-026 Decision 一致) ──────────

// 后台调试模式: --debug-bg
//   窗口隐藏启动, 采集截图/DOM/console 日志/renderer 日志后退出
//   可配合 --debug-output <dir> 指定输出目录
//   可配合 --debug-wait <ms> 指定采集前等待时间 (默认 5000ms)
export const DEBUG_BG = process.argv.includes('--debug-bg');
export const DEBUG_OUTPUT = (() => {
  const idx = process.argv.indexOf('--debug-output');
  const raw = idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1]! : process.cwd();
  // 必须解析为绝对路径 — main() 中会 process.chdir(homedir()), 相对路径会失效
  return isAbsolute(raw) ? raw : resolve(process.cwd(), raw);
})();
export const DEBUG_WAIT = (() => {
  const idx = process.argv.indexOf('--debug-wait');
  const raw = idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : '5000';
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 5000;
})();

export const CHANNEL = (() => {
  const raw = process.env.CODEPILOT_CHANNEL;
  if (raw === 'dev' || raw === 'beta' || raw === 'prod') return raw;
  return 'dev';
})();

export const APP_NAMES: Record<string, string> = {
  dev: 'CodePilot Dev',
  beta: 'CodePilot Beta',
  prod: 'CodePilot',
};
export const APP_IDS: Record<string, string> = {
  dev: 'ai.codepilot.desktop.dev',
  beta: 'ai.codepilot.desktop.beta',
  prod: 'ai.codepilot.desktop',
};
export const TEST_ONBOARDING = process.env.CODEPILOT_TEST_ONBOARDING === '1';

// ─── Deep Link 待消费队列 (跨模块共享: lifecycle 推入, ipc 消费) ──────────
// emitDeepLinks 由 app 事件 (second-instance / open-url) 调用;
// consume-initial-deep-links IPC handler 读取后清空。
// 导出数组引用 — push/splice 通过引用生效, 无需 setter。
export const pendingDeepLinks: string[] = [];

/** 将 deep link URL 推入待消费队列, 并立即转发给当前焦点窗口 (若存在)。 */
export function emitDeepLinks(urls: string[]): void {
  if (urls.length === 0) return;
  pendingDeepLinks.push(...urls);
  const win = getLastFocusedWindow();
  if (win) win.webContents.send('deep-link', urls);
}
