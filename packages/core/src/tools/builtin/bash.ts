import { exec } from "node:child_process"
import { Effect } from "effect"
import { BashInput, toInputSchema } from "@codepilot/tool"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "@codepilot/tool"
import type { ToolV2 } from "@codepilot/tool"
import { SandboxService } from "@codepilot/security"
import { makeV2FromLegacy } from "../registry/v2-bridge"

/**
 * Bash tool — execute a single shell command string.
 *
 * Minimal V2 port of the OpenCode bash tool. Uses Node.js child_process.exec
 * directly so the tool has no Layer dependencies (registry tests can call
 * execute() without providing @effect/platform layers). A future refactor
 * will swap this for @effect/platform/Command when the AppProcess service
 * lands.
 *
 * Task 3.1.1 (S7 安全防护消费): 执行前通过 SandboxService.validateCommand
 * 校验命令（黑名单/提权/命令替换/破坏性 rm 等）。
 * Task 1.4: SandboxService 为强依赖（yield*），不再 serviceOption 降级。
 */

export const name = "bash"
export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000
export const MAX_TIMEOUT_MS = 10 * 60 * 1000
export const MAX_CAPTURE_BYTES = 1024 * 1024

export const description = `Execute one shell command string with the host user's filesystem, process, and network authority. Working directory defaults to the tool context's workdir or process.cwd(). Timeout is in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}). Uses /bin/sh on POSIX and cmd.exe on Windows.`

/**
 * Task 1.5 (S7): isDangerousCommand — 基础危险命令检测兜底。
 *
 * 与 utils.ts 的 isPathTraversal 对称，提供 SandboxService 之外的基础防御。
 * 匹配模式:
 * - 破坏性 rm: `rm -rf /`, `rm -rf ~`, `rm -rf *`
 * - 管道执行: `curl ... | sh`, `wget ... | bash`
 * - 过度权限: `chmod 777`
 * - fork bomb: `:(){:|:&};:`
 * - 设备写入: `> /dev/sda`, `dd ... of=/dev/...`
 * - 提权: `sudo`, `su -`
 *
 * @returns 检测到危险命令时返回 true + reason，否则返回 false
 */
export function isDangerousCommand(command: string): { isDangerous: boolean; reason: string } {
  const cmd = command.trim()
  if (!cmd) return { isDangerous: false, reason: "" }

  // 破坏性 rm -rf（根目录/家目录/通配符）
  if (/\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f?|--recursive)\s+[/~*]/i.test(cmd)) {
    return { isDangerous: true, reason: "destructive rm -rf targeting root/home/wildcard" }
  }

  // 管道执行远程脚本（curl|wget pipe to shell）
  if (/\b(curl|wget)\b.*\|\s*(sh|bash|zsh|fish)\b/i.test(cmd)) {
    return { isDangerous: true, reason: "pipe-to-shell from remote URL" }
  }

  // chmod 777（过度宽松权限）
  if (/\bchmod\s+777\b/i.test(cmd)) {
    return { isDangerous: true, reason: "chmod 777 grants overly permissive access" }
  }

  // fork bomb
  if (/:?\(\)\s*\{.*:.*\|.*&.*\}\s*;?\s*:/.test(cmd)) {
    return { isDangerous: true, reason: "fork bomb pattern detected" }
  }

  // 直接写入块设备
  if (/>\s*\/dev\/(sd|nvme|hd|vd)/i.test(cmd)) {
    return { isDangerous: true, reason: "direct write to block device" }
  }

  // dd 写入设备
  if (/\bdd\b.*\bof=\/dev\//i.test(cmd)) {
    return { isDangerous: true, reason: "dd write to block device" }
  }

  // 提权命令
  if (/^\s*(sudo|su\s+-)\b/i.test(cmd)) {
    return { isDangerous: true, reason: "privilege escalation command" }
  }

  return { isDangerous: false, reason: "" }
}

