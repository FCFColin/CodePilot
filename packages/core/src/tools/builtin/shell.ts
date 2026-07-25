import { exec } from 'node:child_process';
import { Effect, Schema } from 'effect';
import { BashInput } from '../../tool-framework';
import { PowerShellInput } from '../../schema';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../../tool-framework';
import { decodeInput as makeDecoder } from '../../tool-framework';
import { decodeInput as makeDecoderPs } from '../../utils';
import { SandboxService } from '@codepilot/security';
import type { ValidationResult } from '@codepilot/security';
import type { ToolV2 } from '../../tool-framework';
import { analyzeCommandSafety, regexBasedSafetyCheck } from './bash-ast';

/**
 * Shell tools — bash + power_shell 合并实现（Task P2-4）。
 *
 * 设计原则：
 * - 单文件包含两个工具定义（BashTool + PowerShellTool），保持对外 API 不变
 *   （工具名 `bash` / `power_shell`、参数 schema BashInput / PowerShellInput、
 *   返回格式均不变）
 * - 共享 `execEffect` 样板（通过 `shell: "bash" | "powershell"` 参数区分执行路径）
 * - bash 保留 AST 深度防御（analyzeCommandSafety）+ isDangerousCommand 同步兜底
 * - power_shell 保留平台检测（非 Windows 检测 pwsh）+ SandboxService 命令过滤
 *
 * 历史背景：原 `bash.ts`（240 行）+ `power-shell.ts`（155 行）含 ~80 行
 * execEffect 重复样板，合并后 ~280 行（净减 ~115 行）。
 */

// ============================================================================
// 共享常量
// ============================================================================

export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
export const MAX_TIMEOUT_MS = 10 * 60 * 1000;
export const MAX_CAPTURE_BYTES = 1024 * 1024;

type ShellKind = 'bash' | 'powershell';

interface ExecResult {
  stdout: string;
  stderr: string;
  exit: number | null;
  timedOut: boolean;
}

// ============================================================================
// 共享 execEffect — 通过 shell 参数区分 bash / powershell 执行路径
// ============================================================================

const execEffect = (
  command: string,
  cwd: string,
  timeout: number,
  shell: ShellKind,
): Effect.Effect<ExecResult, ToolError> =>
  Effect.async<ExecResult, ToolError>((resume) => {
    let timedOut = false;
    // power_shell 需要拼接 shell 可执行文件 + 参数；bash 直接执行命令字符串
    // （node:child_process.exec 默认使用 /bin/sh on POSIX, cmd.exe on Windows）
    const childCmd =
      shell === 'powershell'
        ? [
            process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
            '-NoProfile',
            '-Command',
            command,
          ].join(' ')
        : command;
    const child = exec(
      childCmd,
      {
        cwd,
        timeout,
        maxBuffer: MAX_CAPTURE_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const out = stdout ?? '';
        const errText = stderr ?? '';
        if (error) {
          // T9.1 #12: ExecException 与 ErrnoException 的 code 类型不兼容（number vs string），
          // 用 `as unknown as` 两步断言绕过 TS2352（DTS build 启用 strict conversion 检查）
          const ext = error as unknown as NodeJS.ErrnoException & {
            killed?: boolean;
            signal?: string | null;
            code?: number | string;
          };
          timedOut = ext.killed === true && (ext.signal === 'SIGTERM' || timedOut);
          const exit = typeof ext.code === 'number' ? ext.code : null;
          resume(
            Effect.succeed({
              stdout: out,
              stderr: errText,
              exit,
              timedOut,
            }),
          );
          return;
        }
        resume(
          Effect.succeed({
            stdout: out,
            stderr: errText,
            exit: 0,
            timedOut: false,
          }),
        );
      },
    );
    const timeoutId = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeout);
    // Effect cancellation: kill the child to avoid orphaned processes.
    return Effect.sync(() => {
      clearTimeout(timeoutId);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore — child may have already exited
      }
    });
  });
// ============================================================================
// bash 工具 — 含 AST 深度防御
// ============================================================================

export const bashName = 'bash';
export const bashDescription = `Execute one shell command string with the host user's filesystem, process, and network authority. Working directory defaults to the tool context's workdir or process.cwd(). Timeout is in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}). Uses /bin/sh on POSIX and cmd.exe on Windows.`;

/**
 * Task 1.5 (S7) / Task P0-1: isDangerousCommand — 基础危险命令检测兜底。
 *
 * 同步包装，内部委托给 bash-ast.ts 的 regexBasedSafetyCheck。仅用于
 * ToolDefinition.isDestructive（必须同步）。完整的 AST 深度分析由
 * executeBash() 中的 analyzeCommandSafety（Effect-based）负责。
 *
 * 匹配模式（与原 7 条正则黑名单等价，向后兼容）:
 * - 破坏性 rm: `rm -rf /`, `rm -rf ~`, `rm -rf *`
 * - 管道执行: `curl ... | sh`, `wget ... | bash`
 * - 过度权限: `chmod 777`
 * - fork bomb: `:(){:|:&};:`
 * - 设备写入: `> /dev/sda`, `dd ... of=/dev/...`
 * - 提权: `sudo`, `su -`
 *
 * @returns 检测到危险命令时返回 true + reason，否则返回 false
 */
