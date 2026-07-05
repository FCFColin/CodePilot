# kilocode TUI 实现调研

> 仓库：https://github.com/kilo-org/kilocode
> 技术栈：TypeScript + OpenTUI + SolidJS（opencode fork）
> 调研日期：2026-07-05
> 本地克隆：`%TEMP%\tui-research\kilocode`
> TUI 主目录：`packages/opencode/src/cli/cmd/tui/`（与上游 opencode 的 `packages/tui/` 不同，kilocode 把 TUI 内嵌在 cli 子命令目录下）
> Footer 多态实现：`packages/opencode/src/cli/cmd/run/footer.*.tsx`（与 TUI 主目录分离）

## 与 opencode 的关系说明

kilocode 是 opencode 的 fork，TUI 代码与 opencode 高度同源。本文档在每个维度标注"与 opencode 一致/差异"，但所有证据引用 kilocode 仓库自身的源码路径 + 行号。kilocode 自身改造点用 `// kilocode_change` 注释标记，可在源码中直接 grep 定位。本调研重点关注两个 kilocode 改造方向：**footer 多态切换** 与 **diff-viewer**。

---

## 维度 1：TUI 技术栈选型

**结论**：与 opencode 一致（OpenTUI + SolidJS），版本号通过 catalog 引用。

| 依赖 | 版本来源 | 证据 |
|---|---|---|
| `@opentui/core` / `@opentui/solid` / `@opentui/keymap` | `catalog:` 引用 | `packages/opencode/package.json#L123-L125` |
| `opentui-spinner` | `catalog:` 引用 | `packages/opencode/package.json#L161` |
| `solid-js` | `catalog:` 引用 | `packages/opencode/package.json#L166` |
| `tree-sitter-wasms` / `web-tree-sitter` | `^0.1.12` / `0.25.10` | `packages/opencode/package.json#L170,L175` |
| `fuzzysort` | `3.1.0` | `packages/opencode/package.json#L146` |

**渲染器配置**（`packages/opencode/src/cli/cmd/tui/app.tsx#L136-L158`）：
- `targetFps: 60`，`exitOnCtrlC: false`，`externalOutputMode: "passthrough"`
- `useKittyKeyboard` 条件启用（kilocode 改造，`app.tsx#L138`、`app.tsx#L145`）
- 鼠标支持受 `Flag.KILO_DISABLE_MOUSE` 与配置项控制（`app.tsx#L137`）
- `consoleOptions.keyBindings` 注册 `Ctrl+Y` 复制选区（`app.tsx#L150`）

**Fork 点差异**：kilocode 的 TUI 目录为 `packages/opencode/src/cli/cmd/tui/`，上游 opencode 为 `packages/tui/`。kilocode 把 TUI 内嵌在 cli 子命令目录下，与 cli 业务代码强耦合（见 `01-repo-inventory.md` 第 67-91 行）。

**主题**：内置 35+ 主题 JSON，比 opencode 多 `kilo.json`、`kilo-v1.json`、`colorblind.json` 三个 kilocode 专属主题（`packages/opencode/src/cli/cmd/tui/context/theme.tsx#L19-L41`）。

---

## 维度 2：架构分层

**结论**：与 opencode 同源，目录结构等价但路径不同。

TUI 代码组织为 4 层（相对仓库根）：

```
packages/opencode/src/cli/cmd/tui/
├── app.tsx                      # TUI 主入口（render 挂载 + Provider 嵌套 + App 组件）
├── keymap.tsx                   # 键位映射（基于 @opentui/keymap）
├── event.ts                     # TUI 事件定义
├── attention.ts                 # 焦点管理
├── routes/
│   ├── home.tsx                 # 首页路由
│   └── session/
│       ├── index.tsx            # 会话主路由（聊天界面 + 消息渲染 + 工具展示）
│       ├── footer.tsx           # 会话底部状态栏（非输入栏）
│       ├── sidebar.tsx          # 侧边栏
│       ├── permission.tsx       # 权限请求 UI
│       ├── question.tsx         # 问题请求 UI
│       ├── subagent-footer.tsx  # 子代理底部栏
│       ├── terminal.tsx         # 交互式终端 UI（kilocode 改造）
│       ├── network.tsx          # 网络请求 UI（kilocode 改造）
│       ├── suggest.tsx          # 建议提示 UI（kilocode 改造）
│       └── dialog-*.tsx         # 会话内对话框
├── context/                     # 状态层（SolidJS Context Provider）
│   ├── sdk.tsx                  # SDK + SSE 客户端
│   ├── theme.tsx                # 主题
│   ├── sync.tsx / sync-v2.tsx   # 数据同步
│   ├── route.tsx                # 路由
│   ├── project.tsx              # 项目
│   ├── local.tsx                # 本地状态（agent/model 选择）
│   ├── kv.tsx                   # 持久化键值
│   ├── prompt.tsx               # Prompt 引用
│   ├── exit.tsx                 # 退出生命周期
│   ├── args.tsx                 # CLI 参数
│   ├── editor.tsx               # 编辑器集成
│   ├── tui-config.tsx           # TUI 配置
│   ├── path-format.tsx          # 路径格式化
│   ├── helper.tsx               # createSimpleContext 工具
│   └── nudge.tsx                # 提示引导（kilocode 改造）
├── component/                   # 通用组件层
│   ├── prompt/                  # 输入框组件（index, history, frecency, stash, autocomplete）
│   ├── dialog-*.tsx             # 20+ 对话框组件
│   ├── command-palette.tsx      # 命令面板
│   ├── border.tsx               # 边框工具
│   ├── spinner.tsx              # 加载动画
│   ├── logo.tsx / kilo-logo.tsx # Logo
│   ├── error-component.tsx      # 错误边界
│   ├── todo-item.tsx            # TODO 项
│   ├── startup-loading.tsx      # 启动加载
│   └── use-connected.tsx        # 连接状态 hook
├── ui/                          # 通用 UI 原语层
│   ├── dialog.tsx               # DialogProvider
│   ├── dialog-alert.tsx / dialog-confirm.tsx / dialog-help.tsx / ...
│   ├── dialog-select.tsx / dialog-prompt.tsx
│   ├── toast.tsx                # Toast 通知
│   └── link.tsx                 # 链接组件
├── feature-plugins/             # 功能插件层（kilocode 改造重点）
│   ├── system/
│   │   ├── diff-viewer.tsx           # Diff 查看器（kilocode 重点改造）
│   │   ├── diff-viewer-ui.tsx        # Diff 查看器 UI 原语（Panel/PanelGroup/Separator）
│   │   ├── diff-viewer-file-tree.tsx # Diff 文件树
│   │   ├── which-key.tsx             # which-key 提示
│   │   ├── session-v2.tsx            # 会话 v2
│   │   └── plugins.tsx               # 插件管理
│   ├── sidebar/                  # 侧边栏多面板（context, files, lsp, mcp, todo, footer）
│   ├── session/                  # 会话插件（index, dialog, preview-pane, util）
│   └── home/                     # 首页插件（tips, tips-view, footer）
├── plugin/                       # 插件运行时
│   ├── runtime.ts                # TuiPluginRuntime
│   ├── api.tsx                   # createTuiApi
│   └── slots.tsx                 # 插件槽位
└── config/                       # 配置
    ├── tui.ts                    # TuiConfig
    └── keybind.ts                # TuiKeybind
```

