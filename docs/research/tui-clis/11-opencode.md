# opencode TUI 实现调研

> 仓库：https://github.com/anomalyco/opencode
> 技术栈：TypeScript（Bun monorepo）+ OpenTUI（@opentui/core）+ SolidJS
> 调研日期：2026-07-05
> 本地克隆：`%TEMP%\tui-research\opencode`
> 调研范围：`packages/tui/src/`（约 25029 行 / 152 文件）+ `packages/cli/src/tui.ts`（CLI → TUI 衔接）

---

## 维度 1：TUI 技术栈选型

**结论**：opencode 用 **OpenTUI（@opentui/core 0.3.4）+ SolidJS 1.9.10**，而非 Ink / Bubble Tea / Textual。

**版本证据**：
- 根 `package.json` catalog 定义 `@opentui/core`、`@opentui/keymap`、`@opentui/solid` 均为 `0.3.4`；`opentui-spinner` = `0.0.7`；`solid-js` = `1.9.10`（`package.json#L42-L44`、`L57`、`L90`）。
- `packages/tui/package.json` 通过 `catalog:` 引用上述依赖（`packages/tui/package.json#L55-L57`、`L63`、`L66`）。
- `solid-js@1.9.10` 在根 `patchedDependencies` 中被打补丁（`package.json#L148`）。

**入口与挂载证据**：
- TUI 主入口 `packages/tui/src/app.tsx#L1`：`import { render, TimeToFirstDraw, useRenderer, useTerminalDimensions } from "@opentui/solid"`。
- `app.tsx#L194-L206` 通过 `createCliRenderer({ targetFps: 60, exitOnCtrlC: false, useKittyKeyboard: {}, useMouse: ..., consoleOptions: { keyBindings: [{ name: "y", ctrl: true, action: "copy-selection" }] } })` 创建 OpenTUI renderer。
- `app.tsx#L245-L351` 用 `render(() => <App/>, renderer)` 把 SolidJS 组件挂载到 renderer。
- CLI 侧入口 `packages/cli/src/commands/handlers/default.ts#L10-L11` 动态 import `runTui`，后者从 `@opencode-ai/tui` 调用 `run(...)`（`packages/cli/src/tui.ts#L1-L19`）。

**选型理由（依据源码反推，仓库未在 README 显式说明）**：
- README.md（`README.md#L1-L129`）未提 TUI 选型理由，仅展示截图。
- 推断依据：OpenTUI 是把 SolidJS 反应式系统直接接到终端 Renderable 树的框架，相比 Ink+React 的 vdom diff，SolidJS 细粒度响应式可在信号变更时只更新对应 Renderable 属性，避免整树重渲；OpenTUI 内置 Yoga 布局、tree-sitter 语法高亮、`<diff>`/`<markdown>`/`<code>`/`<scrollbox>` 等终端原生 Renderable（见维度 10），与 opencode 的"对话+工具调用+diff 审查"场景契合。
- 主语言为 TypeScript（Bun monorepo），故不可能用 Bubble Tea（Go）。

---

## 维度 2：架构分层

**目录结构树（2 层）**：

```
packages/tui/src/
├── app.tsx                 # 根组件 + run()（renderer 创建、Provider 嵌套、App 组件）
├── index.tsx               # 仅 export { run }
├── keymap.tsx              # 键位映射（@opentui/keymap + leader/mode stack）
├── runtime.tsx             # TuiPaths/TuiStartup/TuiTerminalEnvironment Provider
├── attention.ts            # 注意力提示（终端 bell/title 闪烁）
├── audio.ts                # 音频反馈
├── clipboard.ts            # 剪贴板
├── editor.ts               # 外部编辑器（$EDITOR）集成
├── terminal-win32.ts       # Win32 输入处理
├── parsers-config.ts       # tree-sitter 语法解析器配置
├── logo.ts                 # ASCII Logo
├── component/              # 业务组件层
│   ├── prompt/             # 输入框子模块（index, autocomplete, history, frecency, stash, move, workspace, local-attachment）
│   ├── command-palette.tsx # 命令面板
│   ├── dialog-*.tsx        # 20+ 业务对话框（model, mcp, theme-list, session-list, ...）
│   ├── spinner.tsx         # Spinner 组件
│   └── ...
├── config/                 # 配置层（index.tsx + keybind.ts）
├── context/                # 状态/Provider 层（20+ Context：route, sdk, sync, theme, kv, project, permission, local, prompt, event, exit, epilogue, clipboard, editor, location, ...）
├── feature-plugins/        # 插件层
│   ├── home/               # 首页插件（footer, tips）
│   ├── sidebar/            # 侧边栏多 tab（context, files, lsp, mcp, todo）
│   └── system/             # 系统插件（diff-viewer, which-key, notifications, plugins）
├── plugin/                 # 插件运行时（adapters, api, runtime, slots, command-shim）
├── prompt/                 # 输入处理逻辑层（display, history, frecency, stash, traits, part）
├── routes/                 # 路由层
│   ├── home.tsx            # 首页路由
│   └── session/            # 会话路由（index, sidebar, footer, permission, question, subagent-footer, dialog-*）
├── theme/                  # 主题（assets/*.json + index.ts，33 个内置主题）
├── ui/                     # 通用 UI 层（dialog, dialog-alert/confirm/prompt/select/help, toast, link, spinner, border）
└── util/                   # 工具（layout, scroll, signal, renderer, persistence, error, format, model, session, transcript, ...）
```

