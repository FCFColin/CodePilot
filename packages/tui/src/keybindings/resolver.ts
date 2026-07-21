// @codepilot/tui — keybindings 命令解析 (Task 28 / P1-1 基础版)
//
// 设计:
// - resolveCommand(binding) 将 KeyBinding 解析为可执行的 CommandResult
// - 基础版不引入命令注册系统 (Task 29 由 keymap/ 改造时桥接)
// - resolver 职责: 校验 command 非空 + 透传 args + 保留 binding 引用
// - 调用方 (keymap/) 收到 CommandResult 后, 按 command 字段查找 handler 执行
//
// 解析规则:
// - binding.command 为空字符串 → CommandResolveError
// - binding.command 不含 "." → CommandResolveError (命令名格式非法)
// - 其他 → 返回 CommandResult

import { Effect } from 'effect';
import { CommandResolveError, type KeyBinding } from './schema';

// ============================================================================
// CommandResult — 解析结果
// ============================================================================

/**
 * Keybinding 解析为可执行命令的结果.
 *
 * 字段说明:
 * - command: 命令名 (如 "app.exit" / "command.palette.show")
 * - args:    命令参数 (透传自 binding.args, 调用方按需消费)
 * - binding: 原始 KeyBinding 引用 (调试 / 日志用)
 *
 * 调用方收到 CommandResult 后, 应根据 command 字段查找 handler 执行:
 * ```ts
 * const result = yield* resolveCommand(binding)
 * const handler = commandRegistry.get(result.command)
 * if (handler) await handler(result.args)
 * ```
 */
export interface CommandResult {
  readonly command: string;
  readonly args?: unknown;
  readonly binding: KeyBinding;
}

// ============================================================================
// resolveCommand — 主解析函数
// ============================================================================

/**
 * 将 KeyBinding 解析为 CommandResult.
 *
 * 校验规则:
 * - command 非空字符串
 * - command 至少包含一个 "." (命名空间分隔, 如 "app.exit")
 *
 * @param binding - 待解析的 KeyBinding
 * @returns Effect<CommandResult, CommandResolveError>
 */
export function resolveCommand(
  binding: KeyBinding,
): Effect.Effect<CommandResult, CommandResolveError> {
  return Effect.gen(function* () {
    const command = binding.command.trim();

    if (command.length === 0) {
      yield* Effect.fail(
        new CommandResolveError({
          message: `KeyBinding command 为空 (key="${binding.key}")`,
          command: binding.command,
        }),
      );
    }

    if (!command.includes('.')) {
      yield* Effect.fail(
        new CommandResolveError({
          message: `KeyBinding command 格式非法, 应包含命名空间分隔符 "." (command="${binding.command}", key="${binding.key}")`,
          command: binding.command,
        }),
      );
    }

    return {
      command,
      ...(binding.args !== undefined ? { args: binding.args } : {}),
      binding,
    } as CommandResult;
  });
}

// ============================================================================
// resolveAll — 批量解析
// ============================================================================

/**
 * 批量解析 bindings, 收集所有错误 (而非遇错即停).
 *
 * 适用于启动时校验: 即使部分 binding 非法, 仍返回有效部分.
 *
 * @param bindings - 待解析的 KeyBinding 数组
 * @returns Effect<{ ok: CommandResult[]; errors: CommandResolveError[] }, never>
 *          错误通道为 never (错误收集到 errors 数组, 不 fail)
 */
export function resolveAll(bindings: ReadonlyArray<KeyBinding>): Effect.Effect<
  {
    readonly ok: ReadonlyArray<CommandResult>;
    readonly errors: ReadonlyArray<CommandResolveError>;
  },
  never
> {
  return Effect.sync(() => {
    const ok: CommandResult[] = [];
    const errors: CommandResolveError[] = [];
    for (const binding of bindings) {
      const result = Effect.runSync(Effect.either(resolveCommand(binding)));
      if (result._tag === 'Right') {
        ok.push(result.right);
      } else {
        errors.push(result.left);
      }
    }
    return { ok, errors };
  });
}
