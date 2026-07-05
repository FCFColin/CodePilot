# CodePilot 候选改进点可移植性评估

> 本文档基于 `00-baseline-codepilot.md`（5 痛点 + 3 不可放弃能力）、`20-cross-project-matrix.md` 第 5 节（11 条候选改进点）、`ADR-008`（放弃 textual 的原始理由）以及对 `src/codepilot/ui/display.py` 与 `src/codepilot/_repl.py` 的源码复核，逐条评估每个候选改进点在 CodePilot 当前 **Rich + prompt_toolkit** 生态下的可移植性，给出 A（渐进增强即可）/ B（必须 textual）/ C（不建议跟进）三档推荐，并对"是否引入 textual"给出倾向性结论。
> 评估日期：2026-07-05。

---

## 1. 评估方法说明

评估以"是否需要引入新框架"为分档主线：

- **A 档（渐进增强即可）**：在现有 Rich + prompt_toolkit 组合下，通过新增模块、调整回调链、加状态字段、复用 prompt_toolkit `Application` 全屏模式等手段即可达成，**不引入 textual 或任何新框架**，改动范围可控（多数在 `ui/` 子包内或 `_repl.py` 信号/输入分支内）。
- **B 档（必须 textual）**：候选改进点的核心价值依赖持久化分屏 widget 树、原生虚拟滚动容器、CSS 样式系统、widget 组合等能力，prompt_toolkit `Application` 全屏模式虽能勉强实现但工作量与 textual 接近、且体验显著劣于 textual，引入 textual 是更合理的工程选择。
- **C 档（不建议跟进）**：候选改进点依赖 Go/TS 生态特有能力（如 SolidJS 细粒度响应式、tree-sitter WASM 全语言覆盖、自研 yoga TS 端口），Python 生态无等价实现或移植成本远超收益，仅有设计思想可借鉴。

每条评估均引用矩阵中的源码证据（格式 `项目: 路径#L行号`）与 CodePilot 当前实现（格式 `文件#L行号`），并在"路径 A / 路径 B / 路径 C"三栏中说明等价实现路径。推荐档位果断二选一/三选一，不出现"都可以"。

Python 生态技术参考：Rich（Console/Live/Panel/Layout/Columns/Table/Syntax/Markdown）、prompt_toolkit（PromptSession/Application/Layout/Container/KeyBinding/Completer/BufferControl/HSplit/VSplit/FloatContainer/Dialog）、textual（App/Widget/ComposeMode/CSS/Reactive/AsyncIO/on_event）、asyncio（CancelledError/Task.cancel/CancelScope via anyio）、trogon、pyperclip、rich-toolkit。

---

## 2. 11 个候选改进点逐条评估

### 候选 1：AbortController 统一取消入口（替代标志位）

- **CodePilot 痛点对应**：痛点 4（中断可视化弱，仅标志位 + 暗色文字），`00-baseline` 第 117 行；`_repl.py#L49-L55` 信号处理器仅设 `app._graceful_shutdown = True` 标志。
- **业界做法**：4/4 项目采用 AbortController/AbortSignal 作为统一取消入口——kilocode: `packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L21`（`abort` 顶层）+ `sdk.tsx#L75`（`sse` 专用）；opencode: `packages/tui/src/component/prompt/index.tsx#L412-L415` `sdk.client.session.abort({sessionID})`；continue: `extensions/cli/src/ui/hooks/useChat.ts#L304-L305` `new AbortController()` 透传 `streamChatResponse` 与 `withExponentialBackoff`；langcli: `src/hooks/useCancelRequest.ts#L48` `abortSignal` 由 `QueryEngine` 创建透传 LLM 请求与工具执行。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：Python `asyncio.CancelledError` + `anyio.CancelScope` 是 AbortController 的等价物。CodePilot 的 `AgentLoop` 已是 async（`_repl.py#L77` `await app.agent_loop.run(user_input)`），可将 `app._graceful_shutdown` 标志位替换为 `asyncio.Task` 引用 + `task.cancel()` 真正中断；LLM 请求层在 `provider/base` 抛 `asyncio.CancelledError` 即可沿调用链向上传播；工具执行层（`tool_wrappers`）在每次 await 前检查 `Task.cancelled()` 或捕获 `CancelledError`。改动文件：`_repl.py`（信号处理器改为 `task.cancel()`）、`agent/loop.py`（捕获 `CancelledError` 转换为"中断"事件）、`providers/base.py`（HTTP 请求支持 cancel）。**能做到完整等价**。
  - **路径 B（引入 textual）**：textual 的 `App` 自身就是 asyncio 集成，`work` 装饰器支持 cancel，但与候选 1 的目标无直接增益——取消语义仍需在 AgentLoop 层面实现。**过度**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**A**
- **理由**：`asyncio.CancelledError` 是 Python 标准库的 AbortController 等价物，`AgentLoop` 已是 async，无需引入任何新框架即可把"设标志位"升级为"真正 cancel 任务"。

### 候选 2：两段式中断确认 + 实时状态提示

