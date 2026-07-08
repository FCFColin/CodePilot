# ADR-021: TUI 演进方向——渐进增强而非引入 textual

## 状态

Superseded by ADR-023

> **被取代说明（2026-07-08，Task 3.2.3）**：本 ADR 推荐的"Rich + prompt_toolkit 渐进增强（落地 9 条 A 档改进）"路线已被 ADR-023 取代。项目完成 Python → TypeScript 全栈迁移后，TUI 层改用 OpenTUI（`@opentui/core` + `@opentui/solid`）+ SolidJS 组件树实现原生渲染（60fps / 原生 Renderable / 原生音频 / MacOSScrollAccel），不再依赖 Rich + prompt_toolkit。ADR-023 的"三态降级"策略（ffi / bun-native / fallback）取代了本 ADR 的 9 条渐进增强 spec。本 ADR 的调研结论（前提 A 被推翻、4 个同类项目"对话式交互 + 完整 TUI"组合）仍为 ADR-023 提供上下文，但具体演进路线以 ADR-023 为准。ADR-008（Rich + prompt_toolkit）作为 Python 时代历史决策保留，TS 迁移后实际 UI 载体见 ADR-023。

> ⚠️ **与 ADR-008 的关系备注（历史）：** 本 ADR 不取代 ADR-008，而是其补充。ADR-008 的决策（Rich + prompt_toolkit，不引入 textual）维持不变；本 ADR 在其基础上明确"渐进增强式 TUI"方向，并记录 ADR-008 前提 A 被推翻、前提 B 仍成立。**注：此备注为本 ADR 被 ADR-023 取代前的历史关系描述，TS 迁移后 ADR-008/021 均不再描述当前实际 UI 载体。**

## 上下文

ADR-008 当年选择 Rich + prompt_toolkit 组合，放弃 textual，论点基于两个前提：**前提 A**——textual 适合"复杂终端应用（如 htop 替代品）"，与 CodePilot 的"对话式交互"模式不兼容；**前提 B**——textual 与 LLM 流式输出的集成不如 Rich Live 自然。两个前提共同支撑了"不引入 textual"的决策，但 ADR-008 第 53 行也明确承认"不支持复杂布局（分屏、侧边栏），但 CodePilot 不需要"。

用户反馈"没有 TUI 是头疼问题"触发了对 4 个同类项目（kilocode / opencode / continue / langcli）的 TUI 调研。调研发现 4 个项目**全部**是"对话式交互 + 完整 TUI"组合（证据见 [99-synthesis-report](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/99-synthesis-report.md) 第 3 节发现 1），均实现流式 Markdown + 工具调用展示 + 分屏/模态栈/diff viewer。**前提 A 被 4 个项目共同证伪**——"对话式交互"与"完整 TUI"并不矛盾。