**Footer 多态实现**（与 TUI 主目录分离，位于 `packages/opencode/src/cli/cmd/run/`）：

```
packages/opencode/src/cli/cmd/run/
├── footer.ts                    # RunFooter 类（footer 控制面核心）
├── footer.view.tsx              # RunFooterView 组件（视图分发）
├── footer.prompt.tsx            # 输入框视图
├── footer.permission.tsx        # 权限请求视图
├── footer.question.tsx          # 问题请求视图
├── footer.command.tsx           # 命令/模型/变体/子代理选择面板
├── footer.subagent.tsx          # 子代理检查器视图
├── footer.menu.tsx              # 自动补全菜单
├── scrollback.surface.ts        # 滚动缓冲表面（增量渲染）
├── scrollback.writer.tsx        # 滚动缓冲写入器
├── scrollback.shared.ts         # 滚动缓冲共享
├── stream.ts                    # 流输出桥接
├── stream.transport.ts          # 流传输
├── runtime.ts / runtime.boot.ts / runtime.lifecycle.ts / runtime.stdin.ts / runtime.queue.ts
├── theme.ts                     # RunTheme
├── tool.ts                      # 工具展示
├── types.ts                     # 类型定义
├── keymap.shared.ts             # 键位共享
├── prompt.shared.ts             # Prompt 共享
├── permission.shared.ts         # 权限共享
├── question.shared.ts           # 问题共享
├── variant.shared.ts            # 变体共享
├── session.shared.ts / session-data.ts / session-replay.ts
├── subagent-data.ts
├── entry.body.ts                # 条目体
├── event.ts                     # 事件
├── otel.ts                      # OpenTelemetry
├── trace.ts                     # 追踪
├── splash.ts                    # 启动画面
├── demo.ts                      # 演示
├── tool.ts                      # 工具
└── types.ts                     # 类型
```

证据：`packages/opencode/src/cli/cmd/tui/app.tsx#L236-L301`（render 挂载 + Provider 嵌套）；`packages/opencode/src/cli/cmd/run/footer.ts#L165`（RunFooter 类定义）。

---

## 维度 3：状态管理

**结论**：与 opencode 一致（SolidJS Signals + Stores + Context Provider），kilocode 在 Provider 链中新增了 `NudgeProvider`。

**Provider 嵌套链**（`packages/opencode/src/cli/cmd/tui/app.tsx#L241-L298`，由外到内）：

```
ErrorBoundary
└── OpencodeKeymapProvider
    └── ArgsProvider
        └── ExitProvider
            └── KVProvider
                └── ToastProvider
                    └── RouteProvider
                        └── TuiConfigProvider
                            └── SDKProvider
                                └── ProjectProvider
                                    └── SyncProvider
                                        └── SyncProviderV2
                                            └── ThemeProvider
                                                └── LocalProvider
                                                    └── PromptStashProvider
                                                        └── DialogProvider
                                                            └── NudgeProvider            // kilocode_change
                                                                └── FrecencyProvider
                                                                    └── PromptHistoryProvider
                                                                        └── PromptRefProvider
                                                                            └── EditorContextProvider
                                                                                └── App
```

**Context 创建模式**：`createSimpleContext`（`packages/opencode/src/cli/cmd/tui/context/helper.tsx`），封装 SolidJS `createContext` + `useContext`，提供 `use` / `provider` 对。SDK Provider 示例：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L12-L142`。

**信号与 Store**：
- `createSignal` 用于标量状态（如 `RouteProvider` 的 `route.data`、`ExitProvider` 的退出状态）
- `createStore` + `reconcile` 用于集合状态（如 `RunFooter` 的子代理状态，`packages/opencode/src/cli/cmd/run/footer.ts#L247-L254`，按 `sessionID` / `id` 键 reconcile）
- `createMemo` 用于派生状态（如 `Session` 组件中的 `messages` / `permissions` / `questions`，`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L226-L287`）

**事件分发**：
- `createGlobalEmitter` from `@solid-primitives/event-bus`（`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L36`）
- 事件经 `emitter.emit("event", event)` 分发，组件通过 `event.on` / `event.onSync` 订阅（`packages/opencode/src/cli/cmd/tui/app.tsx#L990-L1018`）
- `batch()` 包裹批量事件发射，确保单次渲染（`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L53-L57`）

**键位状态分发**：`useBindings` hook 注册命令与键位绑定，命令通过 `keymap.dispatchCommand` 派发（`packages/opencode/src/cli/cmd/tui/app.tsx#L965-L986`、`packages/opencode/src/cli/cmd/tui/keymap.tsx#L196-L227`）。

---

## 维度 4：渲染管线

**结论**：与 opencode 一致，kilocode 在 footer 多态视图中保留了相同的滚动表面机制。

**渲染器**：`createCliRenderer`（`packages/opencode/src/cli/cmd/tui/app.tsx#L160-L162`），`targetFps: 60`（`app.tsx#L143`）。

**增量刷新机制**：
- `ScrollbackSurface` 由 `@opentui/core` 提供，`RunScrollbackStream` 管理 retained surface（`packages/opencode/src/cli/cmd/run/scrollback.surface.ts#L87-L110`）
- 流式 entry 创建 `TextRenderable` / `CodeRenderable` / `MarkdownRenderable`，绑定到 surface（`scrollback.surface.ts#L112-L120`）
- `commitRows(start, end)` 提交已稳定的行到 scrollback（`scrollback.surface.ts#L62`）
- Markdown 块级提交：`commitMarkdownBlocks` 按 `_blockStates` 索引提交（`scrollback.surface.ts#L39-L66`）

**微任务合并**：`RunFooter.append()` 用 `queueMicrotask` 合并连续 `StreamCommit`，同 partID/tool 的 progress chunk 累加 text（`packages/opencode/src/cli/cmd/run/footer.ts#L462-L491`）。`flush()` 串行 drain 队列（`footer.ts#L882-L907`）。

