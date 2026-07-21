// @codepilot/core — Shell 命令执行（P1-8）
//
// 设计要点:
// - 支持 bash + powershell 两种 shell 类型（spec P1-8 要求）
// - bash: /bin/bash -c <command>（类 Unix 默认）
// - powershell: powershell.exe -NoProfile -Command <command>（Windows 默认）
// - 通过 node:child_process spawn 执行，捕获 stdout/stderr/exit code
// - 用 Effect.async 包裹，与 builtin/lint.ts 的 execFileEffect 风格一致
// - 命令模板支持 $EVENT / $TOOL_NAME / $PATH / $RESULT 变量插值（与 OpenCode hooks.json 风格对齐）
// - 超时通过 Effect.timeoutOption 控制（与 registry.ts runHook 一致）
// - 错误用 HookError.execution 表达；命令不存在（ENOENT）单独识别

import { spawn } from 'node:child_process';
import { Effect } from 'effect';
import type { HookError, HookInput, ShellType } from './types';
import { HookError as HookErrorCtor } from './types';

// ============================================================================
// 常量
// ============================================================================

/** Windows 平台标识（用于选择默认 shell）。 */
const IS_WINDOWS = process.platform === 'win32';

/** 根据平台选择默认 shell 类型。 */
export function defaultShellType(): ShellType {
  return IS_WINDOWS ? 'powershell' : 'bash';
}

// ============================================================================
// ShellExecResult — shell 命令执行结果
// ============================================================================

/** Shell 命令执行结果。 */
export interface ShellExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
  readonly timedOut: boolean;
  /** 命令不存在（ENOENT）时为 true。 */
  readonly notFound: boolean;
  /** 使用的 shell 类型。 */
  readonly shell: ShellType;
}

// ============================================================================
// 变量插值
// ============================================================================

/**
 * 将命令模板中的变量替换为 HookInput 中的实际值。
 *
 * 支持的变量（与 OpenCode hooks.json 风格对齐）:
 * - $EVENT       → input.event
 * - $DOMAIN      → input.domain
 * - $TOOL_NAME   → input.toolName
 * - $PATH        → input.path
 * - $RESULT      → input.result
 *
 * 未定义的变量替换为空字符串。
 * 注意：$$ 不做转义（保留 shell 原语义，如 bash 中表示 PID）。
 */
export function interpolateCommand(template: string, input: HookInput): string {
  return template
    .replace(/\$EVENT\b/g, input.event)
    .replace(/\$DOMAIN\b/g, input.domain)
    .replace(/\$TOOL_NAME\b/g, input.toolName ?? '')
    .replace(/\$PATH\b/g, input.path ?? '')
    .replace(/\$RESULT\b/g, input.result ?? '');
}

// ============================================================================
// shellExec — 执行 shell 命令
// ============================================================================

/**
 * 构造 shell 调用参数（cmd + args）。
 *
 * - bash: ["bash", ["-c", command]]
 * - powershell: ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command]]
 */
function buildShellArgs(
  shell: ShellType,
  command: string,
): readonly [string, ReadonlyArray<string>] {
  if (shell === 'powershell') {
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]];
  }
  return ['bash', ['-c', command]];
}

/**
 * 执行 shell 命令并返回结果。
 *
 * - 不抛 ENOENT，转为 notFound=true
 * - 不强制超时（由调用方通过 Effect.timeoutOption 控制）
 * - windowsHide: true 避免弹出控制台窗口
 * - 子进程的 stdout/stderr 通过 spawn 的 stdio 配置捕获
 */
export function shellExec(
  command: string,
  shell: ShellType,
  timeoutMs: number,
): Effect.Effect<ShellExecResult, never, never> {
  return Effect.async<ShellExecResult, never>((resume) => {
    const [cmd, args] = buildShellArgs(shell, command);
    const child = spawn(cmd, args as string[], {
      timeout: timeoutMs,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let notFound = false;

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });

    child.on('error', (err: NodeJS.ErrnoException & { code?: string | number }) => {
      if (err.code === 'ENOENT') {
        notFound = true;
      }
      resume(
        Effect.succeed({
          stdout,
          stderr,
          code: null,
          timedOut,
          notFound,
          shell,
        } satisfies ShellExecResult),
      );
    });

    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      if (signal === 'SIGTERM' || signal === 'SIGKILL') {
        timedOut = true;
      }
      resume(
        Effect.succeed({
          stdout,
          stderr,
          code,
          timedOut,
          notFound,
          shell,
        } satisfies ShellExecResult),
      );
    });

    return Effect.sync(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore kill errors
      }
    });
  });
}

// ============================================================================
// runShellHook — 高层封装：执行 shell hook 命令并转换为 HookResult 友好形态
// ============================================================================

/** Shell hook 执行结果（成功/失败 + 输出文本，便于工厂函数构造 HookResult）。 */
export interface ShellHookOutcome {
  /** 是否成功（exit code === 0 且未超时且未 notFound）。 */
  readonly success: boolean;
  /** 输出文本（stdout + stderr 合并，截断到 4KB）。 */
  readonly output: string;
  /** 是否因超时失败。 */
  readonly timedOut: boolean;
  /** 是否因命令不存在失败。 */
  readonly notFound: boolean;
}

/** 输出截断阈值（4KB，避免污染日志）。 */
const OUTPUT_MAX_BYTES = 4096;

function truncate(text: string): string {
  if (text.length <= OUTPUT_MAX_BYTES) return text;
  return text.slice(0, OUTPUT_MAX_BYTES) + '...[truncated]';
}

/**
 * 执行 shell hook 命令（高层封装）。
 *
 * 1. 对 command 做变量插值（$EVENT / $TOOL_NAME / $PATH / $RESULT）
 * 2. 调用 shellExec 执行
 * 3. 将结果归一化为 ShellHookOutcome（success/output/timedOut/notFound）
 *
 * 不抛异常（与 Python "禁止抛异常" 语义一致）；notFound/timedOut 都转为 success=false。
 */
export function runShellHook(
  commandTemplate: string,
  shell: ShellType,
  input: HookInput,
  timeoutMs: number,
): Effect.Effect<ShellHookOutcome, never, never> {
  return Effect.gen(function* () {
    const command = interpolateCommand(commandTemplate, input);
    const result = yield* shellExec(command, shell, timeoutMs);
    const combined = truncate([result.stdout, result.stderr].filter(Boolean).join('\n'));
    const success = result.code === 0 && !result.timedOut && !result.notFound;
    return {
      success,
      output: combined,
      timedOut: result.timedOut,
      notFound: result.notFound,
    } satisfies ShellHookOutcome;
  });
}

// ============================================================================
// 便捷错误构造（供工厂函数使用）
// ============================================================================

/** 构造 shell 命令缺失错误。 */
export function shellCommandMissingError(hookName: string): HookError {
  return HookErrorCtor.registration(hookName, `Shell hook "${hookName}" missing "command" field`);
}
