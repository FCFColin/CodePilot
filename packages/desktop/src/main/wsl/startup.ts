// startup.ts — WSL 启动流程 (P8-2)
//
// 职责:
//   - ensureWslReady(): 首次启动检测 + 自动恢复 (主进程启动时调用)
//   - autoStartDefaultDistro(): 自动启动默认发行版 (若配置允许)
//   - getWslStartupStatus(): 查询启动流程状态
//
// 设计:
//   - 主进程启动时 (main.ts) 调用 ensureWslReady()
//   - 检测 WSL 是否安装 → 列出发行版 → 可选自动启动默认发行版
//   - 启动失败不阻塞主进程 (与 sidecar-client 相同的优雅降级策略)
//   - 状态通过模块级变量跟踪, 供诊断用
//
// 参考: main.ts sidecar 启动流程 (T5.3: 优雅降级, 不阻塞主进程)

import { detectWsl, type WslDetectionResult } from './runtime';
import { listWslDistros, startWslDistro, type WslDistro } from './servers';

// ─── 类型 ──────────────────────────────────────────────────────────────

/** WSL 启动流程状态。 */
export type WslStartupState = 'pending' | 'detecting' | 'ready' | 'not-installed' | 'failed';

/** WSL 启动结果。 */
export interface WslStartupResult {
  /** 启动流程最终状态。 */
  readonly state: WslStartupState;
  /** WSL 检测结果 (installed/exePath 等)。 */
  readonly detection: WslDetectionResult | null;
  /** 发现的发行版列表 (detecting 完成后填充)。 */
  readonly distros: readonly WslDistro[];
  /** 自动启动的发行版名称 (若执行了自动启动)。 */
  readonly autoStartedDistro: string | null;
  /** 错误信息 (state=failed 时)。 */
  readonly error?: string;
}

// ─── 模块状态 ──────────────────────────────────────────────────────────

let startupState: WslStartupState = 'pending';
let startupResult: WslStartupResult = {
  state: 'pending',
  detection: null,
  distros: [],
  autoStartedDistro: null,
};

// ─── 公共 API ──────────────────────────────────────────────────────────

/**
 * WSL 启动流程: 检测 WSL + 列出发行版 + 可选自动启动默认发行版。
 *
 * 此函数不抛错, 始终返回 WslStartupResult。
 * 启动失败时 state="failed" 或 "not-installed", 但不阻塞主进程。
 *
 * @param options 启动选项
 */
export async function ensureWslReady(options?: {
  /** 是否自动启动默认发行版 (默认 false)。 */
  readonly autoStartDefault?: boolean;
}): Promise<WslStartupResult> {
  if (startupState === 'ready' || startupState === 'not-installed') {
    // 已检测过, 返回缓存结果 (避免重复检测)
    return startupResult;
  }

  startupState = 'detecting';
  startupResult = { ...startupResult, state: 'detecting' };

  // 1. 检测 WSL 是否安装
  const detection = await detectWsl();
  if (!detection.installed) {
    startupState = detection.isWindows ? 'not-installed' : 'not-installed';
    startupResult = {
      state: 'not-installed',
      detection,
      distros: [],
      autoStartedDistro: null,
      error: detection.error,
    };
    return startupResult;
  }

  // 2. 列出发行版
  let distros: WslDistro[] = [];
  try {
    distros = await listWslDistros();
  } catch (err) {
    startupState = 'failed';
    startupResult = {
      state: 'failed',
      detection,
      distros: [],
      autoStartedDistro: null,
      error: `Failed to list distros: ${err instanceof Error ? err.message : String(err)}`,
    };
    return startupResult;
  }

  // 3. 可选: 自动启动默认发行版
  let autoStartedDistro: string | null = null;
  if (options?.autoStartDefault && distros.length > 0) {
    const defaultDistro = distros.find((d) => d.defaultDistro) ?? distros[0]!;
    if (defaultDistro && defaultDistro.state !== 'Running') {
      try {
        await startWslDistro(defaultDistro.name);
        autoStartedDistro = defaultDistro.name;
      } catch (err) {
        // 自动启动失败不阻断, 仅记录错误
        startupState = 'ready';
        startupResult = {
          state: 'ready',
          detection,
          distros,
          autoStartedDistro: null,
          error: `Auto-start failed: ${err instanceof Error ? err.message : String(err)}`,
        };
        return startupResult;
      }
    } else if (defaultDistro) {
      autoStartedDistro = defaultDistro.name;
    }
  }

  startupState = 'ready';
  startupResult = {
    state: 'ready',
    detection,
    distros,
    autoStartedDistro,
  };
  return startupResult;
}

/**
 * 查询 WSL 启动状态 (供诊断 / UI 显示)。
 */
export function getWslStartupStatus(): WslStartupResult {
  return startupResult;
}

/**
 * 重置启动状态 (供测试 / 手动重新检测)。
 * 调用后 ensureWslReady() 将重新执行完整检测流程。
 */
export function resetWslStartupState(): void {
  startupState = 'pending';
  startupResult = {
    state: 'pending',
    detection: null,
    distros: [],
    autoStartedDistro: null,
  };
}

/**
 * 自动启动默认发行版 (单独导出, 供 UI 按钮调用)。
 *
 * 若默认发行版已在运行, 直接返回其名称。
 *
 * @returns 启动的发行版名称; 无发行版时返回 null
 */
export async function autoStartDefaultDistro(): Promise<string | null> {
  const distros = await listWslDistros();
  if (distros.length === 0) return null;

  const defaultDistro = distros.find((d) => d.defaultDistro) ?? distros[0]!;
  if (defaultDistro.state === 'Running') {
    return defaultDistro.name;
  }

  await startWslDistro(defaultDistro.name);
  return defaultDistro.name;
}
