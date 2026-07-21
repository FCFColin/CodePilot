import { Effect, Schema } from 'effect';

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
export const COMMAND_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function validateCommandName(name: string): boolean {
  return COMMAND_NAME_PATTERN.test(name);
}

/** 命令执行结果。`shouldExit=true` 表示 REPL 应退出（/quit）。 */
export interface CommandResult {
  readonly shouldExit: boolean;
  /** 给 UI 展示的可选消息；为空时 UI 不输出。 */
  readonly message?: string;
}

/** 命令定义：注册到 CommandService 的最小描述单元。 */
export interface CommandDef {
  readonly name: string;
  readonly description: string;
  readonly aliases?: readonly string[];
  /**
   * 命令处理器。接收原始 args 字符串（slash 后的全部参数），返回
   * Effect<CommandResult, CommandError>。所需依赖通过 Effect context 注入。
   *
   * 环境类型为 any，因不同命令依赖不同 Service（LLMProviderRegistry / MemoryService 等），
   * 由调用方在 Effect.provide 时提供所需 Layer。
   */
  readonly handler: (args: string) => Effect.Effect<CommandResult, CommandError, any>;
}

/** CommandError 子类型标识。 */
export type CommandErrorTag =
  | 'CommandNotFoundError'
  | 'CommandExecutionError'
  | 'CommandRegistrationError'
  | 'CommandArgumentError';

/**
 * 命令错误变体。每个变体是独立的 Schema.TaggedError 类，
 * 通过 `CommandError` 联合类型组合。
 * `CommandError` const 提供向后兼容的工厂方法。
 */

export class CommandNotFoundError extends Schema.TaggedError<CommandNotFoundError>()(
  'CommandNotFoundError',
  {
    commandName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

export class CommandExecutionError extends Schema.TaggedError<CommandExecutionError>()(
  'CommandExecutionError',
  {
    commandName: Schema.optional(Schema.String),
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

export class CommandRegistrationError extends Schema.TaggedError<CommandRegistrationError>()(
  'CommandRegistrationError',
  {
    commandName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

export class CommandArgumentError extends Schema.TaggedError<CommandArgumentError>()(
  'CommandArgumentError',
  {
    commandName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

/** 联合类型：所有命令错误变体。 */
export type CommandError =
  CommandNotFoundError | CommandExecutionError | CommandRegistrationError | CommandArgumentError;

/** 向后兼容的工厂方法——所有现有调用点继续工作。 */
export const CommandError = {
  notFound: (name: string): CommandNotFoundError =>
    new CommandNotFoundError({ message: `Command not found: ${name}`, commandName: name }),
  execution: (name: string, message: string, cause?: unknown): CommandExecutionError =>
    new CommandExecutionError({ message, commandName: name, cause }),
  registration: (name: string, message: string): CommandRegistrationError =>
    new CommandRegistrationError({ message, commandName: name }),
  argument: (name: string, message: string): CommandArgumentError =>
    new CommandArgumentError({ message, commandName: name }),
};

/** 便利构造器：退出 REPL。 */
export const exitResult = (message?: string): CommandResult => ({
  shouldExit: true,
  message,
});

/** 便利构造器：继续 REPL。 */
export const continueResult = (message?: string): CommandResult => ({
  shouldExit: false,
  message,
});
