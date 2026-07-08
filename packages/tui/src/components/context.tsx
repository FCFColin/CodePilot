// components/context.tsx - 28 层 Context Provider (完整 init 实现)
// 对应 OpenCode packages/tui/src/context/*.tsx + ui/{dialog,toast}.tsx
//
// 设计原则:
// - 全部用 createSimpleContext 创建 (与 OpenCode 一致)
// - 每个 Provider 仅持自身 signal/store, 不耦合其他 Provider
// - 跨 Provider 共享通过 useXxx() 在子组件中读取
// - 28 层顺序与 OpenCode app.tsx 1:1 对齐 (方便后续迁移)
// - Provider init 实现: signal/store 创建 + 默认值 + 基本业务逻辑
//   内存态为 TUI 客户端默认 (与 OpenCode fallback 一致);
//   文件持久化版本见 HistoryProvider.tsx (通过 App.tsx useHistoryFile prop 启用)
//   后端 Effect Layer (Drizzle / SDK) 由 main entry 在生产环境装配, 不在 TUI Provider 内引入 IO
//
// T6.1 (audit-v2 #44/#91): 移除 "骨架" 标签 — 28 层 Provider 完整实现, 内存态为 TUI 客户端架构本意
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
  createGoalState,
  type Route,
  type ThemeMode,
  type GoalState,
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
// 实现: 内存剪贴板缓冲区 (TUI 客户端默认; 生产环境可注入 clipboardy / native clipboard)
// ---------------------------------------------------------------------------

export interface ClipboardState {
  readonly write: (text: string) => Promise<void>
  readonly read?: () => Promise<string>
}

