# 跨项目横向对比矩阵：kilocode / opencode / continue / langcli

> 本文档基于 4 份单项目调研笔记（`10-kilocode.md` / `11-opencode.md` / `12-continue.md` / `13-langcli.md`）与 CodePilot 基线（`00-baseline-codepilot.md`），按 `spec.md` 定义的 12 维度作横向对比，并标注 CodePilot 缺失且业界已有成熟做法的候选改进点。
> 所有结论引用对应项目笔记中的源码路径（格式 `项目: 路径#L行号`）。
> 调研日期：2026-07-05。

---

## 1. 12 维度 × 4 项目对比表

| # | 维度 | kilocode | opencode | continue | langcli |
|---|------|----------|----------|----------|---------|
| 1 | **TUI 技术栈选型** | OpenTUI + SolidJS（catalog: 引用），与 opencode 同源；TUI 嵌入 `cli/cmd/tui/` 而非独立包（kilocode: `packages/opencode/package.json#L123-L125`、`packages/opencode/src/cli/cmd/tui/app.tsx#L136-L158`） | OpenTUI 0.3.4 + SolidJS 1.9.10，`@opentui/core`/`@opentui/solid`/`@opentui/keymap` 三件套；选型理由仓库未显式说明，依据源码反推为细粒度响应式 + 内置 yoga/tree-sitter/diff Renderable（opencode: `package.json#L42-L44`、`packages/tui/src/app.tsx#L1-L19`、`packages/tui/src/app.tsx#L194-L206`） | Ink 6.1.0 + React 19.1.0 + commander 14.0.0 + chalk 5.4.1 + lowlight 3.3.0 + diff 8.0.4；选型理由：复用 React 团队经验 + Yoga 布局即开即用 + ink-testing-library 提供组件级测试（continue: `extensions/cli/package.json#L111-L123`、`extensions/cli/spec/tui.md#L7`、`extensions/cli/src/ui/index.ts#L105-L117`） | 自研 ink（react-reconciler 0.33.0 + 自研 yoga TS 端口 + 自研 termio），无任何 ink 官方包；动机：ConcurrentRoot + 完整终端协议掌控 + 双缓冲 diff 渲染（langcli: `package.json`、`src/ink/ink.tsx#L174-L175`、`src/ink/reconciler.ts`、`src/native-ts/yoga-layout/index.ts`、`src/ink/termio/parser.ts`） |
| 2 | **架构分层** | 4 层（组件/状态/渲染/输入），TUI 目录嵌入 cli 子命令；额外有 `feature-plugins/`（system/sidebar/session/home）+ `plugin/` 运行时 + 独立的 `cmd/run/` footer 模块（kilocode: `packages/opencode/src/cli/cmd/tui/app.tsx#L236-L301`、`packages/opencode/src/cli/cmd/run/footer.ts#L165`） | 4 层（组件 `component/`+`routes/`+`feature-plugins/`+`ui/` / 状态 `context/` / 渲染 `@opentui/solid` / 输入 `keymap.tsx`+`component/prompt/`）；20+ Provider 嵌套（opencode: `packages/tui/src/app.tsx#L247-L349`、`packages/tui/src/context/helper.tsx`） | 4 层（输入 `ui/UserInput.tsx`+`ui/TextBuffer.ts` / 状态 `services/`+`ui/context/`+`ui/hooks/useChat.ts` / 渲染 `ui/components/*` / 终端 IO `ui/index.ts#L105`）；ServiceContainer 作为 DI 容器（continue: `extensions/cli/src/services/ServiceContainer.ts#L11`、`extensions/cli/src/ui/index.ts#L105-L117`） | 4 层（内核 `src/ink/` / 业务 `src/screens/REPL.tsx`+`src/components/` / 状态 `src/state/` / 键位 `src/keybindings/`）；自研内核与业务层通过 `src/ink.ts` 统一入口消费（langcli: `src/ink/`、`src/ink.ts`、`src/screens/REPL.tsx#L908`） |
| 3 | **状态管理** | SolidJS `createSignal`/`createStore`/`createMemo` + `reconcile` + `batch` + 17+ Context Provider；kilocode 在 Provider 链中新增 `NudgeProvider`（kilocode: `packages/opencode/src/cli/cmd/tui/app.tsx#L241-L298`、`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L12-L142`、`packages/opencode/src/cli/cmd/run/footer.ts#L247-L254`） | SolidJS 原生 `createSignal`/`createStore`/`createMemo`/`produce`/`reconcile`/`batch`，无自研状态库；14+ Context Provider 嵌套；`createSimpleContext` 封装强制 Provider 内调用；`kv.signal<T>(key, default)` 包装持久化 Signal（opencode: `packages/tui/src/app.tsx#L247-L349`、`packages/tui/src/context/sync.tsx#L64-L138`、`packages/tui/src/context/helper.tsx`、`packages/tui/src/routes/session/index.tsx#L249-L261`） | ServiceContainer (EventEmitter) + React Context + `useReducer`(NavigationContext) + 14 个 `useState`(useChat)；`useService(name)` hook 订阅服务状态机 idle/loading/ready/error；`chatHistory` setter 代理到 ChatHistoryService 单一数据源（continue: `extensions/cli/src/services/ServiceContainer.ts#L11-L329`、`extensions/cli/src/hooks/useService.ts#L10-L85`、`extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23`、`extensions/cli/src/ui/hooks/useChat.ts#L48-L881`） | 自研 `createStore<T>`（34 行，三段式 getState/setState/subscribe，`Object.is` 去重）+ `useSyncExternalStore` 桥接 React 19；`useAppState(selector)` 按需订阅切片；零依赖（langcli: `src/state/store.ts#L10-L33`、`src/state/AppState.tsx`） |
| 4 | **渲染管线** | OpenTUI renderer `targetFps:60` + `ScrollbackSurface` retained surface + `commitRows`/`commitMarkdownBlocks` 增量提交 + `queueMicrotask` 合并 + `flush()` 串行 drain；`collapseToolOutput` 硬截断 + "Click to expand"；`<scrollbox>` 支持 `stickyScroll`/`scrollAcceleration`（kilocode: `packages/opencode/src/cli/cmd/tui/app.tsx#L143`、`packages/opencode/src/cli/cmd/run/scrollback.surface.ts#L39-L110`、`packages/opencode/src/cli/cmd/run/footer.ts#L462-L491`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2012-L2044`） | OpenTUI 60fps + SolidJS 细粒度响应式直接修改 Renderable 属性 + 16ms SSE 批量 flush + `batch()` 合并渲染；长会话软虚拟化：`message[sessionID]` 限 100 条，超出 `draft.shift()` 丢 part；`<markdown streaming={true}>`/`<code streaming={true}>` 内置流式（opencode: `packages/tui/src/app.tsx#L194-L206`、`packages/tui/src/context/sdk.tsx#L68-L80`、`packages/tui/src/context/sync.tsx#L335-L352`、`packages/tui/src/routes/session/index.tsx#L1622`） | Ink 6 `react-reconciler` fiber diff + `<Static>` 拆分（`PENDING_ITEMS_COUNT=1`）让历史脱离 reconciler；`MemoizedMessage` `React.memo` 自定义比较；100ms resize debounce + 300ms `refreshStatic` 全屏 remount；无虚拟化，依赖终端滚动缓冲（continue: `extensions/cli/src/ui/components/StaticChatContent.tsx#L91-L138`、`extensions/cli/src/ui/components/MemoizedMessage.tsx#L50-L200`、`extensions/cli/src/ui/hooks/useTerminalSize.ts`、`extensions/cli/src/ui/ColoredDiff.tsx#L189-L190`） | react-reconciler ConcurrentRoot + 自研 yoga TS 单遍 flexbox + 双缓冲 `frontFrame`/`backFrame` + `LogUpdate` diff + BSU/ESU 原子刷新；`FRAME_INTERVAL_MS=16` 节流 + `queueMicrotask` 合并；`onImmediateRender` 测试钩子绕过节流（langcli: `src/ink/reconciler.ts`、`src/ink/layout/yoga.ts`、`src/ink/ink.tsx#L174-L175`、`src/ink/ink.tsx#L292-L293`、`src/ink/ink.tsx#L520`、`src/ink/log-update.ts`、`src/ink/ink.tsx#L226-L227`） |
| 5 | **输入处理** | `@opentui/keymap` + `<textarea>` 行数限制 1-6 + 37 个 `input.*` 命令 + `registerTimedLeader`/`registerEscapeClearsPendingSequence`/`registerBackspacePopsPendingSequence`/`registerKeyAliases`；`fuzzysort` 模糊匹配 + `@` mention + `/` slash 补全；kitty keyboard 协议（kilocode: `packages/opencode/src/cli/cmd/tui/keymap.tsx#L196-L227`、`packages/opencode/src/cli/cmd/run/footer.prompt.tsx#L37-L62`、`packages/opencode/src/cli/cmd/tui/app.tsx#L138`） | `@opentui/keymap` + `<textarea>` `maxHeight=Math.max(6, dimensions().height/3)` + `inputCommands` 覆盖 Vim visual/select 与 Emacs word/line；`usePromptHistory` 跨会话 + 光标行首/行尾才翻历史；`<Autocomplete>` 联动；leader key + which-key 弹窗 + mode stack；bracketed paste + 大文本折叠 `[Pasted ~N lines]` + 文件路径/图片/PDF 粘贴；Stash 草稿暂存跨路由（opencode: `packages/tui/src/keymap.tsx#L214-L244`、`packages/tui/src/component/prompt/index.tsx#L1366-L1382`、`packages/tui/src/component/prompt/index.tsx#L872-L875`、`packages/tui/src/component/prompt/index.tsx#L1393-L1417`、`packages/tui/src/component/prompt/index.tsx#L733-L791`） | 自研 `TextBuffer` 603 行（不依赖 Ink TextInput）：多行编辑 + Emacs 快捷键 + bracketed paste + rapid input 检测（200ms/200 字符）+ 大粘贴折叠 `[Paste #N, M lines]`（800 字符阈值）+ 图片粘贴（10MB/张、20 张、50MB 总量）；`useInput` 8 级优先级分发；`InputHistory` 持久化 `~/.continue/input_history.json` 限 1000 条；SlashCommandUI/FileSearchUI 补全；Shell mode `!` 前缀（continue: `extensions/cli/src/ui/TextBuffer.ts#L9-L603`、`extensions/cli/src/ui/UserInput.tsx#L711-L782`、`extensions/cli/src/ui/hooks/useUserInput.ts#L23-L104`、`extensions/cli/src/util/inputHistory.ts#L14-L116`） | termio 流式 ANSI parser（394 行）+ `parse-keypress` 状态机支持 kitty/modifyOtherKeys/SGR mouse；18-context keybindings（Zod schema）+ `parseChord` 支持 `ctrl+x ctrl+k` + `null` unbinding + JSON 可配置；`useTextInput` 多行 + `useVimInput` Vim 模式（INSERT/NORMAL）operators/motions/text-objects/dot-repeat；Vim Esc 故意不迁移到 keybindings（langcli: `src/ink/termio/parser.ts`、`src/ink/parse-keypress.ts`、`src/keybindings/schema.ts`、`src/keybindings/parser.ts#L203`、`src/keybindings/defaultBindings.ts#L340`、`src/keybindings/resolver.ts#L244`、`src/hooks/useVimInput.ts#L189-L195`） |
| 6 | **布局能力** | 声明式 Flex（`<box>`/`<scrollbox>` flexGrow/flexShrink/flexDirection/gap/padding/border/position/zIndex）+ 宽屏侧栏常驻/窄屏浮层 + 模态栈 `DialogProvider` + 命令面板 + 路由 Switch/Match；**kilocode 改造重点**：Footer 多态切换 9 视图（prompt/permission/question/interactive_terminal/command/model/variant/subagent-menu/subagent）+ `applyHeight()` 高度自适应（kilocode: `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1287-L1290`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L312-L318`、`packages/opencode/src/cli/cmd/run/footer.ts#L165`、`packages/opencode/src/cli/cmd/run/footer.ts#L564-L592`、`packages/opencode/src/cli/cmd/run/footer.view.tsx#L414-L515`） | 声明式 Flex + 宽屏侧栏横排/窄屏浮层 + Tab（侧边栏多 tab context/files/lsp/mcp/todo）+ 模态栈 `DialogProvider` `stack`+`replace`+`clear` + `<Dialog>` `position="absolute" zIndex={3000}` 半透明遮罩 + 命令面板 `CommandPaletteDialog` + 路由 Switch/Match（home/session/plugin）；少量命令式 `renderer.setTerminalTitle`/`toggleDebugOverlay`/`suspend`/`resume`（opencode: `packages/tui/src/routes/session/index.tsx#L263`、`packages/tui/src/routes/session/index.tsx#L1329-L1342`、`packages/tui/src/ui/dialog.tsx#L70-L165`、`packages/tui/src/app.tsx#L1112-L1127`） | 纵向 flex `<Box flexDirection="column" height="100%">` + 历史 `flexGrow={1}` + 底部 `flexShrink={0}`；`BottomStatusBar` 横向 `justifyContent="space-between"`；**10 screen 互斥全屏覆盖**（chat/config/model/mcp/session/diff/update/edit/jobs/export）非分屏非 Tab；DiffViewer 全屏 overlay；模态（权限/Quiz）替换 UserInput 而非叠加，无真正模态栈（continue: `extensions/cli/src/ui/TUIChat.tsx#L390-L501`、`extensions/cli/src/ui/components/BottomStatusBar.tsx#L50-L95`、`extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23`、`extensions/cli/src/ui/components/ScreenContent.tsx#L65-L201`、`extensions/cli/src/ui/DiffViewer.tsx#L32-L38`） | 自研 yoga TS flexbox + 全屏 alt-screen（DEC ALT_SCREEN）+ ScrollBox 虚拟滚动（`pendingScrollDelta`/`scrollClampMin/Max`/`stickyScroll`）+ 模态对话框 `dialogLaunchers.tsx` `showSetupDialog`+`renderAndRun` 一次性挂载 + `overlayContext` `useIsOverlayActive`/`useRegisterOverlay` 浮层栈；`AlternateScreen` 组件切换主/备屏（langcli: `src/native-ts/yoga-layout/index.ts`、`src/ink/termio/dec.ts`、`src/dialogLaunchers.tsx`、`src/ink/ink.tsx#L715-L734`） |
| 7 | **LLM 流式集成** | SSE `sdk.global.event({signal, sseMaxRetryAttempts:0})` + 16ms 批处理 flush + `batch()` 合并 + footer `append()` `queueMicrotask` 合并 + `flush()` 串行 drain 两级节流；`AbortController`（abort 顶层 + sse 专用）+ `onCleanup` abort + `sse?.abort()` 重连前取消；指数退避 `retryDelay=1000`/`maxRetryDelay=30000`；`StreamCommit` phase/kind/source/partID/tool 累加 text（kilocode: `packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L74-L109`、`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L46-L72`、`packages/opencode/src/cli/cmd/run/footer.ts#L462-L491`、`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L21-L130`、`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L79-L108`） | SSE `sdk.global.event({signal, sseMaxRetryAttempts:0})` + 16ms 批处理 `setTimeout(flush, 16)` + `batch(() => emitter.emit("event", event))` 合并渲染；delta 直接 `part[field] = (existing ?? "") + delta`；`sdk.client.session.abort({sessionID})` 取消；指数退避 + `session.status` 事件 `type:"retry"` + 倒计时 UI `[retrying in Ns attempt #X]`；`MessageAbortedError` 显示 "interrupted"；`gracefulFetch` 404 回退 legacy（opencode: `packages/tui/src/context/sdk.tsx#L91-L105`、`packages/tui/src/context/sdk.tsx#L68-L80`、`packages/tui/src/context/sync.tsx#L392-L409`、`packages/tui/src/component/prompt/index.tsx#L412-L415`、`packages/tui/src/routes/session/index.tsx#L350-L368`） | `streamChatResponse` 主循环 `while(true)` + `processStreamingResponse` `for await (const chunk of streamWithBackoff)` + `withExponentialBackoff` 指数退避 + `abortController.signal.aborted` break；`StreamCallbacks` 接口 onContent/onToolStart/onToolResult；`messageQueue` 背压（流式中输入排队，UI 灰色斜体显示）；`isContextLengthError` 识别上下文超限；错误追加为 system 消息（continue: `extensions/cli/src/stream/streamChatResponse.ts#L423-L591`、`extensions/cli/src/stream/streamChatResponse.ts#L197-L419`、`extensions/cli/src/stream/streamChatResponse.types.ts#L7-L20`、`extensions/cli/src/stream/messageQueue.ts`、`extensions/cli/src/ui/hooks/useChat.ts#L304-L305`） | `QueryEngine` 编排 + `AbortSignal` 透传 LLM 请求与工具执行 + `useDeferredValue` 把高频 chunk 降级低优先级渲染；`SpinnerWithVerb` 流式动画；16ms 节流 + `queueMicrotask` 合并同帧多次更新；store 更新触发 `scheduleRender`（langcli: `src/QueryEngine.ts`、`src/components/Spinner.tsx`、`src/ink/constants.ts#L2`、`src/ink/ink.tsx#L156`） |
| 8 | **工具调用展示** | `ToolPart` `<Switch>`/`<Match>` 按 `props.part.tool` 分发；`InlineTool`（单行 icon+命令+状态，Glob/Grep/Read/WebFetch/Skill/BackgroundProcess/InteractiveTerminal/SemanticSearch）+ `BlockTool`（多行左边框可悬停可点击，Shell/Write/Edit/ApplyPatch/TodoWrite/Question/GenericTool）；`collapseToolOutput` 硬截断 + "Click to expand/collapse"；Shell `maxLines=10` Generic `maxLines=3`；`showDetails`/`showGenericToolOutput` 开关；`denied` 删除线；Task 子代理跳转；kilocode 新增 4 工具展示（kilocode: `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1889-L1998`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2046-L2124`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2220-L2269`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2012-L2044`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2440-L2538`） | `toolDisplay(tool)` 分流 14 种专属组件（bash/glob/read/grep/webfetch/websearch/write/edit/task/execute/apply_patch/todowrite/question/skill/generic）+ `InlineTool`（单行带图标 `$`/`→`/`←`/`✱`/`%`/`◈`/`✓`/`│`/`⚙`）+ `BlockTool`（多行 `border=["left"]` + 标题 `# title`）；`<Spinner>` 运行中；`collapseToolOutput` 3 行 Generic/10 行 Shell；`showDetails`/`showGenericToolOutput` 过滤；`denied` 删除线；权限联动高亮 `theme.warning`；Task 子代理跳转（opencode: `packages/tui/src/routes/session/index.tsx#L2630-L2649`、`packages/tui/src/routes/session/index.tsx#L1733-L1779`、`packages/tui/src/routes/session/index.tsx#L1829-L1905`、`packages/tui/src/routes/session/index.tsx#L1987-L2037`、`packages/tui/src/routes/session/index.tsx#L1796-L1826`） | `toolCallStates` 状态图标（○ 白 calling/○ 黄 generated/● 绿 done/● 红 errored-canceled）+ `<ToolCallTitle>`；`ToolResultSummary` 按工具差异化：Bash ≤4 行/Subagent ≤20 行/Write-Edit-MultiEdit 含 diff 用 `<ColoredDiff>`/Read 单行摘要；`ToolPermissionSelector` 三选项（Continue Tab/Continue+don't ask Shift+Tab/No Esc）；`ToolPreview` 预览；危险命令警告 `hasDynamicEvaluation`；无显式折叠/过滤 UI，靠摘要化压缩（continue: `extensions/cli/src/ui/components/MemoizedMessage.tsx#L84-L160`、`extensions/cli/src/ui/ToolResultSummary.tsx#L18-L241`、`extensions/cli/src/ui/components/ToolPermissionSelector.tsx#L57-L171`、`extensions/cli/src/ui/components/ToolPreview.tsx`） | 约定 `src/tools/<ToolName>/UI.tsx` 每工具一个展示组件，导出 `renderToolUseMessage`；`BashTool/UI.tsx` 示例渲染命令+输出+`BackgroundHint`（`ctrl+b` 后台化提示）；进度文本通过 store 更新 + Spinner 反映；transcript 工具结果默认折叠点击展开；错误红色 + stderr 内容（langcli: `src/tools/<ToolName>/UI.tsx`、`src/tools/BashTool/UI.tsx`） |
| 9 | **中断与取消** | 两段式 Ctrl+C 中断（首次 "esc again to interrupt" + 5 秒定时器，二次 `onInterrupt`）+ 两段式 Ctrl+C 退出 + `handleInputClear` 输入清空优先 + 子代理会话双击 Ctrl+C 退出（kilocode 改造）+ ESC 清待处理序列 + `AbortController`（sse + 顶层）+ `sdk.client.session.abort({sessionID})` + `MessageAbortedError` 静默 + "· interrupted"（kilocode: `packages/opencode/src/cli/cmd/run/footer.ts#L821-L839`、`packages/opencode/src/cli/cmd/run/footer.ts#L841-L861`、`packages/opencode/src/cli/cmd/run/footer.ts#L552-L560`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L463-L480`、`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L75-L130`、`packages/opencode/src/cli/cmd/tui/app.tsx#L1022`） | ESC 双击中断（首次 `store.interrupt += 1` 5 秒重置，二次 `sdk.client.session.abort`）+ 状态栏实时提示 "esc interrupt"/"esc again to interrupt" + `enabled: status().type !== "idle"` 守卫；Ctrl+C dialog 内关闭栈顶/app 内 `app.exit` 受输入框空守卫 + `exitOnCtrlC: false`；`session.abort` 统一取消入口；`MessageAbortedError` 显示 "interrupted" 不弹错误 toast；`terminal.suspend` `renderer.suspend()`+`SIGTSTP`+`SIGCONT` resume（仅 Unix）；`SIGHUP` `destroyRenderer`（opencode: `packages/tui/src/component/prompt/index.tsx#L390-L419`、`packages/tui/src/component/prompt/index.tsx#L1582-L1587`、`packages/tui/src/app.tsx#L975-L983`、`packages/tui/src/routes/session/index.tsx#L612`、`packages/tui/src/app.tsx#L1021`、`packages/tui/src/app.tsx#L867-L878`） | 两级 Ctrl+C 退出（首次 `process.removeAllListeners("SIGINT")` + 重注册 + `exitMessageCallback` 显示 "ctrl+c to exit" 1 秒超时，二次 `tuiUnmount()`+`gracefulExit(0)`）+ `exitOnCtrlC: false`；`handleControlKeys` Ctrl+C 先 `clearInput()` 再 `process.kill(SIGINT)`；ESC 7 级优先级（bash mode `!`/compaction/流式/slash UI/file search/双击 edit selector/单击记录）；Ctrl+D 立即退出；Ctrl+B Bash 转后台；`handleInterrupt` 区分 remote/compaction/streaming；`wasInterrupted` 触发 `InterruptedBanner` "Press enter to continue"（continue: `extensions/cli/src/index.ts#L59-L91`、`extensions/cli/src/ui/index.ts#L99`、`extensions/cli/src/ui/hooks/useUserInput.ts#L37-L45`、`extensions/cli/src/ui/UserInput.tsx#L623-L681`、`extensions/cli/src/ui/hooks/useChat.ts#L686-L737`、`extensions/cli/src/ui/UserInput.tsx#L33-L42`） | `ctrl+c`/`ctrl+d` 基于时间双击（`app:interrupt`/`app:exit`）+ `escape: 'chat:cancel'` 取消当前请求 + `ctrl+x ctrl+k` chord 杀所有后台 agent（`chat:killAgents`）3 秒确认窗口 `KILL_AGENTS_CONFIRM_WINDOW_MS=3000`；`CancelRequestHandler` 优先级：1.有运行中任务 abort + 清空工具确认队列 / 2.任务空闲但有排队 pop 队列；`isEscapeActive`/`isCtrlCActive` 多重 context guard；`AbortSignal` 由 QueryEngine 创建透传 LLM 请求与工具执行（langcli: `src/keybindings/defaultBindings.ts#L36-L68`、`src/hooks/useCancelRequest.ts#L97-L110`、`src/hooks/useCancelRequest.ts#L150-L162`、`src/hooks/useCancelRequest.ts#L225-L266`、`src/hooks/useCancelRequest.ts#L48`） |
| 10 | **Diff/代码展示** | 内嵌 `<diff>` `view="split"\|"unified"` + `splitDiffHunks` hunks 间 "..." 分隔 + `diffWrapMode` word/none 切换 + 宽度自适应 `width>120 split`；**独立 diff-viewer 全屏浮层**（`position="absolute" zIndex={2500}`）三栏布局（头部/主体文件树+patch/底部快捷键）+ 双数据源（git 工作树/last-turn 上一轮）+ `DiffViewerFileTree` 文件树导航 + `patchNodeByFileIndex` 跳转 + `reviewedFileNames` 审查标记灰显 + split/unified 切换 `MIN_SPLIT_WIDTH=100` + 单 patch/全 patch + 19 个 `diff.*` 命令 + Vi 风格 j/k/pagedown/pageup + 帮助对话框 `dialog.setSize("large")`（kilocode: `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2647`、`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2632-L2697`、`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L930-L957`、`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L663`、`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L664-L836`、`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L91-L113`、`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L358-L371`） | 内联 `<diff>` 属性完备（diff/view/filetype/syntaxStyle/showLineNumbers/wrapMode/addedBg/removedBg/lineNumberFg 等）+ 视图自适应 `tuiConfig.diff_style` "stacked" 强制 unified + `width>120 split`；`<line_number minWidth={3} paddingRight={1}>` 包裹 `<code>`；`addDefaultParsers` 注册 tree-sitter + `LANGUAGE_EXTENSIONS` 映射；`usePathFormatter().format(filePath)`；**独立 `/diff` 路由**双栏（`DiffViewerFileTree width={32}` + scrollbox patch）+ 三种来源（git/branch/last-turn）+ `jumpRelativeHunk` 二分查找 `@@` 行 + `jumpRelativePatchFile` + `toggleSelectedFileReviewed` + `splitAvailable = patchPaneWidth() >= 100` + 单 patch 模式 + `DiffViewerHelpDialog`；`<Diagnostics>` LSP 错误；Revert 可视化（opencode: `packages/tui/src/routes/session/index.tsx#L2409-L2427`、`packages/tui/src/routes/session/index.tsx#L2393-L2398`、`packages/tui/src/routes/session/index.tsx#L2109-L2117`、`packages/tui/src/feature-plugins/system/diff-viewer.tsx#L46`、`packages/tui/src/feature-plugins/system/diff-viewer.tsx#L785-L878`、`packages/tui/src/feature-plugins/system/diff-viewer.tsx#L282-L315`、`packages/tui/src/feature-plugins/system/diff-viewer.tsx#L418-L431`、`packages/tui/src/routes/session/index.tsx#L2598-L2609`） | `ColoredDiff` 词级 diff（`diffWordsWithSpace`）+ 颜色常量（ADDITION_BG/DELETION_BG/ADDITION_HIGHLIGHT/DELETION_HIGHLIGHT）+ `parseDiffWithLineNumbers` 跟踪 oldLine/newLine + `useWordLevelDiff` + `WordLevelDiffGroup` 词级 group + 硬截断 16 行 + `... (N more lines)`；`DiffViewer` 全屏 overlay `<Box height="100%" borderStyle="single" borderColor="blue">` ESC 关闭；`MarkdownRenderer` 正则匹配代码块/`<think>`/标题/粗体/斜体/删除线/行内代码；`SyntaxHighlighter` `createLowlight(common)` + hast 递归 + `tokenColorMap` + `detectLanguage` 20 正则；`formatPath` 绝对转相对（continue: `extensions/cli/src/ui/ColoredDiff.tsx#L6-L12`、`extensions/cli/src/ui/ColoredDiff.tsx#L80-L121`、`extensions/cli/src/ui/ColoredDiff.tsx#L189-L190`、`extensions/cli/src/ui/DiffViewer.tsx#L32-L62`、`extensions/cli/src/ui/MarkdownRenderer.tsx#L23-L87`、`extensions/cli/src/ui/SyntaxHighlighter.ts#L89-L164`） | `StructuredDiff` 用 diff 库计算行级差异 + `ColorDiff` 调用 NAPI/Rust 加速 + `WeakMap` 缓存避免重复计算；`Markdown.tsx` `marked` 解析 + `cli-highlight` 语法高亮 + `tokenCache` LRU 容量 500 + `Suspense` 异步加载；代码块行号+文件路径+语法高亮 token 着色；交互审批通过 `PermissionRequest` 组件（`ToolUseConfirm` 队列）（langcli: `src/components/StructuredDiff.tsx`、`src/components/Markdown.tsx`） |
| 11 | **TUI 测试方式** | `bun:test` + `testRender`/`useRenderer` from `@opentui/solid` + `createDefaultOpenTuiKeymap`；**kilocode 新增自定义隔离测试运行器** `script/test-runner.ts` 每测试文件独立进程 + `--concurrency`/`--timeout`/`--file-timeout`/`--retries`/`--ci` JUnit XML + TestProfile 平台分组；4 类测试模式（testRender+Harness+mock client / Harness+真实 keymap / Footer 多态视图 / Slot 注册替换）；TUI 主目录 25 测试文件 + Footer 多态 19 测试文件；Fixture `createTuiPluginApi`/`createTuiResolvedConfig`/`mockTuiRuntime`（kilocode: `packages/opencode/test/cli/tui/keymap.test.tsx#L4`、`packages/opencode/test/cli/tui/diff-viewer.test.tsx#L6`、`packages/opencode/package.json#L10-L11`、`packages/opencode/script/test-runner.ts`、`packages/opencode/script/kilocode/test-profile.ts#L8-L14`、`packages/opencode/test/fixture/tui-plugin.ts#L126-L356`） | `bun:test` + `testRender()` from `@opentui/solid` + `createFetch`/`createEventSource` mock SDK + `TestTuiContexts` 包装必要 Provider；断言 `app.waitForFrame((frame) => frame.includes(...))` + `findScrollBox(viewer.app.renderer.root)` Renderable 树遍历 + 命令直接调用 `viewer.commands.get("diff.next_hunk")!.run?.()`；约 45 个测试文件覆盖 util/prompt/plugin/context/component/cli；无 e2e 真终端测试，全部内存 renderer（opencode: `packages/tui/test/cli/cmd/tui/sync-fixture.tsx#L11-L65`、`packages/tui/test/cli/tui/diff-viewer.test.tsx#L5-L66`、`packages/tui/package.json#L9`） | Vitest 3.2.4 `environment: "node"` + `ink-testing-library` `render`+`lastFrame`+`stdin.write` + `createUITestContext` mock `useService`/`useServices`/`useChat`/`serviceContainer` + `renderWithServices` 注入自定义服务容器；E2E `vitest.e2e.config.ts` spawn 真实 CLI 子进程 + `mock-llm-server.ts` 本地 HTTP 模拟 LLM API；无快照测试，全 `lastFrame()` 断言；18+ 测试文件覆盖基础渲染/消息/输入/slash/工具权限/工具展示/流式中断/压缩取消/Ctrl+C/plan mode/文件搜索/edit message（continue: `extensions/cli/package.json#L133`、`extensions/cli/vitest.config.ts#L7`、`extensions/cli/src/ui/__tests__/TUIChat.basic.test.tsx`、`extensions/cli/src/test-helpers/ui-test-context.ts#L29-L123`、`extensions/cli/src/test-helpers/renderWithServices.tsx#L27-L50`、`extensions/cli/src/e2e/spec.md`、`extensions/cli/src/test-helpers/mock-llm-server.ts`） | `bun:test` 1623 tests / 84 files / 0 fail / 851ms（`docs/testing-spec.md`）；**`src/ink/` 自研内核 18130 行零测试文件**（反模式）；预留测试钩子 `onImmediateRender` 绕过节流 + `process.env.NODE_ENV === 'test'` 分支 + 可选回调 props `onStdinResume`/`onCursorDeclaration`，但未补测试（langcli: `docs/testing-spec.md`、`src/ink/` 目录无 `*.test.{ts,tsx}`、`src/ink/ink.tsx#L290-L293`、`src/ink/reconciler.ts`） |
| 12 | **可借鉴与反模式** | 借鉴：1) Footer 多态切换架构（`RunFooter` 单一控制面 + `FooterView` 类型联合 + `applyHeight` 高度自适应，9 视图无缝切换）；2) Diff Viewer 全屏插件化（`TuiPlugin` 注册路由 + 三栏布局 + 文件审查工作流 + 双数据源）；3) 两级流式节流（SDK 16ms 批处理 + Footer 微任务合并）。反模式：`applyHeight` 11 层嵌套三元表达式（kilocode: `packages/opencode/src/cli/cmd/run/footer.ts#L165`、`packages/opencode/src/cli/cmd/run/footer.ts#L564-L592`、`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L930-L957`、`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L46-L72`、`packages/opencode/src/cli/cmd/run/footer.ts#L462-L491`） | 借鉴：1) SSE 事件 16ms 批量 flush + `batch()` 合并渲染（高频 delta 不逐条触发重绘）；2) 双击 ESC 中断 + 状态栏实时提示；3) 工具调用分流到专属组件 + InlineTool/BlockTool 双形态 + 可折叠。反模式：Provider 嵌套过深（14+ 层）导致启动复杂度高 + 子组件难以独立使用 + 测试需 `TestTuiContexts` 全套包装（opencode: `packages/tui/src/context/sdk.tsx#L48-L80`、`packages/tui/src/component/prompt/index.tsx#L390-L419`、`packages/tui/src/routes/session/index.tsx#L1733-L1779`、`packages/tui/src/app.tsx#L247-L349`） | 借鉴：1) ServiceContainer + useService 的 DI 模式（EventEmitter 解耦服务状态机与 React 订阅，可独立测试/热重载）；2) StaticChatContent 的 static/pending 拆分（`<Static>` 一次性 print 移出 reconciler，万行历史不卡）；3) TextBuffer 自研多行编辑器（603 行覆盖多行/Emacs/bracketed paste/rapid input/图片粘贴）。反模式：全屏覆盖式屏幕切换（10 screen 互斥，无分屏/侧栏/Tab，DiffViewer 全屏 overlay 离开聊天上下文）（continue: `extensions/cli/src/services/ServiceContainer.ts#L11-L329`、`extensions/cli/src/hooks/useService.ts#L10-L85`、`extensions/cli/src/ui/components/StaticChatContent.tsx#L91-L170`、`extensions/cli/src/ui/TextBuffer.ts#L9-L603`、`extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23`、`extensions/cli/src/ui/components/ScreenContent.tsx#L65-L201`） | 借鉴：1) 自研 ink 用 react-reconciler 把 React 树映射到终端（ConcurrentRoot + Fiber + 细粒度响应式）；2) termio 完整 ANSI 解析器（kitty/modifyOtherKeys/SGR mouse 全支持，BSU/ESU 原子刷新）；3) keybindings 系统（18-context + chord + JSON 可配置 + null-unbinding）。反模式：`src/ink/` 自研内核 18130 行零测试文件（框架即应用意味着框架稳定性即应用稳定性，地基未验）（langcli: `src/ink/reconciler.ts#L512`、`src/ink/termio/parser.ts#L394`、`src/ink/ink.tsx#L226-L227`、`src/keybindings/`、`docs/testing-spec.md`） |