**四层职责边界**：
- **组件层**：`component/`、`routes/`、`feature-plugins/`、`ui/` —— 纯 JSX 渲染，不持有跨组件状态。
- **状态层**：`context/` —— 20+ Provider 嵌套（`app.tsx#L247-L349`），每个 Provider 用 `createSimpleContext`（`context/helper.tsx`）封装 `createContext` + `useContext`。
- **渲染层**：`@opentui/solid` 的 `render()` + `@opentui/core` 的 `createCliRenderer`（`app.tsx#L191-L213`、`L245-L351`）。
- **输入层**：`keymap.tsx` + `component/prompt/` + `@opentui/keymap`（`keymap.tsx#L214-L244`）。

**SolidJS 响应式与 OpenTUI 渲染的衔接**：
- JSX 编译目标为 `@opentui/solid`（如 `feature-plugins/system/diff-viewer.tsx#L1` 的 `/** @jsxImportSource @opentui/solid */`），自定义元素 `<box>`/`<text>`/`<scrollbox>`/`<textarea>`/`<diff>`/`<markdown>`/`<code>`/`<line_number>`/`<spinner>` 被映射为 OpenTUI Renderable 实例。
- `useRenderer()`、`useTerminalDimensions()`、`useBindings()`、`useOpencodeKeymap()` 等 hook（`app.tsx#L370-L384`）把响应式信号桥接到 renderer。
- SolidJS 信号变更触发细粒度 effect，effect 直接修改 Renderable 属性（如 `input.cursorColor = theme.text`，`prompt/index.tsx#L250-L252`），renderer 在 `targetFps: 60` 节奏下增量重绘脏 Renderable；`renderer.requestRender()` 可显式请求重绘（`prompt/index.tsx#L244`、`L1217`）。

---

## 维度 3：状态管理

**结论**：完全用 SolidJS 原生 `createSignal` / `createStore` / `createMemo` / `produce` / `reconcile`，无自研状态库；通过 14+ 层 Context Provider 嵌套分发到组件。

**核心 API 用法**：
- `createStore` 用于大状态：`sync` store 维护 23 个字段（`context/sync.tsx#L64-L138`）；`route` store 维护当前路由（`context/route.tsx#L29-L41`）；`dialog` store 维护模态栈（`ui/dialog.tsx#L70-L76`）；`local` store 维护当前 agent/model/variant（`context/local.tsx#L80-L83`）。
- `createSignal` 用于局部 UI 状态：`hover`、`expanded`、`sidebarOpen`、`conceal`、`ready` 等（`app.tsx#L407`、`routes/session/index.tsx#L250-L261`）。
- `createMemo` 用于派生：`messages()`、`pending()`、`sidebarVisible()`、`contentWidth()` 等（`routes/session/index.tsx#L213-L272`）。
- `produce` 用于不可变数组修改：`draft.splice(match.index, 0, request)` 等（`context/sync.tsx#L211-L217`、`L328-L333`）。
- `reconcile` 用于引用替换：`setStore("session", reconcile(sessions))`（`context/sync.tsx#L507`、`L577`、`context/route.tsx#L38`）。
- `batch` 用于合并多个 store 更新为单次渲染：`batch(() => { for (const event of events) emitter.emit(...) })`（`context/sdk.tsx#L60-L65`）。

**Provider 嵌套（app.tsx#L247-L349）**：
```
ExitProvider → EpilogueProvider → ErrorBoundary → TuiPathsProvider →
TuiTerminalEnvironmentProvider → TuiStartupProvider → ClipboardProvider →
OpencodeKeymapProvider → ArgsProvider → KVProvider → ToastProvider →
RouteProvider → TuiConfigProvider → PluginRuntimeProvider → SDKProvider →
PermissionProvider → ProjectProvider → SyncProvider → DataProvider →
ThemeProvider → LocalProvider → PromptStashProvider → DialogProvider →
FrecencyProvider → PromptHistoryProvider → PromptRefProvider →
EditorContextProvider → LocationProvider → App
```

**封装工具**：`createSimpleContext`（`context/helper.tsx`）封装 `createContext` + `useContext`，强制 `useXxx()` 在 Provider 内调用否则抛错（如 `useDialog` 抛 "useDialog must be used within a DialogProvider"，`ui/dialog.tsx#L225-L230`）。

**KV 持久化 Signal 模式**：`kv.signal<T>(key, default)` 把 KV 存储值包装为 Signal，写入同时持久化（`routes/session/index.tsx#L249-L261`，如 `const [sidebar, setSidebar] = kv.signal<"auto" | "hide">("sidebar", "auto")`）。

---

## 维度 4：渲染管线

**结论**：OpenTUI 基于 `targetFps: 60` 的 renderer 循环 + SolidJS 细粒度响应式直接修改 Renderable 属性，无 vdom diff；长会话用"100 条消息软虚拟化"+ 16ms 事件批量 flush 控制性能。

**渲染器创建**（`app.tsx#L194-L206`）：
- `targetFps: 60`：目标 60 FPS。
- `externalOutputMode: "passthrough"`：stdout 透传。
- `exitOnCtrlC: false`：不拦截 Ctrl+C（由 keymap 自定义处理）。
- `useKittyKeyboard: {}`：启用 Kitty 协议键盘事件。
- `useMouse: !Flag.OPENCODE_DISABLE_MOUSE && input.config.mouse`：可配置鼠标。
- `consoleOptions.keyBindings`：注册 `Ctrl+Y` 为 copy-selection。

