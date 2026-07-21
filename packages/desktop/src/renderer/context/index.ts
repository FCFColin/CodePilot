/**
 * context 入口 — re-export 所有 app 包的 Provider / hook。
 *
 * 导出:
 * - platform: PlatformProvider / usePlatform / PlatformAPI / PlatformKind 等类型
 * - session: SessionProvider / useSession / SessionInfo
 * - agent: AgentProvider / useAgent / Message / ToolCallInfo / AgentStatus
 * - tabs: TabsProvider / useTabs / useTabsOptional / TabInfo / createTabsStore (P3-1 多 Tab 会话模型)
 * - theme: ThemeProvider / useTheme / ThemeEntry (P3-3 命名主题 + 持久化 + CSS 注入)
 *
 * 注意: app.tsx 仍使用 @codepilot/ui/context 的 ThemeContextProvider 管理暗/亮 mode
 *   (P1-5)。本包的 ThemeProvider 是其超集，管理 36+ 命名主题，由命令面板/设置页
 *   消费；接入 Provider 矩阵由后续任务处理。
 */

export * from './Platform';
export * from './Session';
export * from './Agent';
export * from './tabs';
export * from './Theme';
