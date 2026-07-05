# CodePilot 当前 UI 基线

> 本文档为后续调研 kilocode / opencode / continue / langcli 四个参考 CLI 项目 TUI 实现的对比锚点。
> 仅描述 CodePilot 当前现状，不做任何改进建议。所有结论引用具体文件路径 + 行号。
> 调研日期：2026-07-05。

---

## 1. 当前 UI 架构总览

CodePilot 的 UI 采用 **Rich（渲染）+ prompt_toolkit（输入）** 的非完整 TUI 方案，二者职责严格分离：

- **Rich** 负责所有终端渲染：Markdown、语法高亮、Panel 面板、Live 流式输出、Console 统一输出。`ui/` 子包是 `src/` 中**唯一**允许通过 `rich Console` 输出的子包（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L9) 第 9 行模块 docstring 明确声明）。
- **prompt_toolkit** 负责交互输入：`PromptSession` 提供多行编辑、历史记录、异步 prompt。输入循环位于 `_repl.py`，与渲染层完全解耦。

该决策记录于 ADR-008，核心决策与理由直接引用如下：

- 决策原文："选择 **Rich + Prompt Toolkit** 组合方案。"（[008-rich-prompt-toolkit.md](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L19) 第 19 行）
- 职责分离理由："Rich 专注终端渲染（Markdown、语法高亮、表格、进度条），prompt_toolkit 专注交互输入（多行编辑、历史记录、自动补全），各司其职，不互相干扰。"（[008-rich-prompt-toolkit.md](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L23) 第 23 行）
- 拒绝 textual 的理由："textual 是全功能 TUI 框架……但对 CodePilot 的'对话式交互'模式过重，且与 LLM 流式输出的集成不如 Rich Live 自然。"（[008-rich-prompt-toolkit.md](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L39) 第 39 行）
- 明确的劣势承认："不支持复杂布局（分屏、侧边栏），但 CodePilot 不需要"（[008-rich-prompt-toolkit.md](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L53) 第 53 行）—— 此句是后续痛点分析的关键锚点。

架构特征：**无全屏 TUI、无布局管理器、无 widget 树**。所有输出以"顺序 print + 临时 Live 区块"方式流入终端，终端本身只作为线性滚动缓冲区。

---

## 2. ui/ 子包文件职责表

`ui/` 子包共 7 个文件，全部围绕 Rich 渲染组织（[__init__.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/__init__.py) 仅再导出 4 个公共符号，第 9-12 行）：

| 文件 | 职责（一句话） |
|------|---------------|
| [__init__.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/__init__.py) | 子包入口，再导出 `DisplayManager` / `show_banner` / `render_diff` / `render_new_file` 四个公共符号，声明 ui/ 为唯一 Rich 输出出口。 |
| [display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py) | `DisplayManager` 类，实现 `agent.loop.UICallback` Protocol，管理 Live 流式状态、累计 token、把所有回调事件分发到 `_panels` / `_slash`。 |
| [_live_panel.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_live_panel.py) | `AssistantLivePanel` 类，封装 `rich.live.Live` 的启动/更新/停止，专注 assistant 流式回复面板。 |
| [_panels.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_panels.py) | 面板构建辅助函数：`build_tool_call_panel` / `build_tool_result_panel` / `build_error_panel` / `build_user_input_panel` 等，从 display.py 抽取以减小体积。 |
| [_slash.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_slash.py) | Slash 命令渲染：`show_stats` / `show_config` / `show_history` / `show_help` / `show_sessions`，DisplayManager 委托调用。 |
| [diff_view.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/diff_view.py) | Diff 着色显示：用 `difflib` 生成 unified diff，按行首前缀着色（+/−/@@/+++），支持行数截断。 |
| [banner.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/banner.py) | 启动 banner：ASCII art、版本号、Provider、Workspace、安全状态、slash 命令列表（monokai 风格）。 |

注意：`DisplayManager` 内部自带一份 Live 流式逻辑（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L73) 第 73-126 行 `_start_live` / `_stop_live` / `_build_assistant_panel`），与独立的 `_live_panel.py` 的 `AssistantLivePanel`（[_live_panel.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_live_panel.py#L16) 第 16-107 行）**逻辑重复**——后者是抽取版本，但 display.py 仍内联持有自身实现，二者未合并。

---

## 3. REPL 输入循环

REPL 主循环位于 [_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/../_repl.py)（`src/codepilot/_repl.py`），从 `app.py` 独立出来（[app.py](file:///d:/Project/编码智能体CLI/src/codepilot/app.py#L26) 第 26-30 行 import `run_repl` / `resume_from_history`）。

**输入循环结构**（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L107) `run_repl` 第 107-185 行）：

- 入口先打印 banner 并连接 MCP（第 109-127 行）。
- 判断 `sys.stdin.isatty()`（第 129 行）：TTY 下创建 `PromptSession(history=FileHistory(...))`，非 TTY 走 `sys.stdin.readline` 退化路径（第 130-135、152-161 行）。
- 主 `while True` 循环（第 140-183 行）：检查 `_graceful_shutdown` 标志 → `session.prompt_async(_PROMPT_TEXT)`（第 145 行，提示符 `"You › "` 见第 29 行）→ 空输入跳过 → 超长（>50000 字符，第 32 行）拒绝 → `/` 开头走 `_handle_slash_command`（第 173-181 行）→ 否则 `_run_agent_turn`（第 183 行）。

**信号处理**（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L45) `_setup_repl_signals` 第 45-55 行）：

