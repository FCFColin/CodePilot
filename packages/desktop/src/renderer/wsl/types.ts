// types.ts — WSL 类型定义 (P8-2)
//
// 定义 WSL 子系统的共享类型:
//   - WslDistroState: 发行版运行状态
//   - WslDistro: 发行版信息 (与 desktop servers.ts WslDistro 对齐)
//   - WslDetectionResult: WSL 检测结果 (与 desktop runtime.ts 对齐)
//   - WslOperationResult: 启动/停止操作结果
//   - PlatformWslAPI: 平台无关的 WSL API 抽象 (注入 PlatformAPI.wsl)

// ─── 发行版状态 ────────────────────────────────────────────────────────

/** WSL 发行版运行状态 (与 desktop servers.ts WslDistroState 对齐)。 */
export type WslDistroState = 'Running' | 'Stopped' | 'Installing' | 'Converting' | 'Unknown';

// ─── 发行版信息 ────────────────────────────────────────────────────────

/** WSL 发行版信息 (与 desktop servers.ts WslDistro 对齐)。 */
export interface WslDistro {
  /** 发行版名称 (如 "Ubuntu")。 */
  readonly name: string;
  /** 运行状态。 */
  readonly state: WslDistroState;
  /** WSL 版本 (1 或 2)。 */
  readonly version: number;
  /** 是否为默认发行版。 */
  readonly defaultDistro: boolean;
}

// ─── 检测结果 ──────────────────────────────────────────────────────────

/** WSL 检测结果 (与 desktop runtime.ts WslDetectionResult 对齐)。 */
export interface WslDetectionResult {
  /** WSL 是否已安装。 */
  readonly installed: boolean;
  /** 当前平台是否为 Windows。 */
  readonly isWindows: boolean;
  /** wsl.exe 绝对路径。 */
  readonly exePath: string | null;
  /** 检测错误信息。 */
  readonly error?: string;
}

// ─── 操作结果 ──────────────────────────────────────────────────────────

/** WSL 启动/停止操作结果。 */
export interface WslOperationResult {
  readonly ok: boolean;
  readonly error?: string;
}

// ─── 平台 API 抽象 ────────────────────────────────────────────────────

/**
 * PlatformWslAPI — 平台无关的 WSL API 抽象 (P8-2)。
 *
 * 仅 desktop (Windows) 平台提供, 通过 platformAPI.wsl 注入。
 * web/TUI 平台不提供 (wsl 为 undefined, useWsl 返回降级状态)。
 *
 * 与 desktop preload.ts ElectronAPI.wsl 结构对齐。
 */
export interface PlatformWslAPI {
  /** 检测 WSL 是否安装。 */
  readonly detect: () => Promise<WslDetectionResult>;
  /** 列出所有 WSL 发行版。 */
  readonly list: () => Promise<WslDistro[]>;
  /** 启动指定发行版。 */
  readonly start: (name: string) => Promise<WslOperationResult>;
  /** 停止指定发行版。 */
  readonly stop: (name: string) => Promise<WslOperationResult>;
}
