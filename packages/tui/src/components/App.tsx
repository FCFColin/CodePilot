// components/App.tsx - 根组件 (17 层 Provider 嵌套, Task 4.5 削减自原 28 层)
//
// 17 层 Provider 嵌套顺序 (从外到内):
//  1 ImeCursorContext.Provider       (SolidJS Context, IME 光标管理)
//  2 ExitProvider                    (退出 reason + callback)
//  3 TuiPathsProvider                (cwd/home/state/worktree)
//  4 OpencodeKeymapProvider          (键位映射)
//  5 ToastProvider                   (toast 通知队列)
//  6 RouteProvider                   (当前路由)
//  7 ThemeProvider                   (主题)
//  8 DimensionsProvider              (终端尺寸, HomePage 响应式布局消费)
//  9 LocalProvider                   (agent/model/permissionMode 本地态)
// 10 PromptStashProvider             (输入暂存, InputBar + HistoryProvider 消费)
// 11 DialogProvider                  (对话框状态, CommandPalette/ConfirmDialog 消费)
// 12 FrecencyProvider                (文件访问频次, HistoryProvider 消费)
// 13 PromptHistoryProvider           (输入历史, InputBar + HistoryProvider 消费)
// 14 HistoryProvider                 (聚合 10+12+13, 约束保留)
// 15 GoalProvider                    (goal 模式状态, StatusBar 消费)
// 16 ToolCallProvider                (工具调用控制器, ToolCallView 消费)
// 17 StreamProvider                  (消息流控制器, MessageList 消费)
//
// 设计:
// - 错误边界 (SolidJS ErrorBoundary) 是隐式层, 不计入 16
// - AppContent (ChatPanel + StatusBar) 居于最内层
// - Task 4.5 删除了 16 个零消费空壳 Provider (原 28 层中仅为对齐 OpenCode 而存在):
//   Epilogue / TuiTerminalEnvironment / TuiStartup / Clipboard / Args / KV /
//   TuiConfig / PluginRuntime / SDK / Permission / Project / Sync / Data /
//   PromptRef / Editor / Location
// - 保留的类型 (TuiTerminalEnvironment / TuiStartup / ClipboardState / Args /
//   TuiConfig / PluginRuntime / SDKState / PermissionState / ProjectState /
//   SyncState / DataState / PromptRefState / EditorState / LocationState)
//   仍在 context-*.tsx 中导出, 仅用于 AppProps / 公共 API 兼容, 不再提供 Provider/Hook.

import { ErrorBoundary, Show, type ParentProps } from 'solid-js';
import { ChatPanel } from './ChatPanel';
import { SessionList } from './SessionList';
import {
  ExitProvider,
  useRoute,
  useTheme,
  TuiPathsProvider,
  OpencodeKeymapProvider,
  ToastProvider,
  RouteProvider,
  ThemeProvider,
  DimensionsProvider,
  LocalProvider,
  PromptStashProvider,
  DialogProvider,
  FrecencyProvider,
  PromptHistoryProvider,
  HistoryProvider,
  GoalProvider,
  type TuiPaths,
  type TuiTerminalEnvironment,
  type TuiStartup,
  type TuiConfig,
  type PluginRuntime,
  type Args,
} from './context';
import type { Route, ThemeMode, TuiState, GoalState, RecentSession } from '../store';
import { createGoalState } from '../store';
import type { KeymapState } from '../keymap';
import { StatusBar } from './StatusBar';
import { HistoryFileProvider } from './HistoryProvider';
import { StreamProvider, type StreamController } from './MessageList';
import { ToolCallProvider, type ToolCallController } from './ToolCallView';
import { ImeCursorContext, type ImeCursorManager } from '../terminal/ime-cursor';

// ---------------------------------------------------------------------------
// AppProps (对应 OpenCode TuiInput + App props)
// ---------------------------------------------------------------------------