**增量刷新机制**：
- SolidJS 信号变更 → 触发依赖该信号的 effect → effect 直接修改 Renderable 属性（如 `input.cursorColor = theme.text`，`prompt/index.tsx#L250-L252`）→ Renderable 标记自身 dirty → renderer 在下一帧（16.67ms）增量重绘脏节点。
- 显式 `renderer.requestRender()` 用于绕过 SolidJS effect 直接修改 Renderable 后请求重绘（`prompt/index.tsx#L244`、`L1217`）。
- Yoga 布局：`setPreLayoutSiblingMargin` 在 `el.onLifecyclePass` 钩子中调整 marginTop，"before Yoga layout so scroll geometry matches the rendered frame"（`util/layout.ts#L8-L18`）。

**滚动与虚拟化**：
- `<scrollbox>` 元素自带 `stickyScroll`、`stickyStart="bottom"`、`scrollAcceleration`、`verticalScrollbarOptions`（`routes/session/index.tsx#L1168-L1185`）。
- 滚动加速：`getScrollAcceleration` 返回 `MacOSScrollAccel` 或 `CustomSpeedScroll(speed)`（`util/scroll.ts#L8-L26`），默认 speed=3。
- 长会话软虚拟化：`sync` store 限制 `message[sessionID]` 数组最多 100 条，超过则 `draft.shift()` 并 `delete draft.part[oldest.id]`（`context/sync.tsx#L335-L352`），即超过 100 条的旧消息丢弃 part 数据，只保留 message 元信息。

**SSE 事件批量 flush（背压控制）**：
- 事件入队 `queue.push(event)`，若距上次 flush < 16ms 则 `setTimeout(flush, 16)`，否则立即 flush（`context/sdk.tsx#L68-L80`）。
- flush 时 `batch(() => { for (const event of events) emitter.emit(...) })`，让所有 store 更新合并为单次 SolidJS 渲染（`context/sdk.tsx#L54-L66`）。

**流式渲染**：`<markdown streaming={true}>`、`<code streaming={true}>` 内置流式模式（`routes/session/index.tsx#L1622`、`L1687`），OpenTUI 内部对 streaming 内容做增量解析。

---

## 维度 5：输入处理

**结论**：多行编辑用 OpenTUI `<textarea>`，历史/补全/Stash 自研于 `component/prompt/`，键绑定基于 `@opentui/keymap` + leader/mode stack，paste 用 bracketed paste 协议 + 大文本折叠为虚拟占位。

**多行编辑**：
- `<textarea minHeight={1} maxHeight={maxHeight()}>`（`prompt/index.tsx#L1366-L1382`），`maxHeight` 默认 `Math.max(6, Math.floor(dimensions().height / 3))`，可配置（`prompt/index.tsx#L1342`）。
- `onContentChange` 同步 `input.plainText` 到 store（`prompt/index.tsx#L1374-L1380`）。
- `onSubmit` 双层 `setTimeout` 处理 IME 双 deferral（韩文等组合输入），避免最后字符未 flush（`prompt/index.tsx#L1388-L1392`）。

**历史**：
- `usePromptHistory()` hook（`prompt/index.tsx#L162`），`history.move(-1, input.plainText)` 上下翻（`prompt/index.tsx#L877`、`L913`），`history.append({...store.prompt, mode})` 提交后追加（`prompt/index.tsx#L1119-L1122`）。
- 持久化逻辑在 `prompt/history.tsx`（跨会话）。
- 翻历史时仅在光标位于行首/行尾时才翻，避免误触（`prompt/index.tsx#L872-L875`、`L904-L911`）。

**补全**：
- `<Autocomplete>` 组件（`prompt/index.tsx#L1679-L1700`），通过 `auto()?.onInput(value)`、`auto()?.visible` 与 prompt 联动。
- 补全可见时禁用 history 翻页与 submit（`prompt/index.tsx#L823`、`L864`、`L956`）。

**键绑定（Vi/Emacs 风格）**：
- 基于 `@opentui/keymap`，`useBindings({ mode, bindings, commands, target, enabled })` 注册（`keymap.tsx#L214-L244`）。
- 内置 `inputCommands` 含 `input.move.left/right/up/down`、`input.select.*`、`input.visual.*`、`input.delete.word.*`、`input.line.home/end`、`input.buffer.home/end`、`input.undo/redo`、`input.submit`（`keymap.tsx#L136-L173`），覆盖 Vim 风格 visual/select 与 Emacs 风格 word/line 操作。
- Leader key + which-key：`registerTimedLeader(keymap, { trigger, name, timeoutMs })`（`keymap.tsx#L221-L225`），`feature-plugins/system/which-key.tsx` 提供 which-key 弹窗。
- Mode stack：`createOpencodeModeStack` 维护 mode 栈（base/modal/...），`modeStack.push("modal")` 切换 modal 模式（`keymap.tsx#L53-L100`、`ui/dialog.tsx#L81-L85`）。

**Paste**：
- `onPaste` 事件 + `decodePasteBytes(event.bytes)` 解码 bracketed paste（`prompt/index.tsx#L1393-L1417`）。
- `event.preventDefault()` 抑制默认粘贴，自定义 `pasteInputText` 处理（`prompt/index.tsx#L1414-L1416`）。
- 多行/大文本折叠：`lineCount >= 3 || pastedContent.length > 150` 时折叠为 `[Pasted ~N lines]` 虚拟文本占位（`prompt/index.tsx#L1203-L1210`），通过 `input.extmarks.create({ start, end, virtual: true, styleId })` 创建 extmark（`prompt/index.tsx#L1153-L1159`）。
- 文件路径粘贴：`pastedFilepath` 识别 `file://` 协议与平台路径，`readLocalAttachment` 读取本地文件（`prompt/index.tsx#L77-L86`、`L1183-L1200`）。
- 图片/PDF 粘贴：`pasteAttachment` 创建 `[Image N]`/`[PDF N]` 虚拟占位（`prompt/index.tsx#L1221-L1267`）。