**滚动与虚拟化**：
- `<scrollbox>` 组件支持 `stickyScroll` / `stickyStart` / `verticalScrollbarOptions` / `scrollAcceleration`（`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1290-L1307`）
- 滚动加速由 `getScrollAcceleration(tuiConfig)` 计算（`session/index.tsx#L323`）
- diff-viewer 中 `scrollbox` 关闭水平/垂直滚动条（`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L714-L720`）
- `patchNodeByFileIndex: Map<number, BoxRenderable>` 跟踪每个文件 patch 的 DOM 节点，用于跳转（`diff-viewer.tsx#L151`、`diff-viewer.tsx#L190-L198`）

**大输出性能**：
- 工具输出 `collapseToolOutput(output, maxLines, maxChars)` 硬截断 + "Click to expand" 展开（`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2012-L2044`）
- Shell 工具 `maxLines = 10`，Generic 工具 `maxLines = 3`（`session/index.tsx#L2278`、`session/index.tsx#L2013`）
- diff-viewer `measurePatchFiller` 测量内容高度并填充剩余空间，避免短内容时滚动条抖动（`diff-viewer.tsx#L302-L317`）

**流式 Markdown**：`<markdown streaming={true}>` 标记流式模式（`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1872-L1881`），`<code streaming={true}>` 同理（`session/index.tsx#L1799-L1808`）。

---

## 维度 5：输入处理

**结论**：与 opencode 一致，基于 `@opentui/keymap` addons。

**多行编辑**：`<textarea>` 由 `registerManagedTextareaLayer` 注册到 keymap，`enabled: () => renderer.currentFocusedEditor !== null`（`packages/opencode/src/cli/cmd/tui/keymap.tsx#L212-L215`）。textarea 行数限制 `TEXTAREA_MIN_ROWS=1` / `TEXTAREA_MAX_ROWS=6`（`packages/opencode/src/cli/cmd/run/footer.prompt.tsx#L37-L38`），`PROMPT_MAX_ROWS = 6 + AUTOCOMPLETE_ROWS - 1 + 1`（`footer.prompt.tsx#L39`）。

**键位注册**（`packages/opencode/src/cli/cmd/tui/keymap.tsx#L196-L227`）：
- `registerCommaBindings`：逗号分隔的组合键（如 `a,b,c`）
- `registerBaseLayoutFallback`：基础布局回退
- `registerTimedLeader`：定时 leader 键（配置项 `leader_timeout`）
- `registerEscapeClearsPendingSequence`：ESC 清除待处理键序列
- `registerBackspacePopsPendingSequence`：Backspace 弹出待处理序列
- `registerManagedTextareaLayer`：textarea 输入层
- `registerKeyAliases`：键名别名（`enter→return`、`esc→escape`、`pgdown→pagedown`、`pgup→pageup`，`keymap.tsx#L100-L122`）

**输入命令集**：37 个 `input.*` 命令（`keymap.tsx#L124-L161`），覆盖移动、选择、删除、撤销重做、单词级操作。

**历史记录**：
- `PromptHistoryProvider` + `FrecencyProvider`（`app.tsx#L52-L53`、`app.tsx#L273-L274`）
- `createPromptHistory` / `movePromptHistory` / `pushPromptHistory`（`packages/opencode/src/cli/cmd/run/prompt.shared.ts`，由 `footer.prompt.tsx#L29` 导入）
- 历史记录在 footer prompt 中通过 `promptCycle` 循环

**补全**：
- `@` 触发 mention 补全：文件、子代理、MCP 资源（`packages/opencode/src/cli/cmd/run/footer.prompt.tsx#L48-L62`）
- `/` 触发 slash 命令补全：`slashDisplay` / `slashMatches`（`footer.prompt.tsx#L14`，from `@/kilocode/cli/cmd/command-display`）
- `fuzzysort` 模糊匹配（`footer.prompt.tsx#L11`）
- 补全菜单 `RunFooterMenu`（`footer.prompt.tsx#L30`，from `./footer.menu`），`FOOTER_MENU_ROWS` 行高

**Vi 风格**：diff-viewer 中 `j,down` / `k,up` / `pagedown,ctrl+f` / `pageup,ctrl+b`（`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L650-L653`）。

**kitty keyboard 协议**：`kitty()` 检测后启用 `useKittyKeyboard`（`packages/opencode/src/cli/cmd/tui/app.tsx#L138`、`app.tsx#L145`）。

---

## 维度 6：布局能力

**结论**：与 opencode 一致（声明式 Flex 布局 + 浮层 + 模态栈），kilocode 在 footer 多态切换上扩展了 `interactive_terminal` 视图。

**布局原语**：`<box>` 与 `<scrollbox>` 支持 `flexGrow` / `flexShrink` / `flexDirection` / `gap` / `padding*` / `border` / `position="absolute"` / `zIndex`（`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1287-L1290`）。

**分屏**：会话主区为 `<box flexDirection="row">`，左侧 scrollbox + footer，右侧 Sidebar（`session/index.tsx#L1287-L1288`）。

**侧边栏**：
- 宽屏（`width > 120`）常驻显示（`session/index.tsx#L312-L318`）
- 窄屏 `<box position="absolute" top={0} left={0} right={0} bottom={0}>` 全屏浮层 + 半透明遮罩 `RGBA.fromInts(0, 0, 0, 70)`（`session/index.tsx#L1473-L1485`）
- 显隐由 `sidebar` (`"auto" | "hide"`) + `sidebarOpen` 信号 + `wide()` memo 共同决定（`session/index.tsx#L298`、`session/index.tsx#L313-L318`）

**模态 / Dialog**：
- `DialogProvider` + `useDialog` 提供 dialog 栈（`app.tsx#L270`）
- `dialog.replace(() => <Component />)` 替换栈顶，`dialog.clear()` 清空，`dialog.stack` 查询栈深（`session/index.tsx#L439`、`session/index.tsx#L569`、`session/index.tsx#L1221`）
- `dialog.setSize("large")` 调整对话框尺寸（`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L645`）

**命令面板**：`CommandPaletteDialog`（`app.tsx#L75`），通过 `dialog.replace(() => <CommandPaletteDialog />)` 触发（`app.tsx#L590`）。

**路由**：`<Switch>` + `<Match>` 分发 `home` / `session` / `kiloclaw`（kilocode 新增）/ `plugin`（`app.tsx#L1110-L1123`）。

**浮层**：diff-viewer 用 `<box position="absolute" zIndex={2500}>` 全屏覆盖（`diff-viewer.tsx#L663`）。

### Footer 多态切换（kilocode 改造重点）

**核心抽象**：`RunFooter` 类（`packages/opencode/src/cli/cmd/run/footer.ts#L165`）是 footer 区域的唯一控制面，同时管理 scrollback（不可变追加）与 footer（可重绘）两侧。

