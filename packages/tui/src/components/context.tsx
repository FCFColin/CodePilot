// components/context.tsx - 28 层 Context Provider 骨架
// 对应 OpenCode packages/tui/src/context/*.tsx + ui/{dialog,toast}.tsx
//
// 设计原则:
// - 全部用 createSimpleContext 创建 (与 OpenCode 一致)
// - 每个 Provider 仅持自身 signal/store, 不耦合其他 Provider
// - 跨 Provider 共享通过 useXxx() 在子组件中读取
// - 28 层顺序与 OpenCode app.tsx 1:1 对齐 (方便后续迁移)
// - Provider 仅声明 Context + init, 真正业务逻辑在各组件中实现
//
// 顺序 (从外到内, 与 app.tsx 嵌套顺序一致):
//  1 ExitProvider        2 EpilogueProvider    3 TuiPathsProvider
//  4 TuiTerminalEnvironmentProvider  5 TuiStartupProvider  6 ClipboardProvider
//  7 OpencodeKeymapProvider  8 ArgsProvider  9 KVProvider
// 10 ToastProvider      11 RouteProvider      12 TuiConfigProvider
// 13 PluginRuntimeProvider  14 SDKProvider  15 PermissionProvider
// 16 ProjectProvider    17 SyncProvider       18 DataProvider
// 19 ThemeProvider      20 LocalProvider      21 PromptStashProvider
// 22 DialogProvider     23 FrecencyProvider   24 PromptHistoryProvider
// 25 PromptRefProvider  26 EditorContextProvider  27 LocationProvider
// 28 HistoryProvider (聚合 PromptHistory+Frecency+PromptStash, 本仓库新增)
// + ErrorBoundary (SolidJS 内置) 是隐式层, 不计入 28

import { createSignal, createContext, useContext, type ParentProps } from "solid-js"
import { createSimpleContext } from "./helper"
import {
  createExitState,
  createKvState,
  createDialogState,
  createToastState,
  createRouteState,
  createLocalState,
  createThemeState,
  type Route,
  type ThemeMode,
} from "../store"
import type { KeymapState } from "../keymap"

// ---------------------------------------------------------------------------
// 1. ExitProvider (对应 OpenCode context/exit.tsx)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 2. EpilogueProvider (对应 OpenCode context/epilogue.tsx)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 3. TuiPathsProvider (对应 OpenCode context/runtime.tsx TuiPathsProvider)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 4. TuiTerminalEnvironmentProvider (对应 OpenCode context/runtime.tsx)
// ---------------------------------------------------------------------------

export interface TuiTerminalEnvironment {
  readonly platform: NodeJS.Platform
  readonly multiplexer?: "tmux" | "screen"
  readonly displayServer?: "wayland" | "x11"
}

export const { use: useTuiTerminalEnvironment, provider: TuiTerminalEnvironmentProvider } = createSimpleContext({
  name: "TuiTerminalEnvironment",
  init: (props: { value: TuiTerminalEnvironment }) => props.value,
})

// ---------------------------------------------------------------------------
// 5. TuiStartupProvider (对应 OpenCode context/runtime.tsx TuiStartupProvider)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 6. ClipboardProvider (对应 OpenCode context/clipboard.tsx)
// ---------------------------------------------------------------------------

export interface ClipboardState {
  readonly write: (text: string) => Promise<void>
  readonly read?: () => Promise<string>
}

export const { use: useClipboard, provider: ClipboardProvider } = createSimpleContext({
  name: "Clipboard",
  init: () => ({
    write: async (_text: string) => {
      // 占位: 实际由 Phase 4.x 接入 clipboardy / native clipboard
    },
  }),
})

// ---------------------------------------------------------------------------
// 7. OpencodeKeymapProvider (对应 OpenCode keymap.tsx OpencodeKeymapProvider)
// ---------------------------------------------------------------------------

export const { use: useOpencodeKeymap, provider: OpencodeKeymapProvider } = createSimpleContext<{
  keymap: KeymapState
}>({
  name: "OpencodeKeymap",
  init: (props: { keymap: KeymapState }) => ({ keymap: props.keymap }),
})

// ---------------------------------------------------------------------------
// 8. ArgsProvider (对应 OpenCode context/args.tsx)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 9. KVProvider (对应 OpenCode context/kv.tsx)
// ---------------------------------------------------------------------------

