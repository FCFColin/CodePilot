// plugin/adapters.tsx — TUI store → TuiPluginApi 适配层
// 对标 OpenCode `tui/src/plugin/adapters.tsx`
//
// 设计:
// - 输入: CodePilot TUI 现有 store (theme/route/kv/dialog/toast/keymap)
//         + runtime 提供的 PluginRoutes + CodepilotTuiSlots
// - 输出: CodepilotTuiPluginApi (无 lifecycle), 由 createTuiApi 再封装完整版
// - 不重新实现 store, 只做接口适配 (Humble Object 模式)
// - 不破坏 store 现有 API, 仅暴露只读视图给插件

import type { KeymapState } from '../keymap';
import type {
  DialogState,
  KvState,
  Route,
  RouteState,
  ThemeMode,
  ThemeState,
  ToastState,
} from '../store';
import type {
  CodepilotTuiAppApi,
  CodepilotTuiDialogApi,
  CodepilotTuiKeymapApi,
  CodepilotTuiKvApi,
  CodepilotTuiLifecycleApi,
  CodepilotTuiPluginApi,
  CodepilotTuiPluginRoutes,
  CodepilotTuiRouteApi,
  CodepilotTuiRouteDefinition,
  CodepilotTuiSlotName,
  CodepilotTuiSlotPlugin,
  CodepilotTuiThemeApi,
  CodepilotTuiToastApi,
} from './api';
import { createCommandShim } from './command-shim';
import type { CodepilotTuiSlots } from './slots';

// ---------------------------------------------------------------------------
// AdapterInput — 所有依赖 (显式注入, 便于测试)
// ---------------------------------------------------------------------------

export interface CodepilotTuiAdapterInput {
  readonly appVersion: string;
  readonly keymap: KeymapState;
  readonly dialog: DialogState;
  readonly toast: ToastState;
  readonly route: RouteState;
  readonly theme: ThemeState;
  readonly kv: KvState;
  readonly routes: CodepilotTuiPluginRoutes;
  readonly slots: CodepilotTuiSlots;
}

// ---------------------------------------------------------------------------
// 子适配器
// ---------------------------------------------------------------------------

function appApi(version: string): CodepilotTuiAppApi {
  return {
    version: () => version,
  };
}

function themeApi(theme: ThemeState): CodepilotTuiThemeApi {
  return {
    current: () => theme.mode(),
    set: (mode: ThemeMode) => theme.setMode(mode),
    locked: () => theme.locked(),
  };
}

function toastApi(toast: ToastState): CodepilotTuiToastApi {
  return {
    show: (input) =>
      toast.show({
        message: input.message,
        variant: input.variant,
        title: input.title,
        duration: input.duration,
      }),
    dismiss: (id) => toast.dismiss(id),
  };
}

function dialogApi(dialog: DialogState): CodepilotTuiDialogApi {
  return {
    replace: (render) => dialog.replace(render),
    clear: () => dialog.clear(),
    open: () => dialog.current() !== undefined,
  };
}

function kvApi(kv: KvState): CodepilotTuiKvApi {
  return {
    get: (key, fallback) => kv.get(key, fallback),
    set: (key, value) => kv.set(key, value),
  };
}

function keymapApi(keymap: KeymapState): CodepilotTuiKeymapApi {
  return {
    registerCommands: (commands) => keymap.registerCommands(commands),
    dispatchCommand: (name) => keymap.dispatchCommand(name),
    pushMode: (mode) => keymap.pushMode(mode),
    mode: () => keymap.mode(),
  };
}

function routeApi(route: RouteState, routes: CodepilotTuiPluginRoutes): CodepilotTuiRouteApi {
  return {
    current: () => route.data(),
    navigate: (r: Route) => route.navigate(r),
    register: (list: ReadonlyArray<CodepilotTuiRouteDefinition>) => routes.register(list),
  };
}

// ---------------------------------------------------------------------------
// createTuiApiAdapters — 构造 Omit<TuiPluginApi, "lifecycle">
// ---------------------------------------------------------------------------

