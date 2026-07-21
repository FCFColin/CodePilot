/**
 * 基础 UI 组件库入口（对齐 OpenCode ui/src/components/）。
 *
 * 当前导出（共 1 个基础组件）：
 * - button: 基础按钮（Polymorphic + variant/size）
 *
 * 双层组件架构（Task 3.5 文档化）：
 *   - `src/ui/components/`       — 基础 UI 库层（本目录）
 *                                 职责：基于 @kobalte/core 的可复用原子组件，
 *                                       仅依赖主题 CSS 变量，不依赖 platform context。
 *                                       适合跨页面/跨业务复用。
 *   - `src/renderer/components/` — 业务组件层
 *                                 职责：desktop 特定业务组件（FileTree / Onboarding /
 *                                       ProviderConfig / Updater / CommandPalette /
 *                                       dialog-fork / dialog-revert / dialog-session-diff /
 *                                       dnd-tabs / file-drop-zone 等），依赖
 *                                       `../context` 的 usePlatform 与 desktop 平台 API。
 *
 * 两层无同名 / 无功能重叠：基础组件层提供原子能力，业务组件层组合原子 + 业务逻辑。
 * 业务组件层不通过本目录的 Button，而是直接使用 @kobalte/core/*（P3-5 已删除
 * 13 个未使用封装：avatar / badge / card / checkbox / dialog / icon-button /
 * select / spinner / switch / tabs / tag / toast / tooltip）。
 *
 * Task 4.3 已确认本目录 13 个组件零引用并验证 lint/build/test 全绿；
 * 业务组件层（renderer/components/）中的 5 个零引用组件
 * （dialog-fork / dialog-revert / dialog-session-diff / dnd-tabs / file-drop-zone）
 * 不在 spec 删除范围内，保留。
 */
export * from './button';
