// components/HistoryProvider.tsx - 输入历史 Provider (PromptHistory + Frecency + PromptStash)
// 设计:
// - PromptHistory: 上/下箭头导航历史输入 (jsonl 持久化)
// - Frecency: 文件路径访问频次 (用于补全排序)
// - PromptStash: 暂存未提交的输入 (Ctrl+S 暂存, Ctrl+Shift+V 弹出)
// - FileHistory (Python) → PromptHistoryProvider (TS) 的迁移点
//
// 与 context.tsx 中内存版的区别:
// - 此文件实现真实文件持久化 (jsonl append/write)
// - context.tsx 中的 PromptHistoryProvider/FrecencyProvider/PromptStashProvider 为内存态 (测试友好)
// - T6.1 (audit-v2 #44/#91): App.tsx 通过 useHistoryFile prop 切换是否启用本文件持久化版
//   - useHistoryFile=true: 在 HistoryProvider 外层包裹 HistoryFileProvider
//   - useHistoryFile=false (默认): 仅使用 context.tsx 内存版 (测试/CI 友好)

import fs from 'node:fs/promises';
import path from 'path';
import { onMount, type ParentProps } from 'solid-js';
import { createStore, produce, unwrap } from 'solid-js/store';
import { createContext, useContext } from 'solid-js';
import { createSimpleContext } from './helper';

// ---------------------------------------------------------------------------
// 文件持久化工具 (与 OpenCode util/persistence.ts 对齐, 简化版)
// ---------------------------------------------------------------------------

async function readText(filePath: string): Promise<string> {
  try {
    return fs.readFile(filePath, 'utf-8');
  } catch {
    return '';
  }
}

async function writeText(filePath: string, text: string): Promise<void> {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, text, 'utf-8');
  } catch {
    // 静默忽略 (与 OpenCode 一致)
  }
}

async function appendText(filePath: string, text: string): Promise<void> {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.appendFile(filePath, text, 'utf-8');
  } catch {
    // 静默忽略
  }
}

// ---------------------------------------------------------------------------
// PromptHistory (对应 OpenCode prompt/history.tsx)
// ---------------------------------------------------------------------------

export interface PromptInfo {
  readonly input: string;
  readonly mode?: 'normal' | 'shell';
  readonly parts: ReadonlyArray<unknown>;
}

export const MAX_HISTORY_ENTRIES = 50;

export function parsePromptHistory(text: string): PromptInfo[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as PromptInfo;
      } catch {
        return undefined;
      }
    })
    .filter((line): line is PromptInfo => line !== undefined)
    .slice(-MAX_HISTORY_ENTRIES);
}

export function isDuplicateEntry(previous: PromptInfo | undefined, next: PromptInfo): boolean {
  if (!previous) return false;
  return JSON.stringify(previous) === JSON.stringify(next);
}

export const { use: usePromptHistoryFile, provider: PromptHistoryFileProvider } =
  createSimpleContext({
    name: 'PromptHistoryFile',
    init: (props: { stateDir: string }) => {
      const historyPath = path.join(props.stateDir, 'prompt-history.jsonl');
      const [store, setStore] = createStore<{ index: number; history: PromptInfo[] }>({
        index: 0,
        history: [],
      });

      onMount(async () => {
        const lines = parsePromptHistory(await readText(historyPath).catch(() => ''));
        setStore('history', lines);
        if (lines.length > 0) {
          await writeText(
            historyPath,
            lines.map((line) => JSON.stringify(line)).join('\n') + '\n',
          ).catch(() => {});
        }
      });

      return {
        move(direction: 1 | -1, input: string) {
          if (!store.history.length) return undefined;
          const current = store.history.at(store.index);
          if (!current) return undefined;
          if (current.input !== input && input.length) return undefined;
          setStore(
            produce((draft) => {
              const next = draft.index + direction;
              if (Math.abs(next) > draft.history.length) return;
              if (next > 0) return;
              draft.index = next;
            }),
          );
          if (store.index === 0) return { input: '', parts: [] };
          return store.history.at(store.index);
        },
        append(item: PromptInfo) {
          const entry = structuredClone(unwrap(item));
          if (isDuplicateEntry(store.history.at(-1), entry)) {
            setStore('index', 0);
            return;
          }
          let trimmed = false;
          setStore(
            produce((draft) => {
              draft.history.push(entry);
              if (draft.history.length > MAX_HISTORY_ENTRIES) {
                draft.history = draft.history.slice(-MAX_HISTORY_ENTRIES);
                trimmed = true;
              }
              draft.index = 0;
            }),
          );
          if (trimmed) {
            void writeText(
              historyPath,
              store.history.map((l) => JSON.stringify(l)).join('\n') + '\n',
            );
            return;
          }
          void appendText(historyPath, JSON.stringify(entry) + '\n');
        },
        get history() {
          return store.history;
        },
        get index() {
          return store.index;
        },
      };
    },
  });

