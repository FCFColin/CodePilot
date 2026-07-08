// @codepilot/tui — legacy-ui 子模块入口 (数据层 + 类型契约)
// 对应 Python: codepilot/ui/ (__init__.py + 6 个 .py 文件)
// 全盘 Effect-TS (ADR-024): DisplayManager → DisplayManagerService (Context.Tag)
//
// 角色定位 (T2.F.4 整合决策):
// - 数据层: 类型契约 (RichPanel / RichText / UICallback) + 纯函数 (diff 生成 / panel 构建 / banner 构建)
// - 渲染层: 由 components/ (SolidJS JSX + @opentui/solid) 消费 legacy-ui 类型并渲染
// - 整合示例: components/DiffViewer.tsx 已复用 legacy-ui/diff-view.ts 的 generateUnifiedDiff
//
// 保留原因:
// - 73 个单测覆盖 panels/diff-view/banner/live-panel/slash/display 全部纯函数
// - DisplayManagerService (Effect Service) 作为 AgentLoop UICallback 实现, 与 LLM 层对接
// - 移除会破坏 DisplayManagerService → AgentLoop 集成 (T2.D 范畴)
// - 类型契约被 components/ 复用 (DIFF_LINE_STYLE_MAP / RichPanel 等)
//
// 与 OpenCode 对齐: OpenCode 也分 context/ (数据 + Provider) 和 component/ (渲染)
export * from "./types"
export * from "./panels"
export * from "./diff-view"
export * from "./banner"
export * from "./live-panel"
export * from "./slash"
export * from "./display"