- **CodePilot 痛点对应**：痛点 4，`00-baseline` 第 117 行；`_repl.py#L147` 仅打印 `[dim]^C[/dim]`，`_repl.py#L80` 仅 `on_error("操作已中断")` 普通错误面板。
- **业界做法**：4/4 项目采用两段式——kilocode: `packages/opencode/src/cli/cmd/run/footer.ts#L821-L839` 首次 "esc again to interrupt" + 5 秒定时器；opencode: `packages/tui/src/component/prompt/index.tsx#L390-L419` ESC 双击中断 + `prompt/index.tsx#L1582-L1587` 状态栏实时提示；continue: `extensions/cli/src/index.ts#L59-L91` 两级 Ctrl+C 退出（首次 `exitMessageCallback` 显示 "ctrl+c to exit" 1 秒超时，二次 `gracefulExit(0)`）；langcli: `src/keybindings/defaultBindings.ts#L36` `ctrl+c`/`ctrl+d` 基于时间双击。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：在 `_repl.py` 的 `KeyboardInterrupt` 处理中引入"首次触发 + 5 秒窗口 + 二次确认"状态机：首次 Ctrl+C 时启动 `asyncio.create_task(asyncio.sleep(5))` 定时器，并通过 Rich `Live`（复用 display.py 现有 Live 机制）或 prompt_toolkit 底部 `FormattedTextControl` 显示 `"[yellow]再按一次 Ctrl+C 中断当前任务（5s 内有效）[/yellow]"`；5 秒内二次触发则调用候选 1 的 `task.cancel()` 真正中断；超时则清状态。状态栏提示可复用候选 5 的"底部状态栏"基础设施。**能做到完整等价**。
  - **路径 B（引入 textual）**：textual 的事件系统（`on_event`）对按键时序处理更优雅，但候选 2 的核心是"状态机 + 定时器 + 文字提示"，prompt_toolkit 已足够。**过度**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**A**
- **理由**：候选 2 本质是"按键时序状态机 + 文字提示"，prompt_toolkit 按键事件 + asyncio 定时器 + Rich Live 文字提示即可完整复现，textual 的 widget 树对此无增益。

### 候选 3：SSE 流式 16ms 批处理节流

- **CodePilot 痛点对应**：痛点 5（大输出依赖硬截断，无虚拟滚动与性能保护），`00-baseline` 第 121 行；`display.py#L132-L142` 每个 delta 都 `live.update`，`display.py#L83` `refresh_per_second=15` 固定未配置化，`display.py#L141` `contextlib.suppress(Exception)` 掩盖渲染异常。
- **业界做法**：3/4 项目直接采用 16ms 节流——kilocode: `packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L46-L72` 16ms 内事件合并为单次 `batch()` flush；opencode: `packages/tui/src/context/sdk.tsx#L68-L80` `setTimeout(flush, 16)` 节流 + `batch(() => emitter.emit("event", event))` 合并渲染；langcli: `src/ink/constants.ts#L2` `FRAME_INTERVAL_MS = 16` + `src/ink/ink.tsx#L292-L293` `throttle(deferredRender, FRAME_INTERVAL_MS)`；continue（间接）：`<Static>` + `PENDING_ITEMS_COUNT=1` 等价节流。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：在 `DisplayManager` 上加一层"delta 队列 + 16ms flush + 单次 panel 重建"缓冲：`on_text_delta` 不再直接 `live.update`，而是 `self._pending_deltas.append(text)` 并启动/重置 `asyncio.create_task(asyncio.sleep(0.016))` 定时器；定时器到期后一次性 `_current_text += "".join(_pending_deltas)` + 单次 `_build_assistant_panel()` + `live.update()`。Rich Live 的 `refresh_per_second=15`（约 66ms）可改为 `refresh_per_second=60`（约 16ms）对齐业界。改动文件：`display.py` 的 `on_text_delta`/`on_thinking_delta` 两个方法 + 新增 `_flush_deltas` 协程。**能做到完整等价**。
  - **路径 B（引入 textual）**：textual 的 `watch` 反应式系统对高频更新有自动合并，但仍需手动节流；候选 3 的核心是"delta 缓冲 + 定时 flush"，与是否用 textual 无关。**过度**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**A**
- **理由**：16ms 节流是纯逻辑层优化（delta 队列 + asyncio 定时器），与渲染框架无关；textual 的 reactive 系统对此无特殊增益。

### 候选 4：工具调用专属组件分流 + InlineTool/BlockTool 双形态 + 可折叠