export const { use: useKV, provider: KVProvider } = createSimpleContext({
  name: "KV",
  init: () => createKvState(),
})

// ---------------------------------------------------------------------------
// 10. ToastProvider (对应 OpenCode ui/toast.tsx)
// ---------------------------------------------------------------------------

export const { use: useToast, provider: ToastProvider } = createSimpleContext({
  name: "Toast",
  init: () => createToastState(),
})

// ---------------------------------------------------------------------------
// 11. RouteProvider (对应 OpenCode context/route.tsx)
// ---------------------------------------------------------------------------

export const { use: useRoute, provider: RouteProvider } = createSimpleContext({
  name: "Route",
  init: (props: { initialRoute?: Route }) => createRouteState(props.initialRoute),
})

// ---------------------------------------------------------------------------
// 12. TuiConfigProvider (对应 OpenCode config/index.tsx)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 13. PluginRuntimeProvider (对应 OpenCode plugin/runtime.tsx)
// ---------------------------------------------------------------------------

export interface PluginRuntime {
  readonly Slot: (props: { name: string }) => unknown
  readonly routes: Map<string, (params: unknown) => unknown>
}

export const { use: usePluginRuntime, provider: PluginRuntimeProvider } = createSimpleContext<{ value: PluginRuntime }>({
  name: "PluginRuntime",
  init: (props: { value: PluginRuntime }) => ({
    value: props.value,
    Slot: props.value.Slot,
    routes: props.value.routes,
  }),
})

// ---------------------------------------------------------------------------
// 14. SDKProvider (对应 OpenCode context/sdk.tsx)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 15. PermissionProvider (对应 OpenCode context/permission.tsx)
// ---------------------------------------------------------------------------

export interface PermissionState {
  readonly mode: () => "auto" | "manual"
  readonly toggle: () => void
}

export const { use: usePermission, provider: PermissionProvider } = createSimpleContext({
  name: "Permission",
  init: () => {
    const [mode, setMode] = createSignal<"auto" | "manual">("manual")
    return {
      mode,
      toggle: () => setMode((m) => (m === "auto" ? "manual" : "auto")),
    }
  },
})

// ---------------------------------------------------------------------------
// 16. ProjectProvider (对应 OpenCode context/project.tsx)
// ---------------------------------------------------------------------------

export interface ProjectState {
  readonly workspace: {
    readonly current: () => string | undefined
    readonly get: (id: string) => unknown
  }
}

export const { use: useProject, provider: ProjectProvider } = createSimpleContext({
  name: "Project",
  init: () => ({
    workspace: {
      current: () => undefined,
      get: (_id: string) => undefined,
    },
  }),
})

// ---------------------------------------------------------------------------
// 17. SyncProvider (对应 OpenCode context/sync.tsx)
// ---------------------------------------------------------------------------

export interface SyncState {
  readonly status: () => "loading" | "partial" | "complete"
  readonly data: () => {
    readonly session: ReadonlyArray<{ id: string; time: { updated: number } }>
    readonly provider: ReadonlyArray<unknown>
    readonly console_state: { switchableOrgCount: number; activeOrgName?: string }
  }
}

export const { use: useSync, provider: SyncProvider } = createSimpleContext<SyncState, {}>({
  name: "Sync",
  init: () => {
    const [status] = createSignal<"loading" | "partial" | "complete">("loading")
    return {
      status,
      data: () => ({ session: [], provider: [], console_state: { switchableOrgCount: 0 } }),
    }
  },
})

// ---------------------------------------------------------------------------
// 18. DataProvider (对应 OpenCode context/data.tsx)
// ---------------------------------------------------------------------------

export const { use: useData, provider: DataProvider } = createSimpleContext({
  name: "Data",
  init: () => ({}),
})

// ---------------------------------------------------------------------------
// 19. ThemeProvider (对应 OpenCode context/theme.tsx)
// ---------------------------------------------------------------------------

export const { use: useTheme, provider: ThemeProvider } = createSimpleContext({
  name: "Theme",
  init: (props: { mode?: ThemeMode }) => createThemeState(props.mode ?? "dark"),
})

// ---------------------------------------------------------------------------
// 20. LocalProvider (对应 OpenCode context/local.tsx)
// ---------------------------------------------------------------------------

export const { use: useLocal, provider: LocalProvider } = createSimpleContext({
  name: "Local",
  init: () => createLocalState(),
})

