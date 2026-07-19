import { createSignal, createContext, useContext, type ParentProps } from "solid-js"
import { createSimpleContext } from "./helper"
import { createDialogState, createLocalState, createThemeState, createGoalState, type ThemeMode, type GoalState } from "../store"

// 15. PermissionProvider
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

// 16. ProjectProvider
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

// 17. SyncProvider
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
    return { status, setStatus, data, setData }
  },
})

// 18. DataProvider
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
      set: (key: string, value: unknown) => { store.set(key, value) },
      remove: (key: string) => { store.delete(key) },
      keys: () => Array.from(store.keys()),
    }
  },
})

// 19. ThemeProvider
export const { use: useTheme, provider: ThemeProvider } = createSimpleContext({
  name: "Theme",
  init: (props: { mode?: ThemeMode }) => createThemeState(props.mode ?? "dark"),
})

// 20. LocalProvider
export const { use: useLocal, provider: LocalProvider } = createSimpleContext({
  name: "Local",
  init: () => createLocalState(),
})

// 21. PromptStashProvider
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

// 22. DialogProvider
export const { use: useDialog, provider: DialogProvider } = createSimpleContext({
  name: "Dialog",
  init: () => createDialogState(),
})

// 23. FrecencyProvider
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

// 24. PromptHistoryProvider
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
          const last = prev[prev.length - 1]
          if (last && JSON.stringify(last) === JSON.stringify(item)) return prev
          return [...prev, item]
        })
        setIndex(history().length - 1)
      },
    }
  },
})

// 25. PromptRefProvider
export interface PromptRefState {
  readonly current: { focused: boolean; current: { input: string } } | undefined
  readonly set: (ref: PromptRefState["current"]) => void
}

export const { use: usePromptRef, provider: PromptRefProvider } = createSimpleContext({
  name: "PromptRef",
  init: () => {
    const [ref, setRef] = createSignal<PromptRefState["current"]>(undefined)
    return {
      get current() { return ref() },
      set: setRef,
    }
  },
})

// 26. EditorContextProvider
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
        const cmd = editorCommand()
        if (!cmd) {
          throw new Error("$EDITOR / $VISUAL not set; cannot open external editor")
        }
      },
    }
  },
})

// 27. LocationProvider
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

// 28. HistoryProvider (aggregates PromptHistory + Stash + Frecency)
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

// 29. GoalProvider
export const { use: useGoal, provider: GoalProvider } = createSimpleContext<
  GoalState,
  { state: GoalState }
>({
  name: "Goal",
  init: (props) => props.state,
})