- **CodePilot 痛点对应**：痛点 1（无持久化分屏布局，所有信息线性堆叠）+ 痛点 5，`00-baseline` 第 105、121 行；`_panels.py#L45-L80` 工具调用与结果都是一次性 Panel，无"轻量 vs 重量"分流，长输出靠 `max_lines` 硬截断（`_panels.py#L77-L80` `... [N more lines omitted]`）无展开。
- **业界做法**：4/4 项目采用分流 + 双形态 + 折叠——kilocode: `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1889-L1998` `<Switch>`/`<Match>` 分发 + `#L2046-L2124` InlineTool + `#L2220-L2269` BlockTool + `#L2012-L2044` `collapseToolOutput` "Click to expand/collapse"；opencode: `packages/tui/src/routes/session/index.tsx#L2630-L2649` `toolDisplay()` 分流 14 种 + `#L1829-L1905` InlineTool + `#L1987-L2037` BlockTool + `#L1796-L1826` collapseToolOutput；continue: `extensions/cli/src/ui/ToolResultSummary.tsx#L18-L241` 按 toolName 分支（Bash ≤4 行/Subagent ≤20 行/Read 单行摘要）；langcli: `src/tools/<ToolName>/UI.tsx` 每工具一个展示组件 + transcript 默认折叠点击展开。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：
    - **分流 + 双形态**：可在 `_panels.py` 内重构为 `_dispatch_tool_panel(name, args, result)`，按 `name` 路由到 `_build_inline_tool_panel`（Read/Glob/Grep/WebFetch 等单行 + icon + 命令摘要）或 `_build_block_tool_panel`（Shell/Write/Edit/Bash 多行 + 左边框 + 标题），用 Rich Panel 的 `border_style`/`title` 差异化呈现。**完整等价**。
    - **可折叠/展开**：Rich `Console.print` 一次性输出后无法交互展开；折中方案是"截断 + 提示 `输入 /expand <tool_id> 查看完整输出`"，由 slash 命令触发二次打印——这是命令式而非鼠标点击式交互，体验降级但功能等价。**80% 等价**。
  - **路径 B（引入 textual）**：textual 的 `Collapsible` widget + `Tree` 原生支持点击展开/折叠，可完整复现 opencode 的 `collapseToolOutput` "Click to expand" 交互。**完整等价但需重写 `ui/` 全部 7 个文件**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**A**
- **理由**：分流 + 双形态（占业界价值 70%）可零成本用 Rich Panel 差异化实现；可折叠交互虽只能命令式 `/expand`，但与候选 9 的"大输出可折叠"是同一问题，合并到候选 9 一并处理，无需为此单独引入 textual。

### 候选 5：持久化分屏布局（主区 + 侧栏状态栏）

- **CodePilot 痛点对应**：痛点 1（无持久化分屏布局）+ 痛点 2（侧边信息只能顺序滚屏，查看即丢失），`00-baseline` 第 105、109 行；ADR-008 第 53 行明确承认"不支持复杂布局（分屏、侧边栏）"；`ui/` 下 16 处 `console.print` 全部顺序追加，无 `Layout`/`Columns`/`Group` 持久布局；`_print_usage_panel`（`display.py#L187-L243`）每次 `on_usage` 打印面板并随滚屏消失。
- **业界做法**：3/4 项目有分屏——kilocode: `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L1287-L1290` `<box flexDirection="row">` 左侧 scrollbox + footer，右侧 Sidebar，宽屏 `width > 120` 常驻（`session/index.tsx#L312-L318`）；opencode: `packages/tui/src/routes/session/index.tsx#L263` 宽屏侧栏横排 + `#L1329-L1342` 窄屏浮层 + `sidebarVisible()` memo 三态；langcli: `src/ink/termio/dec.ts` alt-screen + ScrollBox 虚拟滚动 + `overlayContext` 浮层栈；continue（反例）：`extensions/cli/src/ui/components/BottomStatusBar.tsx#L50-L95` 仅底部状态栏，无侧栏。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：
    - **底部状态栏**：可用 prompt_toolkit `Application` 全屏模式 + `HSplit`（主区 `Window` + 底部 `Window` 渲染 `FormattedTextControl` 显示 token/上下文/模型名），实现"常驻底部状态栏"。但 prompt_toolkit 全屏模式与 Rich Live 的协作需手工桥接（Rich 渲染到 prompt_toolkit `FormattedTextControl` 的 formatted text）。**50% 等价**（仅底部状态栏，非侧栏）。
    - **完整分屏（主区 + 右侧栏）**：prompt_toolkit `VSplit` 可做左右分栏，但 Rich Live 只能刷新单一可渲染对象，无法在 `VSplit` 的左栏中流式更新——需把 Rich 渲染产物转为 prompt_toolkit formatted text 后塞入 `Window`，性能与体验均劣于 textual。**勉强 30% 等价**。
  - **路径 B（引入 textual）**：textual 的 `App` + `Container` + `CSS` 是终端分屏的原生解决方案，`HSplit`/`VSplit` 等价 + `Reactive` 状态自动同步 + 与 Rich 渲染兼容（textual 内部用 Rich 渲染 widget）。可完整复现 kilocode/opencode 的"宽屏侧栏常驻 + 窄屏浮层"自适应布局。**完整等价**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**B**
- **理由**：候选 5 是 ADR-008 明确承认的劣势点，也是 CodePilot 痛点 1/2 的根因；prompt_toolkit 全屏模式虽能做底部状态栏，但完整分屏（主区 + 侧栏）在 Rich Live + prompt_toolkit 混合下体验严重劣化，textual 是此候选的天然归宿。

### 候选 6：AbortController + MessageAbortedError 静默处理（中断不报错）