- 注册 `SIGINT` 与 `SIGTERM` 处理器，仅设置 `app._graceful_shutdown = True` 标志（第 51 行），**不抛异常、不立即中断**。
- 循环顶部在第 141 行检测该标志后才退出，意味着信号触发后仍要等到当前 `prompt_async` 返回才能退出。
- `KeyboardInterrupt` 在 `prompt_async` 处被捕获并打印 `[dim]^C[/dim]` 后 `continue`（第 146-148 行）；在 `_run_agent_turn` 内被捕获后调用 `agent_loop.cancel()` 并 `on_error("操作已中断")`（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L78) 第 78-80 行）。

**历史文件**（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L34) 第 34-42 行）：

- 历史文件路径惰性初始化为 `~/.codepilot_history`（第 41 行），由 `FileHistory` 加载（第 133 行）。
- 若 `PromptSession` 创建失败（`OSError`）则退化为无历史会话（第 134-135 行）。

**退出清理**（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L87) `_cleanup_repl` 第 87-104 行）：保存会话 → 断开 MCP → 关闭 RepoMapper，均用 try/except 包裹仅 warning 不阻断。

---

## 4. 流式渲染管线

流式渲染由 `DisplayManager` 主导，衔接 LLM SSE 流到 Rich Live 的管线如下：

**触发入口**：`AgentLoop` 通过 `UICallback` Protocol 调用 `on_text_delta` / `on_thinking_delta`（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L132) 第 132-154 行）。

**Live 生命周期**（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L73) 第 73-103 行）：

- `_start_live`（第 73-86 行）：首次收到 delta 时懒启动 Live，关键参数：
  - `refresh_per_second=15`（第 83 行）——固定刷新率，未配置化。
  - `transient=False`（第 84 行）——Live 停止后**保留**最终面板在终端，不擦除。
  - `console=self.console`（第 82 行）——复用 DisplayManager 的 Console。
- `_stop_live`（第 88-102 行）：先 `live.update(最终面板)` 再 `live.stop()`，确保最终态可见；异常时强制 `stop()` 并吞掉异常；非 TTY 下改为 `console.print` 一次性输出（第 98-99 行）。

**delta 累积与更新**（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L132) 第 132-142 行）：

- `on_text_delta`：`self._current_text += text`（第 136 行）→ 若 Live 未启动则 `_start_live` → `live.update(_build_assistant_panel())`，用 `contextlib.suppress(Exception)` 包裹（第 141 行）防止刷新异常中断流。
- `on_thinking_delta`：同上累积到 `_current_thinking`，受 `config.show_thinking` 开关控制（第 146 行）。

**面板构建**（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L104) `_build_assistant_panel` 第 104-126 行）：

- 思考文本（`dim italic`）与正文文本用 40 个 `─` 分隔线隔开（第 112 行）。
- 空内容时显示 `...` 占位（第 118 行）。
- 整体包裹在 `Panel(title="Assistant", border_style="green")`（第 121-126 行）。

**与其他事件的衔接**：所有非流式回调（`on_tool_call` / `on_tool_result` / `on_usage` / `on_error` / `on_turn_end`）均**先调用 `_stop_live()`** 再 `console.print`（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L158) 第 158、165、184、247、251 行）。即流式输出遇到任何其他事件都会被强制终止并固化，然后顺序追加新面板。

**重复实现**：`_live_panel.py` 的 `AssistantLivePanel`（[_live_panel.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_live_panel.py#L16) 第 16-107 行）提供等价能力，参数完全一致（`refresh_per_second=15`、`transient=False`，第 37-38 行），但当前 `DisplayManager` 未使用它，二者并存。

---

## 5. 当前 UI 的 5 条具体痛点

### 痛点 1：无持久化分屏布局，所有信息线性堆叠

ADR-008 第 53 行明确承认"不支持复杂布局（分屏、侧边栏）"（[008-rich-prompt-toolkit.md](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L53)）。代码层面，`ui/` 下 `console.print(` 共 16 处（display.py 8 处、_slash.py 7 处、banner.py 1 处），全部为顺序追加，无任何 `Layout` / `Columns` / `Group` 持久布局。`DisplayManager` 在每次非流式事件中先 `_stop_live()` 再 `console.print`（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L158) 第 158、165、184、247、251 行），导致 assistant 回复、工具调用、工具结果、token 用量面板**全部纵向堆叠**，无主区/侧栏之分，用户无法同时观察对话与上下文指标。