// ---------------------------------------------------------------------------
// Frecency (对应 OpenCode prompt/frecency.tsx)
// ---------------------------------------------------------------------------

interface FrecencyEntry {
  readonly path: string;
  readonly frequency: number;
  readonly lastOpen: number;
}

export const MAX_FRECENCY_ENTRIES = 1000;

export function parseFrecency(text: string): FrecencyEntry[] {
  const latest = text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as FrecencyEntry;
      } catch {
        return undefined;
      }
    })
    .filter((line): line is FrecencyEntry => line !== undefined)
    .reduce<Record<string, FrecencyEntry>>((result, entry) => {
      result[entry.path] = entry;
      return result;
    }, {});
  return Object.values(latest)
    .sort((a, b) => b.lastOpen - a.lastOpen)
    .slice(0, MAX_FRECENCY_ENTRIES);
}

function calculateFrecency(entry?: { frequency: number; lastOpen: number }): number {
  if (!entry) return 0;
  return entry.frequency / (1 + (Date.now() - entry.lastOpen) / 86400000);
}

export const { use: useFrecencyFile, provider: FrecencyFileProvider } = createSimpleContext({
  name: 'FrecencyFile',
  init: (props: { cwd: string; stateDir: string }) => {
    const frecencyPath = path.join(props.stateDir, 'frecency.jsonl');
    const [store, setStore] = createStore<{
      data: Record<string, { frequency: number; lastOpen: number }>;
    }>({ data: {} });

    onMount(async () => {
      const lines = parseFrecency(await readText(frecencyPath).catch(() => ''));
      setStore(
        'data',
        Object.fromEntries(
          lines.map((entry) => [
            entry.path,
            { frequency: entry.frequency, lastOpen: entry.lastOpen },
          ]),
        ),
      );
      if (lines.length > 0) {
        await writeText(frecencyPath, lines.map((e) => JSON.stringify(e)).join('\n') + '\n').catch(
          () => {},
        );
      }
    });

    function updateFrecency(filePath: string) {
      const absolutePath = path.resolve(props.cwd, filePath);
      const newEntry = {
        frequency: (store.data[absolutePath]?.frequency || 0) + 1,
        lastOpen: Date.now(),
      };
      setStore('data', absolutePath, newEntry);
      void appendText(frecencyPath, JSON.stringify({ path: absolutePath, ...newEntry }) + '\n');
      if (Object.keys(store.data).length <= MAX_FRECENCY_ENTRIES) return;
      const sorted = Object.entries(store.data)
        .sort(([, a], [, b]) => b.lastOpen - a.lastOpen)
        .slice(0, MAX_FRECENCY_ENTRIES);
      setStore('data', Object.fromEntries(sorted));
      void writeText(
        frecencyPath,
        sorted.map(([p, e]) => JSON.stringify({ path: p, ...e })).join('\n') + '\n',
      );
    }

    return {
      getFrecency: (filePath: string) =>
        calculateFrecency(store.data[path.resolve(props.cwd, filePath)]),
      updateFrecency,
      data: () => store.data,
    };
  },
});