export function createTuiApiAdapters(
  input: CodepilotTuiAdapterInput,
): Omit<CodepilotTuiPluginApi, 'lifecycle'> {
  return {
    app: appApi(input.appVersion),
    theme: themeApi(input.theme),
    toast: toastApi(input.toast),
    dialog: dialogApi(input.dialog),
    kv: kvApi(input.kv),
    keymap: keymapApi(input.keymap),
    route: routeApi(input.route, input.routes),
    command: createCommandShim(input.keymap, input.dialog),
    slots: {
      register: <Name extends CodepilotTuiSlotName>(
        plugin: CodepilotTuiSlotPlugin<Name>,
      ): (() => void) => input.slots.register(plugin),
    },
  };
}

// ---------------------------------------------------------------------------
// createTuiApi — 构造完整 TuiPluginApi (含 lifecycle)
// ---------------------------------------------------------------------------

export function createTuiApi(input: CodepilotTuiAdapterInput): CodepilotTuiPluginApi {
  const adapters = createTuiApiAdapters(input);

  const abortController = new AbortController();
  const disposeCallbacks: Array<() => void> = [];

  const lifecycle: CodepilotTuiLifecycleApi = {
    signal: abortController.signal,
    onDispose: (cb) => {
      disposeCallbacks.push(cb);
    },
  };

  // 把 abort + dispose 回调绑到 lifecycle
  // 注意: 实际触发由 host 在 unload/dispose 时调用 (见 runtime.ts)
  // 这里只暴露 signal + onDispose; host 通过 lifecycle.signal.aborted 判断
  void lifecycle;

  return {
    ...adapters,
    lifecycle: {
      signal: abortController.signal,
      onDispose: (cb) => {
        disposeCallbacks.push(cb);
      },
    },
    // 内部存储, 让 runtime 能拿到 (但 TuiPluginApi 接口本身不暴露这些)
    // 用 Symbol-for-key 方式附加, 避免污染接口
    ...({
      __abortController: abortController,
      __disposeCallbacks: disposeCallbacks,
    } as object),
  } as CodepilotTuiPluginApi;
}

// ---------------------------------------------------------------------------
// 触发 lifecycle dispose (供 runtime 调用, 不在公开 API 中)
// ---------------------------------------------------------------------------

const DISPOSE_SYMBOL = Symbol('codepilot.tui.plugin.dispose');

export interface CodepilotTuiPluginApiInternal extends CodepilotTuiPluginApi {
  readonly [DISPOSE_SYMBOL]: () => void;
}

/** 包装 api, 附加 dispose 触发器 (runtime 在卸载插件时调用) */
export function attachDisposeTrigger(api: CodepilotTuiPluginApi): CodepilotTuiPluginApiInternal {
  // 找到 createTuiApi 注入的内部状态
  const ctrl = (api as unknown as { __abortController?: AbortController }).__abortController;
  const cbs = (api as unknown as { __disposeCallbacks?: Array<() => void> }).__disposeCallbacks;

  const trigger = (): void => {
    ctrl?.abort();
    if (cbs) {
      // 反向调用
      for (let i = cbs.length - 1; i >= 0; i--) {
        try {
          cbs[i]!();
        } catch {
          /* ignore */
        }
      }
      cbs.length = 0;
    }
  };

  return new Proxy(api as CodepilotTuiPluginApiInternal, {
    get(target, prop, receiver) {
      if (prop === DISPOSE_SYMBOL) return trigger;
      return Reflect.get(target, prop, receiver);
    },
  });
}

/** 触发 api 的内部 dispose (静默 noop 若未附加) */
export function triggerApiDispose(api: CodepilotTuiPluginApi): void {
  const internal = api as CodepilotTuiPluginApiInternal;
  if (typeof internal[DISPOSE_SYMBOL] === 'function') {
    internal[DISPOSE_SYMBOL]();
  }
}