**视图类型联合** `FooterView`（`packages/opencode/src/cli/cmd/run/types.ts`，由 `footer.ts#L40-L60` 导入）：
- `prompt` —— 默认输入态
- `permission` —— 权限请求
- `question` —— 问题请求
- `interactive_terminal` —— **kilocode 新增**，交互式终端（`footer.ts#L573-L577`）

**Prompt 路由类型** `FooterPromptRoute`（`footer.ts#L197`）：
- `composer` —— 默认输入态
- `command` —— 命令选择面板
- `model` —— 模型选择面板
- `variant` —— 变体选择面板
- `subagent-menu` —— 子代理列表
- `subagent` —— 子代理检查器

**视图分发**（`packages/opencode/src/cli/cmd/run/footer.view.tsx#L414-L515`）：
```tsx
<Switch>
  <Match when={active().type === "prompt" && route().type === "composer"}>
    <RunPromptBody ... />
  </Match>
  <Match when={selectingSubagent()}><RunSubagentSelectBody ... /></Match>
  <Match when={commanding()}><RunCommandMenuBody ... /></Match>
  <Match when={modeling()}><RunModelSelectBody ... /></Match>
  <Match when={varianting()}><RunVariantSelectBody ... /></Match>
  <Match when={active().type === "permission"}><RunPermissionBody ... /></Match>
  <Match when={active().type === "question"}><RunQuestionBody ... /></Match>
  {/* kilocode_change start */}
  <Match when={active().type === "interactive_terminal"}>
    <RunInteractiveTerminalBody ... />
  </Match>
  {/* kilocode_change end */}
</Switch>
```

**高度自适应** `applyHeight()`（`footer.ts#L564-L592`）：按视图类型计算 footer 高度，调用 `renderer.footerHeight = height` 调整：
- `permission` → `base + PERMISSION_ROWS (12)`
- `question` → `base + QUESTION_ROWS (14)`
- `interactive_terminal` → `base + RUN_INTERACTIVE_TERMINAL_ROWS`（kilocode 新增）
- `command` / `model` / `variant` → `1 + RUN_COMMAND_PANEL_ROWS`
- `subagent-menu` → `1 + subagentMenuRows`
- `subagent` → `base + SUBAGENT_INSPECTOR_ROWS`
- 默认 `prompt` → `base + TEXTAREA_MIN_ROWS..PROMPT_MAX_ROWS`（按 textarea 行数动态）

**视图切换 API**：
- `present(view: FooterView)` —— 切换视图 + 重算高度（`footer.ts#L449-L456`）
- `event(next: FooterEvent)` —— 事件驱动状态更新（`footer.ts#L343-L395`）
- `patch(next: FooterPatch)` —— 部分状态更新（`footer.ts#L397-L429`）

**Prompt 路由切换**（`footer.view.tsx#L209-L262`）：`openCommand` / `openModel` / `openVariant` / `openSubagentMenu` / `closePanel` / `openTab` / `closeTab` / `cycleTab` 等函数操作 `route` 信号。

---

## 维度 7：LLM 流式集成

**结论**：与 opencode 一致，SSE + 批处理 + 指数退避重试。

**SSE 接入**（`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L74-L109`）：
- `sdk.global.event({ signal, sseMaxRetryAttempts: 0 })` 启动 SSE 流
- `for await (const event of events.stream)` 异步迭代事件
- `handleEvent(event)` 入队

**事件批处理**（`sdk.tsx#L46-L72`）：
- `queue: GlobalEvent[]` 暂存事件
- 16ms 内到达的事件合并为单次 `batch()` flush
- `last = Date.now()` 记录上次 flush 时间，`elapsed < 16` 时 `setTimeout(flush, 16)`
- 否则立即 `flush()`

**背压**：footer 的 `append()` 微任务合并（`footer.ts#L462-L491`）+ `flush()` 串行 drain（`footer.tsx#L882-L907`）形成两级节流。`flushing` Promise 链确保顺序性。

**取消**：
- `AbortController`：`abort`（顶层）+ `sse`（SSE 专用）（`sdk.tsx#L21`、`sdk.tsx#L75`）
- `onCleanup` 时 `abort.abort()` + `sse?.abort()`（`sdk.tsx#L126-L130`）
- `sse?.abort()` 在重连前取消旧流（`sdk.tsx#L75`）

**错误重试**（`sdk.tsx#L79-L108`）：
- `sseMaxRetryAttempts: 0` 禁用 SDK 内置重试，由 RunFooter 自行实现
- 指数退避：`backoff = Math.min(retryDelay * 2 ** (attempt - 1), maxRetryDelay)`，`retryDelay=1000`、`maxRetryDelay=30000`（`sdk.tsx#L43-L44`）
- 流异常后 `attempt += 1`，`setTimeout(resolve, backoff)` 等待后重连

**流输出桥接**（`packages/opencode/src/cli/cmd/run/stream.ts`）：
- `StreamOutput = { commits: StreamCommit[], footer?: FooterOutput }`
- `footer.append(commit)` 转发 commits，`footer.event(output.footer)` 转发 footer 输出
- `traceCommit` / `traceSubagentState` 记录追踪信息（`stream.ts#L66-L120`）

**StreamCommit 类型**（`packages/opencode/src/cli/cmd/run/types.ts`，由 `footer.ts#L467-L475` 使用）：
- `phase`：`progress` / `completed` 等
- `kind` / `source` / `partID` / `tool` / `text`
- 同 `phase=progress` + 同 `kind`/`source`/`partID`/`tool` 的 chunk 累加 `text`

**错误呈现**：
- `session.error` 事件 → `KiloApp.handleSessionError(error, toast)` 优先处理（`app.tsx#L1020-L1032`）
- `MessageAbortedError` 静默忽略（`app.tsx#L1022`）
- 其他错误 → `toast.show({ variant: "error", message, duration: 5000 })`（`app.tsx#L1027-L1031`）
- assistant 消息错误 → `<KiloErrorBlock>` 渲染（`session/index.tsx#L1664-L1682`）

---

## 维度 8：工具调用展示

**结论**：与 opencode 一致，kilocode 新增 `background_process` / `interactive_terminal` / `semantic_search` / `suggest` 四个工具的展示。

**分发机制**（`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1889-L1998`）：`ToolPart` 组件按 `props.part.tool` 用 `<Switch>` + `<Match>` 分发到具体工具组件。

**两种展示形态**：
- `InlineTool`（`session/index.tsx#L2046-L2124`）：单行展示，icon + 命令 + 状态，用于简单工具（Glob、Grep、Read、WebFetch、WebSearch、Skill、BackgroundProcess、InteractiveTerminal、SemanticSearch）
- `BlockTool`（`session/index.tsx#L2220-L2269`）：多行展示，左侧边框、可悬停、可点击，用于需要展示输出的工具（Shell、Write、Edit、ApplyPatch、TodoWrite、Question、GenericTool）