export interface AppProps {
  readonly state: TuiState;
  readonly keymap: KeymapState;
  readonly args?: Args;
  readonly paths?: TuiPaths;
  readonly terminalEnv?: TuiTerminalEnvironment;
  readonly startup?: TuiStartup;
  readonly initialRoute?: Route;
  readonly themeMode?: ThemeMode;
  readonly config?: Partial<TuiConfig>;
  readonly pluginRuntime?: PluginRuntime;
  readonly sdk?: { url?: string; directory?: string };
  readonly useHistoryFile?: boolean;
  readonly onSendMessage?: (text: string) => void;
  readonly onSessionClick?: (sessionID: string) => void;
  readonly onClearOldSessions?: () => void;
  readonly streamController?: StreamController;
  readonly toolCallController?: ToolCallController;
  readonly goalState?: GoalState;
  readonly imeCursorManager?: ImeCursorManager | null;
  readonly initialModel?: { providerID: string; modelID: string };
  readonly recentSessions?: ReadonlyArray<RecentSession>;
}

// ---------------------------------------------------------------------------
// 默认值工厂
// ---------------------------------------------------------------------------

function defaultPaths(): TuiPaths {
  return {
    cwd: process.cwd(),
    home: process.env.HOME ?? process.env.USERPROFILE ?? '',
    state: process.env.XDG_STATE_HOME ?? `${process.env.HOME ?? ''}/.local/state`,
    worktree: `${process.env.HOME ?? ''}/.codepilot/worktree`,
  };
}

// ---------------------------------------------------------------------------
// ErrorBoundary 兜底 (对应 OpenCode ErrorComponent)
// ---------------------------------------------------------------------------

function AppErrorBoundary(props: ParentProps) {
  return (
    <ErrorBoundary
      fallback={(error: unknown, _reset: () => void) => (
        <box flexDirection="column" padding={1}>
          <text fg="red" bg="black">
            TUI Render Error
          </text>
          <text>{error instanceof Error ? error.message : String(error)}</text>
        </box>
      )}
    >
      {props.children}
    </ErrorBoundary>
  );
}

// ---------------------------------------------------------------------------
// AppContent (居于 Provider 树内部, 渲染主 UI)
// ---------------------------------------------------------------------------

function AppContent(props: {
  onSendMessage?: (text: string) => void;
  onSessionClick?: (sessionID: string) => void;
  onClearOldSessions?: () => void;
  recentSessions?: ReadonlyArray<RecentSession>;
}) {
  const route = useRoute();
  const theme = useTheme();
  return (
    <box flexGrow={1} minHeight={0} flexDirection="column" backgroundColor={theme.colors().background}>
      {/* P0-1: 主内容区域 — ChatPanel 内部的 scrollbox 负责滚动
          InputBar 在 ChatPanel 内部 flexShrink=0 固定底部
          StatusBar 在此处 flexShrink=0 固定最底部 */}
      <box flexGrow={1} minHeight={0} flexDirection="column">
        <Show when={route.data().type === 'settings'}>
          <box flexGrow={1} justifyContent="center" alignItems="center">
            <text fg={theme.colors().textMuted}>⚙️ Settings (P2-2: 路由扩展占位)</text>
          </box>
        </Show>
        <Show when={route.data().type === 'sessions'}>
          <SessionList />
        </Show>
        <Show when={route.data().type === 'help'}>
          <box flexGrow={1} justifyContent="center" alignItems="center">
            <text fg={theme.colors().textMuted}>❓ Help (P2-2: 路由扩展占位)</text>
          </box>
        </Show>
        <Show
          when={
            route.data().type === 'home' ||
            route.data().type === 'session' ||
            route.data().type === 'plugin'
          }
        >
          <ChatPanel
            onSendMessage={props.onSendMessage}
            onSessionClick={props.onSessionClick}
            onClearOldSessions={props.onClearOldSessions}
            recentSessions={props.recentSessions}
          />
        </Show>
      </box>
      {/* P0-1: StatusBar 固定最后一行 (flexShrink=0 防止被挤压) */}
      <StatusBar />
    </box>
  );
}

/**
 * 包装 AppContent, 根据 useHistoryFile 决定是否在外层包裹 HistoryFileProvider.
 * T6.1 (audit-v2 #44/#91): HistoryProvider.tsx 文件持久化版默认不启用问题修复
 * - useHistoryFile=true: 在 HistoryProvider (内存聚合) 外层包裹 HistoryFileProvider (jsonl 持久化)
 * - useHistoryFile=false (默认): 仅使用 context.tsx 中的内存 PromptHistoryProvider (测试友好)
 *
 * P2-2.2: 同时包裹 StreamProvider, 注入外部 streamController (若提供),
 * 使 tui.ts 的 onSendMessage 回调能驱动 MessageList 流式更新.
 */
