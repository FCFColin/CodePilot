// app.tsx — SolidJS 业务层入口 (P1-4, P3-4 统一装配 P3-1/2/3, P3-5 路由持久化)
//
// 对应 desktop 的 App.tsx (Provider 矩阵 + ErrorBoundary), 但平台无关:
//   - AppBaseProviders: 组合 ErrorBoundary → PlatformProvider → ThemeContextProvider
//                       → ThemeProvider (P3-3) → QueryClientProvider (P3-4)
//                       → SessionProvider → AgentProvider
//   - AppInterface: TabsProvider (P3-1) + MemoryRouter + AppLayout
//                   + CommandPalette (P3-2) + /new-session + /settings 路由
//                   + usePersistedRoute (P3-5, URL 持久化 + 启动恢复)
//
// 与 desktop 原版差异:
//   - Theme 统一: ThemeProvider (renderer/context) 为 Source of Truth, 管理命名主题
//     + CSS 变量注入 + data-theme + 持久化; ThemeContextProvider (@codepilot/ui) 作为
//     兼容层保留, 由 ThemeProvider 双向同步 mode
//   - QueryClientProvider (P3-4): 注入 @tanstack/solid-query, 为后续 useQuery/
//     useMutation 改造提供缓存/loading state/去重基础设施
//   - TabsProvider (P3-1): 多 Tab 会话模型, 包裹路由
//   - CommandPalette (P3-2): Ctrl+P 命令面板, 装配在路由内 (可 useNavigate)
//   - URL 持久化 (P3-5): usePersistedRoute 在 AppInterfaceContent 装配,
//     onMount 从 store 恢复上次 URL, createEffect 持久化当前 URL
//     (namespace="router", key="last-url"), 窗口重启后恢复到之前的会话
//   - Platform 通过 platformAPI props 注入 (依赖倒置, 不读 window.api)

import { ErrorBoundary, Show, createSignal, type JSX, type ParentProps } from 'solid-js';
import { MemoryRouter, Navigate, Route, useNavigate } from '@solidjs/router';
import { ThemeContextProvider } from '../ui/context';
import { QueryClient, QueryClientProvider } from '@tanstack/solid-query';
import {
  PlatformProvider,
  SessionProvider,
  AgentProvider,
  ThemeProvider,
  TabsProvider,
  useTabs,
  useSession,
  useTheme,
  draftHref,
  type PlatformAPI,
  type PlatformKind,
  type TabInfo,
} from './context';
import { createQueryClientOptions } from './context/query-client';
import { CommandPalette, type CommandItem } from './components/command-palette';
import { usePersistedRoute } from './hooks/use-persisted-route';
import { AppLayout, HomePage, SessionPage, SettingsPage } from './pages';
import { DesktopThemeSync } from './platform-adapter';

// ─── 致命错误界面 ───────────────────────────────────────────────────────

function FatalError(props: { title: string; detail: string; onReset?: () => void }): JSX.Element {
  return (
    <div class="app-fatal" role="alert">
      <h1 class="app-fatal__title">⚠ {props.title}</h1>
      <pre class="app-fatal__detail">{props.detail}</pre>
      <Show when={props.onReset}>
        <button class="app-fatal__reset" onClick={() => props.onReset?.()}>
          重试
        </button>
      </Show>
    </div>
  );
}

// ─── QueryClient 单例 ──────────────────────────────────────────────────

/**
 * QueryClient 单例 (模块级, 整个应用生命周期复用)。
 *
 * 使用同步 new QueryClient 而非动态导入, 使 QueryClientProvider 装配无需
 * Suspense 边界。配置来自 createQueryClientOptions (集中管理, 便于测试)。
 */
let queryClient: QueryClient | null = null;

function getQueryClient(): QueryClient {
  if (queryClient === null) {
    queryClient = new QueryClient(createQueryClientOptions());
  }
  return queryClient;
}

// ─── AppBaseProviders ──────────────────────────────────────────────────

/** AppBaseProviders 属性。 */
export interface AppBaseProvidersProps extends ParentProps {
  /** 平台 API 实现 (由调用方注入)。 */
  readonly platformAPI: PlatformAPI;
  /** 平台种类, 默认 "desktop"。 */
  readonly platformKind?: PlatformKind;
  /** 初始主题模式, 默认 "dark"。 */
  readonly initialTheme?: 'dark' | 'light';
}

/**
 * AppBaseProviders — 基础 Provider 矩阵。
 *
 * 嵌套顺序 (外 → 内):
 *   ErrorBoundary → PlatformProvider → ThemeContextProvider (ui, 兼容层)
 *     → ThemeProvider (命名主题, Source of Truth) → DesktopThemeSync
 *     → QueryClientProvider (P3-4)
 *     → SessionProvider → AgentProvider → children
 *
 * 任何渲染错误 (含 platformAPI 缺失等) 由 ErrorBoundary 捕获渲染 FatalError。
 */
export function AppBaseProviders(props: AppBaseProvidersProps): JSX.Element {
  return (
    <ErrorBoundary
      fallback={(err: unknown, reset: () => void) => {
        const detail = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
        return <FatalError title="渲染错误" detail={detail} onReset={reset} />;
      }}
    >
      <PlatformProvider platformAPI={props.platformAPI} platformKind={props.platformKind}>
        <ThemeContextProvider initialMode={props.initialTheme ?? 'dark'}>
          <ThemeProvider>
            <DesktopThemeSync />
            <QueryClientProvider client={getQueryClient()}>
              <SessionProvider>
                <AgentProvider>{props.children}</AgentProvider>
              </SessionProvider>
            </QueryClientProvider>
          </ThemeProvider>
        </ThemeContextProvider>
      </PlatformProvider>
    </ErrorBoundary>
  );
}