type BashInputType = typeof BashInput.Type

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
    const child = exec(
      command,
      {
        cwd,
        timeout,
        maxBuffer: MAX_CAPTURE_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const out = stdout ?? ""
        const errText = stderr ?? ""
        if (error) {
          // T9.1 #12: ExecException 与 ErrnoException 的 code 类型不兼容（number vs string），
          // 用 `as unknown as` 两步断言绕过 TS2352（DTS build 启用 strict conversion 检查）
          const ext = error as unknown as NodeJS.ErrnoException & {
            killed?: boolean
            signal?: string | null
            code?: number | string
          }
          timedOut = ext.killed === true && (ext.signal === "SIGTERM" || timedOut)
          const exit = typeof ext.code === "number" ? ext.code : null
          resume(
            Effect.succeed({
              stdout: out,
              stderr: errText,
              exit,
              timedOut,
            }),
          )
          return
        }
        resume(
          Effect.succeed({
            stdout: out,
            stderr: errText,
            exit: 0,
            timedOut: false,
          }),
        )
      },
    )
    const timeoutId = setTimeout(() => {
      timedOut = true
      child.kill("SIGTERM")
    }, timeout)
    // Effect cancellation: kill the child to avoid orphaned processes.
    return Effect.sync(() => {
      clearTimeout(timeoutId)
      try {
        child.kill("SIGTERM")
      } catch {
        // ignore — child may have already exited
      }
    })
  })

const decodeInput = makeDecoder(name, BashInput)

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS
    const cwd = input.workdir ?? ctx.workdir ?? process.cwd()

    // Task 1.4 (S7): 命令过滤前置校验。SandboxService 为强依赖（不再 serviceOption 降级）。
    const sandbox = yield* SandboxService
    const cmdCheck = yield* sandbox
      .validateCommand(input.command)
      .pipe(
        Effect.catchAll((e) =>
          Effect.succeed({ isSafe: false, reason: e.message }),
        ),
      )
    if (!cmdCheck.isSafe) {
      return yield* Effect.fail(
        ToolError.permission(
          name,
          `Command rejected by security filter: ${cmdCheck.reason}`,
        ),
      )
    }

    const result = yield* execEffect(input.command, cwd, timeout)

    const combined = result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : "")
    const trimmed = combined.length > MAX_CAPTURE_BYTES
      ? combined.slice(0, MAX_CAPTURE_BYTES) + "\n[truncated]"
      : combined

    if (result.timedOut) {
      return textResult(
        `Command timed out after ${timeout}ms.\n${trimmed}`,
        {
          isError: true,
          metadata: { exit: null, timeout: true, truncated: trimmed !== combined },
        },
      )
    }
    if (result.exit !== 0 && result.exit !== null) {
      return textResult(
        `Command exited with code ${result.exit}.\n${trimmed}`,
        {
          isError: true,
          metadata: { exit: result.exit, timeout: false, truncated: trimmed !== combined },
        },
      )
    }
    return textResult(trimmed || "(no output)", {
      metadata: { exit: 0, timeout: false, truncated: trimmed !== combined },
    })
  })
}

export const BashTool: ToolDefinition = {
  name, description, inputSchema: toInputSchema(BashInput), execute,
  isConcurrencySafe: () => false,
  isReadOnly: (input) => {
    const cmd = (input as Record<string, unknown>)?.command as string ?? ""
    // 只读命令检测（ls/cat/git log 等）
    return /^(\s*(ls|cat|head|tail|wc|grep|find|git\s+(log|diff|status|show)|echo)\b)/i.test(cmd)
  },
  isDestructive: (input) => {
    const cmd = (input as Record<string, unknown>)?.command as string ?? ""
    return isDangerousCommand(cmd).isDangerous
  },
  maxResultSizeChars: 50000,
  getActivityDescription: (input) => {
    const cmd = (input as Record<string, unknown>)?.command as string
    return cmd ? `Bash: ${cmd}` : null
  },
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * Bash tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 与 legacy BashTool 并行：
 * - legacy BashTool: ToolDefinition，继续通过 ToolRegistryService 注册（向后兼容）
 * - V2 BashToolV2: ToolV2，通过 LocationRegistry 注册（Task 14）
 *
 * V2 execute 内部调用 legacy execute（保留业务逻辑）。
 * 未集成 ManagedFiles（bash output 已有 MAX_CAPTURE_BYTES 截断）。
 */
export const BashToolV2: ToolV2<typeof BashInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: BashInput,
  execute,
})