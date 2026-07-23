// @codepilot/desktop - electron-log 配置 (P6-7)
//
// 任务: P6-7 electron-log 真实集成
// 设计:
//   - 文件输出: ~/.codepilot/logs/main-YYYY-MM-DD.log (按日期组织)
//   - 控制台输出: 仅开发模式 (enableConsole 选项, 由 main.ts 传入 !app.isPackaged)
//   - 日志级别: error/warn/info/debug/verbose (默认 info)
//   - 轮转策略:
//       1. 按日期: resolvePathFn 嵌入日期, 每天产生新文件
//       2. 按大小: 单文件超过 maxSize (默认 1MB) 时, electron-log 自动将
//          旧文件改名为 *.old.log, 新日志写入新文件 (archiveLogFn 默认行为)
//
// 用法:
//   import { configureLogging } from "./logging"
//   const log = configureLogging({ enableConsole: !app.isPackaged })
//   log.info("[main] app starting", { version })
//
// 注意: 此模块不直接 import electron, app.isPackaged 由调用方传入,
//       以保证可在 bun:test 环境中无 electron 加载 (test 只 import logging.ts).

import log from 'electron-log';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 日志级别 (与 electron-log LogLevel 子集对齐, 排除 silly) */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'verbose';

export interface LoggingOptions {
  /** 全局日志级别, 默认 'info' */
  level?: LogLevel;
  /** 日志目录, 默认 ~/.codepilot/logs */
  logDir?: string;
  /** 日志文件名 (不含路径), 默认 'main.log' */
  fileName?: string;
  /** 是否启用控制台输出, 默认 true (main.ts 传 !app.isPackaged) */
  enableConsole?: boolean;
  /** 单文件最大字节数, 超过后轮转到 *.old.log, 默认 1MB (设 0 禁用大小轮转) */
  maxSize?: number;
}

const DEFAULT_LOG_DIR = join(homedir(), '.codepilot', 'logs');
const DEFAULT_FILE_NAME = 'main.log';
const DEFAULT_MAX_SIZE = 1024 * 1024; // 1MB

let configured = false;

/**
 * 配置 electron-log: 文件输出 + 控制台输出 + 按日期组织 + 大小轮转.
 *
 * 幂等: 重复调用直接返回已配置的 log 实例 (避免测试或多次初始化重置配置).
 *
 * 文件路径: <logDir>/<fileName 去掉 .log>-YYYY-MM-DD.log
 *   例: ~/.codepilot/logs/main-2026-07-09.log
 *
 * @returns electron-log 实例 (可调用 .info/.warn/.error/.debug/.verbose)
 */
export function configureLogging(options: LoggingOptions = {}): typeof log {
  if (configured) return log;
  configured = true;

  const {
    level = 'info',
    logDir = DEFAULT_LOG_DIR,
    fileName = DEFAULT_FILE_NAME,
    enableConsole = true,
    maxSize = DEFAULT_MAX_SIZE,
  } = options;

  // 文件 transport: 级别 + 文件名 + 大小轮转 + 按日期路径
  log.transports.file.level = level;
  log.transports.file.fileName = fileName;
  log.transports.file.maxSize = maxSize;
  const baseName = fileName.replace(/\.log$/i, '');
  log.transports.file.resolvePathFn = (variables) => {
    const date = new Date().toISOString().slice(0, 10);
    return join(logDir, `${baseName}-${date}.log`);
  };

  // 控制台 transport: 仅在 enableConsole 时启用
  log.transports.console.level = enableConsole ? level : false;

  return log;
}

/** 获取已配置的 electron-log 实例 (configureLogging 之前调用返回未配置实例) */
export function getLogger(): typeof log {
  return log;
}

/** 重置配置状态 (仅测试使用) */
export function _resetForTesting(): void {
  configured = false;
}

/**
 * 已安装 EPIPE 守卫的流集合 (幂等性追踪).
 * 每个流只安装一次 error 监听器, 重复调用 installStdioEpipeGuard 不会叠加监听器.
 */
const installedStreams = new Set<NodeJS.WritableStream>();

/**
 * Install EPIPE error guards on process.stdout and process.stderr.
 *
 * 当父进程 (如 electron-vite dev / 终端) 关闭 stdout/stderr 管道读端时,
 * 后续写入会触发 EPIPE 错误. 若没有 error 监听器, 该错误会经 uncaughtException
 * 使主进程崩溃. 本守卫吞掉 EPIPE 错误 (GUI 进程在终端关闭后仍应继续运行),
 * 其他错误则重新抛出以走正常错误处理路径.
 *
 * 幂等: 可安全多次调用, 每个流只安装一个监听器.
 *
 * 用法: 在 main.ts 的 main() 最开头, 紧跟 configureLogging() 之后调用一次.
 *
 * @param streams 可选, 默认为 [process.stdout, process.stderr] (过滤 null/undefined).
 *                测试可传入 mock 流以隔离验证.
 */
export function installStdioEpipeGuard(
  streams: NodeJS.WritableStream[] = (
    [process.stdout, process.stderr] as (NodeJS.WritableStream | null | undefined)[]
  ).filter((s): s is NodeJS.WritableStream => s != null),
): void {
  for (const stream of streams) {
    if (installedStreams.has(stream)) continue;
    stream.on('error', (err: Error & { code?: string }) => {
      if (err.code === 'EPIPE' || err.message?.includes('EPIPE')) {
        // 吞掉 EPIPE — 父管道已关闭, 对 GUI 进程非致命
        return;
      }
      // 非 EPIPE: 重新抛出以触发正常错误处理 (uncaughtException)
      throw err;
    });
    installedStreams.add(stream);
  }
}

export { log };