- **CodePilot 痛点对应**：痛点 4，`00-baseline` 第 117 行；`_repl.py#L78-L80` `KeyboardInterrupt` 调用 `agent_loop.cancel()` 后 `on_error("操作已中断")`，中断被显示为普通错误面板（`display.py#L245-L248` 红色 Panel）。
- **业界做法**：4/4 项目采用"中断不报错"策略——kilocode: `packages/opencode/src/cli/cmd/tui/app.tsx#L1022` `if (error.name === "MessageAbortedError") return` 静默 + `session/index.tsx#L1708-L1710` 显示 "· interrupted"；opencode: `packages/tui/src/app.tsx#L1021` 不弹错误 toast + `routes/session/index.tsx#L1535-L1556` 消息尾部 "interrupted"；continue: `extensions/cli/src/stream/streamChatResponse.ts#L373-L381` catch 块识别 `AbortError` 返回已累积内容；langcli: `src/hooks/useCancelRequest.ts#L97-L102` abort + 清空工具确认队列，不报错。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：`asyncio.CancelledError` 是独立异常类型，与 `KeyboardInterrupt`/`CodePilotError` 区分。在 `_run_agent_turn` 内单独 `except asyncio.CancelledError` 分支，调用 `display.on_interrupted()`（新增方法，渲染 `Panel("[dim]interrupted[/dim]", border_style="yellow")` 而非红色错误面板）；`display.py` 的 `on_error` 不再处理中断。改动文件：`_repl.py#L78-L80`（异常分支拆分）、`display.py`（新增 `on_interrupted` 方法）。**能做到完整等价**。
  - **路径 B（引入 textual）**：与候选 1 同理，textual 对异常分支处理无特殊增益。**过度**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**A**
- **理由**：`asyncio.CancelledError` 是 Python 标准异常类型，单独 catch 并渲染为黄色"interrupted"面板即可，与是否引入新框架完全无关。

### 候选 7：模态栈/对话框系统（替代 slash 命令视图混在同一流）

- **CodePilot 痛点对应**：痛点 3（无模态/Tab 切换，slash 命令视图与对话混在同一流），`00-baseline` 第 113 行；`_repl.py#L140-L183` 单一 `while True` 循环，`_repl.py#L173-L181` `/` 开头输入走 `_handle_slash_command`，输出通过 `console.print` 追加到同一终端流；`_slash.py#L22-L56` `/help`/`/config`/`/stats` 一次性打印后被后续对话覆盖。
- **业界做法**：3/4 项目有模态栈——kilocode: `packages/opencode/src/cli/cmd/tui/context/sdk.tsx` `DialogProvider` + `useDialog` 提供 dialog 栈，`dialog.replace`/`dialog.clear`/`dialog.stack`；opencode: `packages/tui/src/ui/dialog.tsx#L70-L76` `stack: { element, onClose }[]` + `replace`/`clear` + `modeStack.push("modal")` 切换键位模式；langcli: `src/dialogLaunchers.tsx` `showSetupDialog`+`renderAndRun` + `overlayContext` `useIsOverlayActive`/`useRegisterOverlay` 浮层栈；continue（反例）：`extensions/cli/src/ui/components/ChatScreenContent.tsx#L55-L95` 模态替换 UserInput 而非叠加。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：prompt_toolkit `Application` 全屏模式内置 `Dialog`/`MessageDialog`/`YesNoDialog` 应用级组件，可实现单层模态对话框（ESC 关闭）。把 `/help`/`/config`/`/stats`/`/history`/`/sessions` 改为 prompt_toolkit 全屏 `Dialog`，内容用 Rich 渲染后转为 prompt_toolkit formatted text（或直接用 prompt_toolkit `FormattedTextControl` 渲染 Rich `Console.capture()` 输出）。完整模态栈（多模态叠加）可基于 prompt_toolkit `FloatContainer` + `Float` 的 z-index 实现。**80% 等价**（单层/多层模态均可，但需手工管理栈状态）。
  - **路径 B（引入 textual）**：textual 的 `ModalScreen` + `Screen` 栈是模态系统的原生解决方案，ESC 自动关闭栈顶。**完整等价但需重写 `ui/` 全部 7 个文件**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**A**
- **理由**：prompt_toolkit `Application` 全屏模式 + `Dialog`/`FloatContainer` 已能实现模态栈，对 CodePilot 而言"slash 命令视图改为全屏 Dialog"已解决痛点 3 的 80% 问题（查看不再被覆盖、ESC 关闭返回对话），无需引入 textual。

### 候选 8：语法高亮（tree-sitter / pygments）