---

## 2. 跨项目共识（≥3 项目相同做法）

### 共识 1：SSE 流式 + 16ms 批处理节流

- **kilocode**：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L46-L72` —— 16ms 内到达事件合并为单次 `batch()` flush
- **opencode**：`packages/tui/src/context/sdk.tsx#L68-L80` —— `setTimeout(flush, 16)` 节流 + `batch(() => emitter.emit("event", event))` 合并渲染
- **langcli**：`src/ink/constants.ts#L2` `FRAME_INTERVAL_MS = 16` + `src/ink/ink.tsx#L292-L293` `throttle(deferredRender, FRAME_INTERVAL_MS)`
- **continue**（间接）：`extensions/cli/src/ui/components/StaticChatContent.tsx#L91-L138` `<Static>` + `PENDING_ITEMS_COUNT=1` 把重渲染范围限制在最后 1 条，等价于"每帧只渲染 1 条"的节流

**为何是共识**：LLM token 流频率（每秒数十到数百次 delta）远高于终端渲染帧率（60fps = 16.67ms/帧）。逐 token 触发重绘会冲垮响应式系统与终端 IO。16ms 节流把渲染压力降到帧率级别，是处理流式 LLM 输出与 TUI 低频渲染速率失配的通用解。

### 共识 2：AbortController/AbortSignal 作为取消统一入口