### 痛点 2：侧边信息（token/上下文/历史）只能顺序滚屏，查看即丢失

`_print_usage_panel`（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L187) 第 187-243 行）每次 `on_usage` 都打印一个 Token Usage 面板并随滚屏消失；`/stats`、`/config`、`/history`、`/sessions` 同样在 `_slash.py` 中一次性 `console.print`（[_slash.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_slash.py#L56) 第 56 行 `show_stats` 末尾 print）。由于无持久状态栏、无固定侧栏，用户查看这些信息后必须向上翻屏，且新一轮对话会立刻把它们推出可视区。无任何"常驻状态行"展示当前 token/上下文利用率/模型名。

### 痛点 3：无模态/Tab 切换，slash 命令视图与对话混在同一流

REPL 是单一线性 `while True` 循环（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L140) 第 140-183 行），`/` 开头输入走 `_handle_slash_command`（第 173-181 行），其输出仍通过 DisplayManager 的 `console.print` 追加到同一终端流。没有"帮助页""配置页""历史页"的独立模态或 Tab 视图——`/help`、`/config`、`/stats` 的渲染结果（[_slash.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_slash.py#L22) 第 22-56 行等）一旦打印就被后续对话覆盖，用户无法在"查看历史"与"继续对话"之间切换。

### 痛点 4：中断可视化弱，仅标志位 + 暗色文字

`_setup_repl_signals` 的信号处理器仅设置 `app._graceful_shutdown = True` 标志（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L51) 第 51 行），无任何视觉反馈。`KeyboardInterrupt` 在 prompt 处仅打印 `[dim]^C[/dim]`（第 147 行），在 agent turn 中打印 `on_error("操作已中断")`（第 80 行）——后者只是一个普通错误面板（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L245) 第 245-248 行，红色 Panel）。无"正在取消…"的进度提示、无正在运行的工具调用被高亮中断、无 spinner 状态切换。用户按下 Ctrl+C 后无法直观看到中断进度。

### 痛点 5：大输出依赖硬截断，无虚拟滚动与性能保护

工具结果在 `_panels.build_tool_result_panel` 中按 `max_lines` 硬截断，超出部分显示 `... [N more lines omitted]`（[_panels.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_panels.py#L60) 第 60-80 行，第 77-80 行截断提示）。diff 渲染同样在 `diff_view._build_diff_text` 中按 `max_lines` 截断（[diff_view.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/diff_view.py#L40) 第 40-57 行）。Live 刷新率固定 `refresh_per_second=15`（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L83) 第 83 行、[_live_panel.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_live_panel.py#L37) 第 37 行），未根据输出体积自适应。长输出既无法在终端内滚动查看被截断部分，也无法分页；大量 delta 高频更新时无节流退化策略，依赖 `contextlib.suppress(Exception)`（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L141) 第 141 行）掩盖可能的渲染异常。

---

## 6. 当前 UI 的 3 条不可放弃能力（硬约束）

任何推荐方案必须保留以下能力（均以代码为证，当前已实现）：

### 不可放弃 1：流式 Markdown/思考文本渲染（Live + delta 累积）

`DisplayManager.on_text_delta` / `on_thinking_delta` 通过 `rich.live.Live` 实时累积渲染 assistant 回复与思考过程（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L132) 第 132-154 行），`_build_assistant_panel` 支持思考与正文分区显示（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L104) 第 104-126 行），`transient=False` 保证最终态固化（第 84 行）。任何新方案必须保留 LLM SSE 流式增量渲染 + 思考/正文分区 + 最终态持久化的能力。

### 不可放弃 2：多行输入 + 持久化历史记录（PromptSession + FileHistory）

`_repl.py` 使用 `prompt_toolkit.PromptSession(history=FileHistory("~/.codepilot_history"))` 提供多行编辑与跨会话历史（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L130) 第 130-133 行），`prompt_async` 实现异步非阻塞输入（第 145 行）。ADR-008 第 31-35 行将多行编辑、历史记录、Vi/Emacs 键绑定列为 prompt_toolkit 的核心价值（[008-rich-prompt-toolkit.md](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L31) 第 31-35 行）。任何新方案必须保留多行编辑、跨会话历史、异步输入、Vi/Emacs 键绑定支持。