**Stash（草稿暂存）**：
- `stash.push({input, parts})`、`stash.pop()`、`stash.list()`（`prompt/index.tsx#L733-L791`），跨路由切换时保留草稿（`prompt/index.tsx#L613-L622`、`L624-L630`）。

---

## 维度 6：布局能力

**结论**：支持分屏（宽屏侧边栏 / 窄屏浮层侧边栏）、Tab（侧边栏多 tab）、模态栈（Dialog）、浮层（Toast / Dialog / Sidebar）、命令面板；布局以声明式（JSX + Yoga 属性）为主，少量命令式 API（`renderer.setTerminalTitle` 等）。

**分屏**：
- 宽屏（`wide() = dimensions().width > 120`）下 `<Sidebar>` 与主区横排 `<box flexDirection="row">`（`routes/session/index.tsx#L263`、`L1165`、`L1324-L1343`）。
- 窄屏用浮层 `<box position="absolute" top={0} left={0} right={0} bottom={0} backgroundColor={RGBA.fromInts(0,0,0,70)}>` + 右对齐 Sidebar（`routes/session/index.tsx#L1329-L1342`）。
- 侧边栏可见性：`sidebarVisible()` memo 基于 `sidebar()`、`sidebarOpen()`、`wide()` 三态（`routes/session/index.tsx#L264-L269`）。

**Tab/路由**：
- 顶层路由 `<Switch><Match when={route.data.type === "home"}><Home/></Match><Match when={route.data.type === "session"}><Session/></Match>`（`app.tsx#L1112-L1127`）。
- 路由类型 `HomeRoute | SessionRoute | PluginRoute`（`context/route.tsx#L6-L23`），`route.navigate(route)` 用 `reconcile` 替换（`context/route.tsx#L37-L39`）。
- 侧边栏多 tab：`feature-plugins/sidebar/{context,files,lsp,mcp,todo}.tsx`。

**模态**：
- `DialogProvider` 维护 `stack: { element, onClose }[]`（`ui/dialog.tsx#L70-L76`），支持 `replace`、`clear`（`ui/dialog.tsx#L140-L165`）。
- `<Dialog>` 用 `position="absolute" zIndex={3000}` + `backgroundColor={RGBA.fromInts(0,0,0,150)}` 半透明遮罩 + 居中 `width` 60/88/116（`ui/dialog.tsx#L29-L66`）。
- 模态栈 push 时 `modeStack.push("modal")` 切换键位模式，关闭时 `popMode()` 恢复（`ui/dialog.tsx#L81-L85`）。
- ESC / Ctrl+C 在 dialog 内 = 关闭栈顶 dialog（`ui/dialog.tsx#L105-L137`）。

**浮层**：
- `<Toast>` 与 `<Dialog>` 均用 `position="absolute"`（`ui/dialog.tsx#L43`、`ui/toast.tsx`）。
- 独立 Diff Viewer 用 `position="absolute" zIndex={2500}`（`feature-plugins/system/diff-viewer.tsx#L753`）。

**命令面板**：
- `<CommandPaletteDialog>` 通过 `dialog.replace(() => <CommandPaletteDialog/>)` 弹出（`app.tsx#L567`）。
- 命令注册：`useBindings(() => ({ commands: appCommands() }))`（`app.tsx#L962-L964`），命令带 `category`、`slashName`、`slashAliases`、`hidden`、`enabled` 等元数据（`app.tsx#L559-L960`）。

**声明式 vs 命令式**：
- 主体声明式：JSX + Yoga 属性（`flexDirection`、`flexGrow`、`flexShrink`、`paddingLeft`、`gap`、`width`、`height`、`position`、`zIndex` 等）。
- 少量命令式：`renderer.setTerminalTitle(...)`（`app.tsx#L457-L475`）、`renderer.toggleDebugOverlay()`（`app.tsx#L840`）、`renderer.console.toggle()`（`app.tsx#L849`）、`renderer.suspend()`/`renderer.resume()`（`app.tsx#L874-L876`）。

---

## 维度 7：LLM 流式集成

**结论**：SSE 长连接 + 16ms 批量 flush + SolidJS `batch()` 合并渲染；delta 直接 `+=` 到 store part 字段；背压靠队列节流；取消用 `sdk.client.session.abort`；错误重试用 `session.status` 事件 + 倒计时 UI。

**SSE 接入**：
- `sdk.global.event({ signal, sseMaxRetryAttempts: 0 })` 拿到 events stream，`for await (const event of events.stream) handleEvent(event)`（`context/sdk.tsx#L91-L105`）。
- 断线指数退避重试：`backoff = Math.min(retryDelay * 2 ** (attempt - 1), maxRetryDelay)`，`retryDelay=1000`，`maxRetryDelay=30000`（`context/sdk.tsx#L51-L52`、`L113-L114`）。
- `sseMaxRetryAttempts: 0` 让 SDK 不自动重试，由 TUI 层控制（`context/sdk.tsx#L93`）。

**事件分发与背压**：
- 事件入队 `queue.push(event)`，若距上次 flush < 16ms 则 `setTimeout(flush, 16)`，否则立即 flush（`context/sdk.tsx#L68-L80`）。
- flush 时 `batch(() => { for (const event of events) emitter.emit("event", event) })`，所有 store 更新合并为单次渲染（`context/sdk.tsx#L54-L66`）。
- 事件通过 `useEvent().on(type, handler)` 订阅（`context/event.ts#L22-L30`），`sync` Provider 统一 reduce 到 store（`context/sync.tsx#L170-L440`）。

