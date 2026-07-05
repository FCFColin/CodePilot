# TUI 调研 - 仓库清单与 TUI 入口定位（Task 1）

> 调研对象：4 个同类 CLI 编码智能体的 TUI 实现
> 范围：仅做"仓库准备 + TUI 入口定位"，产出清单，不做深挖
> 临时克隆路径：`%TEMP%\tui-research\<repo-name>`（不污染项目目录）
> 生成日期：2026-07-05

---

## 1. 仓库克隆结果

| 仓库 | URL | 克隆状态 | 本地路径 | 大小（估） |
|---|---|---|---|---|
| kilocode | https://github.com/kilo-org/kilocode | ✅ 成功（浅克隆） | `%TEMP%\tui-research\kilocode` | ~37 MiB（含 LFS filter） |
| opencode | https://github.com/anomalyco/opencode | ✅ 成功（浅克隆） | `%TEMP%\tui-research\opencode` | 中等（6176 个文件） |
| continue | https://github.com/continuedev/continue | ✅ 成功（浅克隆） | `%TEMP%\tui-research\continue` | 中等（3057 个文件） |
| langcli | https://github.com/LangcliTeam/langcli | ✅ 成功（浅克隆） | `%TEMP%\tui-research\langcli` | 中等（2447 个文件） |

**结论**：4 个仓库全部克隆成功，无失败项。任务描述中"opencode 疑似 Go + Bubble Tea""kilocode 疑似 Roo Code fork""continue 疑似 VSCode/JetBrains 扩展""langcli 技术栈未知"的猜测均与实际不符（详见下节）。

---

## 2. 技术栈与 TUI 框架

| 仓库 | 主语言 | TUI 框架 | 框架版本 | 证据（清单文件路径 + 行号） |
|---|---|---|---|---|
| kilocode | TypeScript（Bun monorepo） | **OpenTUI + SolidJS** | `@opentui/core` `@opentui/solid` `@opentui/keymap` = 0.2.15；`opentui-spinner` = 0.0.6；`solid-js` = 1.9.12 | `package.json:34-36, 80`（catalog 解析）；`packages/opencode/package.json:123-125` |
| opencode | TypeScript（Bun monorepo） | **OpenTUI + SolidJS** | `@opentui/core` `@opentui/solid` `@opentui/keymap` = 0.3.4；`opentui-spinner` = 0.0.7；`solid-js` = 1.9.10 | `package.json:42-44, 57, 90`（catalog）；`packages/tui/package.json:55-57, 66`；`packages/tui/src/app.tsx:1`（`import { render } from "@opentui/solid"`） |
| continue | TypeScript（多包仓库，npm） | **Ink + React** | `ink` = ^6.1.0；`react` = ^19.1.0；`@testing-library/react` = ^16.3.0；`ink-testing-library` = ^4.0.0；`chalk` = ^5.4.1；`commander` = ^14.0.0 | `extensions/cli/package.json:111-112, 89, 91`；入口 `extensions/cli/src/index.ts:6`（`import { Command } from "commander"`） |
| langcli | TypeScript（Bun 单包） | **自研 ink 实现**（基于 React 19 + react-reconciler） | `react` = ^19.2.4；`react-reconciler` = ^0.33.0；`@types/react-reconciler` = ^0.33.0；无 `ink` 依赖（自研）；`chalk` = ^5.6.2；`cli-boxes`/`wrap-ansi`/`cli-highlight` 辅助 | `package.json:168-170, 136, 138-139, 168`；自研实现位于 `src/ink/`（含 yoga 布局、termio 终端 IO 解析、reconciler） |

**关键修正**：
- opencode 不是 Go + Bubble Tea，而是 TypeScript + OpenTUI（基于 SolidJS 反应式系统的 TUI 框架）
- kilocode 不是 Roo Code fork，而是 **opencode 的 fork**（同样基于 OpenTUI + SolidJS，技术栈几乎一致）
- continue 除了 VSCode/JetBrains 扩展外，还有一个独立的 **CLI 子项目**用 Ink 实现 TUI
- langcli 是 Claude Code 风格 fork，**自研了一套 ink**（未直接依赖 `ink` 包，基于 React 19 + react-reconciler 重写）

---

## 3. TUI 入口文件清单

### 3.1 opencode（`packages/tui/` + `packages/cli/`）

**TUI 目录**：
- `packages/tui/src/` —— TUI 实现核心（**25029 行 / 152 文件**）
- `packages/cli/src/` —— CLI 入口与命令分发（**630 行 / 17 文件**）