### 不可放弃 3：斜杠命令系统 + 面板化结构化输出

`/` 开头输入路由到 `_handle_slash_command`（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L173) 第 173-181 行），由 `SlashCommandHandler.handle` 分发，渲染委托给 `_slash.py` 的 `show_stats` / `show_config` / `show_history` / `show_help` / `show_sessions`（[_slash.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_slash.py#L22) 第 22-56 行及之后），所有输出通过 Rich `Panel` 结构化呈现（如 `show_stats` 末尾 `Panel(content, title="Stats", border_style="cyan")`，第 56 行）。工具调用与结果同样面板化（[_panels.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_panels.py#L45) 第 45-80 行）。任何新方案必须保留斜杠命令体系与 Panel 化的结构化输出风格。

---

## 7. 与 12 调研维度的对应

> 说明：本调研的 `spec.md`（含"调研维度"一节）尚未创建，`docs/research/` 目录此前不存在。下表所列 12 个维度为依据本基线痛点、ADR-008 劣势条目及 TUI 调研通用语境**推断**的维度集合，待 `spec.md` 落地后以此表对齐校准。状态分三档：**已具备 / 部分 / 缺失**。

| # | 调研维度 | CodePilot 当前状态 | 证据 |
|---|---------|-------------------|------|
| 1 | TUI 框架/技术栈 | 已具备（非完整 TUI） | Rich + prompt_toolkit 组合，ADR-008 第 19 行（[008](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L19)）；无 textual/widget 树 |
| 2 | 持久化分屏布局（主区+侧栏） | 缺失 | ADR-008 第 53 行明确不支持（[008](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L53)）；全为顺序 print |
| 3 | 流式 Markdown/文本渲染 | 已具备 | `on_text_delta` + Live，display.py 第 132-142 行（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L132)） |
| 4 | 多行输入 + 历史记录 | 已具备 | `PromptSession` + `FileHistory`，_repl.py 第 130-133 行（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L130)） |
| 5 | 键绑定（Vi/Emacs） | 部分 | ADR-008 第 35 行列为理由（[008](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md#L35)），但 `_repl.py` 第 133 行 `PromptSession` 未显式配置 `vi_mode`/`emacs_mode`，依赖 prompt_toolkit 默认 |
| 6 | 斜杠命令系统 | 已具备 | `_handle_slash_command` 路由 + `_slash.py` 渲染，_repl.py 第 173-181 行（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L173)） |
| 7 | 模态/Tab/多窗口切换 | 缺失 | 单一 `while True` 循环，无模态栈，_repl.py 第 140-183 行（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L140)） |
| 8 | 中断/取消可视化 | 部分 | 信号处理器仅设标志，_repl.py 第 49-55 行（[_repl.py](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L49)）；仅 `^C` 暗色文字与错误面板，无进度反馈 |
| 9 | 滚动与历史回看 | 缺失 | 依赖终端原生滚屏；输出截断后无回看，_panels.py 第 77-80 行（[_panels.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_panels.py#L77)） |
| 10 | 工具调用与结果展示 | 已具备 | `build_tool_call_panel` / `build_tool_result_panel`，_panels.py 第 45-80 行（[_panels.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_panels.py#L45)） |
| 11 | Diff/文件预览 | 部分 | `diff_view.py` 着色渲染但硬截断（[diff_view.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/diff_view.py#L40) 第 40-57 行），无分页/侧并排视图 |
| 12 | 状态栏（token/成本/上下文） | 部分 | `_print_usage_panel` 提供数据但为一次性面板而非常驻状态栏（[display.py](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L187) 第 187-243 行） |

**汇总**：已具备 5 项（1、3、4、6、10），部分 4 项（5、8、11、12），缺失 3 项（2、7、9）。此分布即为后续与 4 个参考 CLI 项目对比的锚点。

---

## 附：关键统计

- `ui/` 下 `Live(` 调用：2 处（[display.py:80](file:///d:/Project/编码智能体CLI/src/codepilot/ui/display.py#L80)、[_live_panel.py:34](file:///d:/Project/编码智能体CLI/src/codepilot/ui/_live_panel.py#L34)），参数一致，逻辑重复未合并。
- `PromptSession(` 调用：2 处（[_repl.py:133](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L133)、[_repl.py:135](file:///d:/Project/编码智能体CLI/src/codepilot/_repl.py#L135) 退化分支），均在 `_repl.py`，`ui/` 内无 PromptSession。
- `ui/` 下 `console.print(` 调用：16 处（display.py 8、_slash.py 7、banner.py 1），全部顺序输出。
- `ui/` 文件数：7 个（`__init__.py` / `display.py` / `_live_panel.py` / `_panels.py` / `_slash.py` / `diff_view.py` / `banner.py`）。
