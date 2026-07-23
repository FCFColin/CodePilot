// context-extra.tsx — SolidJS Context Providers (extra set)
// Task 4.5 削减: 原 14 个 Provider中, 删除 7 个零消费空壳, 保留 7 个实际被消费的 Provider + 1 个约束保留 (HistoryProvider).
// 保留的类型 (PermissionState/ProjectState/SyncState/DataState/PromptRefState/EditorState/LocationState)
// 仅用于公共 API 兼容, 不再提供 Provider/Hook.
// 删除的 Provider: Permission/Project/Sync/Data/PromptRef/Editor/Location

import { createSignal, createContext, useContext, type ParentProps } from 'solid-js';
import { createSimpleContext } from './helper';
import {
  createDialogState,
  createLocalState,
  createThemeState,
  createGoalState,
  type ThemeMode,
  type GoalState,
  type TerminalDimensions,
} from '../store';

// 15. PermissionState (type only, Provider deleted Task 4.5: 0 consumers)
export interface PermissionState {
  readonly mode: () => 'auto' | 'manual';
  readonly toggle: () => void;
}

// 16. ProjectState (type only, Provider deleted Task 4.5: 0 consumers)
export interface ProjectState {
  readonly workspace: {
    readonly current: () => string | undefined;
    readonly setCurrent: (id: string) => void;
    readonly register: (id: string, info: unknown) => void;
    readonly get: (id: string) => unknown;
  };
}

// 17. SyncState (type only, Provider deleted Task 4.5: 0 consumers)
export interface SyncState {
  readonly status: () => 'loading' | 'partial' | 'complete';
  readonly setStatus: (status: 'loading' | 'partial' | 'complete') => void;
  readonly data: () => {
    readonly session: ReadonlyArray<{ id: string; time: { updated: number } }>;
    readonly provider: ReadonlyArray<unknown>;
    readonly console_state: { switchableOrgCount: number; activeOrgName?: string };
  };
  readonly setData: (data: SyncState['data'] extends () => infer D ? D : never) => void;
}

// 18. DataState (type only, Provider deleted Task 4.5: 0 consumers)
export interface DataState {
  readonly get: <T = unknown>(key: string) => T | undefined;
  readonly set: (key: string, value: unknown) => void;
  readonly remove: (key: string) => void;
  readonly keys: () => ReadonlyArray<string>;
}

// 19. ThemeProvider
export const { use: useTheme, provider: ThemeProvider } = createSimpleContext({
  name: 'Theme',
  init: (props: { mode?: ThemeMode }) => createThemeState(props.mode ?? 'dark'),
});

// 19.5 DimensionsProvider
export const { use: useDimensions, provider: DimensionsProvider } = createSimpleContext<
  TerminalDimensions,
  { state: TerminalDimensions }
>({
  name: 'Dimensions',
  init: (props) => props.state,
});

// 20. LocalProvider
export const { use: useLocal, provider: LocalProvider } = createSimpleContext<
  ReturnType<typeof createLocalState>,
  { initialModel?: { providerID: string; modelID: string } }
>({
  name: 'Local',
  init: (props) => createLocalState({ model: props.initialModel }),
});

// 21. PromptStashProvider
export const { use: usePromptStash, provider: PromptStashProvider } = createSimpleContext({
  name: 'PromptStash',
  init: () => {
    const [entries, setEntries] = createSignal<
      ReadonlyArray<{ input: string; parts: unknown[]; timestamp: number }>
    >([]);
    return {
      list: entries,
      push: (entry: { input: string; parts: unknown[] }) => {
        setEntries((prev) => [...prev, { ...entry, timestamp: Date.now() }]);
      },
      pop: () => {
        const list = entries();
        if (list.length === 0) return undefined;
        const last = list[list.length - 1]!;
        setEntries((prev) => prev.slice(0, -1));
        return last;
      },
      remove: (index: number) => {
        setEntries((prev) => {
          if (index < 0 || index >= prev.length) return prev;
          return prev.filter((_, i) => i !== index);
        });
      },
    };
  },
});

