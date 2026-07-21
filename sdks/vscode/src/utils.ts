// src/utils.ts
// 工具函数：定位 codepilot 二进制、校验可用性、日志输出。
//
// 解析顺序：
// 1. 配置项 `codepilot.binaryPath`（用户显式指定，优先级最高）
// 2. 系统 PATH 中的 `codepilot`（Windows 自动追加 .exe/.cmd/.bat）
//
// 不依赖 vscode 模块的运行时（仅类型引用），便于在 Node 环境复用。

import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as vscode from 'vscode';

/** 配置节键名。 */
export const CONFIG_SECTION = 'codepilot';

/** 默认二进制名。 */
export const DEFAULT_BINARY_NAME = 'codepilot';

/** sidecar 子命令及传输参数。 */
export const SIDECAR_ARGS = ['sidecar', '--stdio'] as const;

/** Windows 可执行文件后缀候选。 */
const WINDOWS_EXTS = ['.exe', '.cmd', '.bat', ''] as const;

/** 非.Windows 路径分隔符候选（PATH 环境变量）。 */
const PATH_SEP = process.platform === 'win32' ? ';' : ':';

/**
 * 判断当前是否 Windows 运行时。
 */
export function isWindows(): boolean {
  return process.platform === 'win32';
}

/**
 * 在 PATH 环境变量中查找可执行文件。
 *
 * @param binaryName 二进制名（不含后缀）
 * @returns 绝对路径，未找到时返回 null
 */
export function findInPath(binaryName: string): string | null {
  const envPath = process.env['PATH'] ?? '';
  if (envPath.length === 0) return null;

  const exts = isWindows() ? WINDOWS_EXTS : [''];
  for (const dir of envPath.split(PATH_SEP)) {
    if (dir.length === 0) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, binaryName + ext);
      if (isExecutableFile(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * 判断路径是否为可执行文件（存在且为文件）。
 */
export function isExecutableFile(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

/**
 * 从 VSCode 配置解析 codepilot 二进制路径。
 *
 * 解析顺序：
 * 1. `codepilot.binaryPath` 配置（非空且存在则直接返回）
 * 2. PATH 中的 `codepilot`
 *
 * @param config VSCode 工作区配置（`vscode.workspace.getConfiguration("codepilot")`）
 * @returns 二进制绝对路径，未找到时返回 null
 */
export function findCodepilotBinary(config: vscode.WorkspaceConfiguration): string | null {
  const configured = config.get<string>('binaryPath', '').trim();
  if (configured.length > 0) {
    // 用户显式指定路径，校验存在性
    if (isExecutableFile(configured)) {
      return configured;
    }
    // 配置了但不存在 —— 仍尝试在 PATH 中兜底查找
  }
  return findInPath(DEFAULT_BINARY_NAME);
}

/**
 * 确保二进制可用，不可用时弹出错误提示。
 *
 * @param binaryPath 二进制路径
 * @param showErrorMessage VSCode 错误消息展示函数（注入便于测试）
 * @returns 二进制可用时返回 true
 */
export async function ensureBinaryInstalled(
  binaryPath: string | null,
  showErrorMessage: (msg: string) => vscode.Thenable<unknown>,
): Promise<boolean> {
  if (binaryPath && isExecutableFile(binaryPath)) {
    return true;
  }
  await showErrorMessage(
    'CodePilot binary not found. Install it or set `codepilot.binaryPath` in settings.',
  );
  return false;
}

/**
 * 解析工作目录：优先使用 VSCode 第一个工作区文件夹，回退到进程 cwd。
 *
 * @param workspaceFolders VSCode 工作区文件夹列表
 */
export function resolveWorkspaceCwd(
  workspaceFolders: ReadonlyArray<{ uri: { fsPath: string } }> | undefined,
): string {
  if (workspaceFolders && workspaceFolders.length > 0) {
    return workspaceFolders[0]!.uri.fsPath;
  }
  return process.cwd();
}

/**
 * 受控日志输出（输出到 stderr，避免污染 sidecar 的 stdout JSON-RPC 通道）。
 *
 * @param scope 日志来源标签
 * @param message 日志消息
 */
export function log(scope: string, message: string): void {
  process.stderr.write(`[codepilot:${scope}] ${message}\n`);
}

/**
 * 生成 RFC4122 v4 UUID（无外部依赖）。
 *
 * 优先使用 Node crypto.randomUUID；不可用时回退到 Math.random 占位实现。
 */
export function uuid(): string {
  const cryptoMod = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoMod && typeof cryptoMod.randomUUID === 'function') {
    return cryptoMod.randomUUID();
  }
  // 回退实现（非加密强度，仅用于请求 id 关联）
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
