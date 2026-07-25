// jsonl-logger.ts — Local JSONL log file (P1-A-3)
//
// 本地结构化日志: 将审计事件以 JSON Lines 格式追加到
// ~/.codepilot/logs/codepilot-{date}.jsonl, 供事后排障与 `codepilot info --session` 互补。
//
// 设计要点:
// - 路径解析与 runtime.ts resolveDbUrl 一致: CODEPILOT_HOME ?? homedir() → .codepilot/logs
// - 单文件 > 10MB 时滚动到同日序号文件 (codepilot-{date}.{n}.jsonl)
// - 保留最近 7 天, 超期文件惰性清理 (每进程一次)
// - appendFileSync 同步追加 (简单可靠, 审计写入量低); 失败静默 (best-effort, 不阻断业务)
//
// : node:fs appendFileSync + 大小/时间轮转

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10MB
const RETENTION_DAYS = 7;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** 每进程只执行一次旧日志清理 (避免每次写入都遍历目录)。 */
let cleanupDone = false;

/** 解析日志目录: ~/.codepilot/logs (CODEPILOT_HOME 优先)。 */
function resolveLogsDir(): string {
  const home = process.env.CODEPILOT_HOME ?? homedir();
  return join(home, '.codepilot', 'logs');
}

/** 当日日期戳 (UTC YYYY-MM-DD)。 */
function dateStamp(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/**
 * 计算当前应写入的日志文件路径。
 *
 * 当日基础文件超过 10MB 时, 滚动到 `codepilot-{date}.{n}.jsonl` (n 从 1 递增,
 * 直至找到未超阈值的文件), 实现 "单文件 > 10MB → 新建文件" 语义。
 */
function currentLogFile(): string {
  const dir = resolveLogsDir();
  const stamp = dateStamp();
  const base = join(dir, `codepilot-${stamp}.jsonl`);
  if (existsSync(base) && statSync(base).size >= MAX_FILE_BYTES) {
    let seq = 1;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const rolled = join(dir, `codepilot-${stamp}.${seq}.jsonl`);
      if (!existsSync(rolled) || statSync(rolled).size < MAX_FILE_BYTES) return rolled;
      seq++;
    }
  }
  return base;
}

/** 惰性清理超过保留期的日志文件 (每进程一次)。 */
function cleanupOldLogs(): void {
  if (cleanupDone) return;
  cleanupDone = true;
  try {
    const dir = resolveLogsDir();
    if (!existsSync(dir)) return;
    const cutoff = Date.now() - RETENTION_MS;
    for (const f of readdirSync(dir)) {
      if (!f.startsWith('codepilot-') || !f.endsWith('.jsonl')) continue;
      const p = join(dir, f);
      try {
        if (statSync(p).mtimeMs < cutoff) unlinkSync(p);
      } catch {
        // 单文件清理失败不影响其他文件
      }
    }
  } catch {
    // 清理失败不影响主流程
  }
}

/**
 * 追加一条 JSON Lines 日志。
 *
 * 调用方负责构造结构化事件对象 (含 type/level/sessionId/traceId/tsMs 等字段)。
 * 写入失败静默吞掉 (best-effort), 永不抛错阻断业务。
 *
 * @param event 结构化事件 (会被 JSON.stringify)
 */
export function appendJsonlLog(event: Record<string, unknown>): void {
  try {
    const dir = resolveLogsDir();
    mkdirSync(dir, { recursive: true });
    cleanupOldLogs();
    const line = JSON.stringify(event) + '\n';
    appendFileSync(currentLogFile(), line, 'utf8');
  } catch {
    // best-effort: 日志写入失败不得阻断业务
  }
}