**关键入口文件**（相对仓库根）：
1. `packages/cli/src/index.ts` —— CLI 总入口，用 Effect 框架分发 `$ / api / debug / migrate / service / serve` 子命令
2. `packages/tui/src/index.tsx` —— TUI 包导出（仅 `export { run } from "./app"`）
3. `packages/tui/src/app.tsx` —— **TUI 主入口**，调用 `render()` from `@opentui/solid`，挂载根组件
4. `packages/tui/src/runtime.tsx` —— TUI 运行时上下文（TuiPathsProvider / TuiStartupProvider / TuiTerminalEnvironmentProvider）
5. `packages/tui/src/keymap.tsx` —— 键位映射（基于 `@opentui/keymap`）
6. `packages/tui/src/routes/home.tsx` —— 首页路由
7. `packages/tui/src/routes/session/index.tsx` —— 会话主路由（聊天界面）
8. `packages/tui/src/routes/session/sidebar.tsx` —— 会话侧边栏
9. `packages/tui/src/routes/session/footer.tsx` —— 会话底部输入栏
10. `packages/tui/src/routes/session/permission.tsx` —— 权限请求 UI
11. `packages/tui/src/component/command-palette.tsx` —— 命令面板
12. `packages/tui/src/ui/dialog.tsx` —— 通用对话框 Provider
13. `packages/tui/src/context/sdk.tsx` —— SDK 上下文 Provider
14. `packages/tui/src/context/theme.tsx` —— 主题上下文
15. `packages/tui/src/theme/index.ts` —— 主题加载（30+ 内置主题 JSON）

**TUI 代码总量**：约 25029 行（packages/tui/src，仅 .ts/.tsx）

### 3.2 kilocode（`packages/opencode/src/cli/cmd/run/tui/`）

**TUI 目录**：
- `packages/opencode/src/cli/cmd/run/tui/` —— TUI 实现核心（kilocode 把 TUI 内嵌在 cli 子命令目录下，与上游 opencode 的 `packages/tui/` 结构不同）
- `packages/opencode/src/cli/` 整体 —— **51350 行 / 218 文件**（含 TUI + 非 TUI 命令）
- `packages/kilo-vscode/src/` —— VSCode 扩展（**49661 行 / 406 文件**，非 TUI，IDE 扩展形态）

**关键入口文件**（相对仓库根）：
1. `packages/opencode/src/cli/cmd/run/runtime.ts` —— run 命令运行时引导
2. `packages/opencode/src/cli/cmd/run/runtime.boot.ts` —— 启动引导
3. `packages/opencode/src/cli/cmd/run/runtime.lifecycle.ts` —— 生命周期
4. `packages/opencode/src/cli/cmd/run/runtime.stdin.ts` —— stdin 处理
5. `packages/opencode/src/cli/cmd/run/tui/app.tsx` —— **TUI 主入口**（与上游 app.tsx 对应）
6. `packages/opencode/src/cli/cmd/run/tui/keymap.tsx` —— 键位映射
7. `packages/opencode/src/cli/cmd/run/tui/routes/home.tsx` —— 首页路由
8. `packages/opencode/src/cli/cmd/run/tui/routes/session/index.tsx` —— 会话主路由
9. `packages/opencode/src/cli/cmd/run/tui/routes/session/sidebar.tsx` —— 侧边栏
10. `packages/opencode/src/cli/cmd/run/tui/routes/session/footer.tsx` —— 底部栏
11. `packages/opencode/src/cli/cmd/run/tui/component/command-palette.tsx` —— 命令面板
12. `packages/opencode/src/cli/cmd/run/tui/context/theme.tsx` —— 主题上下文（含 35+ 主题 JSON，比 opencode 多 kilo-v1.json、kilo.json、colorblind.json）
13. `packages/opencode/src/cli/cmd/run/tui/feature-plugins/system/diff-viewer.tsx` —— Diff 查看器
14. `packages/opencode/src/cli/cmd/run/tui/feature-plugins/sidebar/{context,files,lsp,mcp,todo}.tsx` —— 侧边栏多面板
15. `packages/opencode/src/cli/cmd/run/footer.{command,menu,permission,prompt,question,subagent,view}.tsx` —— 底部栏多态切换（kilocode 独有，比上游更细粒度）

**TUI 代码总量**：约 51350 行（packages/opencode/src/cli 整体，含非 TUI 命令；纯 TUI 子目录约占 60-70%）

### 3.3 continue（`extensions/cli/src/`）

**TUI 目录**：
- `extensions/cli/src/` —— CLI 子项目（**64686 行 / 424 文件**，含大量测试）
- `extensions/cli/src/ui/` —— TUI 组件核心
- `extensions/cli/src/ui/components/` —— 业务组件
- `extensions/cli/src/ui/hooks/` —— UI hooks
- `core/` —— IDE 与 CLI 共享的业务核心（**103759 行 / 619 文件**，含 LLM、indexing、edit、protocol 等）