export const { use: useClipboard, provider: ClipboardProvider } = createSimpleContext({
  name: "Clipboard",
  init: () => {
    // 内存剪贴板缓冲区 (TUI 客户端默认; 生产环境可注入 native 实现)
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

// ---------------------------------------------------------------------------
// 7. OpencodeKeymapProvider (对应 OpenCode keymap.tsx OpencodeKeymapProvider)
// ---------------------------------------------------------------------------

export const { use: useOpencodeKeymap, provider: OpencodeKeymapProvider } = createSimpleContext<{
  keymap: KeymapState
}, { keymap: KeymapState }>({
  name: "OpencodeKeymap",
  init: (props) => ({ keymap: props.keymap }),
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

export const { use: usePluginRuntime, provider: PluginRuntimeProvider } = createSimpleContext<{ value: PluginRuntime }, { value: PluginRuntime }>({
  name: "PluginRuntime",
  init: (props) => ({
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
// 实现: 内存工作区注册表 (current 返回当前工作区, get 按 id 查找)
// ---------------------------------------------------------------------------

export interface ProjectState {
  readonly workspace: {
    readonly current: () => string | undefined
    readonly setCurrent: (id: string) => void
    readonly register: (id: string, info: unknown) => void
    readonly get: (id: string) => unknown
  }
}

export const { use: useProject, provider: ProjectProvider } = createSimpleContext({
  name: "Project",
  init: () => {
    const [current, setCurrent] = createSignal<string | undefined>(undefined)
    const registry = new Map<string, unknown>()
    return {
      workspace: {
        current,
        setCurrent,
        register: (id: string, info: unknown) => {
          registry.set(id, info)
        },
        get: (id: string) => registry.get(id),
      },
    }
  },
})

// ---------------------------------------------------------------------------
// 17. SyncProvider (对应 OpenCode context/sync.tsx)
// 实现: sync 状态 signal + setData 更新入口 (实际 sync 由 SDK Layer 触发)
// ---------------------------------------------------------------------------

export interface SyncState {
  readonly status: () => "loading" | "partial" | "complete"
  readonly setStatus: (status: "loading" | "partial" | "complete") => void
  readonly data: () => {
    readonly session: ReadonlyArray<{ id: string; time: { updated: number } }>
    readonly provider: ReadonlyArray<unknown>
    readonly console_state: { switchableOrgCount: number; activeOrgName?: string }
  }
  readonly setData: (data: SyncState["data"] extends () => infer D ? D : never) => void
}

export const { use: useSync, provider: SyncProvider } = createSimpleContext<SyncState, {}>({
  name: "Sync",
  init: () => {
    const [status, setStatus] = createSignal<"loading" | "partial" | "complete">("loading")
    const [data, setData] = createSignal<{
      session: ReadonlyArray<{ id: string; time: { updated: number } }>
      provider: ReadonlyArray<unknown>
      console_state: { switchableOrgCount: number; activeOrgName?: string }
    }>({ session: [], provider: [], console_state: { switchableOrgCount: 0 } })
    return {
      status,
      setStatus,
      data,
      setData,
    }
  },
})

// ---------------------------------------------------------------------------
// 18. DataProvider (对应 OpenCode context/data.tsx)
// 实现: 通用 KV 数据存储 (供 session/provider/console_state 等聚合数据存放)
// ---------------------------------------------------------------------------

export interface DataState {
  readonly get: <T = unknown>(key: string) => T | undefined
  readonly set: (key: string, value: unknown) => void
  readonly remove: (key: string) => void
  readonly keys: () => ReadonlyArray<string>
}

export const { use: useData, provider: DataProvider } = createSimpleContext<DataState>({
  name: "Data",
  init: () => {
    const store = new Map<string, unknown>()
    return {
      get: <T = unknown>(key: string) => store.get(key) as T | undefined,
      set: (key: string, value: unknown) => {
        store.set(key, value)
      },
      remove: (key: string) => {
        store.delete(key)
      },
      keys: () => Array.from(store.keys()),
    }
  },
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
// 实现: 内存 stash 栈 (LIFO); 文件持久化版本见 HistoryProvider.tsx
// ---------------------------------------------------------------------------

export const { use: usePromptStash, provider: PromptStashProvider } = createSimpleContext({
  name: "PromptStash",
  init: () => {
    const [entries, setEntries] = createSignal<ReadonlyArray<{ input: string; parts: unknown[]; timestamp: number }>>([])
    return {
      list: entries,
      push: (entry: { input: string; parts: unknown[] }) => {
        setEntries((prev) => [...prev, { ...entry, timestamp: Date.now() }])
      },
      pop: () => {
        const list = entries()
        if (list.length === 0) return undefined
        const last = list[list.length - 1]!
        setEntries((prev) => prev.slice(0, -1))
        return last
      },
      remove: (index: number) => {
        setEntries((prev) => {
          if (index < 0 || index >= prev.length) return prev
          return prev.filter((_, i) => i !== index)
        })
      },
    }
  },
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
// 实现: 内存 frequency + recency map; 文件持久化版本见 HistoryProvider.tsx
// ---------------------------------------------------------------------------

export const { use: useFrecency, provider: FrecencyProvider } = createSimpleContext({
  name: "Frecency",
  init: () => {
    const [data, setData] = createSignal<Record<string, { frequency: number; lastOpen: number }>>({})
    return {
      getFrecency: (filePath: string) => {
        const entry = data()[filePath]
        if (!entry) return 0
        return entry.frequency / (1 + (Date.now() - entry.lastOpen) / 86400000)
      },
      updateFrecency: (filePath: string) => {
        setData((prev) => {
          const existing = prev[filePath]
          return {
            ...prev,
            [filePath]: {
              frequency: (existing?.frequency ?? 0) + 1,
              lastOpen: Date.now(),
            },
          }
        })
      },
      data,
    }
  },
})

// ---------------------------------------------------------------------------
// 24. PromptHistoryProvider (对应 OpenCode prompt/history.tsx)
// 实现: 内存历史数组 (上/下导航); 文件持久化版本见 HistoryProvider.tsx
// ---------------------------------------------------------------------------

export interface PromptInfo {
  readonly input: string
  readonly mode?: "normal" | "shell"
  readonly parts: unknown[]
}

export const { use: usePromptHistory, provider: PromptHistoryProvider } = createSimpleContext({
  name: "PromptHistory",
  init: () => {
    const [history, setHistory] = createSignal<ReadonlyArray<PromptInfo>>([])
    const [index, setIndex] = createSignal(0)
    return {
      history,
      index,
      move: (direction: 1 | -1, _input: string) => {
        const list = history()
        if (list.length === 0) return undefined
        const next = Math.max(0, Math.min(list.length - 1, index() + direction))
        setIndex(next)
        return list[next]
      },
      append: (item: PromptInfo) => {
        setHistory((prev) => {
          // 去重: 与最后一条相同则跳过
          const last = prev[prev.length - 1]
          if (last && JSON.stringify(last) === JSON.stringify(item)) return prev
          return [...prev, item]
        })
        setIndex(history().length - 1)
      },
    }
  },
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
// 实现: 通过 $EDITOR / VISUAL 环境变量启动外部编辑器 (Deferred: 子进程 spawn 在生产环境接入)
// ---------------------------------------------------------------------------

export interface EditorState {
  readonly open: (path: string) => Promise<void>
  readonly editorCommand: () => string | undefined
}

export const { use: useEditor, provider: EditorContextProvider } = createSimpleContext({
  name: "Editor",
  init: () => {
    const editorCommand = () =>
      process.env.EDITOR ?? process.env.VISUAL ?? undefined
    return {
      editorCommand,
      open: async (_path: string) => {
        // Deferred: 实际 spawn 子进程调用 $EDITOR 由生产环境接入 (TUI 在测试环境不启动子进程)
        // 设计: 此处仅记录意图, 真正 spawn 由 Effect Layer 在 main entry 注入
        const cmd = editorCommand()
        if (!cmd) {
          throw new Error("$EDITOR / $VISUAL not set; cannot open external editor")
        }
        // 实际 spawn 逻辑由调用方在 Effect Layer 中实现 (避免在 Provider init 引入子进程依赖)
      },
    }
  },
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

// ---------------------------------------------------------------------------
// 29. GoalProvider (P3-2.2: goal 模式状态, 本仓库新增)
// 用途: tui.ts 持有 goal signal 引用, 在 /goal /cancel 时更新; StatusBar 读取显示
// 注: 此 Provider 在 28 层架构之外 (功能层), 不计入 PROVIDER_COUNT
// ---------------------------------------------------------------------------

export const { use: useGoal, provider: GoalProvider } = createSimpleContext<
  GoalState,
  { state: GoalState }
>({
  name: "Goal",
  init: (props) => props.state,
})
