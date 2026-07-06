// components/App.tsx - 根组件 (28 层 Provider 嵌套骨架)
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
// - 所有 Provider 都使用骨架实现, 业务逻辑在各组件中实现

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
      fallback={(error, _reset) => (
        <box flexDirection="column" padding={1}>
          <text color="red" backgroundColor="black">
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
      <Switch>
        <Match when={true}>
          <ChatPanel />
        </Match>
      </Switch>
      <StatusBar />
    </box>
  )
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
                                                              <AppContent />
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
