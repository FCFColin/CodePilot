// @codepilot/tui — keymap mode stack: 类型、错误、Service Tag 定义
//
// 从 mode-stack.ts 拆分（Task 6.4）：分离公共契约（类型/Service）与实现。
// 本文件只包含类型声明与 Context.Tag 定义，无运行时逻辑。
//
// 设计要点：
// - BASE_MODE 与 commands.ts CODEPILOT_BASE_MODE 对齐，避免 mode 字面量分裂
// - Service 接口不依赖 SolidJS；订阅通过同步回调 cb 暴露，组件侧自行包装为 signal

import { Context, Effect, Schema } from 'effect';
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