- **CodePilot 痛点对应**：维度 11"部分"，`00-baseline` 第 159 行；`diff_view.py` 仅按行首前缀着色（+/−/@@/+++），`_panels.build_tool_result_panel` 无语法高亮；diff 渲染按 `max_lines` 截断（`diff_view.py#L40-L57`）。
- **业界做法**：4/4 项目采用语法高亮——kilocode: `packages/opencode/package.json#L170,L175` `tree-sitter-wasms`/`web-tree-sitter`；opencode: `packages/tui/src/routes/session/index.tsx#L86` `addDefaultParsers` 注册 tree-sitter + `<code filetype={filetype(filePath)} syntaxStyle={syntax()}>`；continue: `extensions/cli/src/ui/SyntaxHighlighter.ts#L89` `createLowlight(common)` + hast 递归 + `tokenColorMap`；langcli: `src/components/Markdown.tsx` `cli-highlight` + `tokenCache` LRU 容量 500。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：Rich 内置 `rich.syntax.Syntax` 类支持 pygments lexer（500+ 语言），CodePilot 已用 Rich 但未启用语法高亮（`display.py` import `Console`/`Live`/`Panel`/`Text` 但未 import `Syntax`）。改动：在 `diff_view._build_diff_text` 中对代码行用 `Syntax(line, lexer="python", theme="monokai")` 渲染，diff 的 +/- 前缀着色与语法高亮可叠加（先去前缀 → Syntax 高亮 → 加回前缀着色）；`_panels.build_tool_result_panel` 对 Read/Bash 等工具结果识别语言并 `Syntax` 渲染。**能做到完整等价**（pygments 与 tree-sitter 在终端渲染场景下视觉差异不大，pygments 已是 Python 生态事实标准）。
  - **路径 B（引入 textual）**：textual 内部用 Rich 渲染，`Syntax` 用法相同，无额外增益。**过度**。
  - **路径 C（不可移植）**：tree-sitter WASM 全语言覆盖是 TS 生态优势，但 Python 生态有 `tree-sitter` Python 绑定 + `py-tree-sitter` 可选；然而对 CodePilot 而言 pygments 已足够，无需跟进 tree-sitter。**思想可借鉴：增量解析与 LRU 缓存**（langcli `tokenCache` LRU 500）。
- **推荐档位**：**A**
- **理由**：Rich `Syntax` + pygments 是 Python 生态事实标准，CodePilot 已用 Rich，启用语法高亮仅需 import `Syntax` 并替换 `Text(line)` 调用，零新依赖。

### 候选 9：大输出可折叠 + 虚拟滚动

- **CodePilot 痛点对应**：痛点 5，`00-baseline` 第 121 行；`_panels.py#L60-L80` 工具结果按 `max_lines` 硬截断，第 77-80 行 `... [N more lines omitted]`；`diff_view.py#L40-L57` 同样硬截断；`display.py#L83` `refresh_per_second=15` 固定未自适应；`display.py#L141` `contextlib.suppress(Exception)` 掩盖渲染异常。
- **业界做法**：4/4 项目采用截断 + 折叠/虚拟滚动组合——kilocode: `packages/opencode/src/cli/cmd/tui/routes/session/index.tsx#L2012-L2044` `collapseToolOutput` "Click to expand/collapse" + `<scrollbox>` `stickyScroll`/`scrollAcceleration`；opencode: `packages/tui/src/routes/session/index.tsx#L1796-L1826` `collapseToolOutput` + `<scrollbox>` `verticalScrollbarOptions`；continue: `extensions/cli/src/ui/ColoredDiff.tsx#L189-L190` `slice(0, 16)` + `... (N more lines)` + `ToolResultSummary.tsx#L74-L116` Bash ≤4 行；langcli: `src/components/StructuredDiff.tsx` + ScrollBox 虚拟滚动 `pendingScrollDelta`/`scrollClampMin/Max`/`stickyScroll`。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：
    - **可折叠/展开**：Rich `Console.print` 一次性输出后无法交互折叠/展开；折中方案是"截断 + slash 命令展开"——`/expand <tool_id>` 触发二次打印完整输出，或 `/view <tool_id>` 进入 prompt_toolkit `Application` 全屏查看模式。**60% 等价**（命令式而非鼠标点击式）。
    - **虚拟滚动**：prompt_toolkit `Application` 全屏 + `BufferControl` + `Window` 可实现虚拟滚动（如 `prompt_toolkit` 的 `search` 与 `buffer` 配合），但需手工实现滚动状态机。**70% 等价**（功能可达成，但开发量大）。
  - **路径 B（引入 textual）**：textual 的 `ScrollableContainer` + `VerticalScrollView` 原生支持虚拟滚动 + 平滑滚动 + `Collapsible` 折叠，开箱即用。**完整等价**。
  - **路径 C（不可移植）**：langcli 自研 yoga TS 端口 + 双缓冲 diff 是 TS 生态特有，Python 生态无等价；**思想可借鉴：`tokenCache` LRU 缓存避免重复语法高亮计算**。
- **推荐档位**：**A**
- **理由**：候选 9 的"可折叠"部分与候选 4 的"可折叠"是同一问题，用 slash 命令 `/expand` + prompt_toolkit `Application` 全屏查看模式可解决 70% 需求；"虚拟滚动"在终端场景下价值有限（终端本身有滚屏缓冲），引入 textual 的 ROI 不足以支撑此单独候选。但若候选 5 已引入 textual，则候选 9 应一并升级为 B 档（共享 textual 的 `ScrollableContainer`）。

### 候选 10：双击 ESC/Ctrl+C 中断 + 输入清空优先