- **kilocode**：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L21`（`abort` 顶层）+ `sdk.tsx#L75`（`sse` 专用）+ `sdk.tsx#L126-L130` `onCleanup` abort
- **opencode**：`packages/tui/src/component/prompt/index.tsx#L412-L415` `sdk.client.session.abort({sessionID})` 统一取消入口
- **continue**：`extensions/cli/src/ui/hooks/useChat.ts#L304-L305` `new AbortController()` + `setAbortController`，传给 `streamChatResponse` 与 `withExponentialBackoff`
- **langcli**：`src/hooks/useCancelRequest.ts#L48` `abortSignal` 由 `QueryEngine` 创建并透传 LLM 请求与工具执行

**为何是共识**：编码智能体需同时取消 LLM 请求、流式 SSE、正在执行的工具三类异步操作。AbortController/AbortSignal 是 Web 标准 API，可作为单一信号源贯穿所有异步链路，避免分散的 boolean 标志位（如 CodePilot 当前 `_graceful_shutdown` 仅设标志不真正 abort）。

### 共识 3：专属工具组件分流 + InlineTool/BlockTool 双形态

- **kilocode**：`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1889-L1998` `<Switch>`/`<Match>` 分发；`InlineTool` `#L2046-L2124` + `BlockTool` `#L2220-L2269`
- **opencode**：`packages/tui/src/routes/session/index.tsx#L2630-L2649` `toolDisplay()` 分流 14 种；`InlineTool` `#L1829-L1905` + `BlockTool` `#L1987-L2037`
- **continue**：`extensions/cli/src/ui/ToolResultSummary.tsx#L18-L241` 按 toolName 分支（Bash/Subagent/Write-Edit-MultiEdit/Checklist/Read 等）；`MemoizedMessage.tsx#L84-L160` 状态图标 + 标题
- **langcli**：`src/tools/<ToolName>/UI.tsx` 每工具一个展示组件，`renderToolUseMessage` 约定