但 [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 5 节确认**前提 B 仍成立**：`display.py#L132-L142` 的 `on_text_delta` + `live.update` + `transient=False` 仍是当前最简洁的流式渲染路径，textual 下需自建 reactive 桥接 + `Static.update` 调度，链路更长。同时，11 条候选改进点中 9 条（82%）可经 Rich + prompt_toolkit 渐进增强达成完整或 80% 等价（[30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 3 节三档汇总表），仅候选 5（持久化分屏）与候选 11（Diff Viewer 全屏插件）真正需要 textual。基于此，[99-synthesis-report](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/99-synthesis-report.md) 推荐路线 2：Rich + prompt_toolkit 渐进增强。

## 选项

1. **保持现状（不做 TUI 改进）**：维持当前 Rich + prompt_toolkit 线性模式，不落地任何候选改进点。零开发成本，但痛点 4（中断可视化弱）、痛点 5（大输出硬截断）、痛点 3（slash 视图混杂）持续存在，与 4 个同类项目的体验差距随时间扩大，竞品压力下可能被迫紧急重构。

2. **Rich + prompt_toolkit 渐进增强（落地 9 条 A 档改进）**：在现有架构上分批落地 9 条 A 档改进，覆盖 82% 候选改进点，不引入 textual。单条改进改动范围可控（多数在 `ui/` 子包或 `_repl.py` 内），2-3 个迭代周期可完成；候选 5/11 只能做 50% 等价（底部状态栏 + 简化 diff overlay），痛点 1（信息线性堆叠）只能部分缓解。

3. **引入 textual 重构 UI 层（A + B 档 11 条）**：重写 `ui/` 子包全部 7 个文件为 textual widget 树，覆盖 100% 候选改进点。但前提 B 仍成立导致流式体验可能劣化，textual 全屏 alt-screen 改变"线性滚动缓冲"根本形态，与 prompt_toolkit 事件循环冲突需二选一（弃用 prompt_toolkit 则失去多行编辑/历史/Vi-Emacs 键绑定），4-6 个迭代周期的重构成本与长期并行分支风险远超 2 条 B 档候选的收益。

## 决策（草案）

采纳**选项 2：Rich + prompt_toolkit 渐进增强**。

维持 ADR-008 的 Rich + prompt_toolkit 选型不变，但在其基础上明确"渐进增强式 TUI"方向：分批落地 9 条 A 档改进，重点解决中断可视化（候选 1/2/6/10）、流式节流（候选 3）、工具调用分流（候选 4/9）、模态对话框（候选 7）、语法高亮（候选 8）。本 ADR 是 ADR-008 的**补充**而非取代——ADR-008 的决策（Rich + PT，不用 textual）维持，本 ADR 仅记录前提 A 被推翻、前提 B 仍成立，并明确后续演进路径。

## 理由

1. **A 档覆盖率 82%，ROI 占优**：9/11 候选改进点可经 Rich + prompt_toolkit 渐进增强达成完整或 80% 等价（候选 1/2/3/6/8/10 完整等价，候选 4/7/9 80% 等价，证据见 [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 3 节）。这 9 条已覆盖 CodePilot 5 痛点中的痛点 4（中断可视化）全部、痛点 5（大输出硬截断）70%、痛点 3（slash 视图混杂）80%。剩余 2 条 B 档（持久化分屏、Diff Viewer 全屏插件）在当前阶段非阻塞痛点，可观察后再评估。

2. **ADR-008 前提 B 仍成立，无需作废 ADR-008**：[30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 5 节源码复核确认，`display.py#L132-L142` 的 `on_text_delta` + `live.update` + `transient=False` 仍是最简洁的流式渲染路径；textual 的 `Static.update()` 触发完整 widget 重渲染，链路更长。采纳选项 2 维持 ADR-008 决策不变，避免架构震荡，也避免为 2 条 B 档候选付出重构全部 `ui/` 子包的代价。

3. **重构成本与风险可控**：选项 2 单条改进改动范围可控（多数在 `ui/` 子包或 `_repl.py` 内），不引入新框架、不重写 `ui/` 全部 7 文件、不改变"线性滚动缓冲"根本形态、不与 prompt_toolkit 事件循环冲突；而选项 3 的重构成本（4-6 个迭代周期）与风险（流式体验劣化、失去 Vi/Emacs 键绑定、长期并行分支、textual widget 测试基础设施缺失）远超 2 条 B 档候选的收益。

## 后果

### 优势

- **覆盖主要痛点**：9 条 A 档改进落地后，痛点 4（中断可视化）全部解决、痛点 5（大输出硬截断）70% 解决、痛点 3（slash 视图混杂）80% 解决，用户体验对齐 4 个同类项目的主流实践（SSE 16ms batch + AbortController + 两段式中断 + 工具分流 + 模态栈 + 语法高亮）。
- **与现有架构一致**：维持 ADR-008 的 Rich + prompt_toolkit 选型，不引入新框架、不重写 `ui/` 子包、不改变流式渲染路径，`display.py#L132-L142` 的 `on_text_delta` + `live.update` 简洁路径得以保留，与 `_repl.py#L130-L145` 的 `PromptSession` + `prompt_async` 职责分离边界清晰。
- **可分批落地**：9 条 A 档改进相互独立，可按"痛点解决价值 × 实现难度"排期，每条 1-3 天，总计 2-3 个迭代周期；单条改进失败不影响其他改进，回滚成本低。

### 劣势

- **分屏布局只能做底部状态栏**：候选 5（持久化分屏）的 A 档部分仅能实现"主区 + 底部状态栏"（prompt_toolkit `Application` 全屏 + `HSplit`），无法实现 kilocode/opencode 式的"主区 + 右侧栏"横向分屏——Rich Live 与 prompt_toolkit `VSplit` 协作体验劣化。痛点 1（信息线性堆叠）只能部分缓解，痛点 2（侧边信息查看即丢失）只能通过底部状态栏显示简略信息。
- **Diff Viewer 只能简化版**：候选 11 降级为 A 档后，只能用 prompt_toolkit `Application` 全屏 + `HSplit`（文件列表 + diff 滚动区 + 快捷键提示）实现 50% 等价方案，文件树导航（`Tree` widget）、hunk 二分跳转、审查标记灰显、多来源切换的开发量是 textual 的 2-3 倍且体验劣化。
- **长会话性能退化为命令式交互**：候选 9（大输出可折叠 + 虚拟滚动）只能用 slash 命令 `/expand <tool_id>` + prompt_toolkit `Application` 全屏查看模式，无法像 textual `ScrollableContainer` 那样平滑滚动；长 diff/长工具输出查看需频繁切换 slash 命令，体验劣于 kilocode/opencode 的 `<scrollbox>` `stickyScroll`/`scrollAcceleration`。

### 风险与缓解

- **风险 1：渐进增强可能"打补丁式"积累技术债**。9 条改进分散落地，若每条只做最小改动而不重构底层抽象，`ui/` 子包可能演变为多个临时方案的堆叠。
  - **缓解**：每条改进开独立 spec，先设计后实现；spec 中明确"是否引入新的抽象层"（如 `_dispatch_tool_panel`、`_flush_deltas` 协程），避免逐条打补丁。
- **风险 2：B 档 2 条（分屏 / diff viewer）长期不解决可能重新评估 textual**。若路线 2 落地后痛点 1/2 与维度 11 仍是用户强需求，"不引入 textual"的决策可能被动摇。
  - **缓解**：路线 2 全部 9 条 A 档落地后 6-12 个月评估痛点 1/2/11 的实际严重程度；若仍是强需求，再单独评估引入 textual 或采用 prompt_toolkit `Application` 全屏模式做 50% 等价方案，并开新 ADR 决策。
- **风险 3：prompt_toolkit `Application` 全屏模式与 Rich Live 桥接未做 POC**。候选 4/5/7/9 均依赖 prompt_toolkit `Application` 全屏模式与 Rich Live 的桥接（Rich 渲染产物转 prompt_toolkit formatted text），[99-synthesis-report](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/99-synthesis-report.md) 第 7 节局限性第 5 条明确指出此桥接未做 POC 验证。
  - **缓解**：在 `enhance-rich-pt-statusbar` spec 中先做 1 天 POC 验证桥接路径（Rich `Console.capture()` → prompt_toolkit `FormattedTextControl`）；若 POC 失败，候选 5/7/9 降级为纯 Rich Live + slash 命令方案，重新评估覆盖率。

## 与 ADR-008 的关系

本 ADR **不取代 ADR-008，而是其补充**。ADR-008 的决策（Rich + prompt_toolkit，不引入 textual）维持不变。本 ADR 在 ADR-008 基础上做两点补充：（1）记录 ADR-008 前提 A（"对话式交互与完整 TUI 不兼容"）被 4 个同类项目（kilocode/opencode/continue/langcli）共同推翻，"对话式交互"不再构成不做 TUI 的充分理由；（2）确认 ADR-008 前提 B（"textual 与 LLM 流式集成不如 Rich Live 自然"）仍成立，并据此明确"渐进增强式 TUI"方向——通过 9 条 A 档改进在不引入 textual 的前提下覆盖 82% 候选改进点。ADR-008 第 53 行"不支持复杂布局（分屏、侧边栏），但 CodePilot 不需要"的判断被本 ADR 部分修订：CodePilot 需要 TUI 增强，但通过 Rich + prompt_toolkit 渐进增强即可达成主要目标，分屏/diff viewer 全屏插件保留为 B 档待评估项。

## 后续 spec

按 [99-synthesis-report](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/99-synthesis-report.md) 第 6 节建议，9 个后续 spec 按优先级排序（A 档 7 个优先 + B 档 2 个待评估）：

1. **`enhance-rich-pt-streaming`**（**首个推荐 spec**）—— 实现 SSE 16ms batch + AbortController 取消（候选 1 + 候选 3 合并），把 `display.py#L132-L142` 的"每 delta 重建 panel"改为"delta 队列 + 16ms flush + 单次 panel 重建"，并把 `_repl.py#L49-L55` 的标志位替换为 `asyncio.CancelledError` 真正中断 LLM 请求与工具执行。
2. **`enhance-rich-pt-interrupt`** —— 两段式中断确认 + 状态栏提示 + MessageAbortedError 静默处理（候选 2 + 候选 6 + 候选 10），首次 Ctrl+C + 5s 定时器 + Rich Live 提示 + 输入清空优先 + 黄色 "interrupted" 面板。
3. **`enhance-rich-pt-tool-display`** —— 工具调用专属组件分流 + InlineTool/BlockTool 双形态 + `/expand` 命令展开（候选 4 + 候选 9），`_panels.py` 重构为 `_dispatch_tool_panel`，Read/Glob/Grep 单行 inline，Shell/Write/Edit 多行 block，`/expand <tool_id>` 二次打印完整输出。
4. **`enhance-rich-pt-statusbar`** —— 常驻底部状态栏（候选 5 的 A 档部分），用 prompt_toolkit `Application` 全屏 + `HSplit` + 底部 `FormattedTextControl` 显示 token/上下文/模型名，替代一次性 `_print_usage_panel`；本 spec 内含 1 天 POC 验证 Rich Live ↔ prompt_toolkit 桥接路径。
5. **`enhance-rich-pt-syntax`** —— 语法高亮（候选 8），Rich `Syntax` + pygments 在 `diff_view._build_diff_text` 与 `_panels.build_tool_result_panel` 中启用，零新依赖。
6. **`enhance-rich-pt-modal`** —— 模态栈/对话框系统（候选 7），`/help`/`/config`/`/stats`/`/history`/`/sessions` 改为 prompt_toolkit `Application` 全屏 `Dialog`，ESC 关闭返回对话，不污染主对话流。
7. **`enhance-rich-pt-diff-overlay`** —— 简化版 Diff Viewer 全屏 overlay（候选 11 的降级版，B 档降级为 A 档），prompt_toolkit `Application` 全屏 + `HSplit`（文件列表 + diff 滚动区 + 快捷键提示），ESC 关闭，先做 50% 等价方案。
8. **（待评估）`textual-split-layout`** —— 持久化分屏布局（候选 5 的 B 档完整版），仅在路线 2 落地后痛点 1/2 仍为用户强需求时评估，引入 textual `App` + `Container` + `CSS` 实现宽屏侧栏常驻 + 窄屏浮层。
9. **（待评估）`textual-diff-viewer`** —— 独立 Diff Viewer 全屏插件（候选 11 的 B 档完整版），仅在路线 2 落地后维度 11 仍为用户强需求时评估，textual `Tree` + `ScrollableContainer` + `Static` 实现文件树导航 + hunk 跳转 + 审查标记。

## 参考

- [ADR-008: 使用 Rich + Prompt Toolkit 构建 CLI 界面](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md)
- [综合调研报告](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/99-synthesis-report.md)
- [适用性评估](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md)
- [跨项目对比矩阵](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/20-cross-project-matrix.md)
