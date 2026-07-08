import { exec } from "node:child_process"
import { Effect, Schema } from "effect"
import { BashInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"
import { SandboxService } from "../../security/sandbox"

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
 * 校验命令（黑名单/提权/命令替换/破坏性 rm 等）。SandboxService 未装配时
 * 返回 None，降级为原有行为（graceful degradation）。
 */

export const name = "bash"
export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000
export const MAX_TIMEOUT_MS = 10 * 60 * 1000
export const MAX_CAPTURE_BYTES = 1024 * 1024

export const description = `Execute one shell command string with the host user's filesystem, process, and network authority. Working directory defaults to the tool context's workdir or process.cwd(). Timeout is in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}). Uses /bin/sh on POSIX and cmd.exe on Windows.`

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

const decodeInput = (raw: unknown): Effect.Effect<BashInputType, ToolError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(BashInput)(raw),
    catch: (err) => ToolError.validation(name, `Invalid bash input: ${String(err)}`),
  })

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const timeout = input.timeout ?? DEFAULT_TIMEOUT_MS
    const cwd = input.workdir ?? ctx.workdir ?? process.cwd()

    // Task 3.1.1 (S7): 命令过滤前置校验。SandboxService 未装配时跳过（降级）。
    const sandboxOpt = yield* Effect.serviceOption(SandboxService)
    if (sandboxOpt._tag === "Some") {
      const cmdCheck = yield* sandboxOpt.value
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

export const BashTool: ToolDefinition = { name, description, inputSchema: toInputSchema(BashInput), execute }