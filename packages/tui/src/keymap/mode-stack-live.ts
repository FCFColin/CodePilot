// @codepilot/tui — keymap mode stack: Live 实现
//
// 从 mode-stack.ts 拆分（Task 6.4）：分离 4 个 Service 的 Live 工厂与组合 Layer。
// 全盘 Effect-TS（ADR-024）：Layer.effect + Ref。

import { Effect, Layer, Ref } from 'effect';
import {
  BASE_MODE,
  type ModeStackEntry,
  type LeaderKeyResult,
  type LeaderKeyState,
  type BindingProvider,
  type CommandEntry,
  CommandPaletteError,
  ModeStackService,
  LeaderKeyService,
  WhichKeyService,
  CommandPaletteService,
} from './mode-stack-types';
import { keysEqual, isPrefix, paletteFuzzyMatch, paletteFuzzyScore } from './mode-stack-internal';

// ============================================================================
// Live 工厂：ModeStackService
// ============================================================================

/**
 * makeModeStackLive — ModeStackService Live 实现。
 *
 * 状态：Ref<ReadonlyArray<ModeStackEntry>>，初始化为 [base entry]。
 * pop 时栈仅剩 base entry 返回 undefined（不弹出 base）。
 */
export const makeModeStackLive = Layer.effect(
  ModeStackService,
  Effect.gen(function* () {
    const stackRef = yield* Ref.make<ReadonlyArray<ModeStackEntry>>([
      { mode: BASE_MODE, enteredAt: Date.now() },
    ]);

    return ModeStackService.of({
      current: () =>
        Effect.gen(function* () {
          const stack = yield* Ref.get(stackRef);
          const top = stack[stack.length - 1];
          return top ? top.mode : BASE_MODE;
        }),

      push: (mode, context) =>
        Effect.gen(function* () {
          const entry: ModeStackEntry = {
            mode,
            enteredAt: Date.now(),
            ...(context ? { context } : {}),
          };
          yield* Ref.update(stackRef, (s) => [...s, entry]);
        }),

      pop: () =>
        Effect.gen(function* () {
          const stack = yield* Ref.get(stackRef);
          if (stack.length <= 1) return undefined;
          const top = stack[stack.length - 1]!;
          yield* Ref.update(stackRef, (s) => s.slice(0, -1));
          return top.mode;
        }),

      reset: () =>
        Effect.gen(function* () {
          yield* Ref.set(stackRef, [{ mode: BASE_MODE, enteredAt: Date.now() }]);
        }),

      stack: () => Ref.get(stackRef),
    });
  }),
);

// ============================================================================
// Live 工厂：LeaderKeyService
// ============================================================================

/**
 * makeLeaderKeyLive — LeaderKeyService Live 实现。
 *
 * 状态：
 * - Ref<boolean> active
 * - Ref<ReadonlyArray<string>> keys
 * - Ref<LeaderKeyResult | undefined> lastResult
 * - Ref<BindingProvider> bindingProvider（默认返回 []）
 *
 * 订阅：listeners Set，状态变化时同步触发。
 */
export const makeLeaderKeyLive = Layer.effect(
  LeaderKeyService,
  Effect.gen(function* () {
    const activeRef = yield* Ref.make<boolean>(false);
    const keysRef = yield* Ref.make<ReadonlyArray<string>>([]);
    const lastResultRef = yield* Ref.make<LeaderKeyResult | undefined>(undefined);
    const bindingProviderRef = yield* Ref.make<BindingProvider>(() => []);

    const listeners = new Set<(state: LeaderKeyState) => void>();

    const buildState = Effect.gen(function* () {
      const active = yield* Ref.get(activeRef);
      const keys = yield* Ref.get(keysRef);
      const lastResult = yield* Ref.get(lastResultRef);
      const state: LeaderKeyState = {
        active,
        keys,
        ...(lastResult !== undefined ? { lastResult } : {}),
      };
      return state;
    });

    const notify = Effect.gen(function* () {
      const state = yield* buildState;
      for (const cb of listeners) {
        try {
          cb(state);
        } catch {
          // 忽略 listener 抛出的错误，避免单个 listener 阻断其他订阅者
        }
      }
    });

    const resetState = Effect.gen(function* () {
      yield* Ref.set(activeRef, false);
      yield* Ref.set(keysRef, []);
    });

    return LeaderKeyService.of({
      isActive: () => Ref.get(activeRef),

      startSequence: () =>
        Effect.gen(function* () {
          yield* Ref.set(activeRef, true);
          yield* Ref.set(keysRef, []);
          yield* Ref.set(lastResultRef, undefined);
          yield* notify;
        }),

      acceptKey: (key) =>
        Effect.gen(function* () {
          const active = yield* Ref.get(activeRef);
          if (!active) {
            const result: LeaderKeyResult = { _tag: 'cancelled' };
            yield* Ref.set(lastResultRef, result);
            yield* notify;
            return result;
          }

          const currentKeys = yield* Ref.get(keysRef);
          const newKeys = [...currentKeys, key];

          const provider = yield* Ref.get(bindingProviderRef);
          const bindings = provider();

          // 完整匹配：keys 完全等于某 binding 的完整序列
          const fullMatch = bindings.find((b) => keysEqual(b.keys, newKeys));
          if (fullMatch) {
            const result: LeaderKeyResult = { _tag: 'matched', command: fullMatch.command };
            yield* Ref.set(lastResultRef, result);
            yield* resetState;
            yield* notify;
            return result;
          }

          // 部分匹配：newKeys 是某 binding 的前缀
          const hasPartialMatch = bindings.some((b) => isPrefix(newKeys, b.keys));
          if (hasPartialMatch) {
            const result: LeaderKeyResult = { _tag: 'pending', keys: newKeys };
            yield* Ref.set(keysRef, newKeys);
            yield* Ref.set(lastResultRef, result);
            yield* notify;
            return result;
          }

          // 无匹配
          const result: LeaderKeyResult = { _tag: 'noMatch', keys: newKeys };
          yield* Ref.set(lastResultRef, result);
          yield* resetState;
          yield* notify;
          return result;
        }),

      cancel: () =>
        Effect.gen(function* () {
          yield* Ref.set(lastResultRef, { _tag: 'cancelled' } as LeaderKeyResult);
          yield* resetState;
          yield* notify;
        }),

      pendingKeys: () => Ref.get(keysRef),

      getState: () => buildState,

      subscribe: (cb) => {
        listeners.add(cb);
        // 立即触发一次，发送当前状态
        Effect.runSync(
          Effect.gen(function* () {
            const state = yield* buildState;
            return state;
          }).pipe(Effect.flatMap((state) => Effect.sync(() => cb(state)))),
        );
        return () => {
          listeners.delete(cb);
        };
      },
    });
  }),
);