**delta 增量更新**：
- `message.part.delta` 事件类型：`part[field] = (existing ?? "") + event.properties.delta`（`context/sync.tsx#L392-L409`）。
- `<markdown streaming={true}>` / `<code streaming={true}>` 把流式 content 增量渲染（`routes/session/index.tsx#L1622`、`L1687`）。

**取消**：
- `sdk.client.session.abort({ sessionID })`（`prompt/index.tsx#L412-L415`）。
- `MessageAbortedError` 在 UI 显示 "interrupted"（`routes/session/index.tsx#L1519`、`L1535-L1556`）。

**错误重试呈现**：
- `session.status` 事件携带 `type: "retry"` + `attempt` + `next` + `message`（`routes/session/index.tsx#L350-L368`）。
- UI 显示 `[retrying in Ns attempt #X] (click to expand)` 倒计时（`prompt/index.tsx#L1562-L1578`）。
- 长消息截断为 80 字符 + "(click to expand)"，点击弹 `DialogAlert.show(dialog, "Retry Error", r.message)`（`prompt/index.tsx#L1535-L1560`）。
- 重试对话框 `DialogRetryAction` 可勾选 "不再提示"（`routes/session/index.tsx#L364-L367`）。

**Provider 切换失败回退**：
- `gracefulFetch` 拦截 404 并返回 legacy defaults（`packages/cli/src/tui.ts#L28-L37`），保证旧版后端兼容。

---

## 维度 8：工具调用展示

**结论**：工具调用按 `toolDisplay()` 分流到 14 种专属组件（bash/glob/read/grep/edit/write/task/apply_patch/todowrite/question/skill/execute/webfetch/websearch）+ 1 种 GenericTool 兜底；两种呈现形态 `InlineTool`（单行带图标）与 `BlockTool`（多行带左边框标题）；可折叠、可过滤、可点击展开错误。

**工具分流**：
- `PART_MAPPING = { text, tool, reasoning }`（`routes/session/index.tsx#L1564-L1568`）。
- `toolDisplay(tool)` 返回 `bash/glob/read/grep/webfetch/websearch/write/edit/task/execute/apply_patch/todowrite/question/skill/generic`（`routes/session/index.tsx#L2630-L2649`）。
- `<Switch><Match when={display() === "bash"}><Shell/></Match>...`（`routes/session/index.tsx#L1733-L1779`）。

**两种呈现形态**：
- `InlineTool`：单行带图标（`$`/`→`/`←`/`✱`/`%`/`◈`/`✓`/`│`/`⚙`），`paddingLeft={3}`，可 hover 可点击（`routes/session/index.tsx#L1829-L1905`）。
- `BlockTool`：多行带 `border=["left"]` + `customBorderChars` + `backgroundColor` + 标题 `# title`（`routes/session/index.tsx#L1987-L2037`）。

**进度**：
- `<Spinner color={...}>{command}</Spinner>` 显示运行中命令（`routes/session/index.tsx#L2077-L2079`）。
- `pending` 文案如 "Writing command..."、"Reading file..."、"Delegating..."（`routes/session/index.tsx#L2090`、`L2163`、`L2296`）。
- `state.status === "running"` 时 spinner 旋转（`routes/session/index.tsx#L1943-L1945`）。

**结果**：
- `metadata.output` / `metadata.diff` / `metadata.diagnostics` / `metadata.loaded` / `metadata.matches` / `metadata.count` 等字段决定渲染分支（`routes/session/index.tsx#L2044`、`L2402`、`L2156`、`L2189`、`L2141`）。
- Shell 工具：`<BlockTool>` 显示 `$ command` + output（`routes/session/index.tsx#L2068-L2095`）。
- Edit 工具：`<BlockTool>` 内嵌 `<diff>`（`routes/session/index.tsx#L2404-L2431`）。
- Write 工具：`<BlockTool>` 内嵌 `<line_number>` + `<code>` + `<Diagnostics>`（`routes/session/index.tsx#L2108-L2119`）。

**错误**：
- `part.state.status === "error"` → `error()` memo + `failed()`（`routes/session/index.tsx#L1855-L1865`）。
- 错误色 `<text fg={theme.error}>{error()}</text>`，可点击展开（`routes/session/index.tsx#L1893-L1901`、`L2032-L2034`）。
- 拒绝权限特殊处理：`denied()` 检测 "QuestionRejectedError"/"rejected permission"/"user dismissed"，渲染为 `TextAttributes.STRIKETHROUGH` 删除线（`routes/session/index.tsx#L1857-L1863`、`L1952-L1953`）。

**可折叠**：
- `collapseToolOutput(output, maxLines, maxChars)` 把超长输出截断为 3 行（Generic）/ 10 行（Shell），点击展开（`routes/session/index.tsx#L1796-L1826`、`L2045-L2053`）。
- 截断后显示 "Click to collapse" / "Click to expand"（`routes/session/index.tsx#L1821`、`L2084`）。

**过滤**：
- `showGenericToolOutput` 开关控制是否显示 GenericTool 的 output（默认隐藏，仅显示图标行）（`routes/session/index.tsx#L1804-L1811`）。
- `showDetails` 开关控制已完成的 tool 是否显示（`ctx.showDetails()` 为 false 且 `state.status === "completed"` 时 `shouldHide` 为 true）（`routes/session/index.tsx#L1707-L1711`）。

**权限联动**：
- `sync.data.permission[sessionID]?.at(0)?.tool?.callID === props.part.callID` 时工具图标高亮为 `theme.warning`（`routes/session/index.tsx#L1849-L1853`、`L1869-L1873`）。