// ---------------------------------------------------------------------------
// PromptStash (对应 OpenCode prompt/stash.tsx)
// ---------------------------------------------------------------------------

export interface StashEntry {
  readonly input: string;
  readonly parts: PromptInfo['parts'];
  readonly timestamp: number;
}

export const MAX_STASH_ENTRIES = 50;

export function parsePromptStash(text: string): StashEntry[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as StashEntry;
      } catch {
        return undefined;
      }
    })
    .filter((line): line is StashEntry => line !== undefined)
    .slice(-MAX_STASH_ENTRIES);
}

export const { use: usePromptStashFile, provider: PromptStashFileProvider } = createSimpleContext({
  name: 'PromptStashFile',
  init: (props: { stateDir: string }) => {
    const stashPath = path.join(props.stateDir, 'prompt-stash.jsonl');
    const [store, setStore] = createStore<{ entries: StashEntry[] }>({ entries: [] });

    onMount(async () => {
      const lines = parsePromptStash(await readText(stashPath).catch(() => ''));
      setStore('entries', lines);
      if (lines.length > 0) {
        await writeText(stashPath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n').catch(
          () => {},
        );
      }
    });

    return {
      list() {
        return store.entries;
      },
      push(entry: Omit<StashEntry, 'timestamp'>) {
        const stash = structuredClone(unwrap({ ...entry, timestamp: Date.now() }));
        let trimmed = false;
        setStore(
          produce((draft) => {
            draft.entries.push(stash);
            if (draft.entries.length > MAX_STASH_ENTRIES) {
              draft.entries = draft.entries.slice(-MAX_STASH_ENTRIES);
              trimmed = true;
            }
          }),
        );
        if (trimmed) {
          void writeText(stashPath, store.entries.map((l) => JSON.stringify(l)).join('\n') + '\n');
          return;
        }
        void appendText(stashPath, JSON.stringify(stash) + '\n');
      },
      pop() {
        if (store.entries.length === 0) return undefined;
        const entry = store.entries[store.entries.length - 1]!;
        setStore(produce((draft) => void draft.entries.pop()));
        void writeText(
          stashPath,
          store.entries.length > 0
            ? store.entries.map((l) => JSON.stringify(l)).join('\n') + '\n'
            : '',
        );
        return entry;
      },
      remove(index: number) {
        if (index < 0 || index >= store.entries.length) return;
        setStore(produce((draft) => void draft.entries.splice(index, 1)));
        void writeText(
          stashPath,
          store.entries.length > 0
            ? store.entries.map((l) => JSON.stringify(l)).join('\n') + '\n'
            : '',
        );
      },
    };
  },
});

// ---------------------------------------------------------------------------
// HistoryProvider (聚合三个 Provider, 对应 App.tsx 中的 #28)
// ---------------------------------------------------------------------------

export interface HistoryBundleState {
  readonly stateDir: string;
  readonly cwd?: string;
}

const HistoryBundleFileContext = createContext<{
  history: ReturnType<typeof usePromptHistoryFile>;
  frecency: ReturnType<typeof useFrecencyFile>;
  stash: ReturnType<typeof usePromptStashFile>;
}>();

export function HistoryFileProvider(props: ParentProps<HistoryBundleState>) {
  return (
    <PromptHistoryFileProvider stateDir={props.stateDir}>
      <FrecencyFileProvider stateDir={props.stateDir} cwd={props.cwd ?? process.cwd()}>
        <PromptStashFileProvider stateDir={props.stateDir}>
          {props.children}
        </PromptStashFileProvider>
      </FrecencyFileProvider>
    </PromptHistoryFileProvider>
  );
}

export function useHistoryBundleFile() {
  const value = useContext(HistoryBundleFileContext);
  if (!value) {
    throw new Error('HistoryBundleFileContext must be used within a HistoryFileProvider');
  }
  return value;
}
