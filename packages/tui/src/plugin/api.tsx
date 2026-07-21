// plugin/api.tsx — 插件 API 类型与路由工厂
// 对标 OpenCode `tui/src/plugin/api.ts` + `@opencode-ai/plugin/tui` 类型层
//
// 设计:
// - CodePilot 不依赖 `@opencode-ai/plugin/tui`, 在此文件本地定义全部对外类型
// - 所有类型前缀 `CodepilotTui` 避免与未来可能的 @codepilot/plugin 包冲突
// - createPluginRoutes() 提供路由注册表, 带 SolidJS signal revision 触发重渲染
// - 文件 ≤ 500 行 (AGENTS.md 约束)

import { createSignal, type JSX } from 'solid-js';
import type { KvState, KvValue, Route, ThemeMode, ToastVariant } from '../store';
import type { KeymapState, Command as KeymapCommand } from '../keymap';
import type { DialogState } from '../store';

// ---------------------------------------------------------------------------
// 插槽 (Slots) — 对应 OpenCode TuiSlotMap
// ---------------------------------------------------------------------------

/** 插槽名 → props 的映射 (插件可向这些位置注入 UI) */
export interface CodepilotTuiSlotMap {
  /** 首页主区域 */
  readonly home: { readonly sessionID?: string };
  /** 侧栏 */
  readonly sidebar: { readonly collapsed?: boolean };
  /** 系统状态栏 */
  readonly system: { readonly ready?: boolean };
  /** 顶部 Header */
  readonly header: { readonly title?: string };
  /** 底部 StatusBar 右侧 */
  readonly statusbar: { readonly mode?: string };
  /** 全屏 Dialog 内容 */
  readonly dialog: { readonly open?: boolean };
}

/** 插槽名联合类型 (字符串字面量) */
export type CodepilotTuiSlotName = keyof CodepilotTuiSlotMap;

/** 插槽 props 类型, 按名称索引 */
export type CodepilotTuiSlotProps<Name extends CodepilotTuiSlotName> = CodepilotTuiSlotMap[Name];

/** Slot 渲染函数签名 */
export type CodepilotTuiSlotRender<Name extends CodepilotTuiSlotName = CodepilotTuiSlotName> = (
  props: CodepilotTuiSlotProps<Name>,
) => JSX.Element | null;

// ---------------------------------------------------------------------------
// 插件 API (TuiPluginApi) — 插件运行时调用的统一接口
// ---------------------------------------------------------------------------

/** 路由定义 (插件可注册自定义路由) */
export interface CodepilotTuiRouteDefinition {
  readonly name: string;
  readonly render: (params: Readonly<Record<string, unknown>>) => JSX.Element | null;
}

/** v1 兼容命令定义 (deprecated, 推荐用 keymap.registerCommands) */
export interface CodepilotTuiCommand {
  readonly value: string;
  readonly title: string;
  readonly description?: string;
  readonly category?: string;
  readonly keybind?: string;
  readonly slash?: { readonly name: string; readonly aliases?: ReadonlyArray<string> };
  readonly hidden?: boolean;
  readonly suggested?: boolean;
  readonly enabled?: () => boolean;
  readonly onSelect?: (dialog: CodepilotTuiDialogApi) => void | Promise<void>;
}

/** Dialog API (适配 store.DialogState → 对外稳定接口) */
export interface CodepilotTuiDialogApi {
  readonly replace: (render: () => unknown) => void;
  readonly clear: () => void;
  readonly open: () => boolean;
}

/** Toast API */
export interface CodepilotTuiToastApi {
  readonly show: (input: {
    readonly message: string;
    readonly variant?: ToastVariant;
    readonly title?: string;
    readonly duration?: number;
  }) => void;
  readonly dismiss: (id: number) => void;
}

/** Theme API */
export interface CodepilotTuiThemeApi {
  readonly current: () => ThemeMode;
  readonly set: (mode: ThemeMode) => void;
  readonly locked: () => boolean;
}

/** Route API */
export interface CodepilotTuiRouteApi {
  readonly current: () => Route;
  readonly navigate: (route: Route) => void;
  readonly register: (routes: ReadonlyArray<CodepilotTuiRouteDefinition>) => () => void;
}