**为何是共识**：编码智能体工具集异构（Read/Glob/Grep 只读轻量 vs Shell/Write/Edit 重量输出），统一 Panel 无法兼顾。按工具分流到专属组件 + 双形态（单行 inline vs 多行 block）让轻量工具不占空间、重量工具完整展示，是工具调用 UX 的通用范式。

### 共识 4：语法高亮（tree-sitter / lowlight / cli-highlight）

- **kilocode**：`packages/opencode/package.json#L170,L175` `tree-sitter-wasms`/`web-tree-sitter`
- **opencode**：`packages/tui/src/routes/session/index.tsx#L86` `addDefaultParsers(parsers.parsers)` 注册 tree-sitter；`<code filetype={filetype(filePath)} syntaxStyle={syntax()}>`
- **continue**：`extensions/cli/src/ui/SyntaxHighlighter.ts#L89` `createLowlight(common)` + hast 递归 + `tokenColorMap`
- **langcli**：`src/components/Markdown.tsx` `cli-highlight` 语法高亮 + `tokenCache` LRU 容量 500

**为何是共识**：代码块是编码智能体输出的核心内容，无语法高亮的代码可读性极差。tree-sitter（增量解析、跨语言）/ lowlight（highlight.js common 集）/ cli-highlight 都是成熟方案，Python 生态有 rich.Syntax + pygments 对应。

### 共识 5：两段式中断/退出确认（防误触）

- **kilocode**：`packages/opencode/src/cli/cmd/run/footer.ts#L821-L839` 首次 "esc again to interrupt" + 5 秒定时器，二次 `onInterrupt`；`footer.ts#L841-L861` 两段式 Ctrl+C 退出
- **opencode**：`packages/tui/src/component/prompt/index.tsx#L390-L419` ESC 首次 `store.interrupt += 1` 5 秒重置，二次 `sdk.client.session.abort`
- **continue**：`extensions/cli/src/index.ts#L59-L91` 两级 Ctrl+C 退出（首次 `exitMessageCallback` 1 秒超时，二次 `gracefulExit(0)`）
- **langcli**：`src/keybindings/defaultBindings.ts#L36` `ctrl+c`/`ctrl+d` 基于时间的双击特殊处理

**为何是共识**：单次 Ctrl+C 直接退出会丢失未保存的对话/工具执行状态。两段式确认（首次提示 + 时间窗口内二次确认）是防误触的通用交互模式，且 5 秒/1 秒窗口兼顾速度与安全。

### 共识 6：Yoga flexbox 布局引擎

- **kilocode**：通过 OpenTUI `@opentui/core` 间接使用 yoga（`packages/opencode/src/cli/cmd/tui/app.tsx#L160-L162`）
- **opencode**：`packages/tui/src/util/layout.ts#L8-L18` `setPreLayoutSiblingMargin` 在 `el.onLifecyclePass` 钩子调整 marginTop "before Yoga layout"
- **continue**：Ink 6 内置 Yoga（`extensions/cli/src/ui/index.ts#L105` `render(...)` 自动应用）
- **langcli**：`src/native-ts/yoga-layout/index.ts` 自研 yoga TS 端口（非 WASM 绑定），单遍 flexbox

**为何是共识**：终端尺寸可变（resize）+ 内容动态（流式输出），需要自动布局计算。Yoga 是 React Native 同款 flexbox 引擎，心智模型与 Web 一致，4 个项目或直接用、或间接用、或自研端口，均选 yoga 作为布局底座。

### 共识 7：渲染测试 + mock SDK（非 e2e 真终端）

- **kilocode**：`packages/opencode/test/cli/tui/diff-viewer.test.tsx#L6` `testRender` from `@opentui/solid` + `createTuiPluginApi` mock client
- **opencode**：`packages/tui/test/cli/cmd/tui/sync-fixture.tsx#L11-L65` `createFetch`/`createEventSource` mock SDK + `TestTuiContexts` 包装 Provider
- **continue**：`extensions/cli/src/test-helpers/ui-test-context.ts#L29-L123` `createUITestContext` mock `useService`/`useServices`/`useChat` + `ink-testing-library` `render`+`lastFrame`
- **langcli**：`docs/testing-spec.md` 1623 tests 但 `src/ink/` 零测试（反模式，未跟进此共识）

