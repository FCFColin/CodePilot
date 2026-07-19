/**
 * pages 入口 — re-export 所有页面组件。
 *
 * 导出:
 * - AppLayout: 三段式布局 (侧边栏 + 主内容区 + 状态栏)
 * - HomePage: 首页 (欢迎 + 最近会话 + 快速操作)
 * - SessionPage: 会话页 (MessageList + InputBar)
 * - NewSessionPage: 草稿路由页 (/new-session?draftId=, P3-1)
 * - SettingsPage: 设置页 (主题切换 + 平台信息, P3-5)
 * - TerminalPage: 终端页 (xterm.js + node-pty, P3-6)
 */

export * from "./layout"
export * from "./home"
export * from "./session"
export * from "./settings"
export * from "./terminal"