// ─── AppInterface (页面路由 + 全局 UI) ─────────────────────────────────

/**
 * 草稿 Tab 关闭前确认回调 (返回 false 中止关闭)。
 */
function confirmDraftClose(_tab: TabInfo): boolean {
  if (typeof window === 'undefined') return true;
  return window.confirm('关闭未保存的草稿会话？');
}

/**
 * AppRouterShell — MemoryRouter root wrapper (布局 + 全局 UI)。
 *
 * 对应原 AppInterfaceContent 职责:
 *   - 用 AppLayout 包裹路由内容
 *   - 调用 usePersistedRoute (P3-5) 持久化 URL
 *   - 装配 CommandPalette (P3-2, Ctrl+P 触发)
 *
 * 注意: @solidjs/router@0.15+ 移除 Routes 导出, Route 直接作为
 * MemoryRouter 的子组件, root wrapper 包裹所有路由内容。
 */
function AppRouterShell(props: ParentProps): JSX.Element {
  const navigate = useNavigate();
  const session = useSession();
  const tabs = useTabs();
  const theme = useTheme();
  const [paletteOpen, setPaletteOpen] = createSignal(false);

  // P3-5: 持久化当前路由 + 启动时恢复上次路由
  usePersistedRoute();

  const commands: readonly CommandItem[] = [
    {
      id: 'new-session',
      label: '新建会话',
      description: '会话',
      keywords: ['new', 'session', '新建', '会话'],
    },
    {
      id: 'open-settings',
      label: '打开设置',
      description: '设置',
      keywords: ['settings', '设置', 'config', '配置'],
    },
    {
      id: 'toggle-theme',
      label: '切换主题模式',
      description: '主题',
      keywords: ['theme', '主题', 'toggle', 'mode', '暗', '亮'],
    },
    {
      id: 'refresh-sessions',
      label: '刷新会话列表',
      description: '会话',
      keywords: ['refresh', '刷新', 'list', '列表'],
    },
  ];

  const onExecute = (cmd: CommandItem): void => {
    switch (cmd.id) {
      case 'new-session': {
        const tabId = tabs.openTab();
        const tab = tabs.tabs().find((t) => t.id === tabId);
        if (tab?.draftId) navigate(draftHref(tab.draftId));
        break;
      }
      case 'open-settings': {
        navigate('/settings');
        break;
      }
      case 'toggle-theme': {
        theme.toggleMode();
        break;
      }
      case 'refresh-sessions': {
        void session.refreshSessions();
        break;
      }
    }
  };

  return (
    <>
      <AppLayout>{props.children}</AppLayout>
      <CommandPalette
        commands={commands}
        onExecute={onExecute}
        open={paletteOpen()}
        onClose={() => setPaletteOpen(false)}
      />
    </>
  );
}

/**
 * AppInterface — 应用界面 (TabsProvider + 路由 + 布局 + 全局 UI)。
 *
 * 必须在 AppBaseProviders 内部使用 (依赖 usePlatform / useSession / useAgent /
 * useTheme / ThemeProvider / QueryClientProvider)。
 *
 * 嵌套: TabsProvider → MemoryRouter (root=AppRouterShell)
 *   (TabsProvider 在路由外, 因其纯状态管理不依赖路由; 路由内组件通过
 *    useTabsOptional/useTabs 访问 Tab 状态)
 *
 * 路由 (MemoryRouter, P3-5 完成 URL 持久化):
 *   /             → HomePage (欢迎 + 最近会话)
 *   /session/:id  → SessionPage (MessageList + InputBar)
 *   /new-session  → 重定向到 / (NewSessionPage 已删除, 草稿 Tab 改由 HomePage 承载)
 *   /settings     → SettingsPage (主题切换 + 平台信息, P3-5)
 *
 * URL 持久化 (P3-5): AppRouterShell 内调用 usePersistedRoute(),
 *   onMount 从 platformAPI.storeGet 恢复上次 URL, createEffect 通过
 *   platformAPI.storeSet 持久化当前 URL (namespace="router", key="last-url"),
 *   窗口重启后恢复到之前的会话。
 *
 * 全局 UI: CommandPalette (P3-2, Ctrl+P 触发, 含 "打开设置" 命令 P3-5)。
 */
export function AppInterface(): JSX.Element {
  return (
    <TabsProvider onBeforeClose={confirmDraftClose}>
      <MemoryRouter root={AppRouterShell}>
        <Route path="/" component={HomePage} />
        <Route path="/session/:id" component={SessionPage} />
        <Route path="/new-session" component={() => <Navigate href="/" />} />
        <Route path="/settings" component={SettingsPage} />
        <Route path="*" component={HomePage} />
      </MemoryRouter>
    </TabsProvider>
  );
}

// ─── App (便捷组合: AppBaseProviders + AppInterface) ───────────────────

/**
 * App — 便捷组合: AppBaseProviders 包裹 AppInterface。
 *
 * 调用方只需注入 platformAPI 即可获得完整应用界面。
 *
 * @example
 * <App platformAPI={electronAPI} platformKind="desktop" />
 */
export function App(props: {
  readonly platformAPI: PlatformAPI;
  readonly platformKind?: PlatformKind;
  readonly initialTheme?: 'dark' | 'light';
}): JSX.Element {
  return (
    <AppBaseProviders
      platformAPI={props.platformAPI}
      platformKind={props.platformKind}
      initialTheme={props.initialTheme}
    >
      <AppInterface />
    </AppBaseProviders>
  );
}