**为何是共识**：TUI 的 e2e 测试需 spawn 真实终端、解析 ANSI 输出，成本高且 flaky。在内存 renderer 上做组件级渲染测试 + mock SDK 是性价比最高的测试策略，3 个项目均采用。

### 共识 8：模态栈/对话框系统（非全屏覆盖）

- **kilocode**：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx` `DialogProvider` + `useDialog` 提供 dialog 栈，`dialog.replace`/`dialog.clear`/`dialog.stack`
- **opencode**：`packages/tui/src/ui/dialog.tsx#L70-L76` `stack: { element, onClose }[]` + `replace`/`clear`；`modeStack.push("modal")` 切换键位模式
- **langcli**：`src/dialogLaunchers.tsx` `showSetupDialog`+`renderAndRun` 一次性挂载 + `overlayContext` `useIsOverlayActive`/`useRegisterOverlay` 浮层栈

**为何是共识**：编码智能体需要在对话流之上叠加权限请求、确认对话框、帮助页等模态交互。模态栈（push/pop/replace）让多个模态可叠加且 ESC 逐层关闭，比全屏覆盖式切换（continue 的做法）更灵活。

---

## 3. 跨项目分歧（取舍不同）

### 分歧 1：状态管理范式

- **kilocode / opencode**：SolidJS 原生 `createSignal`/`createStore`/`createMemo`/`reconcile`/`batch` + 14-17 层 Context Provider 嵌套（opencode: `packages/tui/src/app.tsx#L247-L349`；kilocode: `packages/opencode/src/cli/cmd/tui/app.tsx#L241-L298`）
- **continue**：ServiceContainer (EventEmitter) DI 容器 + React Context + `useReducer` + 14 个 `useState`，服务状态机 idle/loading/ready/error 与 React 订阅解耦（continue: `extensions/cli/src/services/ServiceContainer.ts#L11-L329`、`extensions/cli/src/hooks/useService.ts#L10-L85`）
- **langcli**：自研 `createStore<T>` 34 行三段式 + `useSyncExternalStore` 桥接 React 19，零依赖（langcli: `src/state/store.ts#L10-L33`、`src/state/AppState.tsx`）

**取舍考量**：
- SolidJS 细粒度响应式（信号变更只更新对应 Renderable）适配 OpenTUI 的 Renderable 直改模型，但 Provider 嵌套过深是反模式。
- continue 的 ServiceContainer 把"服务状态机"与"React 订阅"解耦，服务可独立测试/热重载，但 14 个 useState 在单 hook 内管理复杂状态仍显笨重。
- langcli 自研 store 极简（34 行），但放弃了时间旅行调试、派生状态自动缓存等能力。

### 分歧 2：布局模型

- **kilocode / opencode**：OpenTUI 自定义 Renderable 树 + Yoga 布局，声明式 JSX `<box>`/`<scrollbox>` 支持 `flexGrow`/`flexShrink`/`position="absolute"`/`zIndex`（opencode: `packages/tui/src/routes/session/index.tsx#L263`；kilocode: `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1287-L1290`）
- **continue**：Ink 6 内置 Yoga + `<Box>` flex 模型，但**无分屏/Tab/浮层**，10 screen 互斥全屏覆盖（continue: `extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23`、`extensions/cli/src/ui/components/ScreenContent.tsx#L65-L201`）
- **langcli**：自研 yoga TS 端口（非 WASM）单遍 flexbox + 全屏 alt-screen + ScrollBox 虚拟滚动 + `overlayContext` 浮层栈（langcli: `src/native-ts/yoga-layout/index.ts`、`src/ink/termio/dec.ts`、`src/dialogLaunchers.tsx`）

**取舍考量**：
- OpenTUI 把声明式 JSX + Yoga + 终端原生 Renderable（`<diff>`/`<markdown>`/`<code>`/`<scrollbox>`）整合，分屏/浮层/模态栈开箱即用，但绑定 SolidJS。
- Ink 的 `<Box>` flex 适合线性堆叠，复杂并发面板（侧栏+主区+footer 多态）需自研，continue 选择了全屏覆盖式简化。
- langcli 自研 yoga 免除 native addon 跨平台编译问题，但 18130 行零测试是高风险。

### 分歧 3：Diff 审批交互

- **kilocode**：内嵌 `<diff>` + **独立 diff-viewer 全屏浮层插件**（`TuiPlugin` 注册路由 + 三栏布局 + 文件树 + 审查标记 + 19 个 `diff.*` 命令 + 双数据源 git/last-turn）（kilocode: `packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L930-L957`、`#L663`、`#L664-L836`）
- **opencode**：内联 `<diff>` + **独立 `/diff` 路由**双栏（文件树 + patch 滚动区）+ 三种来源（git/branch/last-turn）+ hunk 跳转 + reviewed 标记 + split/unified 切换（opencode: `packages/tui/src/feature-plugins/system/diff-viewer.tsx#L46`、`#L785-L878`、`#L282-L315`）
- **continue**：`ColoredDiff` 词级 diff（内嵌）+ `DiffViewer` 全屏 overlay（ESC 关闭），无文件树/无 hunk 跳转/无审查标记，审批是工具调用级别整体批准/拒绝（continue: `extensions/cli/src/ui/ColoredDiff.tsx#L80-L121`、`extensions/cli/src/ui/DiffViewer.tsx#L32-L62`、`extensions/cli/src/ui/components/ToolPermissionSelector.tsx#L57-L171`）
- **langcli**：`StructuredDiff` 行级 + `ColorDiff` NAPI/Rust 加速 + `WeakMap` 缓存，审批通过 `PermissionRequest` 组件（`ToolUseConfirm` 队列），无独立 diff viewer 路由（langcli: `src/components/StructuredDiff.tsx`）

**取舍考量**：
- kilocode/opencode 把 diff 审查升级为全屏独立插件，支持文件树导航 + 审查标记 + 多来源切换，适合复杂代码审查工作流。
- continue/langcli 把 diff 限制为工具调用结果的内嵌展示 + 简单全屏 overlay，审批粒度停留在工具调用级别，简化但损失了多文件审查能力。

### 分歧 4：渲染管线（长会话性能策略）

- **kilocode / opencode**：OpenTUI 60fps 增量重绘脏 Renderable + 16ms SSE 批处理 + SolidJS 细粒度响应式；opencode 长会话软虚拟化（`message[sessionID]` 限 100 条，超出 `draft.shift()` 丢 part）（opencode: `packages/tui/src/context/sync.tsx#L335-L352`）
- **continue**：Ink `<Static>` 一次性 print 移出 reconciler + `PENDING_ITEMS_COUNT=1` 只渲染最后 1 条 + `MemoizedMessage` `React.memo` 自定义比较；100ms resize debounce + 300ms `refreshStatic` 全屏 remount（continue: `extensions/cli/src/ui/components/StaticChatContent.tsx#L91-L138`、`#L47-L52`）
- **langcli**：react-reconciler ConcurrentRoot + 双缓冲 `frontFrame`/`backFrame` + `LogUpdate` diff + BSU/ESU 原子刷新 + 16ms 节流（langcli: `src/ink/ink.tsx#L174-L175`、`src/ink/log-update.ts`、`src/ink/ink.tsx#L226-L227`）

**取舍考量**：
- OpenTUI 路线靠细粒度响应式 + 软虚拟化（丢 part）控制长会话成本，但 100 条后丢 part 数据。
- continue 路线靠 `<Static>` 把历史移出 React 树，终端自身滚动缓冲区负责回看，万行历史不卡但失去程序化访问历史能力。
- langcli 路线靠双缓冲 diff + BSU/ESU 原子刷新避免闪烁，性能最优但自研内核零测试。

### 分歧 5：输入处理深度

- **kilocode / opencode**：`@opentui/keymap` 提供 37 个 `input.*` 命令 + leader key + which-key + mode stack + bracketed paste + 大文本折叠 + Stash 草稿暂存（opencode: `packages/tui/src/keymap.tsx#L214-L244`、`packages/tui/src/component/prompt/index.tsx#L1393-L1417`、`#L733-L791`）
- **continue**：自研 `TextBuffer` 603 行（多行/Emacs/bracketed paste/rapid input 200ms+200 字符/图片粘贴 10MB+20 张+50MB）+ Ink `useInput` 8 级优先级分发 + `InputHistory` 1000 条（continue: `extensions/cli/src/ui/TextBuffer.ts#L9-L603`、`extensions/cli/src/util/inputHistory.ts#L14-L116`）
- **langcli**：termio 流式 ANSI parser + `parse-keypress` 状态机（kitty/modifyOtherKeys/SGR mouse）+ 18-context keybindings（Zod schema + chord `ctrl+x ctrl+k` + null-unbinding + JSON 可配置）+ `useVimInput` Vim 模式 operators/motions/text-objects/dot-repeat（langcli: `src/ink/termio/parser.ts`、`src/keybindings/schema.ts`、`src/hooks/useVimInput.ts#L189-L195`）

**取舍考量**：
- OpenTUI keymap 功能完备但绑定 OpenTUI 框架。
- continue TextBuffer 自研覆盖 macOS/Linux/Windows + Terminal.app/Ghostty 差异，是生产级 TUI 输入处理范本。
- langcli keybindings 系统把"键位"从散落 `useInput` if-else 提升为可声明、可配置、可测试的一等公民，设计最先进。

### 分歧 6：测试运行器

- **kilocode**：`bun:test` + **自定义隔离测试运行器** `script/test-runner.ts` 每测试文件独立进程 + `--concurrency`/`--timeout`/`--file-timeout`/`--retries`/`--ci` JUnit XML + TestProfile 平台分组（kilocode: `packages/opencode/script/test-runner.ts`、`packages/opencode/script/kilocode/test-profile.ts#L8-L14`）
- **opencode**：`bun:test` 直接跑 + `testRender` + `createFetch`/`createEventSource` mock（opencode: `packages/tui/package.json#L9`）
- **continue**：Vitest 3.2.4 `environment: "node"` + `ink-testing-library` + 独立 `vitest.e2e.config.ts` spawn 真实 CLI + `mock-llm-server.ts`（continue: `extensions/cli/package.json#L133`、`extensions/cli/vitest.e2e.config.ts`）
- **langcli**：`bun:test` 1623 tests / 84 files，但 `src/ink/` 自研内核零测试（langcli: `docs/testing-spec.md`）

**取舍考量**：
- kilocode 隔离测试运行器避免跨测试污染（PID/临时目录/内存数据库/环境变量），最重投入。
- opencode/continue 用框架原生测试运行器，简单够用。
- langcli 自研内核零测试是高风险反模式。

### 分歧 7：屏幕切换范式