// ---------------------------------------------------------------------------
// 21. PromptStashProvider (对应 OpenCode prompt/stash.tsx)
// ---------------------------------------------------------------------------

export const { use: usePromptStash, provider: PromptStashProvider } = createSimpleContext({
  name: "PromptStash",
  init: () => ({
    list: () => [],
    push: (_entry: { input: string; parts: unknown[] }) => {},
    pop: () => undefined,
    remove: (_index: number) => {},
  }),
})

// ---------------------------------------------------------------------------
// 22. DialogProvider (对应 OpenCode ui/dialog.tsx)
// ---------------------------------------------------------------------------

export const { use: useDialog, provider: DialogProvider } = createSimpleContext({
  name: "Dialog",
  init: () => createDialogState(),
})

// ---------------------------------------------------------------------------
// 23. FrecencyProvider (对应 OpenCode prompt/frecency.tsx)
// ---------------------------------------------------------------------------

export const { use: useFrecency, provider: FrecencyProvider } = createSimpleContext({
  name: "Frecency",
  init: () => ({
    getFrecency: (_filePath: string) => 0,
    updateFrecency: (_filePath: string) => {},
    data: () => ({}),
  }),
})

// ---------------------------------------------------------------------------
// 24. PromptHistoryProvider (对应 OpenCode prompt/history.tsx)
// ---------------------------------------------------------------------------

export interface PromptInfo {
  readonly input: string
  readonly mode?: "normal" | "shell"
  readonly parts: unknown[]
}

export const { use: usePromptHistory, provider: PromptHistoryProvider } = createSimpleContext({
  name: "PromptHistory",
  init: () => ({
    move: (_direction: 1 | -1, _input: string) => undefined as PromptInfo | undefined,
    append: (_item: PromptInfo) => {},
  }),
})

// ---------------------------------------------------------------------------
// 25. PromptRefProvider (对应 OpenCode context/prompt.tsx)
// ---------------------------------------------------------------------------

export interface PromptRefState {
  readonly current: { focused: boolean; current: { input: string } } | undefined
  readonly set: (ref: PromptRefState["current"]) => void
}

export const { use: usePromptRef, provider: PromptRefProvider } = createSimpleContext({
  name: "PromptRef",
  init: () => {
    const [ref, setRef] = createSignal<PromptRefState["current"]>(undefined)
    return {
      get current() {
        return ref()
      },
      set: setRef,
    }
  },
})

// ---------------------------------------------------------------------------
// 26. EditorContextProvider (对应 OpenCode context/editor.ts)
// ---------------------------------------------------------------------------

export interface EditorState {
  readonly open: (path: string) => Promise<void>
}

export const { use: useEditor, provider: EditorContextProvider } = createSimpleContext({
  name: "Editor",
  init: () => ({
    open: async (_path: string) => {},
  }),
})

// ---------------------------------------------------------------------------
// 27. LocationProvider (对应 OpenCode context/location.tsx)
// ---------------------------------------------------------------------------

export interface LocationState {
  readonly cwd: () => string
}

export const { use: useLocation, provider: LocationProvider } = createSimpleContext({
  name: "Location",
  init: () => {
    const [cwd] = createSignal(process.cwd())
    return { cwd }
  },
})

// ---------------------------------------------------------------------------
// 28. HistoryProvider (本仓库新增, 聚合 21+23+24)
// 用途: 一次性注入 Prompt 历史 + Stash + Frecency, 简化 App.tsx 嵌套
// ---------------------------------------------------------------------------

export interface HistoryBundle {
  readonly history: ReturnType<typeof usePromptHistory>
  readonly stash: ReturnType<typeof usePromptStash>
  readonly frecency: ReturnType<typeof useFrecency>
}

const HistoryBundleContext = createContext<HistoryBundle>()

export function HistoryProvider(props: ParentProps) {
  const history = usePromptHistory()
  const stash = usePromptStash()
  const frecency = useFrecency()
  return (
    <HistoryBundleContext.Provider value={{ history, stash, frecency }}>
      {props.children}
    </HistoryBundleContext.Provider>
  )
}

export function useHistoryBundle(): HistoryBundle {
  const value = useContext(HistoryBundleContext)
  if (!value) throw new Error("HistoryBundle context must be used within a HistoryProvider")
  return value
}