**Spinner**：运行中显示 `<Spinner color={...} frames={...} interval={40}>`（`session/index.tsx#L2173-L2176`、`packages/opencode/src/cli/cmd/run/footer.view.tsx#L624`）。

**折叠 / 过滤**：
- `collapseToolOutput(output, maxLines, maxChars)`（`session/index.tsx#L2012-L2044`）：硬截断 + "Click to expand" / "Click to collapse" 切换
- Shell 工具 `maxLines = 10`（`session/index.tsx#L2278`），Generic 工具 `maxLines = 3`（`session/index.tsx#L2013`）
- `showDetails` 开关：隐藏已成功完成的工具（`session/index.tsx#L1894-L1898`）
- `showGenericToolOutput` 开关：控制 GenericTool 是否显示输出（`app.tsx#L947-L958`、`session/index.tsx#L2022-L2029`）

**错误展示**：
- `failed` 状态：红色 `theme.error`，点击展开错误详情（`session/index.tsx#L2070-L2119`、`session/index.tsx#L2211-L2215`）
- `denied` 状态：`TextAttributes.STRIKETHROUGH` 删除线（`session/index.tsx#L2182-L2201`）

**权限联动**：`permission` memo 检查当前工具调用是否对应权限请求，高亮显示（`session/index.tsx#L2064-L2068`）。

**Task 工具（子代理）**：展示子代理描述 + 当前工具调用 + 重试状态 + 完成统计（`session/index.tsx#L2541-L2630`），点击跳转子代理会话（`session/index.tsx#L2619-L2624`）。

**kilocode 新增工具展示**：
- `BackgroundProcess`（`session/index.tsx#L2440-L2484`）：图标 `$`，按 action（start/list/logs/status/stop/restart）显示不同标题
- `InteractiveTerminal`（`session/index.tsx#L2486-L2522`）：图标 `$`，显示命令、工作目录、状态（closed by user/abort/exit N）
- `SemanticSearch`（`session/index.tsx#L2524-L2538`）：图标 `✱`，显示查询与结果数
- `Suggest`（`session/index.tsx#L1974-L1987`）：建议工具，支持 inline 与 blocking 两种形态

---

## 维度 9：中断与取消

**结论**：与 opencode 一致，两段式 Ctrl+C 中断 + 两段式 Ctrl+C 退出，kilocode 在子代理会话中额外注册了双击 Ctrl+C 退出。

**两段式中断**（`packages/opencode/src/cli/cmd/run/footer.ts#L821-L839`）：
```ts
private handleInterrupt = (): boolean => {
  if (this.isClosed || this.state().phase !== "running") return false
  const next = this.state().interrupt + 1
  this.patch({ interrupt: next })
  if (next < 2) {
    this.armInterruptTimer()  // 5 秒后重置
    this.patch({ status: `${this.interruptHint} again to interrupt` })
    return true
  }
  this.clearInterruptTimer()
  this.patch({ interrupt: 0, status: "interrupting" })
  this.options.onInterrupt?.()  // 实际触发中断
  return true
}
```
- 首次按：显示 "esc again to interrupt"，5 秒定时器（`footer.ts#L785-L795`）
- 5 秒内再按：调用 `onInterrupt` 回调
- 5 秒后：`interrupt` 计数器重置为 0

**两段式退出**（`footer.ts#L841-L861`）：类似机制，"Press Ctrl-c again to exit"，调用 `onExit`。

**输入清空优先**（`footer.ts#L552-L560`）：`handleInputClear` 在输入框有内容时，先清空中断/退出计数器。

**子代理会话双击 Ctrl+C 退出**（kilocode 改造，`session/index.tsx#L463-L480`）：
```ts
const [exitPress, setExitPress] = createSignal(0)
useBindings(() => ({
  enabled: Boolean(session()?.parentID),
  bindings: [{
    key: "ctrl+c",
    desc: "Exit application",
    cmd: ({ event }) => {
      event.preventDefault()
      event.stopPropagation()
      setExitPress(exitPress() + 1)
      setTimeout(() => setExitPress(0), 1000)
      if (exitPress() >= 2) void exit()
    },
  }],
}))
```

**ESC**：`registerEscapeClearsPendingSequence` 清除待处理键序列（`keymap.tsx#L210`），不直接触发中断。

**Backspace**：`registerBackspacePopsPendingSequence` 弹出待处理键序列（`keymap.tsx#L211`）。

**AbortController 取消**：
- SSE 流：`sse?.abort()`（`sdk.tsx#L75`、`sdk.tsx#L128`）
- 顶层：`abort.abort()`（`sdk.tsx#L127`）
- fetch 请求：`signal: abort.signal` 传入 `createKiloClient`（`sdk.tsx#L27`）

**会话取消 API**：`sdk.client.session.abort({ sessionID })`（`session/index.tsx#L724`），用于 undo 操作前确保会话空闲。

**MessageAbortedError 处理**：
- 事件层：`session.error` 中 `if (error.name === "MessageAbortedError") return`（`app.tsx#L1022`）
- 渲染层：`<Match when={props.message.error?.name === "MessageAbortedError"}>` 显示 "· interrupted"（`session/index.tsx#L1685`、`session/index.tsx#L1708-L1710`）

---

## 维度 10：Diff / 代码展示（kilocode 改造重点）

**结论**：kilocode 在内嵌 diff（`splitDiffHunks`）与独立 diff-viewer 上均有改造。

### 10.1 内嵌 Diff（Edit / ApplyPatch 工具）

**hunks 拆分**（kilocode 改造）：`splitDiffHunks(diffContent)` 将完整 diff 拆分为 hunks，hunks 间显示 "..." 分隔（`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2647`、`session/index.tsx#L2714`，from `@/kilocode/tui/diff`）。

**Edit 工具渲染**（`session/index.tsx#L2632-L2697`）：
```tsx
<For each={hunks()}>
  {(hunk, i) => (
    <>
      <Show when={i() > 0}>
        <text fg={theme.textMuted} alignSelf="center" height={2}>...</text>
      </Show>
      <diff
        diff={hunk}
        view={view()}            // "split" | "unified"
        filetype={ft()}
        syntaxStyle={syntax()}
        showLineNumbers={true}
        width="100%"
        wrapMode={ctx.diffWrapMode()}  // "word" | "none"
        addedBg={theme.diffAddedBg}
        removedBg={theme.diffRemovedBg}
        ...
      />
    </>
  )}
</For>
```

**视图模式选择**（`session/index.tsx#L2637-L2642`）：
- `diff_style === "stacked"` → 强制 `unified`
- 否则按宽度：`width > 120` → `split`，否则 `unified`

