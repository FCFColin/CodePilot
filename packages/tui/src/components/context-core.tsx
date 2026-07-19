import { createSignal } from "solid-js"
import { createSimpleContext } from "./helper"
import {
  createExitState,
  createKvState,
  createToastState,
  createRouteState,
  type Route,
} from "../store"
import type { KeymapState } from "../keymap"

// 1. ExitProvider
export const { use: useExit, provider: ExitProvider } = createSimpleContext({
  name: "Exit",
  init: (props: { exit?: (reason?: unknown) => void }) => {
    const state = createExitState()
    return {
      reason: state.reason,
      exit: (reason?: unknown) => {
        state.exit(reason)
        props.exit?.(reason)
      },
    }
  },
})

// 2. EpilogueProvider
export const { use: useEpilogue, provider: EpilogueProvider } = createSimpleContext({
  name: "Epilogue",
  init: (props: { set?: (value: string) => void }) => {
    const [epilogue, setEpilogue] = createSignal<string | undefined>(undefined)
    return {
      get: epilogue,
      set: (value: string) => {
        setEpilogue(value)
        props.set?.(value)
      },
    }
  },
})

// 3. TuiPathsProvider
export interface TuiPaths {
  readonly cwd: string
  readonly home: string
  readonly state: string
  readonly worktree: string
}

export const { use: useTuiPaths, provider: TuiPathsProvider } = createSimpleContext({
  name: "TuiPaths",
  init: (props: { value: TuiPaths }) => props.value,
})

// 4. TuiTerminalEnvironmentProvider
export interface TuiTerminalEnvironment {
  readonly platform: NodeJS.Platform
  readonly multiplexer?: "tmux" | "screen"
  readonly displayServer?: "wayland" | "x11"
}

export const { use: useTuiTerminalEnvironment, provider: TuiTerminalEnvironmentProvider } = createSimpleContext({
  name: "TuiTerminalEnvironment",
  init: (props: { value: TuiTerminalEnvironment }) => props.value,
})

// 5. TuiStartupProvider
export interface TuiStartup {
  readonly initialRoute?: Route
  readonly skipInitialLoading: boolean
}

export const { use: useTuiStartup, provider: TuiStartupProvider } = createSimpleContext({
  name: "TuiStartup",
  init: (props: { value: TuiStartup }) => ({
    initialRoute: props.value.initialRoute,
    skipInitialLoading: props.value.skipInitialLoading,
  }),
})

// 6. ClipboardProvider
export interface ClipboardState {
  readonly write: (text: string) => Promise<void>
  readonly read?: () => Promise<string>
}

export const { use: useClipboard, provider: ClipboardProvider } = createSimpleContext({
  name: "Clipboard",
  init: () => {
    const [buffer, setBuffer] = createSignal<string>("")
    return {
      buffer,
      write: async (text: string) => {
        setBuffer(text)
      },
      read: async () => buffer(),
    }
  },
})

// 7. OpencodeKeymapProvider
export const { use: useOpencodeKeymap, provider: OpencodeKeymapProvider } = createSimpleContext<{
  keymap: KeymapState
}, { keymap: KeymapState }>({
  name: "OpencodeKeymap",
  init: (props) => ({ keymap: props.keymap }),
})

// 8. ArgsProvider
export interface Args {
  readonly agent?: string
  readonly model?: string
  readonly sessionID?: string
  readonly continue?: boolean
  readonly fork?: boolean
}

export const { use: useArgs, provider: ArgsProvider } = createSimpleContext<Args, Args>({
  name: "Args",
  init: (props) => ({
    agent: props.agent,
    model: props.model,
    sessionID: props.sessionID,
    continue: props.continue,
    fork: props.fork,
  }),
})

// 9. KVProvider
export const { use: useKV, provider: KVProvider } = createSimpleContext({
  name: "KV",
  init: () => createKvState(),
})

// 10. ToastProvider
export const { use: useToast, provider: ToastProvider } = createSimpleContext({
  name: "Toast",
  init: () => createToastState(),
})

// 11. RouteProvider
export const { use: useRoute, provider: RouteProvider } = createSimpleContext({
  name: "Route",
  init: (props: { initialRoute?: Route }) => createRouteState(props.initialRoute),
})

// 12. TuiConfigProvider
export interface TuiConfig {
  readonly mouse: boolean
  readonly leader_timeout: number
  readonly keybinds: {
    readonly gather: (name: string, commands: readonly string[]) => readonly { command: string; keys: string }[]
  }
}

export const DEFAULT_TUI_CONFIG: TuiConfig = {
  mouse: false,
  leader_timeout: 750,
  keybinds: {
    gather: (_name, commands) =>
      commands.map((command) => ({ command, keys: "<unbound>" })),
  },
}

export const { use: useTuiConfig, provider: TuiConfigProvider } = createSimpleContext({
  name: "TuiConfig",
  init: (props: { config?: Partial<TuiConfig> }) => ({ ...DEFAULT_TUI_CONFIG, ...props.config }),
})

// 13. PluginRuntimeProvider
export interface PluginRuntime {
  readonly Slot: (props: { name: string }) => unknown
  readonly routes: Map<string, (params: unknown) => unknown>
}

export const { use: usePluginRuntime, provider: PluginRuntimeProvider } = createSimpleContext<{ value: PluginRuntime }, { value: PluginRuntime }>({
  name: "PluginRuntime",
  init: (props) => ({
    value: props.value,
    Slot: props.value.Slot,
    routes: props.value.routes,
  }),
})

// 14. SDKProvider
export interface SDKState {
  readonly url: string
  readonly directory?: string
  readonly client?: unknown
}

export const { use: useSDK, provider: SDKProvider } = createSimpleContext({
  name: "SDK",
  init: (props: { url?: string; directory?: string }) => ({
    url: props.url ?? "http://localhost:0",
    directory: props.directory,
  }),
})