// 22. DialogProvider
export const { use: useDialog, provider: DialogProvider } = createSimpleContext({
  name: 'Dialog',
  init: () => createDialogState(),
});

// 23. FrecencyProvider
export const { use: useFrecency, provider: FrecencyProvider } = createSimpleContext({
  name: 'Frecency',
  init: () => {
    const [data, setData] = createSignal<Record<string, { frequency: number; lastOpen: number }>>(
      {},
    );
    return {
      getFrecency: (filePath: string) => {
        const entry = data()[filePath];
        if (!entry) return 0;
        return entry.frequency / (1 + (Date.now() - entry.lastOpen) / 86400000);
      },
      updateFrecency: (filePath: string) => {
        setData((prev) => {
          const existing = prev[filePath];
          return {
            ...prev,
            [filePath]: {
              frequency: (existing?.frequency ?? 0) + 1,
              lastOpen: Date.now(),
            },
          };
        });
      },
      data,
    };
  },
});

// 24. PromptHistoryProvider
export interface PromptInfo {
  readonly input: string;
  readonly mode?: 'normal' | 'shell';
  readonly parts: unknown[];
}

export const { use: usePromptHistory, provider: PromptHistoryProvider } = createSimpleContext({
  name: 'PromptHistory',
  init: () => {
    const [history, setHistory] = createSignal<ReadonlyArray<PromptInfo>>([]);
    const [index, setIndex] = createSignal(0);
    return {
      history,
      index,
      move: (direction: 1 | -1, _input: string) => {
        const list = history();
        if (list.length === 0) return undefined;
        const next = Math.max(0, Math.min(list.length - 1, index() + direction));
        setIndex(next);
        return list[next];
      },
      append: (item: PromptInfo) => {
        setHistory((prev) => {
          const last = prev[prev.length - 1];
          if (last && JSON.stringify(last) === JSON.stringify(item)) return prev;
          return [...prev, item];
        });
        setIndex(history().length - 1);
      },
    };
  },
});

// 25. PromptRefState (type only, Provider deleted Task 4.5: 0 consumers)
export interface PromptRefState {
  readonly current: { focused: boolean; current: { input: string } } | undefined;
  readonly set: (ref: PromptRefState['current']) => void;
}

// 26. EditorState (type only, Provider deleted Task 4.5: 0 consumers)
export interface EditorState {
  readonly open: (path: string) => Promise<void>;
  readonly editorCommand: () => string | undefined;
}

// 27. LocationState (type only, Provider deleted Task 4.5: 0 consumers)
export interface LocationState {
  readonly cwd: () => string;
}

// 28. HistoryProvider (aggregates PromptHistory + Stash + Frecency)
// 约束保留 (Task 4.5 核心功能清单), 即使 useHistoryBundle 外部零消费也保留作为聚合层.
export interface HistoryBundle {
  readonly history: ReturnType<typeof usePromptHistory>;
  readonly stash: ReturnType<typeof usePromptStash>;
  readonly frecency: ReturnType<typeof useFrecency>;
}

const HistoryBundleContext = createContext<HistoryBundle>();

export function HistoryProvider(props: ParentProps) {
  const history = usePromptHistory();
  const stash = usePromptStash();
  const frecency = useFrecency();
  return (
    <HistoryBundleContext.Provider value={{ history, stash, frecency }}>
      {props.children}
    </HistoryBundleContext.Provider>
  );
}

export function useHistoryBundle(): HistoryBundle {
  const value = useContext(HistoryBundleContext);
  if (!value) throw new Error('HistoryBundle context must be used within a HistoryProvider');
  return value;
}

// 29. GoalProvider
export const { use: useGoal, provider: GoalProvider } = createSimpleContext<
  GoalState,
  { state: GoalState }
>({
  name: 'Goal',
  init: (props) => props.state,
});