**diffWrapMode**：`kv.signal<"word" | "none">("diff_wrap_mode", "word")`，可由 `app.toggle.diffwrap` 命令切换（`app.tsx#L924-L933`）。

**Write 工具**：`<line_number>` 包裹 `<code>` 显示行号 + 代码（`session/index.tsx#L2341-L2349`），并附带 `<Diagnostics>` 错误展示（`session/index.tsx#L2852-L2873`）。

### 10.2 独立 Diff Viewer（kilocode 重点改造）

**入口**：`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx`，作为 `TuiPlugin` 注册路由 `diff` 与命令 `diff.open`（`diff-viewer.tsx#L930-L957`）。

**全屏浮层**：`<box position="absolute" zIndex={2500} left={0} top={0} width={dimensions().width} height={dimensions().height}>`（`diff-viewer.tsx#L663`）。

**三栏布局**（`diff-viewer.tsx#L664-L836`）：
```
PanelGroup axis="y"
├── Panel（头部）：标题 "Diff" + 模式（last turn / working tree）+ 文件数
├── box flexGrow={1}（主体）
│   └── PanelGroup axis="x"
│       ├── DiffViewerFileTree（文件树，宽度 32）—— 条件显示
│       └── Panel（patch 滚动区）
│           └── scrollbox
│               └── For each={visiblePatchFiles()}：文件名 + +N/-N + <diff>
└── Panel（底部）：快捷键提示
```

**双数据源**（`diff-viewer.tsx#L91-L113`）：
- `mode: "git"` → `sdk.client.vcs.diff({ mode: "git", context: 12 })` 工作树 diff
- `mode: "last-turn"` → `sdk.client.session.diff({ sessionID, messageID })` 上一轮对话 diff

**文件树**（`diff-viewer.tsx#L697-L709`、`diff-viewer.tsx#L130-L138`）：
- `buildFileTree(files)` 构建树
- `flattenFileTree(fileTree, expandedFileNodes)` 展平为行
- `toggleFileTreeDirectory` / `setFileTreeDirectoryExpanded` 展开/折叠
- `allExpandedFileTreeDirectories` 全展开
- `moveFileTreeSelection` / `moveFileTreeSelectionToFirstChild` / `moveFileTreeSelectionToParent` 导航

**单 patch / 全 patch 切换**（`diff-viewer.tsx#L552-L576`）：
- `singlePatch` 信号 + `KV_SINGLE_PATCH` 持久化
- 单 patch 模式只显示当前选中文件
- `scrollSinglePatchToTop` 滚动到顶部

**split / unified 视图切换**（`diff-viewer.tsx#L586-L595`）：
- `MIN_SPLIT_WIDTH = 100`，宽度不足强制 `unified`
- `viewOverride` 信号 + `KV_VIEW` 持久化
- `diff_style === "stacked"` 默认 `unified`

**文件审查标记**（`diff-viewer.tsx#L358-L371`、`diff-viewer.tsx#L737-L773`）：
- `reviewedFileNames: ReadonlySet<string>` 跟踪已审查文件
- `toggleSelectedFileReviewed` 切换标记
- 已审查文件用 `theme.textMuted` 灰显，`filetype` 改为 `opencode-plain-text` 取消语法高亮

**焦点切换**（`diff-viewer.tsx#L528-L539`）：`focus: "patches" | "files"`，`diff.switch_focus` 命令切换。

**命令集**（`diff-viewer.tsx#L373-L604`）：19 个 `diff.*` 命令，包括 `close` / `down` / `up` / `page.down` / `page.up` / `toggle` / `expand` / `expand_all` / `collapse` / `next_file` / `previous_file` / `mark_reviewed` / `switch_focus` / `toggle_file_tree` / `single_patch` / `switch_source` / `toggle_view` / `help` / `open`。

**键位绑定**（`diff-viewer.tsx#L647-L660`）：
- `j,down` / `k,up` / `pagedown,ctrl+f` / `pageup,ctrl+b` 滚动
- `m` 标记审查
- 其余通过 `tuiConfig.keybinds.gather("diff", ...)` 从配置加载

**跳转与滚动**：
- `patchNodeByFileIndex: Map<number, BoxRenderable>` 跟踪节点（`diff-viewer.tsx#L151`）
- `scrollPatchNodeToTop(patchNode)` 跳转（`diff-viewer.tsx#L190-L198`）
- `jumpRelativePatchFile(offset)` 上/下一文件（`diff-viewer.tsx#L246-L255`）
- `currentPatchFileIndex()` 根据视口位置计算当前文件（`diff-viewer.tsx#L229-L244`）
- `measurePatchFiller()` 测量并填充剩余空间（`diff-viewer.tsx#L302-L317`）

**帮助对话框**（`diff-viewer.tsx#L841-L928`）：`DiffViewerHelpDialog` 列出所有快捷键 + 描述，`dialog.setSize("large")`。

**UI 原语**（`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer-ui.tsx`）：`Panel` / `PanelGroup` / `Separator` 三个布局原语，支持 `axis="x"|"y"`、`flexGrow` / `flexShrink` / `border` / `padding*`。

---

## 维度 11：TUI 测试方式

**结论**：与 opencode 同源（`bun:test` + `@opentui/solid` 的 `testRender`），但 kilocode 新增了**自定义隔离测试运行器** `script/test-runner.ts`（kilocode_change），将每个测试文件放到独立进程执行，避免跨测试污染。

### 11.1 测试栈

| 组件 | 来源 | 证据 |
|---|---|---|
| 测试框架 | `bun:test`（`expect` / `test` / `describe` / `spyOn`） | `packages/opencode/test/cli/tui/keymap.test.tsx#L4`、`packages/opencode/test/cli/tui/diff-viewer-file-tree.test.tsx#L2`、`packages/opencode/test/fixture/tui-runtime.ts#L1` |
| 渲染测试工具 | `testRender` / `useRenderer` from `@opentui/solid` | `packages/opencode/test/cli/tui/diff-viewer.test.tsx#L6`、`packages/opencode/test/cli/tui/keymap.test.tsx#L3`、`packages/opencode/test/cli/tui/slot-replace.test.tsx#L3` |
| Keymap 构造 | `createDefaultOpenTuiKeymap` from `@opentui/keymap/opentui` | `packages/opencode/test/cli/tui/diff-viewer.test.tsx#L5`、`packages/opencode/test/cli/tui/keymap.test.tsx#L2` |
| 测试入口脚本 | `"test": "bun run script/test-runner.ts"` | `packages/opencode/package.json#L10` |
| CI 模式 | `"test:ci": "bun run script/test-runner.ts --ci"` | `packages/opencode/package.json#L11` |