**子代理（Task）**：
- `<Task>` 组件显示子代理描述 + 当前工具调用 + 重试状态 + 完成后工具数与耗时（`routes/session/index.tsx#L2213-L2309`）。
- 点击跳转子会话 `navigate({ type: "session", sessionID: sessionID()! })`（`routes/session/index.tsx#L2298-L2304`）。

---

## 维度 9：中断与取消

**结论**：ESC 双击中断（5 秒窗口）+ 状态栏实时提示；Ctrl+C 在 dialog 内关闭 dialog、在 app 内触发 `app.exit`（受输入框为空守卫）；取消调用 `sdk.client.session.abort`；`MessageAbortedError` 显示 "interrupted"。

**ESC 语义（双击中断）**：
- `session.interrupt` 命令：第一次 ESC 设 `store.interrupt += 1`，5 秒后自动重置为 0；`store.interrupt >= 2` 时调用 `sdk.client.session.abort({ sessionID })`（`prompt/index.tsx#L390-L419`）。
- Shell 模式下 ESC 仅退出 shell 模式，不中断（`prompt/index.tsx#L399-L402`）。
- 状态栏实时提示："esc interrupt"（idle）/ "esc again to interrupt"（已按一次）（`prompt/index.tsx#L1582-L1587`）。
- `enabled: status().type !== "idle"` 守卫，仅在会话运行时启用（`prompt/index.tsx#L394`）。

**Ctrl+C 语义**：
- Dialog 内：关闭栈顶 dialog（`ui/dialog.tsx#L123-L135`）。
- App 层：`app.exit` 命令，受 `enabled: () => current?.focused ? current.current.input === "" : true` 守卫，避免在输入框有内容时误触（`app.tsx#L975-L983`）。
- `createCliRenderer({ exitOnCtrlC: false })` 显式禁用 renderer 默认 Ctrl+C 行为（`app.tsx#L198`）。

**Ctrl+D**：未在源码中单独处理（推测走 OpenTUI 默认 keymap）。

**取消 LLM 请求与工具执行**：
- `sdk.client.session.abort({ sessionID })` 统一取消入口（`prompt/index.tsx#L412-L415`），后端负责取消 LLM 请求与正在执行的工具。
- `routes/session/index.tsx#L612`：`session.undo` 命令在 status 非 idle 时先 `await sdk.client.session.abort(...)` 再 revert。

**中断可视化**：
- `error.name === "MessageAbortedError"` 时消息尾部显示 "interrupted"（`routes/session/index.tsx#L1519`、`L1535-L1556`），不显示为错误。
- 普通中断不弹错误 toast（`event.on("session.error", ...)` 中 `if (error.name === "MessageAbortedError") return`，`app.tsx#L1021`）。

**terminal.suspend**：
- `renderer.suspend()` + `process.kill(0, "SIGTSTP")` 挂起终端，`process.once("SIGCONT", () => renderer.resume())` 恢复（`app.tsx#L867-L878`）。
- 仅 Unix 可用（`enabled: process.platform !== "win32"`，`app.tsx#L872`）。

**全局 SIGHUP**：
- `process.on("SIGHUP", () => destroyRenderer(renderer))`（`app.tsx#L231-L235`）。

---

## 维度 10：Diff / 代码展示

**结论**：内联 `<diff>` 元素支持 split/unified 视图、语法高亮、行号、自适应宽度；独立 `/diff` 路由提供文件树 + patch pane 双栏审查界面，支持 hunk 跳转、文件 reviewed 标记、来源切换（working tree / main branch / last-turn）；代码块用 `<markdown>` + `<code filetype>` + tree-sitter 高亮。

**内联 Diff**：
- `<diff>` 元素属性：`diff`、`view="split"|"unified"`、`filetype`、`syntaxStyle`、`showLineNumbers={true}`、`width="100%"`、`wrapMode`、`fg`、`addedBg`、`removedBg`、`contextBg`、`addedSignColor`、`removedSignColor`、`lineNumberFg`、`lineNumberBg`、`addedLineNumberBg`、`removedLineNumberBg`（`routes/session/index.tsx#L2409-L2427`、`L2457-L2475`）。
- 视图自适应：`view()` memo 基于 `tuiConfig.diff_style`（"stacked" 强制 unified）与 `ctx.width > 120`（宽屏 split，窄屏 unified）（`routes/session/index.tsx#L2393-L2398`）。
- 应用于 Edit 工具（`routes/session/index.tsx#L2404-L2431`）与 ApplyPatch 工具（`routes/session/index.tsx#L2487-L2515`）。

**行号**：
- `<line_number minWidth={3} paddingRight={1}>` 包裹 `<code>`（`routes/session/index.tsx#L2109-L2117`）。
- Diff 元素内置 `showLineNumbers={true}` + `lineNumberFg`/`lineNumberBg`/`addedLineNumberBg`/`removedLineNumberBg`（`routes/session/index.tsx#L2421-L2426`）。

**语法高亮**：
- `<code filetype={filetype(filePath)} syntaxStyle={syntax()} content={code()}>`（`routes/session/index.tsx#L2110-L2116`）。
- `addDefaultParsers(parsers.parsers)` 注册 tree-sitter 解析器（`routes/session/index.tsx#L86`）。
- `filetype()` 通过 `LANGUAGE_EXTENSIONS` 映射扩展名到语言（`feature-plugins/system/diff-viewer.tsx#L74-L79`）。
- `<markdown syntaxStyle={syntax()} streaming={true} internalBlockMode="top-level" content={text}>` 渲染 Markdown 含 fenced code block（`routes/session/index.tsx#L1685-L1694`）。

