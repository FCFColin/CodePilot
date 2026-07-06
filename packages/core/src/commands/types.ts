import { Effect } from "effect"

/**
 * Commands 模块类型定义。
 *
 * 设计参考：
 * - Python `src/codepilot/commands/` (basic/debug/mcp/memory/plan/provider/
 *   security/session/worktree + _context.py)
 * - OpenCode `command.ts` (Service + Interface)
 * - ADR-024 (全盘 Effect-TS)：所有命令 I/O 走 Effect
 *
 * Python 的 9 个 Commands 类 (BasicCommands/DebugCommands/MCPCommands/
 * MemoryCommands/PlanCommands/ProviderCommands/SecurityCommands/
 * SessionCommands/WorktreeCommands) 在 TS 中统一为 CommandDef 数据结构 +
 * CommandService 注册中心。每个命令的 handler 返回 Effect<CommandResult,
 * CommandError>，依赖通过 Effect context 注入（yield* ApprovalService 等），
 * 无需像 Python 那样手动构造 CommandContext dataclass。
 */

/** 有效命令名：ASCII 字母开头，长度 1-63，允许 alnum/underscore/dash。 */
export const COMMAND_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

export function validateCommandName(name: string): boolean {
  return COMMAND_NAME_PATTERN.test(name)
}

/** 命令执行结果。`shouldExit=true` 表示 REPL 应退出（/quit）。 */
export interface CommandResult {
  readonly shouldExit: boolean
  /** 给 UI 展示的可选消息；为空时 UI 不输出。 */
  readonly message?: string
}

/** 命令定义：注册到 CommandService 的最小描述单元。 */
export interface CommandDef {
  readonly name: string
  readonly description: string
  readonly aliases?: readonly string[]
  /**
   * 命令处理器。接收原始 args 字符串（slash 后的全部参数），返回
   * Effect<CommandResult, CommandError>。所需依赖通过 Effect context 注入。
   */
  readonly handler: (args: string) => Effect.Effect<CommandResult, CommandError>
}

/** CommandError 子类型标识。 */
export type CommandErrorTag =
  | "CommandNotFoundError"
  | "CommandExecutionError"
  | "CommandRegistrationError"
  | "CommandArgumentError"

/**
 * 命令错误类。沿用项目惯例（ToolError/DbError）的 `_tag` discriminator，
 * 便于在 Effect.catchAll 中按 _tag 分支。
 */
export class CommandError {
  readonly _tag: CommandErrorTag
  readonly commandName?: string
  readonly message: string
  readonly cause?: unknown

  constructor(
    _tag: CommandErrorTag,
    message: string,
    opts?: { commandName?: string; cause?: unknown },
  ) {
    this._tag = _tag
    this.message = message
    this.commandName = opts?.commandName
    this.cause = opts?.cause
  }

  static notFound(name: string): CommandError {
    return new CommandError("CommandNotFoundError", `Command not found: ${name}`, {
      commandName: name,
    })
  }
  static execution(name: string, message: string, cause?: unknown): CommandError {
    return new CommandError("CommandExecutionError", message, {
      commandName: name,
      cause,
    })
  }
  static registration(name: string, message: string): CommandError {
    return new CommandError("CommandRegistrationError", message, { commandName: name })
  }
  static argument(name: string, message: string): CommandError {
    return new CommandError("CommandArgumentError", message, { commandName: name })
  }
}

/** 便利构造器：退出 REPL。 */
export const exitResult = (message?: string): CommandResult => ({
  shouldExit: true,
  message,
})

/** 便利构造器：继续 REPL。 */
export const continueResult = (message?: string): CommandResult => ({
  shouldExit: false,
  message,
})