- **kilocode / opencode**：分屏（宽屏侧栏横排/窄屏浮层）+ 路由 Switch/Match（home/session/plugin）+ 模态栈 + 命令面板（opencode: `packages/tui/src/routes/session/index.tsx#L263`、`packages/tui/src/app.tsx#L1112-L1127`）
- **continue**：10 screen 互斥全屏覆盖（chat/config/model/mcp/session/diff/update/edit/jobs/export），无分屏/Tab/浮层，DiffViewer 全屏 overlay 离开聊天上下文（continue: `extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23`）
- **langcli**：全屏 alt-screen + ScrollBox 虚拟滚动 + `overlayContext` 浮层栈 + 模态对话框 `dialogLaunchers.tsx`（langcli: `src/ink/termio/dec.ts`、`src/dialogLaunchers.tsx`）

**取舍考量**：
- opencode/kilocode 分屏 + 路由 + 模态栈组合最灵活，可同时观察对话与侧边信息。
- continue 全屏覆盖式切换限制了复杂交互（diff 审批时无法看到对话上下文）。
- langcli alt-screen + overlay 栈介于两者之间，浮层可叠加但主区仍是单焦点。

---

## 4. 反模式重复出现（≥2 项目踩同一坑）

### 反模式 1：Provider 嵌套过深

- **opencode**：`packages/tui/src/app.tsx#L247-L349` 14+ 层 Provider 嵌套（ExitProvider → EpilogueProvider → ErrorBoundary → ... → LocationProvider → App），任一 Provider 缺失深层组件 `useContext` 抛错，测试需 `TestTuiContexts` 全套包装 7 个 Provider 才能测 sync
- **kilocode**：`packages/opencode/src/cli/cmd/tui/app.tsx#L241-L298` 17+ 层 Provider 嵌套（与 opencode 同源 + NudgeProvider/FrecencyProvider/PromptHistoryProvider/PromptRefProvider/EditorContextProvider 等扩展），比 opencode 更深

**后果**：
- 启动复杂度高：每个 Provider 都有 `onMount` 副作用（SDK 启动 SSE、Sync bootstrap），叠加增加启动延迟
- 子组件难以独立使用：深层组件 `useContext` 抛错，无法单独挂载
- 测试成本高：必须 `TestTuiContexts` 全套包装，单个组件无法独立测试
- Provider 顺序敏感：依赖关系隐式化，调整顺序可能 break

### 反模式 2：自研核心模块零测试

- **langcli**：`src/ink/` 自研内核 18130 行 / 100 文件**零测试文件**（`docs/testing-spec.md` 显示项目有 1623 tests / 84 files，但 Glob 检索 `src/ink/` 无任何 `*.test.{ts,tsx}`）；预留测试钩子 `onImmediateRender`/`process.env.NODE_ENV === 'test'` 分支/可选回调 props 但未补测试（langcli: `src/ink/ink.tsx#L290-L293`、`src/ink/reconciler.ts`）
- **kilocode**（部分）：`packages/opencode/src/cli/cmd/run/footer.ts#L564-L592` `applyHeight()` 11 层嵌套三元表达式，新增 `interactive_terminal` 分支只能硬插中间破坏缩进，无类型保护，但 kilocode 整体有测试覆盖（非完全零测试，仅此函数复杂度失控）

**后果**：
- 框架即应用意味着框架稳定性即应用稳定性，内核缺测试等于地基未验
- 任何回归都影响全局，且难以定位（双缓冲 diff、yoga 布局、termio 解析任一回归都影响整树）
- 重构成本高：无测试保障下重构 18130 行内核风险极高

### 反模式 3：全屏覆盖式屏幕切换无分屏

- **continue**：`extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23` 10 screen 互斥全屏覆盖，`extensions/cli/src/ui/components/ScreenContent.tsx#L65-L201` if-else 链按 `isScreenActive(name)` 返回对应组件，DiffViewer 全屏 overlay（`extensions/cli/src/ui/DiffViewer.tsx#L32-L38` `height="100%"`）查看 diff 时完全离开聊天上下文
- **langcli**（部分）：全屏 alt-screen + 模态对话框，主区仍是单焦点，虽 `overlayContext` 浮层栈可叠加但非真正分屏（langcli: `src/ink/termio/dec.ts`）

**后果**：
- 用户打开 config/model 选择器时整个聊天屏（包括输入框）被替换，无法同时看到对话与配置
- 没有"侧边栏常驻 token/上下文/历史"——`BottomStatusBar` 只能显示一行简略信息
- DiffViewer 全屏 overlay 查看时完全离开聊天上下文，审批与对话无法并行
- 模态（权限请求、Quiz）替换 UserInput 而非叠加，没有真正的模态栈

### 反模式 4：嵌套三元表达式堆叠（分支爆炸）

- **kilocode**：`packages/opencode/src/cli/cmd/run/footer.ts#L564-L592` `applyHeight()` 11 层嵌套三元表达式根据 `view().type`（9 种）+ `promptRoute.type`（7 种）二维分发计算高度
- **continue**（部分）：`extensions/cli/src/ui/components/ScreenContent.tsx#L65-L201` if-else 链按 10 个 screen 分发，虽非三元但同质化

**后果**：
- 可读性极差：11 层嵌套三元表达式难以追踪
- 扩展困难：新增分支只能硬插中间破坏缩进结构
- 无类型保护：新增 `FooterView` 类型时编译器无法提示遗漏分支
- 笛卡尔积爆炸：两个维度的笛卡尔积用嵌套表达难以穷举

---

## 5. CodePilot 缺失且业界已有成熟做法（候选改进点）

> 按"对 CodePilot 痛点解决价值"排序，至少 6 条。每条标注维度归属、CodePilot 当前状态、谁已实现、成熟度、初步可移植性。

### 候选 1：AbortController 统一取消入口（替代标志位）

- **维度归属**：维度 9（中断与取消）/ 维度 7（LLM 流式集成）
- **CodePilot 当前状态**：`_setup_repl_signals` 信号处理器仅设 `app._graceful_shutdown = True` 标志（`00-baseline` 痛点 4，`_repl.py#L49-L55`、`_repl.py#L51`），不真正 abort LLM 请求与工具执行；`KeyboardInterrupt` 在 `_run_agent_turn` 内调用 `agent_loop.cancel()`（`_repl.py#L78-L80`）但仅打印 `on_error("操作已中断")` 普通错误面板，无视觉反馈
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L21`（`abort` 顶层）+ `sdk.tsx#L75`（`sse` 专用）+ `sdk.tsx#L126-L130` `onCleanup` abort
  - **opencode**：`packages/tui/src/component/prompt/index.tsx#L412-L415` `sdk.client.session.abort({sessionID})` 统一取消入口
  - **continue**：`extensions/cli/src/ui/hooks/useChat.ts#L304-L305` `new AbortController()` + `setAbortController`，传给 `streamChatResponse` 与 `withExponentialBackoff`
  - **langcli**：`src/hooks/useCancelRequest.ts#L48` `abortSignal` 由 `QueryEngine` 创建并透传 LLM 请求与工具执行
- **成熟度评估**：**共识做法**（4/4 项目均采用）。AbortController 是 Web 标准 API，Python 生态有 `asyncio.CancelledError` + `anyio.CancelScope` 对应
- **初步可移植性**：**高**。Python `asyncio` 原生支持 task cancel，CodePilot 的 `AgentLoop` 已是 async，可将 `_graceful_shutdown` 标志替换为 `asyncio.CancelScope` 或 `CancellationToken` 模式，让 `agent_loop.cancel()` 真正中断 LLM 请求与工具执行

### 候选 2：两段式中断确认 + 实时状态提示

- **维度归属**：维度 9（中断与取消）
- **CodePilot 当前状态**：信号处理器仅设标志无视觉反馈（`00-baseline` 痛点 4），`KeyboardInterrupt` 仅打印 `[dim]^C[/dim]`（`_repl.py#L147`）或 `on_error("操作已中断")` 普通错误面板（`_repl.py#L80`），无"正在取消…"进度提示、无正在运行工具高亮中断、无 spinner 状态切换
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/run/footer.ts#L821-L839` 两段式 Ctrl+C 中断（首次 "esc again to interrupt" + 5 秒定时器，二次 `onInterrupt`）+ `footer.ts#L841-L861` 两段式 Ctrl+C 退出
  - **opencode**：`packages/tui/src/component/prompt/index.tsx#L390-L419` ESC 双击中断 + `prompt/index.tsx#L1582-L1587` 状态栏实时提示 "esc interrupt"/"esc again to interrupt"
  - **continue**：`extensions/cli/src/index.ts#L59-L91` 两级 Ctrl+C 退出（首次 `exitMessageCallback` 显示 "ctrl+c to exit" 1 秒超时，二次 `gracefulExit(0)`）+ `BottomStatusBar.tsx#L59-L62` 状态栏显示
  - **langcli**：`src/keybindings/defaultBindings.ts#L36` `ctrl+c`/`ctrl+d` 基于时间双击 + `src/hooks/useCancelRequest.ts#L225-L266` `handleKillAgents` 3 秒确认窗口
- **成熟度评估**：**共识做法**（4/4 项目均采用）
- **初步可移植性**：**高**。无需引入完整 TUI 框架，可在 prompt_toolkit 状态栏或 Rich Live 区显示中断进度。第一次 Ctrl+C 显示 "[interrupting... press again to force]"，第二次才真正 abort。Python 信号处理器可改为"首次设标志 + 启动 5 秒定时器 + 状态栏提示"，5 秒内二次触发才调用 `agent_loop.cancel()`

### 候选 3：SSE 流式 16ms 批处理节流

- **维度归属**：维度 7（LLM 流式集成）/ 维度 4（渲染管线）
- **CodePilot 当前状态**：`on_text_delta` 每个 delta 都 `live.update`（`00-baseline` 痛点 5，`display.py#L132-L142`），虽 Rich Live 内部有 `refresh_per_second=15` 节流（`display.py#L83`），但仍每次累积 + 重建 panel；`refresh_per_second=15` 固定未配置化；`contextlib.suppress(Exception)`（`display.py#L141`）掩盖可能渲染异常
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L46-L72` 16ms 内到达事件合并为单次 `batch()` flush + `packages/opencode/src/cli/cmd/run/footer.ts#L462-L491` `append()` `queueMicrotask` 合并 + `flush()` 串行 drain 两级节流
  - **opencode**：`packages/tui/src/context/sdk.tsx#L68-L80` `setTimeout(flush, 16)` 节流 + `batch(() => emitter.emit("event", event))` 合并渲染
  - **langcli**：`src/ink/constants.ts#L2` `FRAME_INTERVAL_MS = 16` + `src/ink/ink.tsx#L292-L293` `throttle(deferredRender, FRAME_INTERVAL_MS)`
  - **continue**（间接）：`extensions/cli/src/ui/components/StaticChatContent.tsx#L91-L138` `<Static>` + `PENDING_ITEMS_COUNT=1` 把重渲染范围限制在最后 1 条