/** KV API */
export interface CodepilotTuiKvApi {
  readonly get: (key: string, fallback: KvValue) => KvValue;
  readonly set: (key: string, value: KvValue) => void;
}

/** Keymap API */
export interface CodepilotTuiKeymapApi {
  readonly registerCommands: (commands: ReadonlyArray<KeymapCommand>) => () => void;
  readonly dispatchCommand: (name: string) => void;
  readonly pushMode: (mode: string) => () => void;
  readonly mode: () => string;
}

/** App API */
export interface CodepilotTuiAppApi {
  readonly version: () => string;
}

/** 生命周期 API */
export interface CodepilotTuiLifecycleApi {
  /** AbortSignal, host 销毁时 abort */
  readonly signal: AbortSignal;
  /** 注册 dispose 回调, host 销毁时反向调用 */
  readonly onDispose: (cb: () => void) => void;
}

/** Slot API (插件可嵌套注册子插槽, 仅 home/sidebar/system 支持) */
export interface CodepilotTuiSlotApi {
  readonly register: <Name extends CodepilotTuiSlotName>(
    plugin: CodepilotTuiSlotPlugin<Name>,
  ) => () => void;
}

/** 完整 TuiPluginApi — 传递给 plugin.init() */
export interface CodepilotTuiPluginApi {
  readonly app: CodepilotTuiAppApi;
  readonly route: CodepilotTuiRouteApi;
  readonly theme: CodepilotTuiThemeApi;
  readonly toast: CodepilotTuiToastApi;
  readonly dialog: CodepilotTuiDialogApi;
  readonly kv: CodepilotTuiKvApi;
  readonly keymap: CodepilotTuiKeymapApi;
  readonly slots: CodepilotTuiSlotApi;
  readonly lifecycle: CodepilotTuiLifecycleApi;
  /** v1 兼容: 旧 api.command (deprecated, 走 command-shim) */
  readonly command: CodepilotTuiCommandApi;
}

/** v1 兼容 command API (走 shim 转译到 keymap) */
export interface CodepilotTuiCommandApi {
  readonly register: (cb: () => ReadonlyArray<CodepilotTuiCommand>) => () => void;
  readonly trigger: (value: string) => void;
  readonly show: () => void;
}

// ---------------------------------------------------------------------------
// 插件定义
// ---------------------------------------------------------------------------

/** 插槽插件 (向某个 slot 注入 UI 的最小单元) */
export interface CodepilotTuiSlotPlugin<Name extends CodepilotTuiSlotName = CodepilotTuiSlotName> {
  readonly id: string;
  readonly slot: Name;
  readonly render: CodepilotTuiSlotRender<Name>;
  /** 可选: 仅当 predicate 返回 true 时渲染 (用于条件展示) */
  readonly when?: (props: CodepilotTuiSlotProps<Name>) => boolean;
}

/** 完整 TUI 插件 (对标 OpenCode TuiPlugin) */
export interface CodepilotTuiPlugin {
  /** 唯一 id, 用于注册表去重 */
  readonly id: string;
  /** 语义版本, 用于兼容性检查 */
  readonly version: string;
  /** 插件名 (展示用) */
  readonly name?: string;
  /** 初始化, 在 host 启动时调用; 返回 dispose 函数 */
  readonly init?: (api: CodepilotTuiPluginApi) => (() => void) | void;
  /**
   * 静态声明要注册的插槽 (可在 init 之外使用, 简化纯 UI 插件).
   * 用 Loose 类型放宽 render/when 的 props 类型,
   * 让用户可以写 CodepilotTuiSlotPlugin<"home"> 而无需手动断言.
   */
  readonly slots?: ReadonlyArray<CodepilotTuiSlotPluginLoose>;
  /** 静态声明要注册的命令 (v1 兼容, 走 shim) */
  readonly commands?: ReadonlyArray<CodepilotTuiCommand>;
  /** 静态声明要注册的路由 */
  readonly routes?: ReadonlyArray<CodepilotTuiRouteDefinition>;
}

/**
 * 宽松 slot 插件类型 (用于 CodepilotTuiPlugin.slots 字段).
 * render/when 接收 any, 让具名 slot (CodepilotTuiSlotPlugin<"home">) 可赋值.
 * 用户在自己代码中仍享受具名 props 类型推导.
 */