### 11.2 自定义隔离测试运行器（kilocode_change）

`packages/opencode/script/test-runner.ts` 是 kilocode 新增文件（`#L1` 注释 `// kilocode_change - new file`），核心特性：
- 每个测试文件在**独立进程**中执行，避免跨测试污染（PID、临时目录、内存数据库、环境变量隔离）。
- `--concurrency <N>`：默认 `min(4, CPU count)` 并行进程（`test-runner.ts#L31`）。
- `--timeout <ms>`：单测试超时默认 60000ms（`test-runner.ts#L32`）。
- `--file-timeout <ms>`：单文件进程超时默认 300000ms（`test-runner.ts#L33`）。
- `--retries <N>`：失败文件重试默认 1 次（`test-runner.ts#L34`）。
- `--ci`：输出 JUnit XML 到 `.artifacts/unit/junit.xml`（`test-runner.ts#L30`）。
- `--profile <name>`：运行预定义测试配置集，由 `script/kilocode/test-profile.ts` 提供。

### 11.3 测试配置集（TestProfile）

`packages/opencode/script/kilocode/test-profile.ts#L1-L40` 定义按平台分组的测试配置集：
- `darwin` 配置集下的 `cli` 组显式列出 TUI 相关测试文件（`test-profile.ts#L8-L14`）：
  - `cli/run/{footer.view,run-process,scrollback.surface}.test.{ts,tsx}`
  - `cli/tui/{app-lifecycle,dialog-prompt,diff-viewer-file-tree,diff-viewer,inline-tool-wrap-snapshot,keymap,plugin-loader-entrypoint,slot-replace,thread,use-event}.test.{ts,tsx}`

### 11.4 测试 Fixture 工具

| Fixture | 作用 | 证据 |
|---|---|---|
| `createTuiPluginApi(opts)` | 构造完整 `HostPluginApi` mock，含 client/keymap/kv/theme/state/route 全套桩 | `packages/opencode/test/fixture/tui-plugin.ts#L126-L356` |
| `createTuiResolvedConfig(input)` | 构造 `TuiConfig.Resolved`，默认 `sound_pack: "kilo.default"`（kilocode_change） | `packages/opencode/test/fixture/tui-runtime.ts#L22-L38` |
| `mockTuiRuntime(dir, plugin, opts)` | mock `process.cwd` + `TuiConfig.waitForDependencies`，注入 `KILO_PLUGIN_META_FILE` | `packages/opencode/test/fixture/tui-runtime.ts#L40-L64` |

### 11.5 测试模式示例

**模式 A：testRender + Harness + mock client**（用于全屏插件测试）
- `diff-viewer.test.tsx#L17-L86`：通过 `createTuiPluginApi` 构造 mock client（`vcs.diff` / `session.diff` 返回空数组），`diffViewerPlugin.tui(api, ...)` 注册路由，`commands.get("diff.open")?.run?.()` 触发打开，`testRender(() => <Harness />, { width: 80, height: 20 })` 渲染，断言 `current` 路由状态。
- `diff-viewer-file-tree.test.tsx#L28-L66`：直接渲染 `DiffViewerFileTree` 组件，`app.captureCharFrame()` 捕获字符帧，`visibleLines()` 解析为行数组，断言树形结构。

**模式 B：Harness + 真实 keymap + 命令绑定断言**（用于键位测试）
- `keymap.test.tsx#L14-L59`：`createDefaultOpenTuiKeymap(renderer)` + `registerOpencodeKeymap(...)` + `keymap.registerLayer({ bindings: ... })`，通过 `keymap.getCommandBindings(...)` 反查绑定序列，断言 `sequences` 匹配预期键名。

**模式 C：Footer 多态视图测试**（用于 footer 多态切换）
- `footer.view.test.tsx#L337-L407`：`createSignal<FooterView>({ type: "prompt" })` 直接驱动 `RunFooterView`，断言不同 view 类型下渲染的 Body 组件。共 9 个测试覆盖 prompt / command / model / variant / subagent / question 等视图。

**模式 D：Slot 注册与替换测试**
- `slot-replace.test.tsx#L10-L40`：`createSolidSlotRegistry` + `createSlot` + `reg.register(...)`，`testRender` 渲染后通过 `onMount` 计数器断言 slot 替换语义。

### 11.6 TUI 测试文件清单

TUI 主目录测试（`packages/opencode/test/cli/tui/`，共 25 个文件）：
- **核心**：`app-lifecycle.test.ts`、`thread.test.ts`、`transcript.test.ts`、`thinking.test.ts`、`markdown.test.ts`
- **键位/事件**：`keymap.test.tsx`、`use-event.test.tsx`、`editor-context.test.tsx`、`editor-context-zed.test.ts`
- **Diff Viewer**：`diff-viewer.test.tsx`、`diff-viewer-file-tree.test.tsx`、`diff-viewer-file-tree-utils.test.ts`、`revert-diff.test.ts`
- **插件**：`plugin-add.test.ts`、`plugin-install.test.ts`、`plugin-lifecycle.test.ts`、`plugin-loader.test.ts`、`plugin-loader-pure.test.ts`、`plugin-loader-entrypoint.test.ts`、`plugin-toggle.test.ts`
- **UI 组件**：`dialog-prompt.test.tsx`、`inline-tool-wrap-snapshot.test.tsx`、`slot-replace.test.tsx`、`prompt-submit-race.test.ts`
- **主题**：`theme-store.test.ts`

Footer 多态测试（`packages/opencode/test/cli/run/`，共 19 个文件）：
- **footer 视图**：`footer.view.test.tsx`、`footer.menu.test.ts`
- **流式渲染**：`scrollback.surface.test.ts`、`stream.test.ts`、`stream.transport.test.ts`、`entry.body.test.ts`
- **运行时**：`runtime.boot.test.ts`、`runtime.queue.test.ts`、`runtime.stdin.test.ts`、`run-process.test.ts`
- **状态共享**：`session.shared.test.ts`、`session-data.test.ts`、`session-replay.test.ts`、`subagent-data.test.ts`、`variant.shared.test.ts`、`prompt.shared.test.ts`、`permission.shared.test.ts`、`question.shared.test.ts`、`theme.test.ts`

### 11.7 与 opencode 的差异

- **新增自定义测试运行器** `script/test-runner.ts`（kilocode_change），opencode 用 `bun test` 直接跑。
- **新增 TestProfile 平台分组**（`script/kilocode/test-profile.ts`），按 darwin/linux/win 分组执行不同测试子集。
- **Fixture 默认值含 kilocode_change 标记**：`sound_pack: "kilo.default"`（`tui-runtime.ts#L31`）、`soundboard.current() ?? "kilo.default"`（`tui-plugin.ts#L200`）、`state.session.processes`（`tui-plugin.ts#L320`，对应 kilocode 新增的 BackgroundProcess 工具）。
- 测试栈本身（`bun:test` + `testRender` + `createDefaultOpenTuiKeymap`）与 opencode 完全一致。

