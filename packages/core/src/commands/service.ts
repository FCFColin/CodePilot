// CommandV2 Service (Task 2.2)
// 参考 opencode command.ts：Map + 草稿事务。本项目用 Ref<Map> + Effect 仿写。
import { Context, Effect, Layer, Ref, Schema } from 'effect';
import type { CommandInfo } from './types';

export class DuplicateCommand extends Schema.TaggedError<DuplicateCommand>()(
  'DuplicateCommand',
  { name: Schema.String },
) {}

export class CommandNotFound extends Schema.TaggedError<CommandNotFound>()(
  'CommandNotFound',
  { name: Schema.String },
) {}

/** 草稿事务接口：transform 回调内对工作副本读写，成功后原子提交。 */
export interface CommandDraft {
  readonly get: (name: string) => CommandInfo | undefined;
  readonly list: () => ReadonlyArray<CommandInfo>;
  readonly set: (info: CommandInfo) => Effect.Effect<void, DuplicateCommand>;
  readonly update: (name: string, info: Partial<CommandInfo>) => Effect.Effect<void, CommandNotFound>;
  readonly remove: (name: string) => Effect.Effect<void, CommandNotFound>;
}

export interface CommandV2Interface {
  readonly get: (name: string) => Effect.Effect<CommandInfo | undefined>;
  readonly list: () => Effect.Effect<ReadonlyArray<CommandInfo>>;
  readonly register: (info: CommandInfo) => Effect.Effect<void, DuplicateCommand>;
  readonly update: (name: string, info: Partial<CommandInfo>) => Effect.Effect<void, CommandNotFound>;
  readonly remove: (name: string) => Effect.Effect<void, CommandNotFound>;
  readonly transform: <A, E, R>(
    f: (draft: CommandDraft) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | DuplicateCommand | CommandNotFound, R>;
}

export class CommandV2 extends Context.Tag('CommandV2')<CommandV2, CommandV2Interface>() {}

export const CommandV2Live = Layer.effect(
  CommandV2,
  Effect.gen(function* () {
    const commandsRef = yield* Ref.make<Map<string, CommandInfo>>(new Map());
    return CommandV2.of({
      get: (name) => Effect.map(Ref.get(commandsRef), (m) => m.get(name)),
      list: () => Effect.map(Ref.get(commandsRef), (m) => Array.from(m.values())),
      register: (info) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(commandsRef);
          if (map.has(info.name)) yield* Effect.fail(new DuplicateCommand({ name: info.name }));
          yield* Ref.set(commandsRef, new Map(map).set(info.name, info));
        }),
      update: (name, info) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(commandsRef);
          const existing = map.get(name);
          if (!existing) yield* Effect.fail(new CommandNotFound({ name }));
          yield* Ref.set(commandsRef, new Map(map).set(name, { ...existing, ...info, name }));
        }),
      remove: (name) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(commandsRef);
          if (!map.has(name)) yield* Effect.fail(new CommandNotFound({ name }));
          const next = new Map(map);
          next.delete(name);
          yield* Ref.set(commandsRef, next);
        }),

      transform: <A, E, R>(
        f: (draft: CommandDraft) => Effect.Effect<A, E, R>,
      ): Effect.Effect<A, E | DuplicateCommand | CommandNotFound, R> =>
        Effect.gen(function* () {
          const working = new Map(yield* Ref.get(commandsRef));
          const draft: CommandDraft = {
            get: (n) => working.get(n),
            list: () => Array.from(working.values()),
            set: (info) =>
              Effect.gen(function* () {
                if (working.has(info.name))
                  yield* Effect.fail(new DuplicateCommand({ name: info.name }));
                working.set(info.name, info);
              }),
            update: (n, p) =>
              Effect.gen(function* () {
                const ex = working.get(n);
                if (!ex) yield* Effect.fail(new CommandNotFound({ name: n }));
                working.set(n, { ...ex, ...p, name: n });
              }),
            remove: (n) =>
              Effect.gen(function* () {
                if (!working.has(n)) yield* Effect.fail(new CommandNotFound({ name: n }));
                working.delete(n);
              }),
          };
          const result = yield* f(draft);
          yield* Ref.set(commandsRef, working);
          return result;
        }),
    });
  }),
);
