// utils/logger.ts — TUI 文件日志 (R6: 替代 console.* 避免破坏 alternate-screen)
//
// 设计:
// - 所有运行时日志写入 ~/.codepilot/tui.log 而非 stdout/stderr
// - console.* 在 TUI 运行期间会被 OpenTUI 的 alternate-screen 捕获, 破坏渲染
// - 本模块提供 appendLog() 函数, 线程安全 (appendFileSync 原子写入)
// - 测试文件中的 console.* 不替换 (测试环境无 alternate-screen)

import { appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

const LOG_PATH = join(homedir(), '.codepilot', 'tui.log');

/**
 * 追加一条日志到 ~/.codepilot/tui.log
 * 线程安全 (appendFileSync 原子写入), 失败静默 (不阻断 TUI)
 */
export function appendLog(level: string, msg: string, meta?: unknown): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}\n`;
  try {
    // 确保 ~/.codepilot 目录存在
    mkdirSync(dirname(LOG_PATH), { recursive: true });
    appendFileSync(LOG_PATH, line, 'utf-8');
  } catch {
    // 日志写入失败不阻断 TUI 运行
  }
}

/**
 * R6: TUI 运行期间永久禁用 console.* 的工具函数
 * 在 render.ts 中调用, 使 console.log/info/warn/debug 在 TUI 生命周期内始终为 noop
 * 退出时恢复原始函数
 */
export function suppressConsole(): () => void {
  const noop = () => {};
  const origLog = console.log;
  const origInfo = console.info;
  const origWarn = console.warn;
  const origDebug = console.debug;
  const origError = console.error;
  console.log = noop;
  console.info = noop;
  console.warn = noop;
  console.debug = noop;
  // console.error 保留 (Node.js 未捕获异常会用, 且测试依赖)
  return () => {
    console.log = origLog;
    console.info = origInfo;
    console.warn = origWarn;
    console.debug = origDebug;
    console.error = origError;
  };
}
