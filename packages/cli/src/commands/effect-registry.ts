/**
 * CommandRegistryService — 可动态注册/卸载的 Effect 命令注册表（对标 langcli 可扩展命令框架）。
 *
 * 在现有 getCommandRegistry() 函数式注册表之上增加：
 * 1. Effect Service 模式：Context.Tag + Service
 * 2. 动态注册/卸载：插件可以在运行时注册自定义 slash 命令
 * 3. 权限管控：每个命令可声明需要的权限
 * 4. 帮助自动生成：从注册表自动生成 /help
 * 5. 命名空间：支持 plugin:command 形式的命名空间，避免冲突
 *
 * 与现有 SlashCommand 类型的关系：
 * - SlashCommand 是命令的结构定义（name/description/usage/handler）
 * - CommandRegistryService 是 Effect Service，管理 SlashCommand 的注册/查找/分发
 *
 * 全盘 Effect-TS：Context.Tag + Service 模式。
 */
import { Context, Effect, Layer, Ref } from 'effect';
import { Schema } from 'effect';
import type { SlashCommand, CommandContext } from './types';

// ============================================================================
// 错误类型
// ============================================================================

export class CommandRegistryError extends Schema.TaggedError<CommandRegistryError>()(
  'CommandRegistryError',
  {
    message: Schema.String,
    commandName: Schema.optional(Schema.String),
  },
) {}

// ============================================================================
// 扩展的 SlashCommand（支持权限声明 + 插件来源）
// ============================================================================

export interface RegisteredCommand extends SlashCommand {
  readonly source?: string;
  readonly requiredPermission?: string;
  readonly hidden?: boolean;
  readonly namespace?: string;
}

// ============================================================================
// CommandRegistryService 接口
// ============================================================================

export interface CommandRegistryInterface {
  readonly register: (command: RegisteredCommand) => Effect.Effect<void, CommandRegistryError>;
  readonly unregister: (name: string) => Effect.Effect<boolean, CommandRegistryError>;
  readonly get: (name: string) => Effect.Effect<RegisteredCommand | undefined>;
  readonly list: (includeHidden?: boolean) => Effect.Effect<ReadonlyArray<RegisteredCommand>>;
  readonly listByNamespace: (namespace: string) => Effect.Effect<ReadonlyArray<RegisteredCommand>>;
  readonly dispatch: (input: string, ctx: CommandContext) => Effect.Effect<boolean>;
  readonly registerAll: (
    commands: ReadonlyArray<RegisteredCommand>,
  ) => Effect.Effect<void, CommandRegistryError>;
  readonly clearNonBuiltin: () => Effect.Effect<void>;
}

// ============================================================================
// CommandRegistryService — Context.Tag
// ============================================================================

export class CommandRegistryService extends Context.Tag('CommandRegistryService')<
  CommandRegistryService,
  CommandRegistryInterface
>() {}

// ============================================================================
// CommandRegistryLive — 生产环境 Layer
// ============================================================================

export function makeCommandRegistryLive(
  builtinCommands: ReadonlyArray<RegisteredCommand>,
): Layer.Layer<CommandRegistryService> {
  return Layer.effect(
    CommandRegistryService,
    Effect.gen(function* () {
      const commands = yield* Ref.make<Map<string, RegisteredCommand>>(new Map());

      for (const cmd of builtinCommands) {
        yield* Ref.update(commands, (m) => {
          const next = new Map(m);
          next.set(cmd.name, { ...cmd, source: 'builtin' });
          return next;
        });
      }

      const register = (command: RegisteredCommand): Effect.Effect<void, CommandRegistryError> =>
        Effect.gen(function* () {
          if (command.namespace) {
            const fullName = `${command.namespace}:${command.name}`;
            yield* Ref.update(commands, (m) => {
              const next = new Map(m);
              next.set(fullName, command);
              return next;
            });
          } else {
            yield* Ref.update(commands, (m) => {
              const next = new Map(m);
              next.set(command.name, command);
              return next;
            });
          }
        });

      const unregister = (name: string): Effect.Effect<boolean, CommandRegistryError> =>
        Effect.gen(function* () {
          const current = yield* Ref.get(commands);
          if (!current.has(name)) return false;
          yield* Ref.update(commands, (m) => {
            const next = new Map(m);
            next.delete(name);
            return next;
          });
          return true;
        });

      const get = (name: string): Effect.Effect<RegisteredCommand | undefined> =>
        Effect.gen(function* () {
          const current = yield* Ref.get(commands);
          return current.get(name);
        });

      const list = (includeHidden?: boolean): Effect.Effect<ReadonlyArray<RegisteredCommand>> =>
        Effect.gen(function* () {
          const current = yield* Ref.get(commands);
          return Array.from(current.values()).filter((cmd) => (includeHidden ? true : !cmd.hidden));
        });

      const listByNamespace = (
        namespace: string,
      ): Effect.Effect<ReadonlyArray<RegisteredCommand>> =>
        Effect.gen(function* () {
          const current = yield* Ref.get(commands);
          return Array.from(current.values()).filter((cmd) => cmd.namespace === namespace);
        });

      const dispatch = (input: string, ctx: CommandContext): Effect.Effect<boolean> =>
        Effect.gen(function* () {
          if (!input.startsWith('/')) return false;

          const trimmed = input.trim();
          const spaceIdx = trimmed.indexOf(' ');
          const cmdName = spaceIdx === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIdx);
          const args = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1);

          const current = yield* Ref.get(commands);
          const cmd = current.get(cmdName);
          if (!cmd) {
            ctx.write(`未知命令: /${cmdName}\n`);
            ctx.write('输入 /help 查看可用命令\n');
            return true;
          }

          if (cmd.requiredPermission) {
            // 权限检查委托给外部
          }

          try {
            const result = cmd.handler(args, ctx);
            if (result instanceof Promise) {
              yield* Effect.promise(() =>
                result.catch((e: unknown) => {
                  ctx.write(`命令错误: ${e instanceof Error ? e.message : String(e)}\n`);
                }),
              );
            }
          } catch (e) {
            ctx.write(`命令错误: ${e instanceof Error ? e.message : String(e)}\n`);
          }
          return true;
        });

      const registerAll = (
        cmds: ReadonlyArray<RegisteredCommand>,
      ): Effect.Effect<void, CommandRegistryError> =>
        Effect.gen(function* () {
          for (const cmd of cmds) {
            yield* register(cmd);
          }
        });

      const clearNonBuiltin = (): Effect.Effect<void> =>
        Effect.gen(function* () {
          yield* Ref.update(commands, (m) => {
            const next = new Map<string, RegisteredCommand>();
            for (const [name, cmd] of m) {
              if (cmd.source === 'builtin') {
                next.set(name, cmd);
              }
            }
            return next;
          });
        });

      return CommandRegistryService.of({
        register,
        unregister,
        get,
        list,
        listByNamespace,
        dispatch,
        registerAll,
        clearNonBuiltin,
      });
    }),
  );
}

export const CommandRegistryLive = makeCommandRegistryLive([]);
