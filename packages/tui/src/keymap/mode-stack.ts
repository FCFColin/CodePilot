// @codepilot/tui — keymap mode stack (P1-4 基础版)
//
// 范围（基础版，不追求完整 mode stack）：
// - ModeStackService：mode 栈管理（current / push / pop / reset / stack）
// - LeaderKeyService：leader key 状态机 + 订阅接口（acceptKey / cancel / subscribe）
// - WhichKeyService：候选 bindings 查询（registerProvider / getEntries）
// - CommandPaletteService：palette 显示状态 + 命令注册 + 模糊过滤 + 派发
//
// 全盘 Effect-TS（ADR-024）：Context.Tag + Layer.effect + Ref + Schema.TaggedError
// Service 接口不依赖 SolidJS；订阅通过同步回调 cb 暴露，组件侧自行包装为 signal。
//
// 设计要点：
// - BASE_MODE 与 commands.ts CODEPILOT_BASE_MODE 对齐，避免 mode 字面量分裂
// - LeaderKeyService.subscribe 同步返回取消订阅函数（listener 是 side-effect，
//   不应被 Effect 纯净计算捕获），便于组件直接订阅
// - WhichKeyService 通过 BindingProvider 注入 leader bindings，避免与
//   keybindings.ts DEFAULT_KEYBINDINGS 直接耦合
// - CommandPaletteService 自带模糊匹配（与 CommandPalette.tsx fuzzyScore 算法一致）

import { Context, Effect, Layer, Ref, Schema } from 'effect';
import { CODEPILOT_BASE_MODE, LEADER_TOKEN } from './commands';

// ============================================================================
// 常量
// ============================================================================

/** base mode（与 commands.ts CODEPILOT_BASE_MODE 对齐） */
export const BASE_MODE: string = CODEPILOT_BASE_MODE;

/** leader token（与 commands.ts LEADER_TOKEN 对齐，用于解析 "leader>h>s" 形式） */
export const LEADER_KEY_TOKEN: string = LEADER_TOKEN;

/** 已知 mode 集合（与 DEFAULT_KEYBINDINGS mode 字段对齐） */
export type Mode =
  'base' | 'normal' | 'insert' | 'visual' | 'command' | 'search' | 'input' | 'dialog';

// ============================================================================
// Mode Stack 类型
// ============================================================================

/** mode stack 单条记录 */
export interface ModeStackEntry {
  readonly mode: string;
  readonly enteredAt: number;
  readonly context?: Readonly<Record<string, unknown>>;
}

// ============================================================================
// Leader Key 类型
// ============================================================================

/** leader key 完整状态快照（订阅回调接收此类型） */
export interface LeaderKeyState {
  /** 是否处于 leader 序列接收状态 */
  readonly active: boolean;
  /** 当前已接收的按键序列（leader token 不包含在内） */
  readonly keys: ReadonlyArray<string>;
  /** 最近一次 acceptKey 的结果 */
  readonly lastResult?: LeaderKeyResult;
}

/** acceptKey 返回结果 */
export type LeaderKeyResult =
  | { readonly _tag: 'pending'; readonly keys: ReadonlyArray<string> }
  | { readonly _tag: 'matched'; readonly command: string }
  | { readonly _tag: 'cancelled' }
  | { readonly _tag: 'noMatch'; readonly keys: ReadonlyArray<string> };

// ============================================================================
// WhichKey / Leader Binding 类型
// ============================================================================

/** leader binding：一个完整键序列到命令的映射 */
export interface LeaderBinding {
  /** 完整键序列，如 ["h", "s"] 对应 "leader>h>s" */
  readonly keys: ReadonlyArray<string>;
  /** 派发的命令名 */
  readonly command: string;
  /** 命令描述（可选，用于 which-key 面板展示） */
  readonly description?: string;
}

/** binding 提供器：返回所有 leader bindings（每次调用返回当前快照） */
export type BindingProvider = () => ReadonlyArray<LeaderBinding>;

// ============================================================================
// Command Palette 类型
// ============================================================================

/** palette 命令条目 */
export interface CommandEntry {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly category?: string;
  /** 触发键（如 "ctrl+p"） */
  readonly shortcut?: string;
  /** 执行命令 */
  readonly run: () => Effect.Effect<void, never, never>;
}