export interface CodepilotTuiSlotPluginLoose {
  readonly id: string;
  readonly slot: CodepilotTuiSlotName;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly render: (props: any) => JSX.Element | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly when?: (props: any) => boolean;
}

// ---------------------------------------------------------------------------
// PluginRoutes — 路由注册表 (对标 OpenCode createPluginRoutes)
// ---------------------------------------------------------------------------

type RouteEntry = {
  readonly key: symbol;
  readonly render: CodepilotTuiRouteDefinition['render'];
};

export type CodepilotTuiRouteMap = Map<string, RouteEntry[]>;

export function createPluginRoutes() {
  const routes: CodepilotTuiRouteMap = new Map();
  const [revision, setRevision] = createSignal(0);

  const register = (list: ReadonlyArray<CodepilotTuiRouteDefinition>): (() => void) => {
    const key = Symbol('plugin-route');
    for (const item of list) {
      const existing = routes.get(item.name) ?? [];
      routes.set(item.name, [...existing, { key, render: item.render }]);
    }
    setRevision((v) => v + 1);

    return () => {
      for (const item of list) {
        const next = (routes.get(item.name) ?? []).filter((entry) => entry.key !== key);
        if (next.length) routes.set(item.name, next);
        else routes.delete(item.name);
      }
      setRevision((v) => v + 1);
    };
  };

  const get = (name: string): CodepilotTuiRouteDefinition['render'] | undefined => {
    // 触发 signal 订阅, 让 SolidJS 在路由变化时重渲染
    void revision();
    return routes.get(name)?.at(-1)?.render;
  };

  const list = (): ReadonlyArray<string> => {
    void revision();
    return Array.from(routes.keys());
  };

  return { register, get, list, revision };
}

export type CodepilotTuiPluginRoutes = ReturnType<typeof createPluginRoutes>;

// ---------------------------------------------------------------------------
// SlotRegistry (轻量级, 不依赖 OpenTUI SlotRegistry)
// ---------------------------------------------------------------------------

export interface CodepilotTuiSlotRegistry {
  readonly register: <Name extends CodepilotTuiSlotName>(
    plugin: CodepilotTuiSlotPlugin<Name>,
  ) => () => void;
  readonly entries: <Name extends CodepilotTuiSlotName>(
    name: Name,
  ) => ReadonlyArray<CodepilotTuiSlotPlugin<Name>>;
  readonly revision: () => number;
  readonly clear: () => void;
}

export function createSlotRegistry(): CodepilotTuiSlotRegistry {
  const store = new Map<CodepilotTuiSlotName, Map<string, CodepilotTuiSlotPlugin>>();
  const [revision, setRevision] = createSignal(0);

  const register = <Name extends CodepilotTuiSlotName>(
    plugin: CodepilotTuiSlotPlugin<Name>,
  ): (() => void) => {
    let bucket = store.get(plugin.slot);
    if (!bucket) {
      bucket = new Map();
      store.set(plugin.slot, bucket);
    }
    // 用 unknown 中转: 具名 Name → union 存储, 取出时再反转
    bucket.set(plugin.id, plugin as unknown as CodepilotTuiSlotPlugin);
    setRevision((v) => v + 1);
    return () => {
      const b = store.get(plugin.slot);
      if (!b) return;
      if (b.delete(plugin.id) && b.size === 0) {
        store.delete(plugin.slot);
      }
      setRevision((v) => v + 1);
    };
  };

  const entries = <Name extends CodepilotTuiSlotName>(
    name: Name,
  ): ReadonlyArray<CodepilotTuiSlotPlugin<Name>> => {
    void revision();
    const b = store.get(name);
    if (!b) return [];
    return Array.from(b.values()) as unknown as ReadonlyArray<CodepilotTuiSlotPlugin<Name>>;
  };

  const clear = (): void => {
    store.clear();
    setRevision((v) => v + 1);
  };

  return { register, entries, revision, clear };
}

// ---------------------------------------------------------------------------
// 错误类型 (Schema.TaggedError 模式 — 此处用 Error 子类, 因 tui 包未直接依赖 effect Schema)
// ---------------------------------------------------------------------------

export class CodepilotTuiPluginError extends Error {
  constructor(
    public readonly pluginId: string,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(`[tui.plugin:${pluginId}] ${message}`);
    this.name = 'CodepilotTuiPluginError';
  }
}
