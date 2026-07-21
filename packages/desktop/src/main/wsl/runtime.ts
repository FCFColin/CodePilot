// runtime.ts — WSL 运行时检测 (P8-2)
//
// 职责:
//   - detectWsl(): 检测 WSL 是否安装 (检查 wsl.exe 是否可执行)
//   - getWslExePath(): 返回 wsl.exe 路径 (Windows: System32\\wsl.exe; 非 Windows: null)
//   - runWslCommand(args): 执行 wsl.exe 子进程, 返回 stdout 文本 (UTF-16LE 解码)
//
// 设计:
//   - 仅 Windows 平台支持 WSL (process.platform === "win32")
//   - wsl.exe --list --verbose 输出为 UTF-16LE 编码 (含 BOM), 需特殊解码
//   - 非 Windows 平台 detectWsl() 返回 { installed: false }, 不抛错
//   - child_process.execFile 用于避免 shell 注入风险 (参数数组传递)
//
// 参考: terminal.ts loadNodePty() 的平台二进制加载模式

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { env, platform } from 'node:process';

// ─── 常量 ──────────────────────────────────────────────────────────────

/** Windows System32 目录 (通常为 C:\\Windows\\System32)。 */
function getSystem32Path(): string {
  const sysRoot = env.SystemRoot ?? env.WINDIR ?? 'C:\\Windows';
  return join(sysRoot, 'System32');
}

/** wsl.exe 绝对路径 (仅 Windows)。 */
const WSL_EXE_PATH = platform === 'win32' ? join(getSystem32Path(), 'wsl.exe') : null;

/** execFile 默认超时 (ms), 防止 wsl.exe 挂起。 */
const DEFAULT_TIMEOUT_MS = 15_000;

// ─── 类型 ──────────────────────────────────────────────────────────────

/** WSL 检测结果。 */
export interface WslDetectionResult {
  /** WSL 是否已安装 (wsl.exe 存在且可执行)。 */
  readonly installed: boolean;
  /** 当前平台是否为 Windows (WSL 仅 Windows 支持)。 */
  readonly isWindows: boolean;
  /** wsl.exe 绝对路径 (installed=true 时非空)。 */
  readonly exePath: string | null;
  /** 检测错误信息 (installed=false 时可能含错误原因)。 */
  readonly error?: string;
}

// ─── 公共 API ──────────────────────────────────────────────────────────

/**
 * 获取 wsl.exe 路径 (仅 Windows)。
 * @returns wsl.exe 绝对路径; 非 Windows 返回 null
 */
export function getWslExePath(): string | null {
  return WSL_EXE_PATH;
}

/**
 * 检测 WSL 是否安装。
 *
 * 检测策略:
 *   1. 非 Windows 平台: 直接返回 { installed: false, isWindows: false }
 *   2. Windows: 检查 wsl.exe 文件是否存在
 *   3. 存在时尝试执行 `wsl.exe --status` 验证可运行
 *
 * 此函数不抛错, 始终返回 WslDetectionResult。
 */
export async function detectWsl(): Promise<WslDetectionResult> {
  const isWindows = platform === 'win32';
  if (!isWindows) {
    return { installed: false, isWindows: false, exePath: null };
  }

  const exePath = WSL_EXE_PATH;
  if (!exePath || !existsSync(exePath)) {
    return {
      installed: false,
      isWindows: true,
      exePath: null,
      error: 'wsl.exe not found in System32',
    };
  }

  // 验证 wsl.exe 可执行 (WSL 功能未启用时 wsl.exe 存在但执行报错)
  try {
    const { stdout } = await runWslCommand(['--status']);
    // --status 成功即认为 WSL 已安装
    return {
      installed: true,
      isWindows: true,
      exePath,
    };
  } catch (err) {
    return {
      installed: false,
      isWindows: true,
      exePath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 执行 wsl.exe 子进程, 返回 stdout 文本。
 *
 * wsl.exe 输出为 UTF-16LE 编码 (Windows 控制台 Unicode 输出),
 * 需从 Buffer 手动解码为字符串 (Node 默认 utf8 解码会乱码)。
 *
 * @param args    wsl.exe 参数数组 (如 ["--list", "--verbose"])
 * @param timeout 超时 (ms), 默认 15s
 * @returns { stdout, stderr } 解码后的文本
 * @throws wsl.exe 不可用 / 执行失败 / 超时
 */
export function runWslCommand(
  args: readonly string[],
  timeout: number = DEFAULT_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (!WSL_EXE_PATH) {
      reject(new Error('WSL is only available on Windows'));
      return;
    }

    const child = execFile(
      WSL_EXE_PATH,
      [...args],
      {
        timeout,
        maxBuffer: 1024 * 1024, // 1MB, wsl --list 输出较小
        windowsHide: true, // 隐藏控制台窗口
        encoding: 'buffer', // 返回 Buffer 以便手动 UTF-16LE 解码
      },
      (err, stdout: Buffer, stderr: Buffer) => {
        if (err) {
          reject(err);
          return;
        }
        // wsl.exe 使用 UTF-16LE 编码输出 (--list --verbose 等)
        // 检测 BOM (FF FE) 判断是否 UTF-16LE
        const decodedStdout = decodeWslOutput(stdout);
        const decodedStderr = decodeWslOutput(stderr);
        resolve({ stdout: decodedStdout, stderr: decodedStderr });
      },
    );
    // 防止未捕获的子进程事件导致 Node 警告
    child.on('error', () => {
      // execFile 回调已处理错误, 此处仅抑制 unhandled error 事件
    });
  });
}

// ─── 内部工具 ──────────────────────────────────────────────────────────

/**
 * 解码 wsl.exe 输出 Buffer。
 *
 * wsl.exe --list --verbose 输出为 UTF-16LE (含 BOM: FF FE)。
 * 普通命令 (如 --status) 可能输出 UTF-8/ASCII。
 * 此函数自动检测编码并解码。
 */
export function decodeWslOutput(buf: Buffer): string {
  if (buf.length === 0) return '';
  // UTF-16LE BOM: FF FE
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    // 跳过 BOM, 按 UTF-16LE 解码
    return buf.subarray(2).toString('utf16le');
  }
  // 无 BOM: 尝试 UTF-16LE (wsl 有时不带 BOM 但仍是 UTF-16LE)
  // 启发式: 若每隔一个字节为 0x00, 判定为 UTF-16LE
  if (buf.length >= 4 && buf[1] === 0x00 && buf[3] === 0x00) {
    return buf.toString('utf16le');
  }
  // 默认 UTF-8
  return buf.toString('utf8');
}