- **CodePilot 痛点对应**：痛点 4，`00-baseline` 第 117 行；`_repl.py#L49-L55` 信号处理器仅设标志，`_repl.py#L147` `KeyboardInterrupt` 仅打印 `[dim]^C[/dim]` 后 `continue`，无"输入框有内容时先清空"逻辑。
- **业界做法**：4/4 项目采用"输入清空优先"或"优先级取消"策略——kilocode: `packages/opencode/src/cli/cmd/run/footer.ts#L552-L560` `handleInputClear` 输入框有内容时先清空中断/退出计数器；opencode: `packages/tui/src/component/prompt/index.tsx#L390-L419` ESC 双击中断 + `enabled: status().type !== "idle"` 守卫；continue: `extensions/cli/src/ui/hooks/useUserInput.ts#L37-L45` Ctrl+C 先 `clearInput()` 再 `process.kill(SIGINT)`；langcli: `src/hooks/useCancelRequest.ts#L97-L110` 优先级 1 有运行中任务 abort + 清空工具确认队列，优先级 2 任务空闲但有排队 pop 队列。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：prompt_toolkit `PromptSession` 已支持 `session.buffer.reset()` 清空输入（`_repl.py#L130-L133` 已持有 `session` 引用）。改动：在 `_repl.py#L146-L148` 的 `KeyboardInterrupt` 处理中先检查 `session.buffer.text` 是否非空，非空则 `session.buffer.reset()` + 打印 `"[dim]输入已清空，再按 Ctrl+C 中断当前任务[/dim]"`，空则触发候选 2 的两段式中断流程。**能做到完整等价**。
  - **路径 B（引入 textual）**：textual 对按键处理更优雅，但候选 10 的核心是"buffer 状态检查 + reset"，prompt_toolkit 已原生支持。**过度**。
  - **路径 C（不可移植）**：无。
- **推荐档位**：**A**
- **理由**：prompt_toolkit `PromptSession.buffer.reset()` 是原生 API，`_repl.py` 已持有 session 引用，改动仅需在 `KeyboardInterrupt` 分支加一层 if 判断。

### 候选 11：独立 Diff Viewer 全屏插件（替代内嵌硬截断）

- **CodePilot 痛点对应**：维度 11"部分"，`00-baseline` 第 159 行；`diff_view.py#L40-L57` 内嵌着色渲染 + 硬截断，无分页/侧并排视图/文件树/hunk 跳转/审查标记。
- **业界做法**：单点创新（kilocode/opencode 全屏插件 + 文件树 + 审查标记；continue/langcli 仅全屏 overlay）——kilocode: `packages/opencode/src/cli/cmd/tui/feature-plugins/system/diff-viewer.tsx#L930-L957` `TuiPlugin` 注册独立路由 `diff` + 19 个 `diff.*` 命令 + `#L663` 全屏浮层 `position="absolute" zIndex={2500}` + `#L664-L836` 三栏布局（头部/主体文件树+patch/底部快捷键）+ `#L91-L113` 双数据源（git 工作树/last-turn）+ `#L358-L371` `reviewedFileNames` 审查标记灰显；opencode: `packages/tui/src/feature-plugins/system/diff-viewer.tsx#L46` 三种来源 + `#L785-L878` 双栏（`DiffViewerFileTree width={32}` + scrollbox patch）+ `#L282-L315` `jumpRelativeHunk` 二分查找 + `#L418-L431` `toggleSelectedFileReviewed`；continue: `extensions/cli/src/ui/DiffViewer.tsx#L32-L62` 全屏 overlay ESC 关闭；langcli: `src/components/StructuredDiff.tsx` 内嵌 + `ColorDiff` NAPI/Rust 加速 + `WeakMap` 缓存。
- **Python 生态等价实现路径**：
  - **路径 A（Rich + prompt_toolkit 渐进增强）**：prompt_toolkit `Application` 全屏 + `HSplit`/`VSplit` 可实现简化版（左侧 `Window` 文件列表 + 右侧 `Window` diff 滚动区 + 底部 `Window` 快捷键提示），diff 内容用 Rich `Syntax` 渲染后转 prompt_toolkit formatted text。但文件树导航 + hunk 跳转（二分查找 `@@` 行）+ 审查标记（灰显已审查文件）+ 19 个 `diff.*` 命令的工作量大，且 prompt_toolkit `Window` 滚动状态管理繁琐。**50% 等价**（功能可达成，但开发量是 textual 的 2-3 倍，体验劣于 textual）。
  - **路径 B（引入 textual）**：textual 的 `Tree` widget（文件树）+ `ScrollableContainer`（diff 滚动）+ `Static`（diff 内容）+ `CSS`（审查标记灰显样式）+ `on_event`（按键导航）是 diff viewer 的天然组件组合，可完整复现 kilocode/opencode 的全屏 diff viewer 体验。**完整等价**。
  - **路径 C（不可移植）**：langcli `ColorDiff` NAPI/Rust 加速是 Node 生态特有；**思想可借鉴：`WeakMap` 缓存 diff 计算结果避免重复计算**。
- **推荐档位**：**B**
- **理由**：候选 11 是 kilocode/opencode 的单点创新（continue/langcli 仅全屏 overlay），核心价值（文件树 + hunk 跳转 + 审查标记 + 多来源切换）依赖 widget 树组合，prompt_toolkit `Application` 全屏虽能做但开发量是 textual 的 2-3 倍且体验劣化，textual 的 `Tree` + `ScrollableContainer` 是此候选的天然归宿。若 CodePilot 评估 diff 审查工作流不是核心场景，可降级为 C 档（仅做 continue 式全屏 overlay），但考虑 CodePilot 已有 `diff_view.py` 与 `undo_tracker`，diff 审查是既定能力，升级为 B 档合理。