// ============================================================================
// Live 工厂：WhichKeyService
// ============================================================================

/**
 * makeWhichKeyLive — WhichKeyService Live 实现。
 *
 * 状态：Ref<BindingProvider>，默认返回 []。
 * getEntries(prefix) 过滤 bindings，返回 keys.length === prefix.length + 1
 * 且 keys 前 prefix.length 个元素与 prefix 相等的候选。
 */
export const makeWhichKeyLive = Layer.effect(
  WhichKeyService,
  Effect.gen(function* () {
    const providerRef = yield* Ref.make<BindingProvider>(() => []);

    return WhichKeyService.of({
      registerProvider: (provider) => Ref.set(providerRef, provider),

      getEntries: (prefix) =>
        Effect.gen(function* () {
          const provider = yield* Ref.get(providerRef);
          const bindings = provider();
          return bindings.filter(
            (b) => b.keys.length === prefix.length + 1 && isPrefix(prefix, b.keys),
          );
        }),

      listBindings: () =>
        Effect.gen(function* () {
          const provider = yield* Ref.get(providerRef);
          return provider();
        }),
    });
  }),
);

// ============================================================================
// Live 工厂：CommandPaletteService
// ============================================================================

/**
 * makeCommandPaletteLive — CommandPaletteService Live 实现。
 *
 * 状态：
 * - Ref<boolean> open
 * - Ref<Map<string, CommandEntry>> commands
 *
 * 模糊过滤：与 CommandPalette.tsx fuzzyScore 算法一致，
 * 按 score 降序、id 升序排序，最多返回 20 条。
 */
export const makeCommandPaletteLive = Layer.effect(
  CommandPaletteService,
  Effect.gen(function* () {
    const openRef = yield* Ref.make<boolean>(false);
    const cmdsRef = yield* Ref.make<Map<string, CommandEntry>>(new Map());

    return CommandPaletteService.of({
      isOpen: () => Ref.get(openRef),

      openPalette: () => Ref.set(openRef, true),

      closePalette: () => Ref.set(openRef, false),

      togglePalette: () => Ref.update(openRef, (v) => !v),

      registerCommand: (cmd) =>
        Ref.update(cmdsRef, (m) => {
          const next = new Map(m);
          next.set(cmd.id, cmd);
          return next;
        }),

      unregisterCommand: (id) =>
        Ref.update(cmdsRef, (m) => {
          if (!m.has(id)) return m;
          const next = new Map(m);
          next.delete(id);
          return next;
        }),

      listCommands: () =>
        Effect.gen(function* () {
          const m = yield* Ref.get(cmdsRef);
          return Array.from(m.values());
        }),

      filterCommands: (query) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(cmdsRef);
          const all = Array.from(m.values());
          const target = (c: CommandEntry): string =>
            `${c.id} ${c.title} ${c.description ?? ''} ${c.category ?? ''} ${c.shortcut ?? ''}`;
          return all
            .filter((c) => paletteFuzzyMatch(query, target(c)))
            .map((c) => ({ cmd: c, score: paletteFuzzyScore(query, target(c)) }))
            .sort((a, b) => b.score - a.score || a.cmd.id.localeCompare(b.cmd.id))
            .map((entry) => entry.cmd)
            .slice(0, 20);
        }),

      runCommand: (id) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(cmdsRef);
          const cmd = m.get(id);
          if (!cmd) {
            return yield* Effect.fail(
              CommandPaletteError.make({
                message: `Command not found: ${id}`,
                commandId: id,
              }),
            );
          }
          yield* cmd.run();
        }),
    });
  }),
);

// ============================================================================
// 组合 Live Layer
// ============================================================================

/**
 * ModeStackKeymapLive — 组合 4 个 service 的 Live Layer。
 *
 * 用法：
 *   Effect.provide(program, ModeStackKeymapLive)
 *
 * 依赖：无（4 个 service 均无外部 Effect 依赖）。
 */
export const ModeStackKeymapLive = Layer.mergeAll(
  makeModeStackLive,
  makeLeaderKeyLive,
  makeWhichKeyLive,
  makeCommandPaletteLive,
);