- **成熟度评估**：**共识做法**（3/4 项目直接采用 16ms 节流，continue 用等价的 static/pending 拆分）
- **初步可移植性**：**高**。Python `asyncio` 可用 `asyncio.sleep(0.016)` 或 `trio.move_on_after(0.016)` 实现批处理；可在 DisplayManager 上加一层"delta 队列 + 16ms flush + 单次 panel 重建"缓冲，不依赖完整 TUI 框架。Rich Live 的 `refresh_per_second=15` 已接近 16ms，但需把"每 delta 重建 panel"改为"每 16ms 重建一次"

### 候选 4：工具调用专属组件分流 + InlineTool/BlockTool 双形态 + 可折叠

- **维度归属**：维度 8（工具调用展示）
- **CodePilot 当前状态**：工具调用与结果都是 `build_tool_call_panel`/`build_tool_result_panel` 一次性 Panel（`00-baseline` 痛点 1、5，`_panels.py#L45-L80`），无差异化的"轻量 vs 重量"分流，长输出靠 `max_lines` 硬截断（`_panels.py#L60-L80` 第 77-80 行 `... [N more lines omitted]`）无展开
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1889-L1998` `<Switch>`/`<Match>` 分发；`InlineTool` `#L2046-L2124`（Glob/Grep/Read/WebFetch 等单行）+ `BlockTool` `#L2220-L2269`（Shell/Write/Edit 多行）；`collapseToolOutput` `#L2012-L2044` "Click to expand/collapse"
  - **opencode**：`packages/tui/src/routes/session/index.tsx#L2630-L2649` `toolDisplay()` 分流 14 种；`InlineTool` `#L1829-L1905` + `BlockTool` `#L1987-L2037`；`collapseToolOutput` `#L1796-L1826`
  - **continue**：`extensions/cli/src/ui/ToolResultSummary.tsx#L18-L241` 按 toolName 分支（Bash ≤4 行/Subagent ≤20 行/Read 单行摘要）
  - **langcli**：`src/tools/<ToolName>/UI.tsx` 每工具一个展示组件，transcript 默认折叠点击展开
- **成熟度评估**：**共识做法**（4/4 项目均采用分流 + 折叠策略）
- **初步可移植性**：**中**。Rich Panel 本身支持可折叠（可通过 `Console.print` + 临时 Live 实现"点击展开"交互，但 prompt_toolkit 与 Rich 混合下交互展开较复杂）。短期可先做"按工具分流到不同 Panel 样式"（Read/Glob/Grep 单行 inline，Edit/Write/Bash 多行 block），折叠展开可作为后续增强

### 候选 5：持久化分屏布局（主区 + 侧栏状态栏）

- **维度归属**：维度 6（布局能力）
- **CodePilot 当前状态**：ADR-008 第 53 行明确承认"不支持复杂布局（分屏、侧边栏）"（`00-baseline` 痛点 1、2），`ui/` 下 `console.print(` 共 16 处全部顺序追加，无 `Layout`/`Columns`/`Group` 持久布局；`_print_usage_panel`（`display.py#L187-L243`）每次 `on_usage` 打印 Token Usage 面板并随滚屏消失；`/stats`/`/config`/`/history`/`/sessions` 同样一次性 print；无任何"常驻状态行"展示当前 token/上下文利用率/模型名
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1287-L1290` `<box flexDirection="row">` 左侧 scrollbox + footer，右侧 Sidebar；宽屏 `width > 120` 常驻显示（`session/index.tsx#L312-L318`）
  - **opencode**：`packages/tui/src/routes/session/index.tsx#L263` 宽屏侧栏横排 + `#L1329-L1342` 窄屏浮层；`sidebarVisible()` memo 基于 `sidebar()`/`sidebarOpen()`/`wide()` 三态
  - **langcli**：`src/ink/termio/dec.ts` alt-screen + ScrollBox 虚拟滚动 + `overlayContext` 浮层栈
  - **continue**（反例）：`extensions/cli/src/ui/components/BottomStatusBar.tsx#L50-L95` 仅底部状态栏横向 `justifyContent="space-between"`，无侧栏
- **成熟度评估**：**共识做法**（3/4 项目有分屏，continue 是反例印证其必要性）
- **初步可移植性**：**中**。Rich 有 `Layout`/`Columns`/`Group` 但 prompt_toolkit 与 Rich 混合下持久布局难（Rich Live 只能单区域刷新）。短期可先用 prompt_toolkit 的 `HSplit`/`VSplit`/`Window`/`FormattedTextControl` 实现常驻底部状态栏（token/上下文/模型名），不引入完整 TUI 框架。完整分屏需引入 textual 或重构为 prompt_toolkit 全屏 TUI

### 候选 6：AbortController + MessageAbortedError 静默处理（中断不报错）

- **维度归属**：维度 9（中断与取消）/ 维度 7（LLM 流式集成）
- **CodePilot 当前状态**：`KeyboardInterrupt` 在 `_run_agent_turn` 内调用 `agent_loop.cancel()` 并 `on_error("操作已中断")`（`_repl.py#L78-L80`），中断被显示为普通错误面板（`display.py#L245-L248` 红色 Panel），用户无法区分"中断"与"真实错误"
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/app.tsx#L1022` `session.error` 中 `if (error.name === "MessageAbortedError") return` 静默忽略 + `session/index.tsx#L1685`/`#L1708-L1710` 显示 "· interrupted"
  - **opencode**：`packages/tui/src/app.tsx#L1021` `if (error.name === "MessageAbortedError") return` 不弹错误 toast + `routes/session/index.tsx#L1519`/`#L1535-L1556` 消息尾部显示 "interrupted"
  - **continue**：`extensions/cli/src/stream/streamChatResponse.ts#L373-L381` catch 块识别 `error.name === "AbortError"` 返回已累积内容，不报错
  - **langcli**：`src/hooks/useCancelRequest.ts#L97-L102` 有运行中任务 abort + 清空工具确认队列，不报错
- **成熟度评估**：**共识做法**（4/4 项目均采用"中断不报错"策略）
- **初步可移植性**：**高**。Python `asyncio.CancelledError` 是独立异常类型，可在 `_run_agent_turn` 内 `except asyncio.CancelledError` 单独处理，显示"[dim]interrupted[/dim]"而非红色错误面板。无需引入新框架

### 候选 7：模态栈/对话框系统（替代 slash 命令视图混在同一流）

- **维度归属**：维度 6（布局能力）
- **CodePilot 当前状态**：REPL 是单一线性 `while True` 循环（`00-baseline` 痛点 3，`_repl.py#L140-L183`），`/` 开头输入走 `_handle_slash_command`（`_repl.py#L173-L181`），输出仍通过 `console.print` 追加到同一终端流；没有"帮助页""配置页""历史页"的独立模态或 Tab 视图；`/help`/`/config`/`/stats` 渲染结果（`_slash.py#L22-L56`）一旦打印就被后续对话覆盖
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx` `DialogProvider` + `useDialog` 提供 dialog 栈，`dialog.replace`/`dialog.clear`/`dialog.stack`
  - **opencode**：`packages/tui/src/ui/dialog.tsx#L70-L76` `stack: { element, onClose }[]` + `replace`/`clear`；`modeStack.push("modal")` 切换键位模式；ESC/Ctrl+C 关闭栈顶
  - **langcli**：`src/dialogLaunchers.tsx` `showSetupDialog`+`renderAndRun` 一次性挂载 + `overlayContext` `useIsOverlayActive`/`useRegisterOverlay` 浮层栈
  - **continue**（反例）：`extensions/cli/src/ui/components/ChatScreenContent.tsx#L55-L95` 模态替换 UserInput 而非叠加，无真正模态栈
- **成熟度评估**：**共识做法**（3/4 项目有模态栈，continue 反例印证其必要性）
- **初步可移植性**：**中**。prompt_toolkit 有 `Dialog`/`MessageDialog`/`YesNoDialog` 应用内置组件，可实现模态栈。短期可把 `/help`/`/config`/`/stats` 改为 prompt_toolkit 全屏 `Dialog`（ESC 关闭），不污染主对话流。完整模态栈（多模态叠加）需引入 prompt_toolkit `Application` 全屏模式

### 候选 8：语法高亮（tree-sitter / pygments）

- **维度归属**：维度 10（Diff/代码展示）
- **CodePilot 当前状态**：`diff_view.py` 仅按行首前缀着色（+/−/@@/+++）（`00-baseline` 维度 11"部分"），`_panels.build_tool_result_panel` 无语法高亮；diff 渲染按 `max_lines` 截断（`diff_view.py#L40-L57`）无分页/侧并排视图
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/package.json#L170,L175` `tree-sitter-wasms`/`web-tree-sitter`
  - **opencode**：`packages/tui/src/routes/session/index.tsx#L86` `addDefaultParsers` 注册 tree-sitter + `<code filetype={filetype(filePath)} syntaxStyle={syntax()}>`
  - **continue**：`extensions/cli/src/ui/SyntaxHighlighter.ts#L89` `createLowlight(common)` + hast 递归 + `tokenColorMap`
  - **langcli**：`src/components/Markdown.tsx` `cli-highlight` + `tokenCache` LRU 容量 500
- **成熟度评估**：**共识做法**（4/4 项目均采用语法高亮）
- **初步可移植性**：**高**。Rich 内置 `Syntax` 类支持 pygments lexer，CodePilot 已用 Rich 但未启用语法高亮。可直接在 `diff_view._build_diff_text` 中对代码行用 `Syntax(line, lexer, theme="monokai")` 渲染，diff 的 +/- 前缀着色与语法高亮可叠加（先去前缀 → Syntax 高亮 → 加回前缀着色）

### 候选 9：大输出可折叠 + 虚拟滚动

- **维度归属**：维度 4（渲染管线）/ 维度 8（工具调用展示）
- **CodePilot 当前状态**：工具结果在 `_panels.build_tool_result_panel` 按 `max_lines` 硬截断（`00-baseline` 痛点 5，`_panels.py#L60-L80` 第 77-80 行 `... [N more lines omitted]`），diff 渲染同样硬截断（`diff_view.py#L40-L57`）；Live 刷新率固定 `refresh_per_second=15` 未自适应；长输出无法在终端内滚动查看被截断部分，无分页
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2012-L2044` `collapseToolOutput(output, maxLines, maxChars)` "Click to expand/collapse"；Shell `maxLines=10` Generic `maxLines=3`；`<scrollbox>` `stickyScroll`/`scrollAcceleration`
  - **opencode**：`packages/tui/src/routes/session/index.tsx#L1796-L1826` `collapseToolOutput` + `<scrollbox>` `verticalScrollbarOptions`/`scrollAcceleration`
  - **continue**：`extensions/cli/src/ui/ColoredDiff.tsx#L189-L190` `slice(0, 16)` + `... (N more lines)`；`extensions/cli/src/ui/ToolResultSummary.tsx#L74-L116` Bash ≤4 行 + `... +N lines`
  - **langcli**：`src/components/StructuredDiff.tsx` + ScrollBox 虚拟滚动 `pendingScrollDelta`/`scrollClampMin/Max`/`stickyScroll`
