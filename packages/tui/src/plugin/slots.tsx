// plugin/slots.tsx — 插槽注册与渲染
// 对标 OpenCode `tui/src/plugin/slots.tsx`
//
// 设计:
// - 不依赖 @opentui/solid 的 createSolidSlotRegistry (那需要 CliRenderer 实例,
//   会强行修改 App.tsx 渲染入口, 破坏"不破坏现有 TUI 渲染"约束)
// - 用纯 SolidJS signal + Map 实现, 行为等价
// - Slot 组件接收 name + props, 渲染所有注册到该 name 的插件 (按注册顺序, 后注册覆盖式叠加)
// - onPluginError 通过回调暴露, 默认 console.error

import { For, Show, createContext, useContext, type JSX, type ParentProps } from 'solid-js';
import { appendLog } from '../utils/logger';
import {
  createSlotRegistry,
  type CodepilotTuiSlotName,
  type CodepilotTuiSlotPlugin,
  type CodepilotTuiSlotProps,
  type CodepilotTuiSlotRender,
} from './api';

// ---------------------------------------------------------------------------
// 插槽错误事件
// ---------------------------------------------------------------------------

export interface CodepilotTuiSlotErrorEvent {
  readonly pluginId: string;
  readonly slot: CodepilotTuiSlotName;
  readonly phase: 'render' | 'predicate';
  readonly error: unknown;
}

export type CodepilotTuiSlotErrorHandler = (event: CodepilotTuiSlotErrorEvent) => void;

const defaultErrorHandler: CodepilotTuiSlotErrorHandler = (event) => {
  const msg = event.error instanceof Error ? event.error.message : String(event.error);
  appendLog('error', `[tui.slot] plugin "${event.pluginId}" failed at ${event.phase} in slot "${event.slot}": ${msg}`);
};

// ---------------------------------------------------------------------------
// createSlots — 创建一组插槽 + Slot 组件
// ---------------------------------------------------------------------------

export interface CodepilotTuiSlots {
  /** SolidJS 组件: 渲染指定 name 的所有插件 */
  readonly Slot: <Name extends CodepilotTuiSlotName>(
    props: { readonly name: Name } & CodepilotTuiSlotProps<Name> & {
        readonly children?: JSX.Element;
      },
  ) => JSX.Element;
  /** 注册一个 slot plugin, 返回 disposer */
  readonly register: <Name extends CodepilotTuiSlotName>(
    plugin: CodepilotTuiSlotPlugin<Name>,
  ) => () => void;
  /** 清空所有注册 */
  readonly clear: () => void;
  /** 当前已注册的插件总数 (signal) */
  readonly count: () => number;
  /** 替换错误处理器 (主要用于测试) */
  readonly setErrorHandler: (handler: CodepilotTuiSlotErrorHandler) => void;
}

export function createSlots(options?: {
  readonly onError?: CodepilotTuiSlotErrorHandler;
}): CodepilotTuiSlots {
  const registry = createSlotRegistry();
  let errorHandler: CodepilotTuiSlotErrorHandler = options?.onError ?? defaultErrorHandler;

  const Slot = <Name extends CodepilotTuiSlotName>(
    props: { readonly name: Name } & CodepilotTuiSlotProps<Name> & {
        readonly children?: JSX.Element;
      },
  ): JSX.Element => {
    const revision = registry.revision;
    const entries = (): ReadonlyArray<CodepilotTuiSlotPlugin<Name>> => {
      void revision();
      return registry.entries(props.name);
    };

    return (
      <>
        <For each={entries()}>
          {(plugin) => {
            const visible = (): boolean => {
              if (!plugin.when) return true;
              try {
                return plugin.when(props as CodepilotTuiSlotProps<Name>);
              } catch (err) {
                errorHandler({
                  pluginId: plugin.id,
                  slot: plugin.slot,
                  phase: 'predicate',
                  error: err,
                });
                return false;
              }
            };
            return (
              <Show when={visible()} fallback={null}>
                {safeRender(plugin, props, errorHandler)}
              </Show>
            );
          }}
        </For>
        <Show when={props.children} fallback={null}>
          {props.children as JSX.Element}
        </Show>
      </>
    );
  };

  const register = <Name extends CodepilotTuiSlotName>(
    plugin: CodepilotTuiSlotPlugin<Name>,
  ): (() => void) => registry.register(plugin);

  const clear = (): void => registry.clear();

  const count = (): number => {
    void registry.revision();
    let total = 0;
    const names: CodepilotTuiSlotName[] = [
      'home',
      'sidebar',
      'system',
      'header',
      'statusbar',
      'dialog',
    ];
    for (const n of names) total += registry.entries(n).length;
    return total;
  };

  const setErrorHandler = (handler: CodepilotTuiSlotErrorHandler): void => {
    errorHandler = handler;
  };

  return { Slot, register, clear, count, setErrorHandler };
}

// ---------------------------------------------------------------------------
// safeRender — 隔离插件 render 抛错
// ---------------------------------------------------------------------------

function safeRender<Name extends CodepilotTuiSlotName>(
  plugin: CodepilotTuiSlotPlugin<Name>,
  props: CodepilotTuiSlotProps<Name>,
  handler: CodepilotTuiSlotErrorHandler,
): JSX.Element {
  try {
    const result = (plugin.render as CodepilotTuiSlotRender<Name>)(props);
    return (result ?? null) as unknown as JSX.Element;
  } catch (err) {
    handler({
      pluginId: plugin.id,
      slot: plugin.slot,
      phase: 'render',
      error: err,
    });
    return null as unknown as JSX.Element;
  }
}

// ---------------------------------------------------------------------------
// SlotHostProvider / useSlotHost — 让深层组件拿到 slots 实例 (可选注入路径)
// ---------------------------------------------------------------------------

const SlotHostContext = createContext<CodepilotTuiSlots | undefined>(undefined);

export function SlotHostProvider(
  props: ParentProps<{ readonly slots: CodepilotTuiSlots }>,
): JSX.Element {
  return <SlotHostContext.Provider value={props.slots}>{props.children}</SlotHostContext.Provider>;
}

export function useSlotHost(): CodepilotTuiSlots | undefined {
  return useContext(SlotHostContext);
}