**关键入口文件**（相对仓库根）：
1. `extensions/cli/src/index.ts` —— **CLI 总入口**，commander 分发 `chat / checks / ls / review / serve`
2. `extensions/cli/src/commands/chat.ts` —— chat 命令（启动 TUI 主入口）
3. `extensions/cli/src/commands/serve.ts` —— serve 命令（headless / agent 模式）
4. `extensions/cli/src/ui/AppRoot.tsx` —— **TUI 根组件**
5. `extensions/cli/src/ui/TUIChat.tsx` —— **TUI 聊天主界面**（核心组件）
6. `extensions/cli/src/ui/UserInput.tsx` —— 用户输入框
7. `extensions/cli/src/ui/MarkdownRenderer.tsx` —— Markdown 渲染
8. `extensions/cli/src/ui/DiffViewer.tsx` —— Diff 查看器
9. `extensions/cli/src/ui/ColoredDiff.tsx` —— 彩色 Diff
10. `extensions/cli/src/ui/ToolPermissionRequest.tsx` —— 工具权限请求 UI
11. `extensions/cli/src/ui/components/BottomStatusBar.tsx` —— 底部状态栏
12. `extensions/cli/src/ui/components/ChatScreenContent.tsx` —— 聊天屏内容
13. `extensions/cli/src/ui/components/ModeIndicator.tsx` —— 模式指示器
14. `extensions/cli/src/ui/hooks/useChat.ts` —— 聊天逻辑 hook
15. `extensions/cli/src/ui/hooks/useUserInput.ts` —— 用户输入 hook
16. `extensions/cli/src/ui/hooks/useTerminalSize.ts` —— 终端尺寸 hook
17. `extensions/cli/src/services/ServiceContainer.tsx` —— 服务容器（DI）
18. `extensions/cli/src/ui/index.ts` —— UI 导出汇总
19. `extensions/cli/src/init.ts` —— 初始化（console/stdout 拦截）
20. `extensions/cli/src/infoScreen.ts` —— 信息屏
21. `extensions/cli/src/onboarding.ts` —— 引导流程
22. `extensions/cli/spec/tui.md` —— TUI 模式规格文档
23. `docs/cli/tui-mode.mdx` —— TUI 模式用户文档

**TUI 代码总量**：约 64686 行（extensions/cli/src 整体，含测试；纯 UI 约占 40%）

### 3.4 langcli（`src/`，重点 `src/ink/`）

**TUI 目录**：
- `src/ink/` —— **自研 ink 实现**（**18130 行 / 100 文件**，重写了一整套 ink）
- `src/screens/` —— 屏幕级组件（REPL.tsx、Doctor.tsx）
- `src/components/` —— 通用组件（App.tsx、Message.tsx、Markdown.tsx、Spinner.tsx）
- `src/commands/` —— 子命令实现（50+ 子命令）
- `src/hooks/` —— React hooks（useTextInput、useVimInput、useSearchInput、useVoice 等）
- `src/tools/` —— 工具 UI（每个工具一个 UI.tsx）
- `src/` 整体 —— **497703 行 / 2175 文件**（体量最大，含业务逻辑、bridge、buddy、服务、utils）

**关键入口文件**（相对仓库根）：
1. `src/entrypoints/cli.tsx` —— **CLI 总入口**（动态 import 启动 profiler 与 main）
2. `src/main.tsx` —— 主流程
3. `src/ink/ink.tsx` —— **自研 ink 入口**（render 函数）
4. `src/ink/reconciler.ts` —— React Reconciler 实现
5. `src/ink/dom.ts` —— 虚拟 DOM 节点
6. `src/ink/renderer.ts` —— 渲染器
7. `src/ink/render-border.ts` —— 边框渲染
8. `src/ink/render-to-screen.ts` —— 屏幕输出
9. `src/ink/layout/yoga.ts` —— Yoga 布局引擎
10. `src/ink/termio/parser.ts` —— 终端 IO 解析器
11. `src/ink/components/App.tsx` —— ink 内部 App 组件
12. `src/screens/REPL.tsx` —— **REPL 主屏幕**（聊天界面）
13. `src/screens/Doctor.tsx` —— 诊断屏幕
14. `src/components/App.tsx` —— 业务层 App 组件
15. `src/components/Message.tsx` —— 消息组件
16. `src/components/Markdown.tsx` —— Markdown 渲染
17. `src/components/Messages.tsx` —— 消息列表
18. `src/state/AppState.tsx` —— 全局状态
19. `src/state/store.ts` —— 状态存储
20. `src/keybindings/{parser,resolver,schema}.ts` —— 键位系统
21. `src/replLauncher.tsx` —— REPL 启动器
22. `src/QueryEngine.ts` —— 查询引擎（对话编排）
23. `src/tools/{BashTool,GrepTool,GlobTool,AgentTool,...}/UI.tsx` —— 各工具 UI
24. `src/commands/` 下 50+ 子命令（agents, branch, buddy, chrome, clear, color, commit, copy, cost, diff, doctor, exit, fast, files, fork, help, hooks, ide, login, logout, mcp, memory, model, plan, resume, share, skills, stats, status, tag, tasks, theme, usage, vim, voice 等）