// ============================================================================
// 错误类型（Schema.TaggedError）
// ============================================================================

export class ModeStackError extends Schema.TaggedError<ModeStackError>()('ModeStackError', {
  message: Schema.String,
  reason: Schema.optional(Schema.String),
}) {}

export class LeaderKeyError extends Schema.TaggedError<LeaderKeyError>()('LeaderKeyError', {
  message: Schema.String,
}) {}

export class WhichKeyError extends Schema.TaggedError<WhichKeyError>()('WhichKeyError', {
  message: Schema.String,
}) {}

export class CommandPaletteError extends Schema.TaggedError<CommandPaletteError>()(
  'CommandPaletteError',
  {
    message: Schema.String,
    commandId: Schema.optional(Schema.String),
  },
) {}

// ============================================================================
// ModeStackService
// ============================================================================

/**
 * ModeStackService — mode 栈管理（P1-4 基础版）。
 *
 * 初始化时栈底为 base mode，push/pop 维护栈结构；
 * 栈空时 pop 返回 undefined（不抛错），current 始终回退到 BASE_MODE。
 */
export class ModeStackService extends Context.Tag('ModeStackService')<
  ModeStackService,
  {
    /** 当前 mode（栈顶；栈空时回退到 BASE_MODE） */
    readonly current: () => Effect.Effect<string, never, never>;
    /** 推入新 mode */
    readonly push: (
      mode: string,
      context?: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<void, never, never>;
    /** 弹出栈顶 mode，返回弹出的 mode（栈仅剩 base 或为空时返回 undefined） */
    readonly pop: () => Effect.Effect<string | undefined, never, never>;
    /** 重置到 base mode（清空栈，仅保留 base entry） */
    readonly reset: () => Effect.Effect<void, never, never>;
    /** 读取完整 mode 栈快照 */
    readonly stack: () => Effect.Effect<ReadonlyArray<ModeStackEntry>, never, never>;
  }
>() {}

// ============================================================================
// LeaderKeyService
// ============================================================================

/**
 * LeaderKeyService — leader key 状态机（P1-4 基础版）。
 *
 * 状态机：
 * - 初始：active=false, keys=[]
 * - startSequence：active=true, keys=[], lastResult=undefined
 * - acceptKey(key)：
 *   - 若 !active，返回 { _tag: "cancelled" }
 *   - 否则 keys = [...keys, key]，查询 bindings：
 *     - 完整匹配某 binding（keys 完全相等）：重置状态，返回 matched(command)
 *     - 部分匹配（keys 是某 binding 的前缀）：保留状态，返回 pending(keys)
 *     - 无匹配：重置状态，返回 noMatch(keys)
 * - cancel：active=false, keys=[], lastResult={ _tag: "cancelled" }
 *
 * 订阅：subscribe(cb) 同步注册 listener，状态变化时被调用。
 * listener 是 side-effect，不应被 Effect 纯净计算捕获，故返回 () => void。
 */
export class LeaderKeyService extends Context.Tag('LeaderKeyService')<
  LeaderKeyService,
  {
    /** 是否处于 leader 序列接收状态 */
    readonly isActive: () => Effect.Effect<boolean, never, never>;
    /** 启动序列（清空 pending keys，标记 active） */
    readonly startSequence: () => Effect.Effect<void, never, never>;
    /** 接收一个按键，返回结果（matched / pending / cancelled / noMatch） */
    readonly acceptKey: (key: string) => Effect.Effect<LeaderKeyResult, never, never>;
    /** 取消当前序列 */
    readonly cancel: () => Effect.Effect<void, never, never>;
    /** 当前 pending keys 快照 */
    readonly pendingKeys: () => Effect.Effect<ReadonlyArray<string>, never, never>;
    /** 当前完整状态快照 */
    readonly getState: () => Effect.Effect<LeaderKeyState, never, never>;
    /**
     * 订阅状态变化，返回取消订阅函数。
     * 立即触发一次（发送当前状态）。
     */
    readonly subscribe: (cb: (state: LeaderKeyState) => void) => () => void;
  }
>() {}

// ============================================================================
// WhichKeyService
// ============================================================================

/**
 * WhichKeyService — which-key 面板候选 bindings 查询（P1-4 基础版）。
 *
 * 通过 BindingProvider 注入 leader bindings，避免与 keybindings.ts 直接耦合。
 * getEntries(prefix) 返回以 prefix 开头且 keys.length === prefix.length + 1 的
 * 候选 bindings（即下一层可选 key）。
 */
export class WhichKeyService extends Context.Tag('WhichKeyService')<
  WhichKeyService,
  {
    /** 注册 binding 提供器（覆盖前次注册） */
    readonly registerProvider: (provider: BindingProvider) => Effect.Effect<void, never, never>;
    /** 返回以 prefix 开头的下一层候选 bindings */
    readonly getEntries: (
      prefix: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<LeaderBinding>, never, never>;
    /** 列出全部 leader bindings */
    readonly listBindings: () => Effect.Effect<ReadonlyArray<LeaderBinding>, never, never>;
  }
>() {}

// ============================================================================
// CommandPaletteService
// ============================================================================

/**
 * CommandPaletteService — command palette 集成（P1-4 基础版）。
 *
 * 管理 palette 显示状态 + 命令注册 + 模糊过滤 + 派发。
 * 模糊匹配算法与 components/CommandPalette.tsx 一致（fuzzyMatch + fuzzyScore）。
 * palette UI 渲染仍由 CommandPalette.tsx 组件负责，本 service 提供 Effect 接口。
 */
export class CommandPaletteService extends Context.Tag('CommandPaletteService')<
  CommandPaletteService,
  {
    /** palette 是否打开 */
    readonly isOpen: () => Effect.Effect<boolean, never, never>;
    /** 打开 palette */
    readonly openPalette: () => Effect.Effect<void, never, never>;
    /** 关闭 palette */
    readonly closePalette: () => Effect.Effect<void, never, never>;
    /** 切换 palette 开/关 */
    readonly togglePalette: () => Effect.Effect<void, never, never>;
    /** 注册命令（id 相同则覆盖） */
    readonly registerCommand: (cmd: CommandEntry) => Effect.Effect<void, never, never>;
    /** 注销命令 */
    readonly unregisterCommand: (id: string) => Effect.Effect<void, never, never>;
    /** 列出全部命令快照 */
    readonly listCommands: () => Effect.Effect<ReadonlyArray<CommandEntry>, never, never>;
    /** 按 query 模糊过滤命令（匹配 title / description / category / shortcut） */
    readonly filterCommands: (
      query: string,
    ) => Effect.Effect<ReadonlyArray<CommandEntry>, never, never>;
    /** 执行指定命令（按 id）；命令不存在或执行失败时返回 CommandPaletteError */
    readonly runCommand: (id: string) => Effect.Effect<void, CommandPaletteError, never>;
  }
>() {}

// ============================================================================
// 内部辅助：模糊匹配（与 CommandPalette.tsx 算法一致）
// ============================================================================

function isSubsequence(query: string, target: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) qi++;
  }
  return qi === query.length;
}

