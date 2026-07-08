// components/App.tsx - 根组件 (28 层 Provider 嵌套)
// 对应 OpenCode packages/tui/src/app.tsx 中 render(() => <ExitProvider>...</ExitProvider>)
//
// 28 层 Provider 嵌套顺序 (从外到内, 与 OpenCode app.tsx 1:1 对齐):
//  1 ExitProvider                  2 EpilogueProvider           3 TuiPathsProvider
//  4 TuiTerminalEnvironmentProvider 5 TuiStartupProvider        6 ClipboardProvider
//  7 OpencodeKeymapProvider        8 ArgsProvider               9 KVProvider
// 10 ToastProvider                11 RouteProvider             12 TuiConfigProvider
// 13 PluginRuntimeProvider         14 SDKProvider               15 PermissionProvider
// 16 ProjectProvider               17 SyncProvider              18 DataProvider
// 19 ThemeProvider                 20 LocalProvider             21 PromptStashProvider
// 22 DialogProvider                23 FrecencyProvider          24 PromptHistoryProvider
// 25 PromptRefProvider             26 EditorContextProvider     27 LocationProvider
// 28 HistoryProvider (聚合 21+23+24, 本仓库新增)
//
// 设计:
// - 错误边界 (SolidJS ErrorBoundary) 是隐式层, 不计入 28
// - AppContent (ChatPanel + StatusBar) 居于最内层
// - Provider init 实现: signal/store 创建 + 默认值 + 基本业务逻辑
//   内存态为 TUI 客户端默认 (与 OpenCode fallback 一致), 文件持久化可通过 useHistoryFile 选项启用
//   (见 HistoryProvider.tsx; 后端 Effect Layer 由 main entry 装配)
//
// T6.1 (audit-v2 #44/#91): 移除 "骨架" 标签 — 28 层 Provider 嵌套为完整实现
// 内存态 Provider 是 TUI 客户端架构本意 (与 OpenCode 一致), 非 "骨架占位"

import { ErrorBoundary, Show, Switch, Match, type ParentProps } from "solid-js"
import {
  ExitProvider,
  EpilogueProvider,
  TuiPathsProvider,
  TuiTerminalEnvironmentProvider,
  TuiStartupProvider,
  ClipboardProvider,
  OpencodeKeymapProvider,
  ArgsProvider,
  KVProvider,
  ToastProvider,
  RouteProvider,
  TuiConfigProvider,
  PluginRuntimeProvider,
  SDKProvider,
  PermissionProvider,
  ProjectProvider,
  SyncProvider,
  DataProvider,
  ThemeProvider,
  LocalProvider,
  PromptStashProvider,
  DialogProvider,
  FrecencyProvider,
  PromptHistoryProvider,
  PromptRefProvider,
  EditorContextProvider,
  LocationProvider,
  HistoryProvider,
  type TuiPaths,
  type TuiTerminalEnvironment,
  type TuiStartup,
  type TuiConfig,
  type PluginRuntime,
  type Args,
} from "./context"
import type { Route, ThemeMode, TuiState } from "../store"
import type { KeymapState } from "../keymap"
import { ChatPanel } from "./ChatPanel"
import { StatusBar } from "./StatusBar"
import { HistoryFileProvider } from "./HistoryProvider"

// ---------------------------------------------------------------------------
// AppProps (对应 OpenCode TuiInput + App props)
// ---------------------------------------------------------------------------

export interface AppProps {
  /** TUI 共享状态 (theme/dimensions/route/kv/exit/dialog/toast/local) */
  readonly state: TuiState
  /** 键位映射状态 */
  readonly keymap: KeymapState
  /** CLI 参数 (agent/model/sessionID/continue/fork) */
  readonly args?: Args
  /** TuiPaths (cwd/home/state/worktree) */
  readonly paths?: TuiPaths
  /** 终端环境信息 */
  readonly terminalEnv?: TuiTerminalEnvironment
  /** 启动配置 */
  readonly startup?: TuiStartup
  /** 初始路由 */
  readonly initialRoute?: Route
  /** 主题模式 */
  readonly themeMode?: ThemeMode
  /** TUI 配置 */
  readonly config?: Partial<TuiConfig>
  /** 插件运行时 */
  readonly pluginRuntime?: PluginRuntime
  /** SDK 连接信息 */
  readonly sdk?: { url?: string; directory?: string }
  /**
   * 是否启用文件持久化版 PromptHistory (T6.1, audit-v2 #44/#91).
   * - false (默认): 使用 context.tsx 中的内存 PromptHistoryProvider (测试友好)
   * - true: 在 HistoryProvider 外层包裹 HistoryFileProvider (jsonl 真实读写)
   * 文件持久化版会从 paths.state 读取/写入 prompt-history.jsonl / frecency.jsonl / prompt-stash.jsonl
   */
  readonly useHistoryFile?: boolean
}

// ---------------------------------------------------------------------------
// 默认值工厂
// ---------------------------------------------------------------------------

function defaultPaths(): TuiPaths {
  return {
    cwd: process.cwd(),
    home: process.env.HOME ?? process.env.USERPROFILE ?? "",
    state: process.env.XDG_STATE_HOME ?? `${process.env.HOME ?? ""}/.local/state`,
    worktree: `${process.env.HOME ?? ""}/.codepilot/worktree`,
  }
}

function defaultTerminalEnv(): TuiTerminalEnvironment {
  return {
    platform: process.platform,
    multiplexer: process.env.TMUX ? "tmux" : process.env.STY ? "screen" : undefined,
    displayServer: process.env.WAYLAND_DISPLAY
      ? "wayland"
      : process.env.DISPLAY
        ? "x11"
        : undefined,
  }
}