- **成熟度评估**：**共识做法**（4/4 项目均采用截断 + 折叠/虚拟滚动组合）
- **初步可移植性**：**中**。Rich `Console.print` 一次性输出无法虚拟滚动，但可做"折叠/展开"交互（prompt_toolkit `Application` 全屏模式 + `BufferControl` 可实现虚拟滚动）。短期可先做"截断 + 提示按 /expand 展开"命令式交互，长期需引入 prompt_toolkit 全屏 `Application`

### 候选 10：双击 ESC/Ctrl+C 中断 + 输入清空优先

- **维度归属**：维度 9（中断与取消）/ 维度 5（输入处理）
- **CodePilot 当前状态**：`_setup_repl_signals` 信号处理器仅设标志（`_repl.py#L49-L55`），`KeyboardInterrupt` 在 prompt 处仅打印 `[dim]^C[/dim]`（`_repl.py#L147`）后 `continue`，无"输入框有内容时先清空"逻辑
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/run/footer.ts#L552-L560` `handleInputClear` 在输入框有内容时先清空中断/退出计数器
  - **opencode**：`packages/tui/src/component/prompt/index.tsx#L390-L419` ESC 双击中断 + `enabled: status().type !== "idle"` 守卫
  - **continue**：`extensions/cli/src/ui/hooks/useUserInput.ts#L37-L45` Ctrl+C 先 `clearInput()` 再 `process.kill(SIGINT)` 触发主处理器——输入框有内容时清空而非直接退出
  - **langcli**：`src/hooks/useCancelRequest.ts#L97-L110` 优先级 1 有运行中任务 abort + 清空工具确认队列，优先级 2 任务空闲但有排队 pop 队列
- **成熟度评估**：**共识做法**（4/4 项目均采用"输入清空优先"或"优先级取消"策略）
- **初步可移植性**：**高**。prompt_toolkit `PromptSession` 已支持 `buffer.reset()` 清空输入。可在 `_repl.py` 的 `KeyboardInterrupt` 处理中先检查 `session.buffer.text` 是否非空，非空则清空并提示"输入已清空，再按 Ctrl+C 中断"，空则触发中断

### 候选 11：独立 Diff Viewer 全屏插件（替代内嵌硬截断）

- **维度归属**：维度 10（Diff/代码展示）
- **CodePilot 当前状态**：`diff_view.py` 内嵌着色渲染 + 硬截断（`00-baseline` 维度 11"部分"，`diff_view.py#L40-L57`），无分页/侧并排视图/文件树/hunk 跳转/审查标记
- **谁已实现 + 怎么实现**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L930-L957` `TuiPlugin` 注册独立路由 `diff` + 19 个 `diff.*` 命令；`#L663` 全屏浮层 `position="absolute" zIndex={2500}`；`#L664-L836` 三栏布局（头部/主体文件树+patch/底部快捷键）；`#L91-L113` 双数据源（git 工作树/last-turn）；`#L358-L371` `reviewedFileNames` 审查标记灰显
  - **opencode**：`packages/tui/src/feature-plugins/system/diff-viewer.tsx#L46` 三种来源（git/branch/last-turn）；`#L785-L878` 双栏（`DiffViewerFileTree width={32}` + scrollbox patch）；`#L282-L315` `jumpRelativeHunk` 二分查找 `@@` 行；`#L418-L431` `toggleSelectedFileReviewed`
  - **continue**：`extensions/cli/src/ui/DiffViewer.tsx#L32-L62` 全屏 overlay `<Box height="100%" borderStyle="single">` ESC 关闭
  - **langcli**：`src/components/StructuredDiff.tsx` 内嵌 + `ColorDiff` NAPI/Rust 加速 + `WeakMap` 缓存
- **成熟度评估**：**单点创新**（kilocode/opencode 全屏插件 + 文件树 + 审查标记是创新，continue/langcli 仅全屏 overlay）
- **初步可移植性**：**低-中**。Python 生态无等价的"全屏 diff 插件 + 文件树导航 + 审查标记"开箱方案。短期可用 prompt_toolkit `Application` 全屏 + `HSplit`/`VSplit` 实现简化版（文件列表 + diff 滚动区），但工作量大。可考虑引入 textual `Tree` + `Static` 组合，但需引入 textual 框架

---

## 6. CodePilot 已具备且业界认可的做法（保留项）

> 防止后续推荐时误弃。引用 `00-baseline` 的"3 不可放弃能力"。

### 保留 1：流式 Markdown/思考文本渲染（Live + delta 累积）

- **CodePilot 当前实现**：`DisplayManager.on_text_delta`/`on_thinking_delta` 通过 `rich.live.Live` 实时累积渲染 assistant 回复与思考过程（`display.py#L132-L154`），`_build_assistant_panel` 支持思考与正文分区显示（`display.py#L104-L126`），`transient=False` 保证最终态固化（`display.py#L84`）
- **业界对齐**：
  - **kilocode**：`packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1872-L1881` `<markdown streaming={true}>` 流式模式
  - **opencode**：`packages/tui/src/routes/session/index.tsx#L1622` `<markdown streaming={true}>` 内置流式
  - **continue**：`extensions/cli/src/ui/hooks/useChat.stream.helpers.ts#L27-L65` `StreamCallbacks.onContent` 流式回调
  - **langcli**：`src/QueryEngine.ts` 流式 chunk + `useDeferredValue` 降级低优先级渲染
- **保留理由**：4/4 项目均实现流式 Markdown 渲染，是编码智能体 TUI 的核心能力。CodePilot 的 Live + delta 累积虽简陋但功能对齐，任何新方案必须保留 LLM SSE 流式增量渲染 + 思考/正文分区 + 最终态持久化的能力

### 保留 2：多行输入 + 持久化历史记录（PromptSession + FileHistory）

- **CodePilot 当前实现**：`_repl.py` 使用 `prompt_toolkit.PromptSession(history=FileHistory("~/.codepilot_history"))` 提供多行编辑与跨会话历史（`_repl.py#L130-L133`），`prompt_async` 实现异步非阻塞输入（`_repl.py#L145`）；ADR-008 第 31-35 行将多行编辑、历史记录、Vi/Emacs 键绑定列为 prompt_toolkit 的核心价值
- **业界对齐**：
  - **kilocode**：`packages/opencode/src/cli/cmd/run/prompt.shared.ts` `createPromptHistory`/`movePromptHistory`/`pushPromptHistory` + `packages/opencode/src/cli/cmd/run/footer.prompt.tsx#L29` 历史循环
  - **opencode**：`packages/tui/src/component/prompt/index.tsx#L162` `usePromptHistory()` hook + `#L877`/`#L913` 上下翻 + `prompt/history.tsx` 跨会话持久化
  - **continue**：`extensions/cli/src/util/inputHistory.ts#L14-L116` `InputHistory` 类持久化 `~/.continue/input_history.json` 限 1000 条
  - **langcli**：`src/hooks/useTextInput.ts` 多行编辑 + Cursor + kill ring
- **保留理由**：4/4 项目均实现多行编辑 + 跨会话历史。CodePilot 的 PromptSession + FileHistory 是 Python 生态最成熟方案，任何新方案必须保留多行编辑、跨会话历史、异步输入、Vi/Emacs 键绑定支持

### 保留 3：斜杠命令系统 + 面板化结构化输出

- **CodePilot 当前实现**：`/` 开头输入路由到 `_handle_slash_command`（`_repl.py#L173-L181`），由 `SlashCommandHandler.handle` 分发，渲染委托给 `_slash.py` 的 `show_stats`/`show_config`/`show_history`/`show_help`/`show_sessions`（`_slash.py#L22-L56`），所有输出通过 Rich `Panel` 结构化呈现（如 `show_stats` 末尾 `Panel(content, title="Stats", border_style="cyan")`，`_slash.py#L56`）；工具调用与结果同样面板化（`_panels.py#L45-L80`）
- **业界对齐**：
  - **kilocode**：`packages/opencode/src/cli/cmd/run/footer.prompt.tsx#L14` `slashDisplay`/`slashMatches` + `#L48-L62` `/` 触发 slash 命令补全；`_panels` 等价的 `build_tool_call_panel` 在 `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1889-L1998` ToolPart 分发
  - **opencode**：`packages/tui/src/component/prompt/index.tsx` `/` 触发 slash 命令补全 + 命令带 `slashName`/`slashAliases` 元数据（`app.tsx#L559-L960`）；`<BlockTool>` `border=["left"]` + 标题 `# title` 面板化
  - **continue**：`extensions/cli/src/ui/SlashCommandUI.tsx` `/` 开头触发 + `#L66-L76` 过滤 + 前缀匹配优先排序
  - **langcli**：键位系统中 `chat:cancel` 等 action 可绑定到 `/` 触发的命令
- **保留理由**：3/4 项目有 slash 命令系统 + 面板化输出。CodePilot 的斜杠命令体系与 Rich Panel 化的结构化输出风格是 CLI 交互的核心 UX，任何新方案必须保留

---

## 文档统计

- 12 维度 × 4 项目对比表：1 张大表（48 格，无空格，均引用源码路径）
- 跨项目共识：8 条（SSE 16ms 节流 / AbortController 取消 / 专属工具组件分流 / 语法高亮 / 两段式中断确认 / Yoga flexbox / 渲染测试+mock SDK / 模态栈对话框）
- 跨项目分歧：7 条（状态管理范式 / 布局模型 / Diff 审批交互 / 渲染管线长会话策略 / 输入处理深度 / 测试运行器 / 屏幕切换范式）
- 反模式重复出现：4 条（Provider 嵌套过深 / 自研核心零测试 / 全屏覆盖式屏幕切换 / 嵌套三元表达式堆叠）
- CodePilot 缺失且业界已有成熟做法：11 条候选改进点（按痛点解决价值排序，AbortController 统一取消 / 两段式中断确认 / SSE 16ms 节流 / 工具调用专属组件分流 / 持久化分屏布局 / AbortController+MessageAbortedError 静默 / 模态栈对话框 / 语法高亮 / 大输出可折叠虚拟滚动 / 双击中断+输入清空优先 / 独立 Diff Viewer 全屏插件）
- CodePilot 已具备且业界认可：3 条保留项（流式 Markdown 渲染 / 多行输入+历史 / 斜杠命令+面板化）