---

## 维度 12：可借鉴与反模式

### 12.1 可借鉴要点

#### 借鉴 1：Footer 多态切换架构（RunFooter 单一控制面 + FooterView 类型联合 + applyHeight 高度自适应）

**证据**：
- `RunFooter` 类作为 footer 区域唯一控制面，持有 `view` / `promptRoute` 两套状态信号（`packages/opencode/src/cli/cmd/run/footer.ts#L165`）。
- `FooterView` 类型联合定义所有可能的 footer 视图状态（`packages/opencode/src/cli/cmd/run/types.ts`，由 `footer.ts#L564-L587` 的分支覆盖）。
- `applyHeight()` 根据 `view().type` + `promptRoute.type` 二维分发，11 个分支覆盖 permission / question / interactive_terminal（kilocode 新增）/ command / model / variant / subagent-menu / subagent / prompt 等所有视图（`footer.ts#L564-L592`）。
- `RunFooterView` 组件用 `<Switch>` / `<Match>` 分发到 9 个 Body 组件（`packages/opencode/src/cli/cmd/run/footer.view.tsx#L414-L515`）。
- `append()` 微任务合并（`queueMicrotask`）+ `flush()` 串行 drain 防止并发渲染竞争（`footer.ts#L462-L491`、`footer.ts#L882-L907`）。

**价值**：单一控制面 + 类型联合驱动视图分发 + 高度自适应，使 footer 可在 prompt / 权限请求 / 命令面板 / 模型选择 / 子代理检查器 / 交互终端等 9 种形态间无缝切换，且每帧只触发一次重排。这是 kilocode 在 TUI 复杂状态切换上最值得参考的架构。

#### 借鉴 2：Diff Viewer 全屏插件化（TuiPlugin 注册路由 + 三栏布局 + 文件审查工作流）

**证据**：
- `diff-viewer.tsx` 通过 `TuiPlugin` 注册独立路由 `diff` 与 19 个 `diff.*` 命令（`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L930-L957`、`#L373-L604`）。
- 全屏浮层 `position="absolute" zIndex={2500}` 覆盖主界面（`diff-viewer.tsx#L663`）。
- 三栏布局：头部（标题 + 模式 + 文件数）→ 主体（文件树 + patch 滚动区）→ 底部（快捷键提示）（`diff-viewer.tsx#L664-L836`）。
- 双数据源：`mode: "git"` 工作树 diff vs `mode: "last-turn"` 上一轮对话 diff（`diff-viewer.tsx#L91-L113`）。
- 文件审查工作流：`reviewedFileNames: ReadonlySet<string>` 跟踪已审查文件，已审查文件灰显 + 取消语法高亮（`diff-viewer.tsx#L358-L371`、`#L737-L773`）。
- `patchNodeByFileIndex: Map<number, BoxRenderable>` 实现文件间跳转（`diff-viewer.tsx#L151`、`#L190-L198`、`#L246-L255`）。

**价值**：把 diff 审查从内嵌小窗口升级为全屏独立插件，支持文件树导航 + 审查标记 + split/unified 切换 + 单文件/全文件模式，是 kilocode 在 diff 体验上的核心改造方向，可作为复杂代码审查 TUI 的参考实现。

#### 借鉴 3：两级流式节流（SDK 16ms 批处理 + Footer 微任务合并）

**证据**：
- **第一级（SDK 层）**：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L46-L72` 用 16ms 批处理循环收集 SSE 事件，每 16ms（约一帧）flush 一次到事件总线，防止高频 token 流冲垮 SolidJS 响应式系统。
- **第二级（Footer 层）**：`packages/opencode/src/cli/cmd/run/footer.ts#L462-L491` `append()` 用 `queueMicrotask` 合并同一 tick 内多次 append 请求，`flushing` Promise 链保证串行 drain（`footer.ts#L882-L907`），避免并发渲染竞争。
- **指数退避重试**：`sdk.tsx#L79-L108` 流式请求失败后用指数退避重试，`retryDelay=1000`、`maxRetryDelay=30000`、`maxRetries=5`。
- **取消机制**：`AbortController` 贯穿流式请求与取消（`sdk.tsx#L21`、`#L75`、`#L126-L130`）。

**价值**：两级节流是处理 LLM 高频流式输出 + TUI 低频渲染之间速率失配的有效模式。SDK 层批处理把 token 流降频到帧率，Footer 层微任务合并把同 tick 多次状态变更合并为一次渲染，两者配合可将渲染压力从"每 token 一次"降到"每帧一次"。

### 12.2 反模式

#### 反模式 1：applyHeight 三元表达式堆叠（11 分支嵌套）

**证据**：`packages/opencode/src/cli/cmd/run/footer.ts#L564-L592` 的 `applyHeight()` 用 11 层嵌套三元表达式根据 `view().type` + `promptRoute.type` 计算高度：

```ts
const height =
  type === "permission"
    ? this.base + PERMISSION_ROWS
    : type === "question"
      ? this.base + QUESTION_ROWS
      : type === "interactive_terminal"  // kilocode_change
        ? this.base + RUN_INTERACTIVE_TERMINAL_ROWS
        : this.promptRoute.type === "command"
          ? 1 + COMMAND_ROWS
          : this.promptRoute.type === "model"
            ? 1 + MODEL_ROWS
            : ...  // 共 11 层嵌套
```

**问题**：
- 11 层嵌套三元表达式可读性极差，新增 `interactive_terminal` 分支时 kilocode 只能硬插在中间（`footer.ts#L573-L577`），破坏了原有的缩进结构。
- 两个维度（`view().type` 9 种 + `promptRoute.type` 7 种）的笛卡尔积用嵌套三元表达，难以穷举所有组合。
- 没有默认分支的 typecheck 保护，新增 `FooterView` 类型时编译器无法提示遗漏分支。

**更优写法**：用 `switch` + 对象查找表，或 `Record<FooterView["type"], number>` 配合 `promptRoute` 二级查找，让 TypeScript 在新增类型时强制提示补全分支。

---

## 文档统计

- 总维度数：12（全部覆盖）
- 引用源码文件数：~25
- 引用源码行号数：~120
- kilocode 改造点标记：`// kilocode_change`（footer interactive_terminal / applyHeight 分支 / NudgeProvider / RemoteIndicator / splitDiffHunks / 子代理双击 Ctrl+C / kilo 主题 / 自定义测试运行器 / TestProfile / sound_pack 默认值 / BackgroundProcess/SemanticSearch/Suggest 工具）