**TUI 代码总量**：自研 ink 约 18130 行；整体 src 约 497703 行（体量最大，但含大量非 TUI 业务逻辑）

---

## 4. TUI 形态分类

| 仓库 | TUI 形态 | 依据 |
|---|---|---|
| opencode | **完整 TUI** | OpenTUI/SolidJS 实现；有路由（home/session）、侧边栏（context/files/lsp/mcp/todo）、底部输入栏、命令面板、20+ dialog 组件、30+ 主题；分屏布局明确 |
| kilocode | **完整 TUI**（+ VSCode 扩展双形态） | opencode fork，TUI 实现等价甚至更细（footer 多态切换、diff-viewer、which-key）；另有 `packages/kilo-vscode` 提供 VSCode 扩展形态 |
| continue | **完整 TUI**（+ VSCode/JetBrains 扩展双形态） | Ink 6 + React 19 实现；有 AppRoot、TUIChat、UserInput、MarkdownRenderer、DiffViewer、ToolPermissionRequest、ModeIndicator 等完整组件；另在 `core/` + `extensions/intellij/` 提供 IDE 扩展形态 |
| langcli | **完整 TUI** | 自研 ink（React 19 + reconciler + yoga + termio）；有 REPL/Doctor 屏幕、50+ 子命令、各工具 UI、键位系统、Vim 输入、语音输入；体量最大、功能最丰富 |

**结论**：4 个仓库**全部为完整 TUI**，没有"无 TUI"或"轻量 TUI"项。任务描述中"对无 TUI 仓库缩小深挖范围"的预案不适用。

**双形态说明**：
- kilocode 与 continue 同时具备"终端 TUI"和"IDE 扩展"两种形态。后续 12 维度深挖时，**聚焦其 TUI 部分**；IDE 扩展部分仅作"UI 设计思想可移植性"参考（例如 continue 的 MarkdownRenderer、DiffViewer 在 IDE 与 CLI 间是否共享）。

---

## 5. 后续深挖建议（Task 2-5 重点）

| 仓库 | 建议重点阅读的目录/文件 |
|---|---|
| opencode | `packages/tui/src/app.tsx`（挂载逻辑）、`routes/session/`（聊天布局）、`component/command-palette.tsx`（命令面板）、`context/` 全套 Provider（状态管理）、`util/layout.ts` + `ui/border.ts`（布局/边框） |
| kilocode | `packages/opencode/src/cli/cmd/run/tui/app.tsx`（与上游对比 diff）、`footer.{command,permission,prompt,question,subagent}.tsx`（底部栏多态）、`feature-plugins/system/diff-viewer.tsx`、`feature-plugins/sidebar/`（多面板）、`context/theme/`（主题 JSON 列表，对比 opencode 多了哪些） |
| continue | `extensions/cli/src/ui/TUIChat.tsx`（聊天主界面）、`ui/AppRoot.tsx`（根组件）、`ui/MarkdownRenderer.tsx`（Markdown 渲染）、`ui/DiffViewer.tsx`（Diff）、`ui/hooks/useChat.ts`（聊天逻辑）、`services/ServiceContainer.tsx`（DI 模式）、`init.ts`（stdout 拦截） |
| langcli | `src/ink/ink.tsx` + `reconciler.ts` + `layout/yoga.ts`（自研 ink 内核）、`screens/REPL.tsx`（REPL 主屏）、`components/Markdown.tsx`、`keybindings/`（键位系统）、`tools/*/UI.tsx`（工具 UI 模式）、`hooks/useVimInput.ts` + `useSearchInput.ts`（输入交互） |

---

## 附：克隆与统计操作记录

- 浅克隆命令：`git clone --depth 1 <url> "$tmp\<repo-name>"`
- 行数统计：PowerShell `Get-ChildItem -Recurse` + `Measure-Object -Line`，统计 `.ts` + `.tsx` 文件
- 统计结果（行数 / 文件数）：
  - opencode `packages/tui/src`：25029 / 152
  - opencode `packages/cli/src`：630 / 17
  - kilocode `packages/opencode/src/cli`：51350 / 218
  - kilocode `packages/kilo-vscode/src`：49661 / 406（IDE 扩展，非 TUI）
  - langcli `src/ink`：18130 / 100
  - langcli `src` 整体：497703 / 2175
  - continue `extensions/cli/src`：64686 / 424
  - continue `core`：103759 / 619（IDE 共享业务，非 TUI）