function AppContentWithOptionalHistoryFile(props: {
  useHistoryFile: boolean;
  stateDir: string;
  cwd: string;
  onSendMessage?: (text: string) => void;
  onSessionClick?: (sessionID: string) => void;
  onClearOldSessions?: () => void;
  streamController?: StreamController;
  toolCallController?: ToolCallController;
  recentSessions?: ReadonlyArray<RecentSession>;
}) {
  // Bug-B fix: 始终包裹 HistoryFileProvider, 结构完全稳定, 避免条件切换导致组件树重挂载
  // (useHistoryFile 参数目前无实际作用, 但保留以向后兼容)
  return (
    <HistoryFileProvider stateDir={props.stateDir} cwd={props.cwd}>
      <ToolCallProvider controller={props.toolCallController}>
        <StreamProvider controller={props.streamController}>
          <AppContent
            onSendMessage={props.onSendMessage}
            onSessionClick={props.onSessionClick}
            onClearOldSessions={props.onClearOldSessions}
            recentSessions={props.recentSessions}
          />
        </StreamProvider>
      </ToolCallProvider>
    </HistoryFileProvider>
  );
}

// ---------------------------------------------------------------------------
// App (15 层 Provider 嵌套, Task 4.5 削减自原 28 层)
// ---------------------------------------------------------------------------

export function App(props: AppProps) {
  const paths = () => props.paths ?? defaultPaths();
  // P3-2.2: goal 状态 (外部注入优先, 否则内部创建 fallback)
  const goalState = props.goalState ?? createGoalState();

  return (
    <ImeCursorContext.Provider value={props.imeCursorManager ?? undefined}>
      <ExitProvider exit={(reason) => props.state.exit.exit(reason)}>
        <AppErrorBoundary>
          <TuiPathsProvider value={paths()}>
            <OpencodeKeymapProvider keymap={props.keymap}>
              <ToastProvider>
                <RouteProvider initialRoute={props.initialRoute} state={props.state?.route}>
                  <ThemeProvider mode={props.themeMode ?? 'dark'}>
                    <DimensionsProvider state={props.state.dimensions}>
                      <LocalProvider initialModel={props.initialModel}>
                        <PromptStashProvider>
                          <DialogProvider>
                            <FrecencyProvider>
                              <PromptHistoryProvider>
                                <HistoryProvider>
                                  <GoalProvider state={goalState}>
                                    <AppContentWithOptionalHistoryFile
                                      useHistoryFile={Boolean(props.useHistoryFile)}
                                      stateDir={paths().state}
                                      cwd={paths().cwd}
                                      onSendMessage={props.onSendMessage}
                                      onSessionClick={props.onSessionClick}
                                      onClearOldSessions={props.onClearOldSessions}
                                      streamController={props.streamController}
                                      toolCallController={props.toolCallController}
                                      recentSessions={props.recentSessions}
                                    />
                                  </GoalProvider>
                                </HistoryProvider>
                              </PromptHistoryProvider>
                            </FrecencyProvider>
                          </DialogProvider>
                        </PromptStashProvider>
                      </LocalProvider>
                    </DimensionsProvider>
                  </ThemeProvider>
                </RouteProvider>
              </ToastProvider>
            </OpencodeKeymapProvider>
          </TuiPathsProvider>
        </AppErrorBoundary>
      </ExitProvider>
    </ImeCursorContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// 渲染计数 (用于测试 Provider 是否正确挂载)
// Task 4.5: 原 28 层 (仅 28-list) 削减为 13 层 (28-list 范围内保留的 Provider).
// 完整嵌套 (含 ImeCursorContext + DimensionsProvider + GoalProvider + ToolCallProvider + StreamProvider) 共 17 层.
// ---------------------------------------------------------------------------

export const PROVIDER_COUNT = 13;

export const PROVIDER_NAMES = [
  'ExitProvider',
  'TuiPathsProvider',
  'OpencodeKeymapProvider',
  'ToastProvider',
  'RouteProvider',
  'ThemeProvider',
  'DimensionsProvider',
  'LocalProvider',
  'PromptStashProvider',
  'DialogProvider',
  'FrecencyProvider',
  'PromptHistoryProvider',
  'HistoryProvider',
] as const satisfies ReadonlyArray<string>;