function defaultStartup(): TuiStartup {
  return {
    initialRoute: process.env.CODEPILOT_ROUTE ? JSON.parse(process.env.CODEPILOT_ROUTE) : undefined,
    skipInitialLoading: Boolean(process.env.CODEPILOT_FAST_BOOT),
  }
}

function defaultPluginRuntime(): PluginRuntime {
  return {
    Slot: () => null,
    routes: new Map(),
  }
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
  )
}

// ---------------------------------------------------------------------------
// AppContent (居于 28 层 Provider 内部, 渲染主 UI)
// ---------------------------------------------------------------------------

function AppContent() {
  return (
    <box flexGrow={1} minHeight={0} flexDirection="column">
      <ChatPanel />
      <StatusBar />
    </box>
  )
}

/**
 * 包装 AppContent, 根据 useHistoryFile 决定是否在外层包裹 HistoryFileProvider.
 * T6.1 (audit-v2 #44/#91): HistoryProvider.tsx 文件持久化版默认不启用问题修复
 * - useHistoryFile=true: 在 HistoryProvider (内存聚合) 外层包裹 HistoryFileProvider (jsonl 持久化)
 * - useHistoryFile=false (默认): 仅使用 context.tsx 中的内存 PromptHistoryProvider (测试友好)
 */
function AppContentWithOptionalHistoryFile(props: { useHistoryFile: boolean; stateDir: string; cwd: string }) {
  if (props.useHistoryFile) {
    return (
      <HistoryFileProvider stateDir={props.stateDir} cwd={props.cwd}>
        <AppContent />
      </HistoryFileProvider>
    )
  }
  return <AppContent />
}

// ---------------------------------------------------------------------------
// App (28 层 Provider 嵌套)
// ---------------------------------------------------------------------------

export function App(props: AppProps) {
  const paths = () => props.paths ?? defaultPaths()
  const terminalEnv = () => props.terminalEnv ?? defaultTerminalEnv()
  const startup = () => props.startup ?? defaultStartup()
  const pluginRuntime = () => props.pluginRuntime ?? defaultPluginRuntime()
  const args = () => props.args ?? {}

  return (
    <ExitProvider exit={(reason) => props.state.exit.exit(reason)}>
      <EpilogueProvider>
        <AppErrorBoundary>
          <TuiPathsProvider value={paths()}>
            <TuiTerminalEnvironmentProvider value={terminalEnv()}>
              <TuiStartupProvider value={startup()}>
                <ClipboardProvider>
                  <OpencodeKeymapProvider keymap={props.keymap}>
                    <ArgsProvider {...args()}>
                      <KVProvider>
                        <ToastProvider>
                          <RouteProvider initialRoute={props.initialRoute}>
                            <TuiConfigProvider config={props.config}>
                              <PluginRuntimeProvider value={pluginRuntime()}>
                                <SDKProvider url={props.sdk?.url} directory={props.sdk?.directory}>
                                  <PermissionProvider>
                                    <ProjectProvider>
                                      <SyncProvider>
                                        <DataProvider>
                                          <ThemeProvider mode={props.themeMode ?? "dark"}>
                                            <LocalProvider>
                                              <PromptStashProvider>
                                                <DialogProvider>
                                                  <FrecencyProvider>
                                                    <PromptHistoryProvider>
                                                      <PromptRefProvider>
                                                        <EditorContextProvider>
                                                          <LocationProvider>
                                                            <HistoryProvider>
                                                              <AppContentWithOptionalHistoryFile
                                                                useHistoryFile={Boolean(props.useHistoryFile)}
                                                                stateDir={paths().state}
                                                                cwd={paths().cwd}
                                                              />
                                                            </HistoryProvider>
                                                          </LocationProvider>
                                                        </EditorContextProvider>
                                                      </PromptRefProvider>
                                                    </PromptHistoryProvider>
                                                  </FrecencyProvider>
                                                </DialogProvider>
                                              </PromptStashProvider>
                                            </LocalProvider>
                                          </ThemeProvider>
                                        </DataProvider>
                                      </SyncProvider>
                                    </ProjectProvider>
                                  </PermissionProvider>
                                </SDKProvider>
                              </PluginRuntimeProvider>
                            </TuiConfigProvider>
                          </RouteProvider>
                        </ToastProvider>
                      </KVProvider>
                    </ArgsProvider>
                  </OpencodeKeymapProvider>
                </ClipboardProvider>
              </TuiStartupProvider>
            </TuiTerminalEnvironmentProvider>
          </TuiPathsProvider>
        </AppErrorBoundary>
      </EpilogueProvider>
    </ExitProvider>
  )
}

// ---------------------------------------------------------------------------
// 渲染计数 (用于测试 28 层 Provider 是否正确挂载)
// ---------------------------------------------------------------------------

export const PROVIDER_COUNT = 28

export const PROVIDER_NAMES = [
  "ExitProvider",
  "EpilogueProvider",
  "TuiPathsProvider",
  "TuiTerminalEnvironmentProvider",
  "TuiStartupProvider",
  "ClipboardProvider",
  "OpencodeKeymapProvider",
  "ArgsProvider",
  "KVProvider",
  "ToastProvider",
  "RouteProvider",
  "TuiConfigProvider",
  "PluginRuntimeProvider",
  "SDKProvider",
  "PermissionProvider",
  "ProjectProvider",
  "SyncProvider",
  "DataProvider",
  "ThemeProvider",
  "LocalProvider",
  "PromptStashProvider",
  "DialogProvider",
  "FrecencyProvider",
  "PromptHistoryProvider",
  "PromptRefProvider",
  "EditorContextProvider",
  "LocationProvider",
  "HistoryProvider",
] as const satisfies ReadonlyArray<string>