export function isDangerousCommand(command: string): {
  isDangerous: boolean;
  reason: string;
} {
  const result = regexBasedSafetyCheck(command);
  return { isDangerous: !result.safe, reason: result.reason };
}

const decodeBashInput = makeDecoder(bashName, BashInput);

export function executeBash(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeBashInput(rawInput);
    const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS;
    const cwd = input.workdir ?? ctx.workdir ?? process.cwd();

    // Task 1.4 (S7): 命令过滤前置校验。SandboxService 为强依赖（不再 serviceOption 降级）。
    const sandbox = yield* SandboxService;
    const cmdCheck = yield* sandbox
      .validateCommand(input.command)
      .pipe(Effect.catchAll((e) => Effect.succeed({ isSafe: false, reason: e.message })));
    if (!cmdCheck.isSafe) {
      return yield* Effect.fail(
        ToolError.permission(bashName, `Command rejected by security filter: ${cmdCheck.reason}`),
      );
    }

    // Task P0-1: AST-based 深度安全分析。SandboxService 之上的第二层防御，
    // 识别正则黑名单无法覆盖的混淆（r""m / eval 包装 / heredoc 注入 / $() 替换）。
    // AST 不可用时自动降级到 regexBasedSafetyCheck（向后兼容）。
    const safety = yield* analyzeCommandSafety(input.command);
    if (!safety.safe) {
      return yield* Effect.fail(
        ToolError.permission(
          bashName,
          `Command rejected by AST safety analysis: ${safety.reason ?? 'too-complex'}`,
        ),
      );
    }

    const result = yield* execEffect(input.command, cwd, timeout, 'bash');

    const combined = result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : '');
    const trimmed =
      combined.length > MAX_CAPTURE_BYTES
        ? combined.slice(0, MAX_CAPTURE_BYTES) + '\n[truncated]'
        : combined;

    if (result.timedOut) {
      return textResult(`Command timed out after ${timeout}ms.\n${trimmed}`, {
        isError: true,
        metadata: {
          exit: null,
          timeout: true,
          truncated: trimmed !== combined,
        },
      });
    }
    if (result.exit !== 0 && result.exit !== null) {
      return textResult(`Command exited with code ${result.exit}.\n${trimmed}`, {
        isError: true,
        metadata: {
          exit: result.exit,
          timeout: false,
          truncated: trimmed !== combined,
        },
      });
    }
    return textResult(trimmed || '(no output)', {
      metadata: { exit: 0, timeout: false, truncated: trimmed !== combined },
    });
  });
}

// ============================================================================
// power_shell 工具 — Windows PowerShell 执行
// ============================================================================

export const psName = 'power_shell';
export const psDescription = `Execute a PowerShell command string on Windows. Uses powershell.exe (Windows) or pwsh (cross-platform if installed). Working directory defaults to ctx.workdir or process.cwd(). Timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}). Subject to the same command-filter security as bash.`;

const decodePsInput = makeDecoderPs(psName, PowerShellInput);

export function executePowerShell(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodePsInput(rawInput);
    const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS;
    const cwd = input.workdir ?? ctx.workdir ?? process.cwd();

    if (process.platform !== 'win32') {
      const hasPwsh = process.env.PWSH_PATH !== undefined;
      if (!hasPwsh) {
        return textResult(
          `power_shell is only supported on Windows (powershell.exe). On '${process.platform}', pwsh is required but not detected.`,
          { isError: true, metadata: { platform: process.platform } },
        );
      }
    }

    // Task 1.4 (S7): SandboxService 为强依赖（不再 serviceOption 降级）
    const sandbox = yield* SandboxService;
    const cmdCheck = yield* sandbox.validateCommand(input.command).pipe(
      Effect.catchTag('SandboxError', (e) =>
        Effect.succeed({
          isSafe: false,
          reason: e.message,
        } as ValidationResult),
      ),
    );
    if (!cmdCheck.isSafe) {
      return yield* Effect.fail(
        ToolError.permission(psName, `Command rejected by security filter: ${cmdCheck.reason}`),
      );
    }

    const result = yield* execEffect(input.command, cwd, timeout, 'powershell');
    const combined = result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : '');
    const trimmed =
      combined.length > MAX_CAPTURE_BYTES
        ? combined.slice(0, MAX_CAPTURE_BYTES) + '\n[truncated]'
        : combined;

    if (result.timedOut) {
      return textResult(`Command timed out after ${timeout}ms.\n${trimmed}`, {
        isError: true,
        metadata: { exit: null, timeout: true },
      });
    }
    if (result.exit !== 0 && result.exit !== null) {
      return textResult(`Command exited with code ${result.exit}.\n${trimmed}`, {
        isError: true,
        metadata: { exit: result.exit, timeout: false },
      });
    }
    return textResult(trimmed || '(no output)', {
      metadata: { exit: 0, timeout: false },
    });
  });
}

