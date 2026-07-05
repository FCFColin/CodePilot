# continue TUI 实现调研

> 仓库：https://github.com/continuedev/continue
> 技术栈：Ink 6 + React 19（CLI 在 `extensions/cli/`）
> 调研日期：2026-07-05
> 本地克隆：`%TEMP%\tui-research\continue`

continue 是一个多形态项目：`core/` 是 IDE 与 CLI 共享的业务核心，`extensions/intellij/` 是 JetBrains 扩展，`extensions/vscode/` 是 VSCode 扩展，`extensions/cli/` 是独立的 CLI 子项目（用 Ink 6 + React 19 实现 TUI）。本文聚焦 `extensions/cli/`，IDE 扩展部分仅在"设计思想可移植性"时简短提及。

---

## 维度 1：TUI 技术栈选型

**选型**：[Ink 6.1.0](https://github.com/vadimdemedes/ink) + [React 19.1.0](https://react.dev/) + commander 14.0.0（命令分发）+ chalk 5.4.1（着色）+ lowlight 3.3.0（语法高亮，highlight.js 的底层）+ diff 8.0.4（词级 diff）。

**版本证据**（`extensions/cli/package.json`）：
- `ink: ^6.1.0` —— `extensions/cli/package.json#L111`
- `react: ^19.1.0` —— `extensions/cli/package.json#L123`
- `@types/react: ^19.1.8` —— `extensions/cli/package.json#L80`
- `ink-testing-library: ^4.0.0` —— `extensions/cli/package.json#L112`
- `@testing-library/react: ^16.3.0` —— `extensions/cli/package.json#L71`
- `commander: ^14.0.0` —— `extensions/cli/package.json#L91`
- `chalk: ^5.4.1` —— `extensions/cli/package.json#L89`
- `lowlight: ^3.3.0` —— `extensions/cli/package.json#L115`
- `diff: ^8.0.4` —— `extensions/cli/package.json#L96`
- 测试框架 `vitest: ^3.2.4` —— `extensions/cli/package.json#L133`
- 引擎 `node: >=18` —— `extensions/cli/package.json#L138`

**为什么 Ink 而非 OpenTUI/自研**：仓库内未发现显式 ADR 说明选型理由，但 `extensions/cli/spec/tui.md#L7` 仅一句话："The Continue CLI uses Ink as a react TUI library."。结合代码结构可推断三个理由：

1. **复用 React 生态与团队经验**：continue 的 VSCode/JetBrains 扩展用 React 写 webview，CLI 用 Ink 可让 UI 组件逻辑（MarkdownRenderer、DiffViewer、Selector）跨形态共享设计模式。`core/` 包是 IDE 与 CLI 共用的业务核心（`extensions/cli/package.json#L93` `"core": "file:../../core"`）。
2. **声明式 + Yoga 布局即开即用**：Ink 内置 Yoga 布局引擎，`<Box>` 的 flex 模型直接复用 React 开发者心智模型，无需自研布局（对比 langcli 自研 ink 18130 行 / 100 文件）。
3. **ink-testing-library 提供组件级测试**：`ink-testing-library: ^4.0.0`（`extensions/cli/package.json#L112`）让 TUI 组件可用 `render()` + `stdin.write()` + `lastFrame()` 测试，无需启动真实终端。

**入口与渲染调用**：CLI 总入口 `extensions/cli/src/index.ts#L6` 用 commander 分发 `chat / checks / ls / review / serve` 子命令。chat 命令检测 headless/interactive 路径（`extensions/cli/src/commands/chat.ts#L546-L614`），interactive 路径调用 `startTUIChat`（`extensions/cli/src/ui/index.ts#L32-L126`），其中第 105-117 行调用 Ink 的 `render(React.createElement(ServiceContainerProvider, ...))` 挂载根组件。

---

## 维度 2：架构分层

**`extensions/cli/src/` 目录树**（仅列与 TUI 相关的子目录）：

```
extensions/cli/src/
├── index.ts                    # CLI 总入口，commander 分发，全局 SIGINT/错误处理
├── init.ts                     # 早期初始化，拦截 console/stdout/stderr（headless 模式）
├── commands/                   # 子命令实现
│   ├── chat.ts                 # chat 命令（启动 TUI 或 headless）
│   ├── serve.ts                # HTTP server 模式
│   ├── ls.ts / checks.ts / review.ts
│   └── review/                 # review 子命令的子模块
├── services/                   # 服务层（DI 容器 + 各业务服务）
│   ├── ServiceContainer.ts     # DI 容器（EventEmitter）
│   ├── ServiceContainerContext.tsx  # React Context 包装
│   ├── index.ts                # 服务注册与初始化
│   ├── types.ts                # 服务名常量与状态类型
│   ├── BaseService.ts          # 服务基类
│   ├── ChatHistoryService.ts   # 聊天历史（单一数据源）
│   ├── ConfigService.ts / ModelService.ts / MCPService.ts
│   ├── ToolPermissionService.ts  # 工具权限策略
│   ├── AuthService.ts / ApiClientService.ts / UpdateService.ts
│   └── ...
├── stream/                     # LLM 流式响应处理
│   ├── streamChatResponse.ts   # 主循环（chunk 处理、工具调用、自动压缩）
│   ├── streamChatResponse.types.ts  # StreamCallbacks 接口
│   ├── streamChatResponse.helpers.ts / .compactionHelpers.ts / .autoCompaction.ts
│   ├── handleToolCalls.ts      # 工具调用分发与权限请求
│   └── messageQueue.ts         # 排队消息（流式响应中输入时的背压）
├── tools/                      # 内置工具实现
│   ├── index.tsx / allBuiltIns.ts / types.ts
│   ├── edit.ts / multiEdit.ts / writeFile.ts / readFile.ts
│   ├── runTerminalCommand.ts / searchCode.ts / fetch.ts
│   ├── subagent.ts / skills.ts / viewDiff.ts
│   └── ToolCallTitle.tsx       # 工具调用标题渲染
├── permissions/                # 权限系统（YAML 策略 + 运行时检查）
│   ├── permissionManager.ts    # 权限请求/批准/拒绝管理器
│   ├── permissionChecker.ts / defaultPolicies.ts
│   ├── policyWriter.ts         # 自动生成策略 YAML
│   └── types.ts
├── hooks/                      # 跨 UI/非 UI 的 React hooks
│   └── useService.ts           # 服务订阅 hook
├── ui/                         # TUI 组件层（核心）
│   ├── AppRoot.tsx             # 根组件（包 NavigationProvider）
│   ├── TUIChat.tsx             # TUI 主界面（445 行）
│   ├── UserInput.tsx           # 用户输入框（804 行）
│   ├── MarkdownRenderer.tsx    # Markdown 渲染（212 行）
│   ├── DiffViewer.tsx          # 全屏 Diff overlay（58 行）
│   ├── ColoredDiff.tsx         # 彩色 Diff（252 行，词级 diff）
│   ├── SyntaxHighlighter.ts    # lowlight 语法高亮
│   ├── TextBuffer.ts           # 自研多行编辑缓冲区（603 行）
│   ├── SlashCommandUI.tsx / FileSearchUI.tsx / Selector.tsx
│   ├── LoadingAnimation.tsx    # Braille spinner
│   ├── index.ts                # UI 导出 + startTUIChat 入口
│   ├── components/             # 业务组件
│   │   ├── StaticChatContent.tsx   # <Static> 包裹的固化消息
│   │   ├── ScreenContent.tsx       # 按 navState 切换的屏幕内容
│   │   ├── ChatScreenContent.tsx   # chat 屏（UserInput / 权限 / Quiz）
│   │   ├── BottomStatusBar.tsx     # 底部状态栏
│   │   ├── ModeIndicator.tsx       # 模式指示器（normal/plan/auto）
│   │   ├── ContextPercentageDisplay.tsx
│   │   ├── ActionStatus.tsx        # 流式/压缩状态行 + Timer
│   │   ├── MemoizedMessage.tsx     # 消息项（含工具调用展示）
│   │   ├── ToolPermissionRequest.tsx / ToolPermissionSelector.tsx
│   │   ├── ToolPreview.tsx / ToolResultSummary.tsx
│   │   ├── QuizPrompt.tsx / ChecklistDisplay.tsx
│   │   ├── ResourceDebugBar.tsx    # --verbose 调试栏
│   │   └── SessionSelectorWithLoading.tsx
│   ├── context/
│   │   └── NavigationContext.tsx   # useReducer 导航状态
│   ├── hooks/
│   │   ├── useChat.ts              # 聊天逻辑主 hook（774 行）
│   │   ├── useChat.stream.helpers.ts  # 流式回调工厂
│   │   ├── useChat.compaction.ts / .helpers.ts / .shellMode.ts
│   │   ├── useChat.remote.helpers.ts / .imageProcessing.ts
│   │   ├── useUserInput.ts         # 控制键处理
│   │   ├── useTerminalSize.ts      # 终端尺寸（debounce 100ms）
│   │   ├── useMessageRenderer.tsx  # 消息渲染
│   │   ├── useContextPercentage.ts / useClipboardMonitor.ts
│   │   └── useTUIChatHooks.ts      # intro/selector 子 hook 聚合
│   ├── utils/
│   │   ├── historySplitting.ts     # 大消息按 markdown 边界切分
│   │   └── messageSplitting.ts
│   └── __tests__/                  # 组件测试（ink-testing-library）
│       ├── TUIChat.basic.test.tsx / .messages.test.tsx / .input.test.tsx
│       ├── TUIChat.toolPermission.test.tsx / .streamStopping.test.tsx
│       ├── TUIChat.interruption.minimal.test.tsx
│       ├── CtrlC.test.tsx / CtrlCInputClearing.test.tsx
│       ├── BottomStatusBarCtrlC.test.tsx
│       └── ...
├── test-helpers/                # 测试辅助
│   ├── renderWithServices.tsx     # ServiceContainerProvider 包裹
│   ├── ui-test-context.ts         # createUITestContext mock 工厂
│   ├── testServiceContainer.ts
│   ├── mock-llm-server.ts         # 本地 mock LLM HTTP 服务
│   └── cli-helpers.ts             # E2E spawn CLI 子进程
└── e2e/                          # E2E 测试（spawn 真实 CLI 二进制）
    ├── spec.md                   # E2E 测试规范
    ├── headless-minimal.test.ts / headless-mock-llm.test.ts
    ├── pipe-input-tui.test.ts
    └── ...
```

**四层边界**：

| 层 | 职责 | 关键文件 |
|---|---|---|
| 输入层 | 原始按键捕获、多行编辑、历史、补全 | `ui/UserInput.tsx`、`ui/TextBuffer.ts`、`util/inputHistory.ts`、`ui/hooks/useUserInput.ts` |
| 状态层 | 服务容器、聊天历史、导航、流式状态 | `services/ServiceContainer.ts`、`ui/context/NavigationContext.tsx`、`ui/hooks/useChat.ts`、`stream/streamChatResponse.ts` |
| 渲染层 | React 组件树、Markdown/Diff/工具调用展示 | `ui/components/*`、`ui/MarkdownRenderer.tsx`、`ui/ColoredDiff.tsx` |
| 终端 IO 层 | Ink reconciler → Yoga 布局 → stdout | `ui/index.ts#L105`（`render(...)`）、`ui/components/StaticChatContent.tsx`（`<Static>` 与 `<Box>`） |

**Ink 的 React 渲染到终端机制**：`startTUIChat` 调用 Ink 的 `render(React.createElement(ServiceContainerProvider, { children: ... AppRoot ... }), renderOptions)`（`extensions/cli/src/ui/index.ts#L105-L117`）。Ink 内部用 `react-reconciler` 创建自定义 reconciler，把 React 组件树映射到 Yoga 布局节点，Yoga 计算 flex 布局后输出 ANSI 字符串到 stdout。`renderOptions` 显式设置 `exitOnCtrlC: false`（`extensions/cli/src/ui/index.ts#L99`），让 SIGINT 由主进程的两级处理器接管（见维度 9）。

---

## 维度 3：状态管理

continue 采用 **"ServiceContainer (EventEmitter) + React Context + useReducer + useState" 混合模式**，没有用 Redux/Zustand。

### 3.1 ServiceContainer：DI 容器（核心）

`extensions/cli/src/services/ServiceContainer.ts#L11` 定义 `class ServiceContainer extends EventEmitter`，是全局单例（`extensions/cli/src/services/ServiceContainer.ts#L329` `export const serviceContainer = new ServiceContainer()`）。

**核心 API**：
- `register(name, factory, deps)`（L25-L44）：注册工厂函数 + 依赖列表，初始状态 `idle`
- `registerValue(name, value)`（L50-L67）：直接注册已实例化的值，状态 `ready`，立即 emit `:ready`
- `getSync(name)`（L72-L83）：同步获取当前 `ServiceResult<T>`（含 `value/state/error/lastUpdated`）
- `get(name)`（L88-L117）：异步获取，若 loading 则用 `once(":ready"/":error")` 等待
- `load(name)`（L122-L158）：执行工厂，先递归 `load` 依赖，再 `await factory()`
- `reload(name)`（L163-L190）：重置自身 + 所有传递依赖项，再并行 `load`
- `set(name, value)`（L221-L223）：手动更新值（用于 `registerValue` 注册的服务）

**状态机**：`idle → loading → ready | error`，每次切换 emit `${name}:${state}` 事件（L281-L290 `setServiceState`、L292-L303 `setServiceValue`、L305-L315 `setServiceError`）。

**事件类型**：`${name}:loading`、`${name}:ready`、`${name}:error`、`${name}:changed`（L301-L302）。`setMaxListeners(50)`（L19）以支持多 UI 组件同时订阅。

### 3.2 React 集成：Context + useService hook

`extensions/cli/src/services/ServiceContainerContext.tsx#L7-L22` 用 `createContext<ServiceContainer>` 包装，`ServiceContainerProvider` 注入容器实例。`useServiceContainer()`（L24-L26）获取容器。

`extensions/cli/src/hooks/useService.ts#L10-L85` 是核心订阅 hook：
- `useState(() => container.getSync(name))` 初始化（L14-L16）
- `useEffect` 中若 `state === "idle"` 自动 `container.load(name)`（L24-L28）
- 订阅 4 个事件：`loading/ready/error/changed`，每个事件触发 `setResult`（L31-L66）
- cleanup 时 `off` 所有监听器（L69-L74）
- 返回 `{ value, state, error, lastUpdated, reload }`

`useServices(names[])`（L90-L174）是多服务版本，聚合 `loading/error/allReady` 状态。

### 3.3 NavigationContext：useReducer 驱动的屏幕切换

`extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23` 定义 10 个 screen：`chat | config | model | mcp | session | diff | update | edit | jobs | export`。

`navigationReducer`（L41-L61）只处理两个 action：`NAVIGATE_TO`（切换 screen + 携带 data）和 `CLOSE_SCREEN`（回到 chat）。`useReducer` 初始状态 `{ currentScreen: "chat", screenData: null }`（L92-L95）。

### 3.4 useChat：聊天状态主 hook

`extensions/cli/src/ui/hooks/useChat.ts#L48-L881` 是聊天逻辑的核心，管理 14 个 useState：
- `currentSession` / `chatHistory`（视图）/ `isWaitingForResponse` / `responseStartTime`
- `isCompacting` / `compactionStartTime` / `abortController` / `compactionAbortController`
- `inputMode` / `wasInterrupted` / `queuedMessages`
- `activePermissionRequest` / `activeQuizQuestion` / `compactionIndex`

**关键设计**：`chatHistory` 的 setter 被代理到 `services.chatHistory`（L113-L120），ChatHistoryService 是单一数据源；本地 `chatHistoryView` 通过订阅 `svc.on("stateChanged", listener)`（L129-L133）更新。这避免了多处写入导致的不一致。

### 3.5 状态分发路径

`ServiceContainer.emit → useService useEffect listener → setResult → React re-render → 子组件 props 变化`

例如 TUIChat 用 `useServices(["auth","config","model","mcp","apiClient","update","toolPermissions"])`（`extensions/cli/src/ui/TUIChat.tsx#L90-L106`）订阅 7 个服务，任一服务状态变化都触发 TUIChat 重渲染，新 props 透传给 BottomStatusBar、ScreenContent 等子组件。

---

## 维度 4：渲染管线

### 4.1 Static / Pending 拆分（避免闪烁的核心机制）

`extensions/cli/src/ui/components/StaticChatContent.tsx` 是渲染管线的关键。它利用 Ink 的 `<Static>` 组件把"已固化"的消息写入终端滚动缓冲区（一次性输出，不参与后续 diff），只让最后 1 条消息进入动态刷新区。

**拆分逻辑**（L91-L138）：
1. `processedChatHistory = splitChatHistory(filtered, columns)`（L80-L87）—— 先按 markdown 段落边界（`\n\n`）把大消息切分成多个 history item，切分阈值 `MAX_HEIGHT_BEFORE_SPLIT = 20` 行（`extensions/cli/src/ui/utils/historySplitting.ts#L5`）
2. `PENDING_ITEMS_COUNT = 1`（L108）—— 只保留最后 1 条作为 pending
3. `stableHistory = processedChatHistory.slice(0, stableCount)` 进入 `<Static>`（L113-L119）
4. `pendingHistory` 进入普通 `<Box>` 动态渲染（L122-L124）

`<Static items={staticItems}>` （L143-L152）让 Ink 把这些元素直接 print 到 stdout 并移出 reconciler 树，后续重渲染不会触碰它们——这是 continue 处理万行历史不卡的关键。

### 4.2 增量刷新：React reconciliation + Ink diff

Ink 6 内部用 `react-reconciler` 做 fiber diff，只更新变化的 `<Text>` 节点，再把变化区域转成 ANSI 光标移动 + 字符覆盖指令输出到 stdout。`MemoizedMessage`（`extensions/cli/src/ui/components/MemoizedMessage.tsx#L50-L200`）用 `React.memo` + 自定义比较函数（L182-L199）避免未变化消息重渲染，比较 `message.content`、`role`、`toolCallStates`（用 `JSON.stringify`）、`conversationSummary`、`index`、`hideBullet`。

### 4.3 终端 resize 与全屏刷新

`useTerminalSize`（`extensions/cli/src/ui/hooks/useTerminalSize.ts`）订阅 `stdout.on("resize")`，100ms debounce 后更新 `{columns, rows}`。`StaticChatContent` 监听 columns/rows 变化（L55-L70），300ms debounce 后调用 `refreshStatic`（L47-L52）：
```
stdout.write("\x1b[2J\x1b[H");   // 清屏 + 光标归位
setStaticKey(prev => prev + 1);  // 强制 <Static> remount
stdout.write("\x1b[3J");         // 清滚动缓冲区
```
`<Static key={staticKey}>` 的 key 变化触发完全 remount，重新输出所有 staticItems。这是粗暴但有效的策略——resize 是低频事件。

### 4.4 滚动与虚拟化

**无虚拟化**。continue 依赖 `<Static>` 把历史消息"打印并遗忘"——一旦输出到终端就脱离 React 树，终端自身的滚动缓冲区负责回看。`<Box flexGrow={1} overflow="hidden">`（`extensions/cli/src/ui/TUIChat.tsx#L393`）隐藏溢出内容，但不做虚拟列表。`ColoredDiff` 硬截断 16 行（`extensions/cli/src/ui/ColoredDiff.tsx#L189-L190` `slice(0, 16)`），超出显示 `... (N more lines)`。

### 4.5 流式增量

LLM 流式 chunk 通过 `StreamCallbacks.onContent` 回调写入 ChatHistoryService（`extensions/cli/src/ui/hooks/useChat.stream.helpers.ts#L27-L65`），service emit `stateChanged`，useChat 的 listener 调 `setChatHistoryView(svc.getHistory())`（`extensions/cli/src/ui/hooks/useChat.ts#L129-L133`），React 重渲染。由于 pendingItems 只有最后 1 条，重渲染范围被限制在最小——这就是 continue 流式不卡的核心机制。

---

## 维度 5：输入处理

### 5.1 自研 TextBuffer（多行编辑核心）

`extensions/cli/src/ui/TextBuffer.ts#L9-L603` 是一个 603 行的多行编辑缓冲区类，**不依赖 Ink 的 TextInput**，完全自研。核心能力：

- **文本与光标**：`_text` + `_cursor`（L10-L11），`insertText` / `deleteBackward` / `deleteForward` / `moveLeft` / `moveRight`
- **词级移动**：`findWordBoundary`（L78-L113）+ `moveWordLeft` / `moveWordRight` / `deleteWordBackward` / `deleteWordForward`
- **行级删除**：`deleteLineBackward`（Ctrl+U）/ `deleteLineForward`（Ctrl+K）（L140-L170）
- **行首/行尾**：`moveToStart`（Ctrl+A）/ `moveToEnd`（Ctrl+E）（L172-L178）
- **bracketed paste 处理**：`handleBracketedPaste`（L303-L332）识别 `\u001b[200~` / `\u001b[201~` 序列，超过 `COLLAPSE_SIZE = 800` 字符的粘贴替换为 `[Paste #N, M lines]` 占位符（L290-L300），Enter 时 `expandAllPasteBlocks`（L219-L229）展开
- **rapid input 检测**（fallback for terminals without bracketed paste）：`handleRapidInput`（L335-L387）按时间间隔（200ms）+ 大小阈值（`RAPID_INPUT_THRESHOLD = 200` 字符）识别粘贴，避免逐字符插入闪烁
- **图片粘贴**：`addImage(imageBuffer)`（L232-L264）存入 `_imageMap`，限制 `MAX_IMAGE_SIZE = 10MB` / `MAX_IMAGE_COUNT = 20` / `MAX_TOTAL_IMAGE_MEMORY = 50MB`（L3-L7）
- **状态变更回调**：`setStateChangeCallback`（L214-L216）用于 rapid input finalize 时通知 React 更新

### 5.2 Ink useInput 接入

`extensions/cli/src/ui/UserInput.tsx#L711-L782` 用 Ink 的 `useInput((input, key) => {...})` 捕获按键，按优先级分发：

1. `handleControlKeys`（`extensions/cli/src/ui/hooks/useUserInput.ts#L23-L104`）：Ctrl+C（清空输入 + 发 SIGINT）/ Ctrl+V（图片粘贴）/ Ctrl+D（exit）/ Ctrl+L（清屏）/ Ctrl+B（Bash 工具转后台）/ Shift+Tab（切换 normal/plan/auto 模式）
2. `handleEscapeKey`（UserInput.tsx#L623-L681）：ESC 中断流式/compaction/关闭 slash UI/关闭文件搜索 UI/双击 ESC 打开 edit selector
3. `handleSlashCommandNavigation`（L454-L500）：↑↓ 选择 / Enter/Tab 确认
4. `handleFileSearchNavigation`（L502-L525）：↑↓ 选择 / Enter/Tab 确认
5. `handleHistoryNavigation`（L527-L552）：↑↓ 遍历历史
6. `handleEnterKey`（L554-L605）：反斜杠续行（`\` + Enter → 换行）/ 普通提交 / 排队（流式中输入）
7. `handleNewLine`（L607-L621）：Shift+Enter 换行
8. `textBuffer.handleInput(input, key)`（L769）：剩余按键交给 TextBuffer

### 5.3 输入历史

`extensions/cli/src/util/inputHistory.ts#L14-L116` 是 `InputHistory` 类：
- 持久化到 `~/.continue/input_history.json`（L6）
- `MAX_HISTORY_SIZE = 1000`（L7）
- `addEntry` 去重后 unshift 到头部（L53-L72）
- `navigateUp(currentInput)` / `navigateDown()` 支持上下箭头遍历，`navigateDown` 回到原始输入（L74-L100）

### 5.4 补全

- **Slash 命令补全**：`/` 开头触发 `SlashCommandUI`（`extensions/cli/src/ui/SlashCommandUI.tsx`），按 `cmd.name.includes(filter)` 过滤 + 按前缀匹配优先排序（L66-L76），↑↓ 导航，Enter/Tab 选择，Tab 自动补全命令名
- **文件搜索补全**：`@` 开头触发 `FileSearchUI`，从 `FileIndexService` 拉取文件列表，↑↓ 导航，Enter/Tab 选择后自动读取文件内容并通过 `onFileAttached` 回调
- **Shell mode**：`!` 开头进入 bash mode，输入框边框变黄，前缀 `$ `（`extensions/cli/src/ui/UserInput.tsx#L874-L887`）

---

## 维度 6：布局能力

### 6.1 整体布局：纵向 flex

`extensions/cli/src/ui/TUIChat.tsx#L390-L501` 是主布局：

```
<Box flexDirection="column" height="100%">            ← 全屏纵向
  <Box flexDirection="column" flexGrow={1} overflow="hidden">  ← 历史区（占满）
    <StaticChatContent />                              ← <Static> + pending <Box>
  </Box>
  <Box flexDirection="column" flexShrink={0}>          ← 固定底部
    <ActionStatus />                                   ← 流式状态行 + Timer
    <ActionStatus visible={isCompacting} />            ← 压缩状态行
    {statusMessage && <Box>...}                        ← 临时状态消息
    <ScreenContent />                                  ← 按屏幕切换的内容
    {isVerboseMode && <ResourceDebugBar />}            ← --verbose 调试栏
    <BottomStatusBar />                                ← 底部状态栏
  </Box>
</Box>
```

声明式 flex 布局，`flexGrow={1}` + `overflow="hidden"` 让历史区占满剩余空间，`flexShrink={0}` 保证底部不被压缩。

### 6.2 底部状态栏：横向 flex

`extensions/cli/src/ui/components/BottomStatusBar.tsx#L50-L95`：

```
<Box flexDirection="row" justifyContent="space-between">
  <Box marginLeft={2} flexDirection="row" alignItems="center">
    {currentMode === "normal" && (<>... repo URL / "ctrl+c to exit" ...</>)}
    <ModeIndicator />                                  ← normal/plan/auto 模式
    {contextPercentage > 0 && <ContextPercentageDisplay />}
    {isVerboseMode && totalCost > 0 && <Text>Cost: $X.XXXX</Text>}
  </Box>
  <Box marginRight={2}>
    <UpdateNotification />                             ← 版本更新提示
  </Box>
</Box>
```

`justifyContent="space-between"` 让左右两端对齐，左侧聚合 git/repo/mode/context/cost，右侧放更新提示。

### 6.3 屏幕切换：全屏覆盖式（非分屏）

`NavigationContext` 的 10 个 screen 是**互斥全屏覆盖**，不是分屏。`ScreenContent`（`extensions/cli/src/ui/components/ScreenContent.tsx#L65-L201`）按 `isScreenActive(name)` if-else 链返回对应组件：config/model/mcp/session/diff/update/edit/jobs/export 各占满底部区域，chat 屏返回 `ChatScreenContent`（含 UserInput）。

**无侧边栏、无 Tab、无浮层**。DiffViewer（`extensions/cli/src/ui/DiffViewer.tsx`）是全屏 overlay，`<Box height="100%" borderStyle="single">`，ESC 关闭。

### 6.4 输入框样式

`extensions/cli/src/ui/UserInput.tsx#L874-L887` 用 `<Box borderStyle="round" borderTop={true} borderColor={...}>` 包裹输入区，边框颜色按模式切换：bash mode 黄色、remote mode 青色、默认灰色。前缀图标 `●`（普通）/ `◉`（remote）/ `$ `（bash）。

### 6.5 模态：权限请求与 Quiz

权限请求（`ToolPermissionSelector`）和 Quiz（`QuizPrompt`）通过 `activePermissionRequest` / `activeQuizQuestion` 状态控制，在 `ChatScreenContent`（`extensions/cli/src/ui/components/ChatScreenContent.tsx#L55-L95`）中 if 优先级返回，**替换** UserInput 而非叠加——这是一种简化模态，没有真正的模态栈。

---

## 维度 7：LLM 流式集成

### 7.1 主循环：streamChatResponse

`extensions/cli/src/stream/streamChatResponse.ts#L423-L591` 是 LLM 流式响应的主循环，`while (true)` 每次 iteration：

1. `refreshChatHistoryFromService`（L74-L92）从 ChatHistoryService 拉最新历史
2. `services.systemMessage.getSystemMessage(currentMode)` 获取系统消息（每次迭代重算，因 mode 可能切换）
3. `getRequestTools(isHeadless)` + `applyChatCompletionToolOverrides` 准备工具列表
4. `handlePreApiCompaction` —— API 调用前压缩检查
5. `processStreamingResponse`（L197-L419）—— 实际 LLM 调用
6. `handleToolCalls` —— 工具调用分发
7. `handlePostToolValidation` —— 工具执行后上下文校验
8. `handleNormalAutoCompaction` —— 80% 阈值常规压缩
9. `handleAutoContinuation` —— 压缩后自动续接

### 7.2 chunk 处理

`processStreamingResponse`（L197-L419）用 `withExponentialBackoff(streamFactory, abortController.signal)` 创建可重试的流工厂，`for await (const chunk of streamWithBackoff)`（L294）逐 chunk 处理：
- `chunk.usage` —— 记录 token 用量（L300-L304）
- `abortController.signal.aborted` —— 中断检查（L307-L310）
- `processChunk`（L140-L182）—— 分发 `choice.delta.content` 到 `processChunkContent`、`choice.delta.tool_calls` 到 `processToolCallDelta`

### 7.3 StreamCallbacks 接口

`extensions/cli/src/stream/streamChatResponse.types.ts#L7-L20`：
```ts
interface StreamCallbacks {
  onContent?: (content: string) => void;
  onContentComplete?: (content: string) => void;
  onToolStart?: (toolName: string, toolArgs?: any) => void;
  onToolResult?: (result: string, toolName: string, status: ToolStatus) => void;
  onToolError?: (error: string, toolName?: string) => void;
  onToolPermissionRequest?: (toolName, toolArgs, requestId, preview?) => void;
  onSystemMessage?: (message: string) => void;
}
```

回调实现见 `extensions/cli/src/ui/hooks/useChat.stream.helpers.ts#L21-L241`，由 `createStreamCallbacks` 工厂创建。当 ChatHistoryService ready 时，工具调用相关回调直接 return（让 `handleToolCalls` 是唯一写入者，L70-L73、L120-L122、L157-L159），避免双写。

### 7.4 背压

**消息队列**：`extensions/cli/src/stream/messageQueue.ts` 提供 `messageQueue.enqueueMessage(message, imageMap)`，当用户在流式响应中输入时，UserInput 不直接调 `onSubmit`，而是 `messageQueue.enqueueMessage`（`extensions/cli/src/ui/UserInput.tsx#L480-L484`、`L588-L590`）。流式完成后 useChat 在 `finally` 块检查 `messageQueue.getNextMessage()` 并处理（`extensions/cli/src/ui/hooks/useChat.ts#L366-L379`）。

排队消息在 UI 中以灰色斜体显示（`StaticChatContent.tsx#L162-L168`），让用户看到自己的输入已被接收。

### 7.5 取消

`AbortController` 是取消的核心：
- `executeStreamingResponse` 创建 `new AbortController()` 并 `setAbortController(controller)`（`extensions/cli/src/ui/hooks/useChat.ts#L304-L305`）
- 传给 `streamChatResponse(history, model, llmApi, controller, streamCallbacks)`（`useChat.stream.helpers.ts#L278-L294`）
- `processStreamingResponse` 把 `abortController.signal` 传给 `withExponentialBackoff`（L288-L291）和 `chatCompletionStreamWithBackoff`（L265-L275）
- 流循环中检查 `abortController.signal.aborted` break（L307-L310）
- catch 块识别 `error.name === "AbortError"` 返回已累积内容（L373-L381）

### 7.6 错误重试

`withExponentialBackoff`（`extensions/cli/src/util/exponentialBackoff.ts`，被 `streamChatResponse.ts#L20` 引入）封装指数退避重试。`isContextLengthError(error)` 识别上下文超限并抛出明确错误（L385-L388）。

### 7.7 错误呈现

错误通过 `setChatHistory(prev => [...prev, { message: { role: "system", content: errorMessage } }])`（`useChat.ts#L345-L354`）追加为 system 消息，由 `MemoizedMessage` 渲染为灰色斜体（`MemoizedMessage.tsx#L58-L66`）。headless 模式下错误抛出由 `commands/chat.ts#L618-L637` 捕获并输出 JSON。

---

## 维度 8：工具调用展示

### 8.1 发起：onToolStart + 权限请求

LLM 返回 tool_calls 时，`handleToolCalls`（`extensions/cli/src/stream/handleToolCalls.ts`）分发。若工具需要权限，触发 `onToolPermissionRequest(toolName, toolArgs, requestId, toolCallPreview)`（`useChat.stream.helpers.ts#L201-L218`），传入 `hasDynamicEvaluation` 标志（从 `ALL_BUILT_IN_TOOLS` 查找 `evaluateToolCallPolicy`，L208-L209）。

`useChat` 收到回调后 `setActivePermissionRequest({...})`（`useChat.ts#L171-L172`），这会让 `ChatScreenContent` 渲染 `ToolPermissionSelector` 替换 UserInput（`ChatScreenContent.tsx#L67-L78`）。

### 8.2 权限选择器：ToolPermissionSelector

`extensions/cli/src/ui/components/ToolPermissionSelector.tsx#L57-L171`：
- **三个选项**（L37-L55）：
  - `Continue`（绿色，approve=true）—— 快捷键 Tab
  - `Continue + don't ask again`（青色，approve=true, createPolicy=true）—— 快捷键 Shift+Tab
  - `No, and tell Continue what to do differently`（黄色，approve=false, stopStream=true）—— 快捷键 Esc / Ctrl+C
- **快捷键**（L74-L118）：Enter 选默认、Tab/Shift+Tab、Esc/Ctrl+C 拒绝、y/n 快捷
- **ToolPreview**（L127-L133）显示工具将执行的操作预览
- **危险命令警告**（L137-L144）：`hasDynamicEvaluation` 为 true 时显示 "Dangerous commands will be blocked regardless"

### 8.3 进度：toolCallStates 渲染

`MemoizedMessage`（`extensions/cli/src/ui/components/MemoizedMessage.tsx#L84-L160`）渲染 toolCallStates：
- **状态图标**（L113-L127）：
  - `○` 白色 —— calling（进行中）
  - `○` 黄色 —— generated（已生成参数）
  - `●` 绿色 —— done（完成）
  - `●` 红色 —— errored / canceled
- **标题**（L128-L133）：`<ToolCallTitle toolName={toolName} args={toolArgs} />`
- **结果/错误**（L136-L154）：errored 显示红色错误文本，否则显示 `<ToolResultSummary>`

### 8.4 结果：ToolResultSummary 按工具差异化

`extensions/cli/src/ui/ToolResultSummary.tsx#L18-L241` 是工具结果摘要的核心，按 toolName 分支：

- **Bash**（L74-L116）：≤4 行直接显示，>4 行显示前 4 行 + `... +N lines`，stderr 红色
- **Subagent**（L119-L167）：≤20 行直接显示，>20 行显示后 20 行 + 前面 `... +N lines`
- **Write/Edit/MultiEdit**（L49-L71）：若 content 含 `Diff:\n`，提取 diff 部分用 `<ColoredDiff>` 渲染
- **Checklist**（L36-L46）：用 `<ChecklistDisplay>` 渲染
- **Read/Write/Edit/MultiEdit/List/Search/Diff**（L193-L232）：用 `getSummary()` 返回单行摘要如 "Read src/index.ts (42 lines)"、"File edited successfully"
- **取消**（L172-L174）：`"Permission denied by user"` → `"Cancelled by user"`
- **错误**（L177-L180）：以 "Error" 开头的内容 → `"Error: <first line>..."`

### 8.5 可折叠/过滤

**无显式折叠/过滤 UI**。折叠通过摘要化实现：`ToolResultSummary` 把长输出压缩成单行摘要或前 N 行 + `... +N lines`。Bash 限 4 行、Subagent 限 20 行、其他工具按字符数（>1000 字符显示行数+字符数摘要，L225-L227）。

Diff 内容用 `ColoredDiff` 渲染时硬截断 16 行（`ColoredDiff.tsx#L189-L190`）。

---

## 维度 9：中断与取消

### 9.1 两级 Ctrl+C 退出

`extensions/cli/src/index.ts#L59-L91` 定义 `enableSigintHandler`：
- **第一次 Ctrl+C**（L74-L88）：`process.removeAllListeners("SIGINT")` 后注册新处理器，记录 `lastCtrlCTime = now`，设 `showExitMessage = true`，调 `exitMessageCallback()`（让 BottomStatusBar 显示 "ctrl+c to exit"，`BottomStatusBar.tsx#L59-L62`），1 秒后超时自动隐藏
- **第二次 Ctrl+C（1 秒内）**（L67-L73）：`showExitMessage = false`、`tuiUnmount()`（卸载 Ink）、`gracefulExit(0)`

**Ink 的 exitOnCtrlC 被关闭**（`extensions/cli/src/ui/index.ts#L99` `exitOnCtrlC: false`），让主进程接管。

`UserInput` 的 `handleControlKeys` 拦截 Ctrl+C（`extensions/cli/src/ui/hooks/useUserInput.ts#L37-L45`）：先 `clearInput()` 清空输入框，再 `process.kill(process.pid, "SIGINT")` 触发主处理器——这意味着 Ctrl+C 在输入框中**清空输入**而非直接退出。

### 9.2 ESC 语义

`UserInput.handleEscapeKey`（`extensions/cli/src/ui/UserInput.tsx#L623-L681`）按优先级：
1. ESC 在 bash mode 且只有 `!` —— 清空 `!`
2. ESC 在 compaction 中 —— `onInterrupt()` 中断压缩
3. ESC 在流式响应中 —— `onInterrupt()` 中断流
4. ESC 关闭 slash 命令 UI
5. ESC 关闭文件搜索 UI
6. **双击 ESC（500ms 内）** —— 打开 edit message selector（L662-L675）
7. 单击 ESC —— 记录时间戳

ESC 还会 `escapeEvents.emit("user-escape")`（L626）通知其他监听者。

### 9.3 Ctrl+D 立即退出

`handleControlKeys` 中 `key.ctrl && input === "d"`（`useUserInput.ts#L78-L81`）：`exit()` + `gracefulExit(0)`。

### 9.4 Ctrl+B：Bash 工具转后台

`key.ctrl && input === "b"`（`useUserInput.ts#L90-L93`）：`backgroundSignalManager.signalBackground()`。这是 continue 独有的特性——正在运行的 Bash 工具可转后台执行，ActionStatus 显示 "ctrl+b to background" 提示（`TUIChat.tsx#L429`）。

### 9.5 handleInterrupt：区分压缩与流式

`extensions/cli/src/ui/hooks/useChat.ts#L686-L737`：
- **remote mode**：`fetch(remoteUrl/message, { body: { message: "" } })` 发中断信号到远端（L688-L699）
- **compaction 中**：`compactionAbortController.abort()` + 清状态 + 清 queuedMessages（L705-L714）
- **流式响应中**：`abortController.abort()` + 移除最后一条 assistant 消息（部分响应）+ `setWasInterrupted(true)`（L717-L736）

`wasInterrupted` 状态触发 `InterruptedBanner`（`UserInput.tsx#L33-L42`）显示 "Interrupted by user - Press enter to continue"，Enter 后 `handleResumeRequest`（`useChat.ts#L383-L412`）从最后一条 user/tool 消息截断历史并重新执行流式。

### 9.6 工具权限拒绝时的取消

`handleToolPermissionResponse`（`useChat.ts#L789-L853`）若 `approved === false && stopStream`：
- `toolPermissionManager.rejectRequest(requestId)`（L832）
- `abortController.abort()`（L836）
- 追加 system 消息 `"[Tool canceled - please tell Continue what to do differently]"`（L837-L847）
- 重置 isWaitingForResponse / responseStartTime / inputMode

---

## 维度 10：Diff / 代码展示

### 10.1 ColoredDiff：词级 diff

`extensions/cli/src/ui/ColoredDiff.tsx` 是核心 diff 渲染组件（252 行）：

- **颜色常量**（L6-L12）：
  - `ADDITION_BG: "#325b30"`（深绿背景）
  - `DELETION_BG: "#712f37"`（深红背景）
  - `ADDITION_HIGHLIGHT: "#59a467"`（高亮绿，用于词级新增）
  - `DELETION_HIGHLIGHT: "#a75e6d"`（高亮红，用于词级删除）
  - `LINE_NUMBER: "dim"`
- **hunk 解析**（L21-L78）：`parseDiffWithLineNumbers` 解析 `@@ -oldStart,oldLen +newStart,newLen @@` hunk 头，跟踪 currentOldLine / currentNewLine，给每行打 `oldLine/newLine` 编号
- **词级 diff**（L80-L121）：`useWordLevelDiff(oldContent, newContent)` 用 `diffWordsWithSpace`（来自 `diff` 包）计算词级变化，`renderWordLevelContent` 把 added/removed 词用高亮背景色渲染
- **行级渲染**（L214-L270）：单行用 `<Box flexDirection="row">`，行号 `<Text color="dim">{gutterNumStr.padEnd(4)} </Text>` + 前缀符号 `+/-` + 内容；词级 group 用 `WordLevelDiffGroup` 组件
- **截断**（L189-L190、L271-L275）：`displayableLines.slice(0, 16)`，超出显示 `... (N more lines)`

### 10.2 DiffViewer：全屏 overlay

`extensions/cli/src/ui/DiffViewer.tsx`（58 行）是全屏 diff 查看器：
- `<Box flexDirection="column" height="100%" borderStyle="single" borderColor="blue" padding={1}>`（L32-L38）
- 头部 `<Text color="blue" bold>Git Diff (Press ESC to close)</Text>`（L40-L44）
- 内容区 `<Box flexGrow={1} overflow="hidden"><ColoredDiff diffContent={diffContent} /></Box>`（L46-L55）
- 底部 `ESC to close` 提示（L57-L62）
- `useInput` 监听 ESC 关闭（L20-L24）

### 10.3 MarkdownRenderer：代码块语法高亮

`extensions/cli/src/ui/MarkdownRenderer.tsx`（212 行）用正则匹配 markdown 模式（L23-L87）：
- 代码块 ```` ```lang\ncode``` ````（L25-L30、L100-L117）—— 用 `highlightCode(code, language, theme)` 渲染
- `<think>...</think>`（L32-L38）—— dim 色
- 标题 `#{1,6}`（L40-L46）—— bold
- 粗体 `**...**`（L48-L54）—— bold
- 斜体 `*...*` / `_..._`（L56-L70）—— italic
- 删除线 `~~...~~`（L72-L78）—— strikethrough
- 行内代码 `` `...` ``（L80-L86）—— magentaBright

代码块外的匹配跳过与代码块重叠的部分（L134-L138），避免破坏代码高亮。`React.memo` 包装避免不必要重渲染（L21）。

### 10.4 SyntaxHighlighter：lowlight 引擎

`extensions/cli/src/ui/SyntaxHighlighter.ts`：
- `createLowlight(common)`（L89）创建 lowlight 实例（基于 highlight.js common 语言集）
- `lowlight.highlight(language, code, { prefix: "" })`（L91）解析为 hast 树
- `processNode`（L98-L164）递归遍历 hast，按 `tokenColorMap`（L38-L80）映射 token 类型到 theme 颜色，生成 `<Text color={...}>` 元素
- `detectLanguage(code)`（L206-L243）用 20 个正则模式简单识别语言（无 lang 标注时）
- `defaultTheme`（L21-L35）定义 13 种 token 颜色

### 10.5 文件路径渲染

`ToolResultSummary.getSummary()`（`ToolResultSummary.tsx#L182-L232`）用 `formatPath`（L183-L190）把绝对路径转为相对 `process.cwd()` 的相对路径。

### 10.6 交互审批

代码 diff 的交互审批通过 `ToolPermissionSelector`（见维度 8.2）实现——审批是工具调用级别而非 diff hunk 级别，用户只能整体批准/拒绝工具调用，不能选择部分 hunk 应用。Write/Edit/MultiEdit 工具的结果中包含 diff，由 `ToolResultSummary` 用 `ColoredDiff` 渲染（`ToolResultSummary.tsx#L49-L71`）。

---

## 维度 11：TUI 测试方式

### 11.1 测试框架与配置

- **Vitest 3.2.4**（`package.json#L133`），主配置 `vitest.config.ts`：
  - `environment: "node"`（L7）—— 不用 happy-dom/jsdom，因为 Ink 在 node 环境即可工作
  - `testTimeout: 30000` / `hookTimeout: 30000`（L22-L23）
  - 排除 e2e 目录（L9）
- **E2E 配置** `vitest.e2e.config.ts`：`include: ["src/e2e/**/*.test.ts"]`（L8），独立 30 秒超时
- **smoke-api 配置** `vitest.smoke-api.config.ts`：API 烟雾测试

### 11.2 组件测试：ink-testing-library

无快照测试（`grep -r "toMatchInlineSnapshot|toMatchSnapshot"` 在 src 下无匹配）。全部用 `ink-testing-library` 的 `render` + `lastFrame` + `stdin.write` 断言。

**典型模式**（`extensions/cli/src/ui/__tests__/TUIChat.basic.test.tsx`）：
```tsx
import { render } from "ink-testing-library";
import { createUITestContext } from "../../test-helpers/ui-test-context.js";

beforeEach(() => {
  context = createUITestContext({ allServicesReady: true });
});

it("renders without crashing", () => {
  const { lastFrame } = render(React.createElement(AppRoot));
  expect(lastFrame()).toBeDefined();
});
```

`createUITestContext`（`extensions/cli/src/test-helpers/ui-test-context.ts#L29-L123`）提供 mock `useService` / `useServices` / `useChat` / `serviceContainer`，让组件测试无需真实服务。

### 11.3 按键交互测试

`CtrlC.test.tsx`（`extensions/cli/src/ui/__tests__/CtrlC.test.tsx`）测试 Selector 的 Ctrl+C 取消：
```tsx
const { stdin } = render(<Selector ... onCancel={mockOnCancel} />);
stdin.write("\u0003");  // Ctrl+C
expect(mockOnCancel).toHaveBeenCalledTimes(1);
```

`TUIChat.streamStopping.test.tsx` 测试 ESC 拒绝工具权限：
```tsx
const { stdin } = render(<ToolPermissionSelector ... onResponse={handleResponse} />);
stdin.write("\x1b");  // ESC
expect(handleResponse).toHaveBeenCalledWith("test-request-123", false, false, true);
```

`TUIChat.interruption.minimal.test.tsx` 测试中断 banner 显示与 Enter 恢复：
```tsx
const { lastFrame, rerender } = render(<UserInput wasInterrupted={false} ... />);
rerender(<UserInput wasInterrupted={true} ... />);
expect(lastFrame()).toContain("Interrupted by user");
```

### 11.4 服务注入测试

`renderWithServices`（`extensions/cli/src/test-helpers/renderWithServices.tsx#L27-L50`）用 `ServiceContainerProvider` 包裹组件，可注入自定义服务容器：
```tsx
const { lastFrame, stdin, container } = renderWithServices(
  <MyComponent />,
  { services: { auth: mockAuth } }
);
```

### 11.5 E2E：spawn 真实 CLI 子进程

`extensions/cli/src/e2e/spec.md` 定义 E2E 原则：隔离、独立、真实、最小 mock、彻底清理。`cli-helpers.ts` 提供 `createTestContext` / `runCLI` / `createTestConfig` / `setupMockLLMTest`：

```ts
const result = await runCLI(context, {
  args: ["-p", "--config", context.configPath, "Hello"],
  env: { OPENAI_API_KEY: "test-key" },
  expectError: true,
});
expect(result.exitCode).toBeDefined();
```

`mock-llm-server.ts` 启动本地 HTTP 服务模拟 LLM API，支持流式/非流式、动态响应、请求追踪。E2E 测试覆盖 headless 模式（`headless-minimal.test.ts` 等）、pipe 输入（`pipe-input-tui.test.ts`）、配置切换、git 分支显示等。

### 11.6 测试覆盖范围

`extensions/cli/src/ui/__tests__/` 下有 18+ 个测试文件，覆盖：基础渲染、消息、输入、slash 命令、工具权限、工具展示、流式中断、压缩取消、Ctrl+C 行为、输入清空、底部状态栏 Ctrl+C、plan mode bug、文件搜索、edit message、permission policy reload、action status 等。

`extensions/cli/src/ui/hooks/__tests__/` 与各组件 `.test.tsx` 文件散布在源码旁，覆盖 useChat、useChat.stream、useChat.shellMode、useChat.clear、ColoredDiff、MarkdownRenderer、SessionSelector、ModeIndicator、ToolPermissionRequest、ChecklistDisplay、MemoizedMessage.formatDisplay 等。

---

## 维度 12：可借鉴与反模式

### 借鉴 1：ServiceContainer + useService 的 DI 模式

**依据**：`extensions/cli/src/services/ServiceContainer.ts#L11-L329`、`extensions/cli/src/hooks/useService.ts#L10-L85`、`extensions/cli/src/services/ServiceContainerContext.tsx`。

ServiceContainer 用 EventEmitter 把"服务状态机（idle/loading/ready/error）"与"React 状态订阅"解耦：服务工厂注册时声明依赖列表（L25-L44），`load` 递归加载依赖（L122-L158），`reload` 自动重置所有传递依赖项（L163-L190）。React 侧用 `useService(name)` 一个 hook 完成订阅——`useState` 初始化 + `useEffect` 注册 4 个事件 listener + cleanup off。

**价值**：服务可独立测试（mock 容器）、可热重载（`reload`）、状态变化自动驱动 UI 更新，无需手写 prop drilling 或 Redux boilerplate。继续项目把 7 个服务（auth/config/model/mcp/apiClient/update/toolPermissions）一次性订阅（`TUIChat.tsx#L90-L106`），任一变化统一触发重渲染，简化了组件间数据流。

### 借鉴 2：StaticChatContent 的 static/pending 拆分

**依据**：`extensions/cli/src/ui/components/StaticChatContent.tsx#L91-L170`、`extensions/cli/src/ui/utils/historySplitting.ts`。

利用 Ink `<Static>` 组件把"已完成且不再变化的消息"一次性 print 到终端滚动缓冲区并移出 reconciler 树，只保留最后 1 条（`PENDING_ITEMS_COUNT = 1`，L108）进入动态刷新区。配合 `splitChatHistory`（按 markdown 段落边界 `\n\n` 把超长消息切分成多块，`historySplitting.ts#L24-L124`）和 `MemoizedMessage` 的 `React.memo` 自定义比较（`MemoizedMessage.tsx#L182-L199`），把重渲染范围限制在最小。

**价值**：万行历史也不卡——因为历史消息已脱离 React 树，终端自身滚动缓冲区负责回看。流式 chunk 更新只触动最后 1 条 pending 消息，重渲染开销 O(1) 而非 O(n)。这是 Ink TUI 处理长对话的关键模式。

### 借鉴 3：TextBuffer 自研多行编辑器

**依据**：`extensions/cli/src/ui/TextBuffer.ts#L9-L603`、`extensions/cli/src/ui/UserInput.tsx#L711-L782`。

continue 不依赖 Ink 内置的 TextInput，自研 603 行的 TextBuffer 类覆盖了真实编辑器所需的所有能力：
- 多行编辑（`\n` 处理）+ 光标移动（字符/词/行/文档级）
- Emacs 风格快捷键（Ctrl+A/E/U/K/W/D）+ Meta 键（Option+方向键词级移动）
- bracketed paste 协议支持（识别 `\u001b[200~`/`\u001b[201~`）+ rapid input 检测（200ms 时间窗 + 200 字符阈值，fallback for terminals without bracketed paste）
- 大粘贴折叠为 `[Paste #N, M lines]` 占位符（800 字符阈值）+ Enter 时展开
- 图片粘贴（Ctrl+V 检测剪贴板，限制 10MB/张、20 张、50MB 总量）
- 状态变更回调（rapid input finalize 时通知 React）

**价值**：Ink 的 TextInput 只支持单行，真实多行编辑需要自研。continue 的实现覆盖了 macOS/Linux/Windows、Terminal.app/Ghostty/其他终端的差异（bracketed paste + rapid input 双路径），是生产级 TUI 输入处理的范本。

### 反模式 1：全屏覆盖式屏幕切换（无分屏/侧栏/Tab）

**依据**：`extensions/cli/src/ui/context/NavigationContext.tsx#L13-L23`、`extensions/cli/src/ui/components/ScreenContent.tsx#L65-L201`。

NavigationContext 的 10 个 screen（chat/config/model/mcp/session/diff/update/edit/jobs/export）是**互斥全屏覆盖**——`ScreenContent` 用 if-else 链按 `isScreenActive(name)` 返回对应组件，每个 screen 占满整个底部区域，**不是分屏、不是 Tab、不是浮层**。这意味着：

- 用户打开 config 选择器时，**整个聊天屏（包括输入框）被替换**，无法同时看到对话与配置
- 没有"侧边栏常驻 token/上下文/历史"——BottomStatusBar 只能显示一行简略信息（mode/context%/cost）
- DiffViewer 是全屏 overlay（`DiffViewer.tsx#L32-L38` `height="100%"`），查看 diff 时完全离开聊天上下文
- 模态（权限请求、Quiz）也是替换 UserInput 而非叠加（`ChatScreenContent.tsx#L55-L95`），没有真正的模态栈

**对比**：opencode/kilocode 用 OpenTUI + SolidJS 实现了真正的分屏（home/session 路由 + sidebar 多面板 context/files/lsp/mcp/todo + footer 多态切换），langcli 自研 ink 也支持多窗口。continue 的全屏覆盖式切换限制了复杂交互场景（diff 审批时无法看到对话上下文、MCP 调试时无法继续对话），是 Ink 单焦点渲染模型的局限——Ink 的 `<Box>` flex 布局适合线性堆叠，不适合复杂并发面板。
