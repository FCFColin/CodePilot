import { exec } from "node:child_process"
import { Effect } from "effect"
import { PowerShellInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import { SandboxService } from "@codepilot/security"
import type { ValidationResult } from "@codepilot/security"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * power_shell tool — 在 Windows 上执行 PowerShell 命令（P4-3）。
 *
 * 骨架实现：通过 node:child_process 调用 powershell.exe（Windows）/ pwsh（跨平台）。
 * 在非 Windows 平台上降级为返回平台不支持提示。
 * 命令过滤复用 SandboxService.validateCommand（与 bash 一致）。
 */

export const name = "power_shell"

export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000
export const MAX_TIMEOUT_MS = 10 * 60 * 1000
export const MAX_CAPTURE_BYTES = 1024 * 1024

export const description = `Execute a PowerShell command string on Windows. Uses powershell.exe (Windows) or pwsh (cross-platform if installed). Working directory defaults to ctx.workdir or process.cwd(). Timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}). Subject to the same command-filter security as bash.`

interface ExecResult {
  stdout: string
  stderr: string
  exit: number | null
  timedOut: boolean
}

const execEffect = (
  command: string,
  cwd: string,
  timeout: number,
): Effect.Effect<ExecResult, ToolError> =>
  Effect.async<ExecResult, ToolError>((resume) => {
    let timedOut = false
    const shell = process.platform === "win32" ? "powershell.exe" : "pwsh"
    const args = process.platform === "win32" ? ["-NoProfile", "-Command", command] : ["-NoProfile", "-Command", command]
    const child = exec(
      [shell, ...args].join(" "),
      { cwd, timeout, maxBuffer: MAX_CAPTURE_BYTES, windowsHide: true },
      (error, stdout, stderr) => {
        const out = stdout ?? ""
        const errText = stderr ?? ""
        if (error) {
          const ext = error as unknown as NodeJS.ErrnoException & {
            killed?: boolean
            signal?: string | null
            code?: number | string
          }
          timedOut = ext.killed === true && (ext.signal === "SIGTERM" || timedOut)
          const exit = typeof ext.code === "number" ? ext.code : null
          resume(Effect.succeed({ stdout: out, stderr: errText, exit, timedOut }))
          return
        }
        resume(Effect.succeed({ stdout: out, stderr: errText, exit: 0, timedOut: false }))
      },
    )
    const timeoutId = setTimeout(() => {
      timedOut = true
      child.kill("SIGTERM")
    }, timeout)
    return Effect.sync(() => {
      clearTimeout(timeoutId)
      try {
        child.kill("SIGTERM")
      } catch {
        // ignore — child may have already exited
      }
    })
  })

const decodeInput = makeDecoder(name, PowerShellInput)

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS
    const cwd = input.workdir ?? ctx.workdir ?? process.cwd()

    if (process.platform !== "win32") {
      const hasPwsh = process.env.PWSH_PATH !== undefined
      if (!hasPwsh) {
        return textResult(
          `power_shell is only supported on Windows (powershell.exe). On '${process.platform}', pwsh is required but not detected.`,
          { isError: true, metadata: { platform: process.platform } },
        )
      }
    }

    // Task 1.4 (S7): SandboxService 为强依赖（不再 serviceOption 降级）
    const sandbox = yield* SandboxService
    const cmdCheck = yield* sandbox
      .validateCommand(input.command)
      .pipe(
        Effect.catchTag("SandboxError", (e) =>
          Effect.succeed({ isSafe: false, reason: e.message } as ValidationResult),
        ),
      )
    if (!cmdCheck.isSafe) {
      return yield* Effect.fail(
        ToolError.permission(name, `Command rejected by security filter: ${cmdCheck.reason}`),
      )
    }

    const result = yield* execEffect(input.command, cwd, timeout)
    const combined = result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : "")
    const trimmed = combined.length > MAX_CAPTURE_BYTES
      ? combined.slice(0, MAX_CAPTURE_BYTES) + "\n[truncated]"
      : combined

    if (result.timedOut) {
      return textResult(`Command timed out after ${timeout}ms.\n${trimmed}`, {
        isError: true,
        metadata: { exit: null, timeout: true },
      })
    }
    if (result.exit !== 0 && result.exit !== null) {
      return textResult(`Command exited with code ${result.exit}.\n${trimmed}`, {
        isError: true,
        metadata: { exit: result.exit, timeout: false },
      })
    }
    return textResult(trimmed || "(no output)", {
      metadata: { exit: 0, timeout: false },
    })
  })
}

export const PowerShellTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(PowerShellInput),
  execute,
  maxResultSizeChars: 10000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * power_shell 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 已由 MAX_CAPTURE_BYTES 截断至 1MB）。
 */
export const PowerShellToolV2: ToolV2<typeof PowerShellInput.Type, unknown> =
  toolDefinitionToV2(PowerShellTool, PowerShellInput)
