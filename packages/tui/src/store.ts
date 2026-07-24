// store.ts - SolidJS signal 状态管理 (ADR-024 全盘 Effect-TS, UI 层用 solid-js)
// 设计原则:
// - 全局 signal/store 用 createStore + createSignal
// - Provider 内部状态由各自 Provider 持有 (避免全局耦合)
// - 此文件仅放跨 Provider 共享的少量状态 (theme / dimensions / exit)
// - 流式输出节流: SSE 16ms 节流 + batch() 在 ChatPanel/MessageList 中实现
//
// 用途: 提供 TUI 顶层共享状态的 signal, 供 App.tsx 注入到对应 Provider

import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';

// ---------------------------------------------------------------------------
// 主题状态 (对应 OpenCode context/theme.tsx)
// ---------------------------------------------------------------------------

export type ThemeMode = 'dark' | 'light';

/** 最近会话摘要（用于 HomePage，避免引入 core 依赖）。 */
export interface RecentSession {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
  /** R9: 消息数（可选，用于摘要 fallback 显示 `(short-id · N msgs)`） */
  readonly messageCount?: number;
}

export interface ThemeColors {
  readonly background: string;
  readonly backgroundPanel: string;
  readonly backgroundElement: string;
  readonly border: string;
  readonly borderActive: string;
  readonly text: string;
  readonly textMuted: string;
  readonly primary: string;
  readonly secondary: string;
  readonly error: string;
  readonly warning: string;
  readonly success: string;
  readonly diffAdded: string;
  readonly diffRemoved: string;
  readonly tagBgOrange: string;
  readonly tagBgBlue: string;
  readonly tagText: string;
  readonly separator: string;
  readonly accentCyan: string;
}

const darkColors: ThemeColors = {
  background: '#1e1e2e',
  backgroundPanel: '#282a36',
  backgroundElement: '#313244',
  border: '#45475a',
  borderActive: '#89b4fa',
  text: '#cdd6f4',
  textMuted: '#6c7086',
  primary: '#89b4fa',
  secondary: '#a6adc8',
  error: '#f38ba8',
  warning: '#f9e2af',
  success: '#a6e3a1',
  diffAdded: '#73daca',
  diffRemoved: '#f38ba8',
  tagBgOrange: '#d97706',
  tagBgBlue: '#3b82f6',
  tagText: '#ffffff',
  separator: '#313244',
  accentCyan: '#74c7ec',
};

const lightColors: ThemeColors = {
  background: '#ffffff',
  backgroundPanel: '#f3f4f6',
  backgroundElement: '#e5e7eb',
  border: '#d1d5db',
  borderActive: '#1e66f5',
  text: '#1a1a1a',
  textMuted: '#6b7280',
  primary: '#1e66f5',
  secondary: '#5c5f77',
  error: '#dc2626',
  warning: '#d97706',
  success: '#16a34a',
  diffAdded: '#059669',
  diffRemoved: '#dc2626',
  tagBgOrange: '#d97706',
  tagBgBlue: '#3b82f6',
  tagText: '#ffffff',
  separator: '#e5e7eb',
  accentCyan: '#0891b2',
};

export interface ThemeState {
  readonly mode: () => ThemeMode;
  readonly colors: () => ThemeColors;
  readonly locked: () => boolean;
  readonly setMode: (mode: ThemeMode) => void;
  readonly lock: () => void;
  readonly unlock: () => void;
}

export function createThemeState(initial: ThemeMode = 'dark'): ThemeState {
  const [mode, setMode] = createSignal<ThemeMode>(initial);
  const [locked, setLocked] = createSignal(false);
  const colors = () => (mode() === 'dark' ? darkColors : lightColors);
  return {
    mode,
    colors,
    locked,
    setMode,
    lock: () => setLocked(true),
    unlock: () => setLocked(false),
  };
}

// ---------------------------------------------------------------------------
// 终端尺寸 (对应 OpenCode useTerminalDimensions)
// ---------------------------------------------------------------------------

export interface TerminalDimensions {
  readonly width: () => number;
  readonly height: () => number;
  readonly setSize: (w: number, h: number) => void;
}

export function createTerminalDimensions(width = 80, height = 24): TerminalDimensions {
  const [w, setW] = createSignal(width);
  const [h, setH] = createSignal(height);
  return {
    width: w,
    height: h,
    setSize: (nw, nh) => {
      setW(nw);
      setH(nh);
    },
  };
}

// ---------------------------------------------------------------------------
// 路由状态 (对应 OpenCode context/route.tsx)
// ---------------------------------------------------------------------------

export type Route =
  | { type: 'home' }
  | { type: 'session'; sessionID: string }
  | { type: 'plugin'; id: string; data?: Record<string, unknown> }
  | { type: 'settings' }
  | { type: 'sessions' }
  | { type: 'help' };

export interface RouteState {
  readonly data: () => Route;
  readonly navigate: (route: Route) => void;
}

export function createRouteState(initial?: Route): RouteState {
  const [store, setStore] = createStore<Route>(initial ?? { type: 'home' });
  return {
    data: () => store,
    navigate: (route) => setStore(route),
  };
}

// ---------------------------------------------------------------------------
// KV 持久化标志位 (对应 OpenCode context/kv.tsx)
// ---------------------------------------------------------------------------

export type KvValue = string | number | boolean | null;

export interface KvState {
  readonly get: (key: string, defaultValue: KvValue) => KvValue;
  readonly set: (key: string, value: KvValue) => void;
}