**文件路径**：
- `usePathFormatter().format(filePath)` 格式化路径（`routes/session/index.tsx#L2108`、`L2434`），`context/path-format.tsx` 提供格式化逻辑。

**独立 Diff Viewer（`/diff` 路由）**：
- 入口：`diff.open` 命令 + slashName `"diff"`（`feature-plugins/system/diff-viewer.tsx#L1056-L1070`）。
- 三种来源：`mode: "git"|"branch"|"last-turn"`（`feature-plugins/system/diff-viewer.tsx#L46`、`L114-L130`）。
- 双栏布局：左侧 `<DiffViewerFileTree width={32}>` + 右侧 `<scrollbox>` 含多个 `<diff>` patch（`feature-plugins/system/diff-viewer.tsx#L785-L878`）。
- Hunk 跳转：`jumpRelativeHunk(1/-1)` 解析所有 `@@` 行位置二分查找（`feature-plugins/system/diff-viewer.tsx#L282-L315`）。
- 文件跳转：`jumpRelativePatchFile(1/-1)`（`feature-plugins/system/diff-viewer.tsx#L270-L280`）。
- Reviewed 标记：`toggleSelectedFileReviewed` 切换 `reviewedFileNames` Set，已 reviewed 文件用 `theme().textMuted` 与 `PLAIN_TEXT_FILETYPE` 去色（`feature-plugins/system/diff-viewer.tsx#L418-L431`、`L847-L863`）。
- Split/Unified 切换：`diff.toggle_view` 命令，`splitAvailable() = patchPaneWidth() >= 100`（`feature-plugins/system/diff-viewer.tsx#L140`、`L663-L673`）。
- 单 patch 模式：`diff.single_patch` 命令切换"只看一个文件"与"全部文件"（`feature-plugins/system/diff-viewer.tsx#L627-L653`）。
- 帮助对话框：`DiffViewerHelpDialog` 列出全部快捷键（`feature-plugins/system/diff-viewer.tsx#L946-L1043`）。

**Diagnostics**：
- LSP 错误以 `<text fg={theme.error}>Error [line:col] message</text>` 渲染（`routes/session/index.tsx#L2598-L2609`）。
- `parseDiagnostics` 仅保留 `severity === 1`（Error），最多 3 条（`routes/session/index.tsx#L2696-L2709`）。

**Revert（撤销）可视化**：
- 被 revert 的消息显示 `<box border=["left"] borderColor={theme.backgroundPanel}>` + "{N} message reverted" + "{shortcut} or /redo to restore" + 文件级 +/- 统计（`routes/session/index.tsx#L1190-L1248`）。

---

## 维度 11：TUI 测试方式

**结论**：用 `bun:test` + `@opentui/solid` 的 `testRender()` 函数；SDK 用 `createFetch` + `createEventSource` mock；Context 用 `TestTuiContexts` 包装必要 Provider；断言基于 `app.waitForFrame((frame) => frame.includes(...))` 与 Renderable 树遍历；无 e2e 真终端测试。

**测试规模**：约 45 个 `*.test.ts`/`*.test.tsx`（`packages/tui/test/`），覆盖 util（transcript/tool-display/session/revert-diff/renderer/presentation/model/format/filetype/error）、prompt（traits/persistence/part/local-attachment/jsonl/history/display）、plugin（slots/runtime）、context（local）、component（dialog-session-list）、cli/tui（use-event/thinking/prompt-submit-race/inline-tool-wrap-snapshot/diff-viewer/diff-viewer-file-tree/dialog-prompt/data）、cli/cmd/tui（sync/sync-undefined-messages/sync-live-hydration/provider-options/notifications/model-options/dialog-workspace-create）、keymap、config、theme、runtime、editor、clipboard、app-lifecycle。

**测试运行器**：`bun:test`，`packages/tui/package.json#L9`：`"test": "bun test --timeout 30000 --only-failures"`。

**渲染 mock**：
- `testRender()` from `@opentui/solid`（`test/cli/cmd/tui/sync-fixture.tsx#L47`、`test/cli/tui/diff-viewer.test.tsx#L5`），在不创建真实终端的情况下渲染 SolidJS 组件树到内存中的 renderer。
- 测试结束 `app.renderer.destroy()` 清理（`test/cli/cmd/tui/sync.test.tsx#L40`、`test/cli/tui/diff-viewer.test.tsx#L31`）。

**SDK mock**：
- `createFetch(override)` 返回 `{ fetch, session }`，`fetch` 拦截 HTTP 请求，`session` 记录请求 URL 用于断言（`test/cli/cmd/tui/sync-fixture.tsx#L11`、`L26`、`test/cli/cmd/tui/sync.test.tsx#L28-L37`）。
- `createEventSource()` 返回 `{ source, emit }`，`emit(event)` 模拟 SSE 事件（`test/cli/cmd/tui/sync-fixture.tsx#L27`、`test/cli/cmd/tui/sync.test.tsx#L46`）。
- `legacyDefaults` 兜底 404 响应（`packages/cli/src/tui.ts#L21-L37`）。

**Context mock**：
- `TestTuiContexts` 包装必要 Provider（`test/cli/cmd/tui/sync-fixture.tsx#L48`、`L12` from `../../../fixture/tui-environment`）。
- 测试按需挂载子集 Provider（如 sync-fixture 只挂 `ArgsProvider/KVProvider/SDKProvider/PermissionProvider/ProjectProvider/ExitProvider/SyncProvider`，`test/cli/cmd/tui/sync-fixture.tsx#L48-L65`）。