---

## 3. 三档推荐汇总表

| 档位 | 数量 | 候选改进点 |
|------|------|-----------|
| **A 档（渐进增强即可）** | **9 条** | 候选 1（AbortController 统一取消）、候选 2（两段式中断确认）、候选 3（SSE 16ms 批处理节流）、候选 4（工具调用专属组件分流 + InlineTool/BlockTool 双形态 + 可折叠）、候选 6（MessageAbortedError 静默处理）、候选 7（模态栈/对话框系统）、候选 8（语法高亮）、候选 9（大输出可折叠 + 虚拟滚动）、候选 10（双击中断 + 输入清空优先） |
| **B 档（必须 textual）** | **2 条** | 候选 5（持久化分屏布局）、候选 11（独立 Diff Viewer 全屏插件） |
| **C 档（不建议跟进）** | **0 条** | 无 |

**关键观察**：11 条候选中 9 条（82%）可 A 档渐进增强覆盖，仅 2 条（18%）需引入 textual。A 档覆盖率高，意味着 CodePilot 当前 Rich + prompt_toolkit 架构仍有大量未挖掘的渐进增强空间。

---

## 4. "是否引入 textual" 倾向性结论

### 倾向性结论：**不引入**

11 条候选中 9 条可 A 档渐进增强覆盖（含候选 4/7/9 等看似需要交互的候选，均可用 prompt_toolkit `Application` 全屏 + slash 命令组合解决 70-80%），仅候选 5（持久化分屏）与候选 11（Diff Viewer 全屏插件）真正需要 textual。引入 textual 意味着 `ui/` 全部 7 个文件重写、与 prompt_toolkit 事件循环协调、失去 Rich Live 与 LLM SSE 流的天然集成，重构成本远超 2 条 B 档候选的收益。建议路径：**先做 9 条 A 档改进，观察痛点 1/2（分屏）与维度 11（diff viewer）是否仍为用户痛点；若仍是，再单独评估引入 textual 或采用 prompt_toolkit `Application` 全屏模式做 50% 等价方案**。

### 3 条最强理由（不引入 textual）

1. **A 档覆盖率 82%，ROI 占优**：9/11 候选用 Rich + prompt_toolkit 渐进增强即可达成完整或 80% 等价（候选 1/2/3/6/8/10 完整等价，候选 4/7/9 80% 等价），无需引入新框架。这 9 条已覆盖 CodePilot 5 痛点中的痛点 4（中断可视化）、痛点 5（大输出硬截断）的全部，以及痛点 3（slash 视图混杂）的 80%。
2. **ADR-008 核心理由仍成立**：ADR-008 第 39 行"textual 与 LLM 流式输出的集成不如 Rich Live 自然"——本次源码复核确认 `display.py#L132-L142` 的 `on_text_delta` + `live.update` + `transient=False` 是当前最简洁的流式渲染路径，textual 下需自建 reactive 桥接 + watch 触发 + `Static.update` 调度，链路更长；ADR-008 第 23 行"prompt_toolkit 专注交互输入"的职责分离在 `_repl.py#L130-L145` 的 `PromptSession` + `prompt_async` 上仍清晰可辨，textual 自带输入处理会破坏这一边界。
3. **重构成本与风险不可接受**：`ui/` 子包 7 个文件（display.py/_live_panel.py/_panels.py/_slash.py/diff_view.py/banner.py/__init__.py）全部需重写为 textual widget 树；textual `App` 全屏 alt-screen 模式会改变 CodePilot 当前"线性滚动缓冲"的根本形态（用户失去终端原生滚屏回看能力）；textual 与 prompt_toolkit 共存时事件循环冲突（textual 自管 asyncio event loop），需二选一——若弃用 prompt_toolkit 则失去 ADR-008 第 31-35 行列出的多行编辑/历史记录/Vi-Emacs 键绑定能力（textual 的 `TextArea` widget 在 Vi 模式与历史持久化上不如 prompt_toolkit 成熟）。

### 3 条最大风险（不引入 textual 的代价）

1. **候选 5 持久化分屏只能做底部状态栏**：prompt_toolkit `Application` 全屏 + `HSplit` 仅能实现"主区 + 底部状态栏"，无法实现 kilocode/opencode 式的"主区 + 右侧栏"横向分屏（Rich Live 与 prompt_toolkit `VSplit` 协作体验劣化）。痛点 1（信息线性堆叠）只能部分缓解，痛点 2（侧边信息查看即丢失）只能通过底部状态栏显示简略信息（token/上下文/模型名），无法显示完整的历史/配置/sessions 侧栏。
2. **候选 11 Diff Viewer 只能简化版**：prompt_toolkit `Application` 全屏可做"文件列表 + diff 滚动区"双栏，但文件树导航（`Tree` widget）、hunk 二分跳转、审查标记灰显、多来源切换（git/branch/last-turn）的开发量是 textual 的 2-3 倍且体验劣化。CodePilot 已有 `diff_view.py` + `undo_tracker`，diff 审查是既定能力，简化版可能无法满足复杂代码审查工作流。
3. **长会话性能退化为命令式交互**：候选 9 虚拟滚动只能用 slash 命令 `/expand <tool_id>` + prompt_toolkit `Application` 全屏查看模式，无法像 textual `ScrollableContainer` 那样平滑滚动；长 diff/长工具输出查看体验劣于 kilocode/opencode 的 `<scrollbox>` `stickyScroll`/`scrollAcceleration`。在长会话（数百轮对话 + 大量工具结果）场景下，用户需频繁切换 slash 命令查看历史输出，体验劣于 textual 的连续滚动。