export function createKvState(initial: Record<string, KvValue> = {}): KvState {
  const [store, setStore] = createStore<Record<string, KvValue>>({ ...initial });
  return {
    get: (key, defaultValue) => (store[key] ?? defaultValue) as KvValue,
    set: (key, value) => {
      (setStore as (k: string, v: KvValue) => void)(key, value);
    },
  };
}

// ---------------------------------------------------------------------------
// Exit 状态 (对应 OpenCode context/exit.tsx)
// ---------------------------------------------------------------------------

export interface ExitState {
  readonly reason: () => unknown;
  readonly exit: (reason?: unknown) => void;
}

export function createExitState(): ExitState {
  const [reason, setReason] = createSignal<unknown>(undefined);
  return {
    reason,
    exit: setReason,
  };
}

// ---------------------------------------------------------------------------
// Dialog 状态 (对应 OpenCode ui/dialog.tsx)
// ---------------------------------------------------------------------------

export interface DialogState {
  readonly current: () => (() => unknown) | undefined;
  readonly replace: (render: () => unknown) => void;
  readonly clear: () => void;
}

export function createDialogState(): DialogState {
  const [current, setCurrent] = createSignal<(() => unknown) | undefined>(undefined);
  return {
    current,
    // SolidJS 陷阱: setCurrent(fn) 会调用 fn 获取返回值作为新 state
    // 要存储函数本身, 需包装为 () => fn, 让 SolidJS 调用外层返回内层函数
    replace: (render) => setCurrent(() => render),
    clear: () => setCurrent(() => undefined),
  };
}

// ---------------------------------------------------------------------------
// Toast 状态 (对应 OpenCode ui/toast.tsx)
// ---------------------------------------------------------------------------

export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastEntry {
  readonly id: number;
  readonly message: string;
  readonly variant: ToastVariant;
  readonly title?: string;
  readonly duration: number;
}

export interface ToastState {
  readonly toasts: () => ReadonlyArray<ToastEntry>;
  readonly show: (input: {
    message: string;
    variant?: ToastVariant;
    title?: string;
    duration?: number;
  }) => void;
  readonly dismiss: (id: number) => void;
  readonly error: (error: unknown) => void;
}

export function createToastState(): ToastState {
  const [toasts, setToasts] = createSignal<ToastEntry[]>([]);
  let nextId = 0;
  return {
    toasts,
    show: ({ message, variant = 'info', title, duration = 3000 }) => {
      const id = ++nextId;
      setToasts((prev) => [...prev, { id, message, variant, title, duration }]);
      if (duration > 0) {
        setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, duration);
      }
    },
    dismiss: (id) => setToasts((prev) => prev.filter((t) => t.id !== id)),
    error: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      setToasts((prev) => [...prev, { id: ++nextId, message, variant: 'error', duration: 5000 }]);
    },
  };
}

// ---------------------------------------------------------------------------
// Local 状态 (agent/model 选择, 对应 OpenCode context/local.tsx)
// ---------------------------------------------------------------------------

export interface LocalState {
  readonly agent: () => string;
  readonly setAgent: (id: string) => void;
  readonly model: () => { providerID: string; modelID: string } | undefined;
  readonly setModel: (m: { providerID: string; modelID: string }) => void;
  readonly permissionMode: () => 'auto' | 'manual';
  readonly togglePermission: () => void;
}

export function createLocalState(initial?: {
  agent?: string;
  model?: { providerID: string; modelID: string };
}): LocalState {
  const [agent, setAgent] = createSignal(initial?.agent ?? 'codepilot');
  const [model, setModel] = createSignal(initial?.model);
  const [permMode, setPermMode] = createSignal<'auto' | 'manual'>('manual');
  return {
    agent,
    setAgent,
    model,
    setModel,
    permissionMode: permMode,
    togglePermission: () => setPermMode((p) => (p === 'auto' ? 'manual' : 'auto')),
  };
}

// ---------------------------------------------------------------------------
// Goal 模式状态 (P3-2.2: /goal 命令进入持续循环模式)
// tui.ts 持有引用, 注入 App → GoalProvider → StatusBar 读取显示
// ---------------------------------------------------------------------------

export interface GoalState {
  readonly active: () => boolean;
  readonly description: () => string;
  readonly setActive: (active: boolean) => void;
  readonly setDescription: (desc: string) => void;
}

export function createGoalState(): GoalState {
  const [active, setActive] = createSignal(false);
  const [description, setDescription] = createSignal('');
  return { active, description, setActive, setDescription };
}

// ---------------------------------------------------------------------------
// 顶层 TuiState 装配 (供 App.tsx 注入到对应 Provider)
// ---------------------------------------------------------------------------

export interface TuiState {
  readonly theme: ThemeState;
  readonly dimensions: TerminalDimensions;
  readonly route: RouteState;
  readonly kv: KvState;
  readonly exit: ExitState;
  readonly dialog: DialogState;
  readonly toast: ToastState;
  readonly local: LocalState;
}

export function createTuiState(initial?: {
  themeMode?: ThemeMode;
  route?: Route;
  initialModel?: { providerID: string; modelID: string };
}): TuiState {
  return {
    theme: createThemeState(initial?.themeMode),
    dimensions: createTerminalDimensions(),
    route: createRouteState(initial?.route),
    kv: createKvState(),
    exit: createExitState(),
    dialog: createDialogState(),
    toast: createToastState(),
    local: createLocalState({ model: initial?.initialModel }),
  };
}