**断言方式**：
- Frame 断言：`app.waitForFrame((frame) => frame.includes("const first"))` 等待并断言渲染输出包含某文本（`test/cli/tui/diff-viewer.test.tsx#L65`）。
- Renderable 检查：`findScrollBox(viewer.app.renderer.root)` 直接遍历 Renderable 树找 ScrollBoxRenderable（`test/cli/tui/diff-viewer.test.tsx#L66`、`L92`）。
- 命令调用：`viewer.commands.get("diff.next_hunk")!.run?.({} as never)` 直接调用命令，再 `app.renderOnce()` + 断言 `scroll.scrollTop`（`test/cli/tui/diff-viewer.test.tsx#L74-L90`）。
- 状态断言：`expect(sync.data.vcs?.branch).toBe("feature")`（`test/cli/cmd/tui/sync.test.tsx#L60`）。
- 快照：`inline-tool-wrap-snapshot.test.tsx` 含快照断言。
- 异步等待：`wait(() => sync.status === "complete")` 轮询直到条件满足或超时（`test/cli/cmd/tui/sync-fixture.tsx#L15-L21`、`L68`）。

**无 e2e TUI 测试**：未发现 puppeteer/playwright 对真实终端的 e2e 测试，所有测试均在内存 renderer 上运行。

---

## 维度 12：可借鉴与反模式

### 最值得借鉴（3 条）

1. **SSE 事件 16ms 批量 flush + SolidJS `batch()` 合并渲染**
   - 依据：`context/sdk.tsx#L48-L80`：事件入队后用 16ms 节流 flush，flush 时 `batch(() => { for (const event of events) emitter.emit(...) })`，让所有 store 更新合并为单次渲染；高频 LLM delta 不会逐条触发重绘。
   - 价值：CodePilot 当前 `on_text_delta` 每个 delta 都 `live.update`（虽 Rich Live 内部有 `refresh_per_second=15` 节流，但 `display.py#L132-L142` 仍每次累积 + 重建 panel），可在 DisplayManager 上加一层"delta 队列 + 16ms flush + 单次 panel 重建"缓冲，降低高频流式时的 CPU/IO 压力，且不依赖完整 TUI 框架。

2. **双击 ESC 中断 + 状态栏实时提示**
   - 依据：`prompt/index.tsx#L390-L419`：`session.interrupt` 命令第一次 ESC 仅设 `store.interrupt += 1`，5 秒内连按两次才 `sdk.client.session.abort`；`prompt/index.tsx#L1582-L1587` 状态栏实时显示 "esc interrupt" / "esc again to interrupt"。
   - 价值：CodePilot 当前 Ctrl+C 仅设 `_graceful_shutdown` 标志无视觉反馈（`_repl.py#L49-L55`、`_repl.py#L147`），可借鉴"双击确认 + 实时提示"模式：第一次 Ctrl+C 显示 "[interrupting... press again to force]"，第二次才真正 abort；即便不引入完整 TUI，也可在 prompt_toolkit 状态栏或 Rich Live 区显示中断进度，解决痛点 4（中断可视化弱）。

3. **工具调用分流到专属组件 + InlineTool/BlockTool 双形态 + 可折叠**
   - 依据：`routes/session/index.tsx#L1733-L1779`：`toolDisplay()` 把工具分流到 14 种专属组件；`InlineTool`（单行带图标，`L1829-L1905`）用于轻量展示（Read/Glob/Grep/WebFetch），`BlockTool`（多行带左边框标题，`L1987-L2037`）用于重量展示（Shell/Edit/Write/ApplyPatch）；`collapseToolOutput` 把超长输出截断为 3-10 行点击展开（`L1796-L1826`）；`showDetails`/`showGenericToolOutput` 开关过滤（`L1707-L1711`、`L1804-L1811`）。
   - 价值：CodePilot 当前工具调用与结果都是 `build_tool_call_panel`/`build_tool_result_panel` 一次性 Panel（`_panels.py#L45-L80`），无差异化的"轻量 vs 重量"分流，长输出靠硬截断无展开。可借鉴：把 Read/Glob/Grep 等只读工具改为单行 inline 展示（仅图标 + 文件路径 + 匹配数），把 Edit/Write/Bash 改为可折叠 Block（默认折叠，点击展开），解决痛点 5（大输出依赖硬截断）与痛点 1（信息线性堆叠）的部分问题。

### 反模式（1 条）

- **Provider 嵌套过深（14+ 层）导致启动复杂度高 + 子组件难以独立使用**
  - 依据：`app.tsx#L247-L349` 共 14+ 层 Provider 嵌套（ExitProvider → EpilogueProvider → ... → LocationProvider → App），任何一个 Provider 缺失都会让深层组件 `useContext` 抛错（如 `ui/dialog.tsx#L225-L230` 的 "useDialog must be used within a DialogProvider"）；测试时必须 `TestTuiContexts` 全套包装（`test/cli/cmd/tui/sync-fixture.tsx#L48-L65` 挂载 7 个 Provider 才能测 sync），单个组件无法独立挂载；每个 Provider 都有 `onMount` 副作用（如 SDK 启动 SSE、Sync bootstrap），叠加增加启动延迟。
  - 教训：CodePilot 若演进 TUI（无论 textual 还是增强 Rich），应避免把所有状态都做成全局 Provider，按"会话级 / 应用级 / 组件级"分层——会话级（当前对话、消息列表）用全局 store，应用级（配置、主题）用单例，组件级（hover、expanded）用 props 或局部 state，避免"Provider 地狱"。