function paletteFuzzyMatch(query: string, target: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t.includes(q)) return true;
  return isSubsequence(q, t);
}

function paletteFuzzyScore(query: string, target: string): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t === q) return 100;
  if (t.startsWith(q)) return 50;
  if (t.includes(q)) return 25;
  return isSubsequence(q, t) ? 10 : -1;
}

// ============================================================================
// 内部辅助：leader binding 匹配
// ============================================================================

function keysEqual(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isPrefix(prefix: ReadonlyArray<string>, full: ReadonlyArray<string>): boolean {
  if (prefix.length >= full.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== full[i]) return false;
  }
  return true;
}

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

// ============================================================================
// 工具函数：解析 "leader>h>s" 形式的键序列
// ============================================================================

/**
 * 解析 "leader>h" / "leader>h>s" 形式的键序列为按键数组（去除 leader token）。
 *
 * 用于将 DEFAULT_KEYBINDINGS 中 "leader>h" 这种字符串转换为
 * LeaderBinding.keys = ["h"]。
 *
 * 非法输入（不以 leader 开头）返回空数组。
 */
export function parseLeaderBinding(keysStr: string): ReadonlyArray<string> {
  if (typeof keysStr !== 'string' || keysStr.length === 0) return [];
  const segments = keysStr.split('>').map((s) => s.trim());
  if (segments.length === 0) return [];
  if (segments[0] !== LEADER_KEY_TOKEN) return [];
  return segments.slice(1).filter((s) => s.length > 0);
}