---

## 5. 与 ADR-008 的对话

### ADR-008 原始论点

ADR-008 第 39 行放弃 textual 的核心理由：**"textual 是全功能 TUI 框架……但对 CodePilot 的'对话式交互'模式过重"**。这一论点包含两个前提：

- **前提 A**：textual 适合"复杂终端应用（如 htop 替代品）"，不适合"对话式交互"。
- **前提 B**：textual 与 LLM 流式输出的集成不如 Rich Live 自然。

### 本次调研对前提的验证

**前提 A 被部分推翻**：本次调研的 4 个同类项目（kilocode/opencode/continue/langcli）**全部**是"对话式交互 + 完整 TUI"组合——kilocode 与 opencode 用 OpenTUI + SolidJS 构建完整 TUI（`packages/opencode/src/cli/cmd/tui/app.tsx#L136-L158`、`packages/tui/src/app.tsx#L194-L206`），continue 用 Ink 6 + React 19（`extensions/cli/src/ui/index.ts#L105-L117`），langcli 自研 ink（`src/ink/ink.tsx#L174-L175`）。4 个项目均实现"对话式交互 + 流式 Markdown + 工具调用展示"且同时拥有完整 TUI 能力（分屏/模态栈/diff viewer）。**"对话式交互"与"完整 TUI"不矛盾**这一前提被 4 个项目共同证伪。

**前提 B 部分仍成立**：本次调研中，opencode/kilocode 的 OpenTUI 通过 `@opentui/solid` 的 `<markdown streaming={true}>` 内置流式（`packages/tui/src/routes/session/index.tsx#L1622`）实现了与 Rich Live 等价的流式集成，证明 TUI 框架可以与 LLM 流式输出自然集成。但这是 OpenTUI 的特有能力（SolidJS 细粒度响应式 + Renderable 直改），**textual 的 reactive 系统在流式集成上的自然度仍不如 Rich Live**——textual 的 `Static.update()` 触发完整 widget 重渲染，而 Rich Live 仅刷新单一可渲染对象。本次源码复核 `display.py#L132-L142` 确认，CodePilot 当前的 `on_text_delta` + `live.update` + `transient=False` 路径在简洁性与自然度上仍优于 textual 的等价实现。

### 结论：前提 A 被推翻，但 ADR-008 决策仍成立

ADR-008 的"对话式交互 + 完整 TUI 不兼容"前提被 4 个同类项目推翻，但**决策本身（不引入 textual）仍成立**，理由如下：

1. **前提 B 仍成立**：textual 与 LLM 流式输出的集成自然度仍不如 Rich Live，CodePilot 当前的 `display.py#L132-L142` 流式路径已是最简。
2. **4 个项目用 TUI 是因为他们要做分屏/模态栈/diff viewer 等复杂交互**——CodePilot 的痛点 1/3/11 确实需要这些，但本次评估显示 11 条候选中 9 条可 A 档渐进增强覆盖（含候选 7 模态栈用 prompt_toolkit `Application` 全屏 + `Dialog`、候选 9 折叠用 slash 命令），仅候选 5（持久化分屏）与候选 11（Diff Viewer 全屏插件）真正需要 textual。
3. **prompt_toolkit `Application` 全屏模式是中间路径**：ADR-008 的二选一（Rich + prompt_toolkit 线性模式 vs textual 全屏 TUI）忽略了 prompt_toolkit 自身也支持 `Application` 全屏模式（`HSplit`/`VSplit`/`FloatContainer`/`Dialog`），可做 50-80% 等价的分屏/模态栈/diff viewer，无需引入 textual。

**建议**：ADR-008 的决策维持不变（不引入 textual），但应在后续 ADR 中补充说明"prompt_toolkit `Application` 全屏模式作为渐进增强路径"——这是 ADR-008 当年未充分评估的中间路径。若未来候选 5（分屏）与候选 11（diff viewer）成为用户强需求，可重新评估是否引入 textual 或采用 prompt_toolkit `Application` 全屏模式的 50% 等价方案。

---

## 附：评估统计

- 评估候选改进点：11 条（来自 `20-cross-project-matrix.md` 第 5 节）
- A 档（渐进增强即可）：9 条（82%）
- B 档（必须 textual）：2 条（18%）
- C 档（不建议跟进）：0 条
- textual 倾向性结论：**不引入**
- 引用源码证据：CodePilot 5 处（`_repl.py`/`display.py`/`_panels.py`/`diff_view.py`/`ADR-008`）+ 4 个项目 30+ 处
