// context-core.tsx — SolidJS Context Providers (core set)
// Task 4.5 削减: 原 14 个 Provider中, 删除 9 个零消费空壳, 保留 5 个实际被消费的 Provider.
// 保留的类型 (TuiTerminalEnvironment/TuiStartup/ClipboardState/Args/TuiConfig/PluginRuntime/SDKState)
// 仅用于 AppProps / tui-config-storage, 不再提供 Provider/Hook.
// 删除的 Provider: Epilogue/TuiTerminalEnvironment/TuiStartup/Clipboard/Args/KV/TuiConfig/PluginRuntime/SDK

import { createSimpleContext } from './helper';
import {
  createExitState,
  createToastState,
  createRouteState,
  type Route,
  type RouteState,
} from '../store';
import type { KeymapState } from '../keymap';

// 1. ExitProvider
export const { use: useExit, provider: ExitProvider } = createSimpleContext({
  name: 'Exit',
  init: (props: { exit?: (reason?: unknown) => void }) => {
    const state = createExitState();
    return {
      reason: state.reason,
      exit: (reason?: unknown) => {
        state.exit(reason);
        props.exit?.(reason);
      },
    };
  },
});

// 3. TuiPathsProvider
export interface TuiPaths {
  readonly cwd: string;
  readonly home: string;
  readonly state: string;
  readonly worktree: string;
}

export const { use: useTuiPaths, provider: TuiPathsProvider } = createSimpleContext({
  name: 'TuiPaths',
  init: (props: { value: TuiPaths }) => props.value,
});

// 4. TuiTerminalEnvironment (type only, Provider deleted Task 4.5: 0 consumers)
export interface TuiTerminalEnvironment {
  readonly platform: NodeJS.Platform;
  readonly multiplexer?: 'tmux' | 'screen';
  readonly displayServer?: 'wayland' | 'x11';
}

// 5. TuiStartup (type only, Provider deleted Task 4.5: 0 consumers)
export interface TuiStartup {
  readonly initialRoute?: Route;
  readonly skipInitialLoading: boolean;
}

// 6. ClipboardState (type only, Provider deleted Task 4.5: 0 consumers)
export interface ClipboardState {
  readonly write: (text: string) => Promise<void>;
  readonly read?: () => Promise<string>;
}

// 7. OpencodeKeymapProvider
export const { use: useOpencodeKeymap, provider: OpencodeKeymapProvider } = createSimpleContext<
  {
    keymap: KeymapState;
  },
  { keymap: KeymapState }
>({
  name: 'OpencodeKeymap',
  init: (props) => ({ keymap: props.keymap }),
});

// 8. Args (type only, Provider deleted Task 4.5: 0 consumers)
export interface Args {
  readonly agent?: string;
  readonly model?: string;
  readonly sessionID?: string;
  readonly continue?: boolean;
  readonly fork?: boolean;
}

// 10. ToastProvider
export const { use: useToast, provider: ToastProvider } = createSimpleContext({
  name: 'Toast',
  init: () => createToastState(),
});

// 11. RouteProvider
// RC-F fix: 接受外部 state 注入, 优先用外部 state.route, 回退到 createRouteState(initialRoute)
// 不传 state 时行为与原版一致 (向后兼容)
export const { use: useRoute, provider: RouteProvider } = createSimpleContext<
  ReturnType<typeof createRouteState>,
  { initialRoute?: Route; state?: RouteState }
>({
  name: 'Route',
  init: (props) => props.state ?? createRouteState(props.initialRoute),
});

// 12. TuiConfig + DEFAULT_TUI_CONFIG (type kept; Provider deleted Task 4.5: 0 consumers)
// Type + const are still used by tui-config-storage.ts
export interface TuiConfig {
  readonly mouse: boolean;
  readonly leader_timeout: number;
  readonly keybinds: {
    readonly gather: (
      name: string,
      commands: readonly string[],
    ) => readonly { command: string; keys: string }[];
  };
}

export const DEFAULT_TUI_CONFIG: TuiConfig = {
  mouse: false,
  leader_timeout: 750,
  keybinds: {
    gather: (_name, commands) => commands.map((command) => ({ command, keys: '<unbound>' })),
  },
};

// 13. PluginRuntime (type only, Provider deleted Task 4.5: 0 consumers)
export interface PluginRuntime {
  readonly Slot: (props: { name: string }) => unknown;
  readonly routes: Map<string, (params: unknown) => unknown>;
}

// 14. SDKState (type only, Provider deleted Task 4.5: 0 consumers)
export interface SDKState {
  readonly url: string;
  readonly directory?: string;
  readonly client?: unknown;
}