// ============================================================================
// V2 Tool Definitions（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * Bash tool V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：execute 接收已解码输入（BashInput.Type）+ V2 ToolCallContext，
 * 内联命令过滤 + AST 安全分析 + execEffect（与 legacy executeBash 共享纯函数）。
 * 未集成 ManagedFiles（bash output 已有 MAX_CAPTURE_BYTES 截断）。
 *
 * legacy V1 `executeBash` 仍导出，向后兼容。
 */
export const BashToolV2: ToolV2<typeof BashInput.Type, unknown> = Tool.make({
  name: bashName,
  description: bashDescription,
  input: BashInput,
  output: Schema.Unknown,
  execute: (input, ctx) =>
    Effect.gen(function* () {
      const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS;
      const cwd = input.workdir ?? ctx.workdir ?? process.cwd();

      const sandbox = yield* SandboxService;
      const cmdCheck = yield* sandbox
        .validateCommand(input.command)
        .pipe(Effect.catchAll((e) => Effect.succeed({ isSafe: false, reason: e.message })));
      if (!cmdCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission(bashName, `Command rejected by security filter: ${cmdCheck.reason}`),
        );
      }

      const safety = yield* analyzeCommandSafety(input.command);
      if (!safety.safe) {
        return yield* Effect.fail(
          ToolError.permission(
            bashName,
            `Command rejected by AST safety analysis: ${safety.reason ?? 'too-complex'}`,
          ),
        );
      }

      const result = yield* execEffect(input.command, cwd, timeout, 'bash');

      const combined = result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : '');
      const trimmed =
        combined.length > MAX_CAPTURE_BYTES
          ? combined.slice(0, MAX_CAPTURE_BYTES) + '\n[truncated]'
          : combined;

      if (result.timedOut) {
        return textResult(`Command timed out after ${timeout}ms.\n${trimmed}`, {
          isError: true,
          metadata: { exit: null, timeout: true, truncated: trimmed !== combined },
        });
      }
      if (result.exit !== 0 && result.exit !== null) {
        return textResult(`Command exited with code ${result.exit}.\n${trimmed}`, {
          isError: true,
          metadata: { exit: result.exit, timeout: false, truncated: trimmed !== combined },
        });
      }
      return textResult(trimmed || '(no output)', {
        metadata: { exit: 0, timeout: false, truncated: trimmed !== combined },
      });
    }),
});

/**
 * power_shell 工具 V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：execute 接收已解码输入（PowerShellInput.Type）+ V2 ToolCallContext。
 * 未集成 ManagedFiles（output 已由 MAX_CAPTURE_BYTES 截断至 1MB）。
 *
 * legacy V1 `executePowerShell` 仍导出，向后兼容。
 */
export const PowerShellToolV2: ToolV2<typeof PowerShellInput.Type, unknown> = Tool.make({
  name: psName,
  description: psDescription,
  input: PowerShellInput,
  output: Schema.Unknown,
  execute: (input, ctx) =>
    Effect.gen(function* () {
      const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS;
      const cwd = input.workdir ?? ctx.workdir ?? process.cwd();

      if (process.platform !== 'win32') {
        const hasPwsh = process.env.PWSH_PATH !== undefined;
        if (!hasPwsh) {
          return textResult(
            `power_shell is only supported on Windows (powershell.exe). On '${process.platform}', pwsh is required but not detected.`,
            { isError: true, metadata: { platform: process.platform } },
          );
        }
      }

      const sandbox = yield* SandboxService;
      const cmdCheck = yield* sandbox.validateCommand(input.command).pipe(
        Effect.catchTag('SandboxError', (e) =>
          Effect.succeed({
            isSafe: false,
            reason: e.message,
          } as ValidationResult),
        ),
      );
      if (!cmdCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission(psName, `Command rejected by security filter: ${cmdCheck.reason}`),
        );
      }

      const result = yield* execEffect(input.command, cwd, timeout, 'powershell');
      const combined = result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : '');
      const trimmed =
        combined.length > MAX_CAPTURE_BYTES
          ? combined.slice(0, MAX_CAPTURE_BYTES) + '\n[truncated]'
          : combined;

      if (result.timedOut) {
        return textResult(`Command timed out after ${timeout}ms.\n${trimmed}`, {
          isError: true,
          metadata: { exit: null, timeout: true },
        });
      }
      if (result.exit !== 0 && result.exit !== null) {
        return textResult(`Command exited with code ${result.exit}.\n${trimmed}`, {
          isError: true,
          metadata: { exit: result.exit, timeout: false },
        });
      }
      return textResult(trimmed || '(no output)', {
        metadata: { exit: 0, timeout: false },
      });
    }),
});
