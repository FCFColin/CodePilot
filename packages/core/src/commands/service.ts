import { Context, Effect } from 'effect';
import type { CommandDef, CommandError, CommandResult } from './types';

/**
 * CommandService — 命令注册中心 Service。
 *
 * 对应 Python `src/codepilot/commands/__init__.py` 中聚合的 9 个 Commands 类，
 * 但统一为单一 Service 接口（参考 OpenCode `command.ts` 的 Interface 模式）。
 *
 * 设计要点：
 * - `dispatch(name, args)` 替代 Python 的 `app_commands.dispatch(slash_input)`
 * - `register(cmd)` 替代 Python 中各 Commands 类在 App 中被实例化并绑定的过程
 * - 命令查找支持别名（aliases），失败返回 CommandError.notFound
 * - 依赖通过 Effect context 注入到 handler，无需 Python 的 CommandContext dataclass
 *
 * ADR-024 (全盘 Effect-TS)：所有方法返回 Effect。
 */
export interface CommandServiceInterface {
  /** 注册命令。同名覆盖。 */
  readonly register: (cmd: CommandDef) => Effect.Effect<void, CommandError>;
  /** 注销命令。不存在则 no-op。 */
  readonly unregister: (name: string) => Effect.Effect<void, CommandError>;
  /** 按名称或别名查找命令（未找到失败 CommandNotFoundError）。 */
  readonly get: (name: string) => Effect.Effect<CommandDef, CommandError>;
  /** 列出所有已注册命令。 */
  readonly list: () => Effect.Effect<ReadonlyArray<CommandDef>, CommandError>;
  /**
   * 分发并执行命令。`name` 可以是命令名或别名。args 为 slash 后的原始字符串。
   * handler 内部错误被包装为 CommandExecutionError。
   *
   * 环境类型为 any，因不同命令依赖不同 Service（由调用方在 Effect.provide 时提供）。
   */
  readonly dispatch: (
    name: string,
    args?: string,
  ) => Effect.Effect<CommandResult, CommandError, any>;
}

export class CommandService extends Context.Tag('CommandService')<
  CommandService,
  CommandServiceInterface
>() {}
