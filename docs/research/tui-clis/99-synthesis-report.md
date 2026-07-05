# CodePilot TUI 调研综合报告

> 本报告基于 6 份调研交付物（基线 + 4 项目调研 + 横向矩阵 + 适用性评估），回答"CodePilot 该不该做 TUI、做到什么程度"，并给出 3 个可选演进路线与推荐。
> 调研日期：2026-07-05。

---

## 1. 摘要

**该做 TUI，但要做"渐进增强式 TUI"，不做完整 TUI 重构**。CodePilot 应在现有 Rich + prompt_toolkit 架构上落地 9 条 A 档改进（覆盖 82% 候选改进点），重点解决中断可视化、流式节流、工具调用分流、模态对话框、语法高亮、AbortController 取消等痛点；**不引入 textual**——仅 2 条候选（持久化分屏、Diff Viewer 全屏插件）真正需要 textual，重构成本与风险（重写 `ui/` 全部 7 文件、失去 Rich Live 流式自然度、与 prompt_toolkit 事件循环冲突）远超收益。

---

## 2. 调研全景

本次调研围绕"CodePilot 是否需要 TUI 化"展开，6 份交付物构成完整证据链：

- **基线**：[00-baseline](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/00-baseline-codepilot.md) —— 锚定 CodePilot 当前 Rich + prompt_toolkit 非完整 TUI 现状，识别 5 痛点（线性堆叠/侧边信息丢失/无模态/中断可视化弱/硬截断）与 3 不可放弃能力（流式渲染/多行输入+历史/slash+面板化）。
- **kilocode 调研**：[10-kilocode](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/10-kilocode.md) —— opencode fork，OpenTUI + SolidJS，改造重点为 footer 多态切换（9 视图）与 diff viewer 全屏插件（文件树 + 审查标记）。
- **opencode 调研**：[11-opencode](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md) —— OpenTUI + SolidJS，14+ Provider 嵌套，SSE 16ms 批处理 + `batch()` 合并渲染，ESC 双击中断 + 状态栏提示。
- **continue 调研**：[12-continue](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/12-continue.md) —— Ink 6 + React 19，`<Static>` 拆分让历史脱离 reconciler 实现万行不卡，自研 TextBuffer 603 行覆盖多行/Emacs/bracketed paste/图片粘贴。
- **langcli 调研**：[13-langcli](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/13-langcli.md) —— 自研 ink 18130 行（react-reconciler + 自研 yoga TS + 自研 termio），双缓冲 diff + BSU/ESU 原子刷新，但自研内核零测试是高风险反模式。
- **横向对比矩阵**：[20-matrix](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/20-cross-project-matrix.md) —— 12 维度 × 4 项目对比，提炼 8 条共识（SSE 16ms / AbortController / 工具分流 / 语法高亮 / 两段式中断 / Yoga / 渲染测试 / 模态栈）与 4 条反模式。
- **适用性评估**：[30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) —— 11 候选改进点逐条 A/B/C 分档，结论：A 档 9 条（82%）、B 档 2 条（18%）、C 档 0 条，倾向"不引入 textual"。

---

## 3. 核心发现

### 发现 1：4 个同类项目都是"对话式交互 + 完整 TUI"，推翻 ADR-008 前提 A

- **证据**：
  - [10-kilocode](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/10-kilocode.md) 维度 1/2：OpenTUI + SolidJS 完整 TUI，`packages/opencode/src/cli/cmd/tui/app.tsx#L136-L158` `targetFps: 60` 渲染器。
  - [11-opencode](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md) 维度 1/2：OpenTUI 0.3.4 + SolidJS 1.9.10，`packages/tui/src/app.tsx#L194-L206` `createCliRenderer`。
  - [12-continue](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/12-continue.md) 维度 1/2：Ink 6 + React 19，`extensions/cli/src/ui/index.ts#L105-L117` `render(...)`。
  - [13-langcli](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/13-langcli.md) 维度 1/2：自研 ink，`src/ink/ink.tsx#L174-L175` 双缓冲 + `src/ink/reconciler.ts` ConcurrentRoot。
  - [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 5 节：前提 A 被部分推翻——4 个项目均实现"对话式交互 + 流式 Markdown + 工具调用展示"且同时拥有完整 TUI 能力。
- **对 CodePilot 的启示**：ADR-008 当年"对话式交互与完整 TUI 不兼容"的判断在 4 个同类项目面前已被证伪，"对话式交互"不构成不做 TUI 的充分理由。但 [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 同时指出：决策本身（不引入 textual）仍成立，因为前提 B（textual 与 LLM 流式集成不如 Rich Live 自然）依然有效，且 9/11 改进点可渐进增强达成。

### 发现 2：SSE 16ms batch + AbortController 是 4/4 共识

- **证据**：
  - [10-kilocode](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/10-kilocode.md) 维度 7：`packages/opencode/src/cli/cmd/tui/context/sdk.tsx#L46-L72` 16ms 内事件合并为单次 `batch()` flush + `packages/opencode/src/cli/cmd/run/footer.ts#L462-L491` `append()` `queueMicrotask` 合并；`AbortController` 顶层 + SSE 专用（`sdk.tsx#L21`、`sdk.tsx#L75`）。
  - [11-opencode](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md) 维度 7：`packages/tui/src/context/sdk.tsx#L68-L80` `setTimeout(flush, 16)` + `batch(() => emitter.emit("event", event))`；`packages/tui/src/component/prompt/index.tsx#L412-L415` `sdk.client.session.abort({sessionID})`。
  - [12-continue](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/12-continue.md) 维度 7：`<Static>` + `PENDING_ITEMS_COUNT=1` 等价节流；`extensions/cli/src/ui/hooks/useChat.ts#L304-L305` `new AbortController()` 透传 `streamChatResponse` 与 `withExponentialBackoff`。
  - [13-langcli](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/13-langcli.md) 维度 7：`src/ink/constants.ts#L2` `FRAME_INTERVAL_MS = 16` + `src/hooks/useCancelRequest.ts#L48` `abortSignal` 透传 LLM 请求与工具执行。
  - [20-matrix](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/20-cross-project-matrix.md) 共识 1/2：4/4 项目采用 AbortController，3/4 项目直接采用 16ms 节流。
- **对 CodePilot 的启示**：CodePilot 当前 `_repl.py#L49-L55` 信号处理器仅设 `_graceful_shutdown = True` 标志不真正 abort，`display.py#L132-L142` 每个 delta 都 `live.update`（虽 Rich Live 内部 `refresh_per_second=15` 节流但仍每次重建 panel），是 4/4 共识下的明显落后。这两条是 A 档改进中 ROI 最高的两条，应优先落地。

### 发现 3：9/11 改进点可经 Rich + prompt_toolkit 渐进增强达成（82% 覆盖率）

- **证据**：
  - [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 3 节三档汇总表：A 档 9 条（候选 1/2/3/4/6/7/8/9/10）、B 档 2 条（候选 5/11）、C 档 0 条。
  - A 档完整等价 6 条：候选 1（AbortController，`asyncio.CancelledError` 等价）、候选 2（两段式中断，prompt_toolkit + asyncio 定时器 + Rich Live 提示）、候选 3（SSE 16ms，delta 队列 + `asyncio.sleep(0.016)`）、候选 6（MessageAbortedError 静默，单独 `except asyncio.CancelledError`）、候选 8（语法高亮，Rich `Syntax` + pygments 零新依赖）、候选 10（输入清空优先，`PromptSession.buffer.reset()` 原生 API）。
  - A 档 80% 等价 3 条：候选 4（工具分流 + 双形态完整、可折叠降级为 slash 命令）、候选 7（模态栈用 prompt_toolkit `Application` 全屏 + `Dialog`）、候选 9（可折叠用 `/expand` 命令、虚拟滚动用 `Application` 全屏查看）。
- **对 CodePilot 的启示**：CodePilot 当前架构仍有大量未挖掘空间。9 条 A 档改进覆盖了 5 痛点中的痛点 3（slash 视图混杂）80%、痛点 4（中断可视化）全部、痛点 5（大输出硬截断）70%，ROI 占优。仅痛点 1（持久化分屏）与痛点 11（Diff Viewer 全屏插件）需引入 textual，但二者在 CodePilot 当前阶段并非阻塞痛点。

### 发现 4：textual 不引入的 3 理由（A 档覆盖率 82% / ADR-008 前提 B 仍成立 / 重构成本不可接受）

- **证据**：
  - [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 4 节倾向性结论：**不引入**，3 条最强理由：
    1. A 档覆盖率 82%，9/11 候选用 Rich + prompt_toolkit 渐进增强即可达成完整或 80% 等价，已覆盖痛点 4/5 全部及痛点 3 的 80%。
    2. ADR-008 第 39 行"textual 与 LLM 流式输出的集成不如 Rich Live 自然"仍成立——`display.py#L132-L142` 的 `on_text_delta` + `live.update` + `transient=False` 是当前最简洁的流式渲染路径，textual 下需自建 reactive 桥接 + `Static.update` 调度，链路更长。
    3. 重构成本不可接受：`ui/` 子包 7 个文件全部重写、textual 全屏 alt-screen 改变"线性滚动缓冲"根本形态、textual 与 prompt_toolkit 事件循环冲突需二选一（弃用 prompt_toolkit 则失去多行编辑/历史/Vi-Emacs 键绑定）。
  - [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 5 节与 ADR-008 的对话：前提 A 被推翻但决策仍成立，prompt_toolkit `Application` 全屏模式是 ADR-008 当年未充分评估的中间路径。
- **对 CodePilot 的启示**：textual 在 Python 生态虽是终端分屏原生方案，但与 CodePilot 当前 Rich + prompt_toolkit 架构存在根本性冲突（事件循环、流式集成、键绑定）。建议路径：先做 9 条 A 档改进，观察痛点 1/2 与维度 11 是否仍为用户痛点；若仍是，再单独评估引入 textual 或采用 prompt_toolkit `Application` 全屏模式做 50% 等价方案。

### 发现 5：自研框架零测试是高风险反模式（langcli 18130 行零测试）

- **证据**：
  - [13-langcli](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/13-langcli.md) 维度 11：`docs/testing-spec.md` 显示项目有 1623 tests / 84 files，但 Glob 检索 `src/ink/` 目录（约 18130 行 / 100 文件）**无任何 `*.test.{ts,tsx}` 文件**；预留测试钩子 `onImmediateRender`（`ink.tsx#L290-L293`）、`process.env.NODE_ENV === 'test'` 分支、可选回调 props 但未补测试。
  - [20-matrix](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/20-cross-project-matrix.md) 反模式 2：自研核心模块零测试——"框架即应用意味着框架稳定性即应用稳定性，地基未验"。
  - [10-kilocode](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/10-kilocode.md) 维度 12 反模式 1：`applyHeight` 11 层嵌套三元表达式，新增 `interactive_terminal` 分支只能硬插中间破坏缩进，无类型保护。
- **对 CodePilot 的启示**：CodePilot 若选择自研 TUI 框架（无论 textual 还是 prompt_toolkit `Application` 全屏模式），必须同步建立测试基础设施。本次调研中 4/4 项目均有组件级渲染测试（testRender / ink-testing-library / bun:test），3/4 项目有 mock SDK 测试模式——这是 TUI 可维护性的下限。CodePilot 在 A 档渐进增强过程中，应同步为 `ui/` 子包引入 Rich `Console.capture()` + display manager 状态断言的测试。

---

## 4. 三个可选演进路线

### 路线 1：保持现状（不做任何 TUI 改进）

- **一句话描述**：维持当前 Rich + prompt_toolkit 线性模式，不落地任何候选改进点。
- **覆盖的候选改进点**：0 条（[30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) A/B/C 三档均不跟进）。
- **成本量级**：**小**——零开发成本，仅维持现状。
- **时间量级**：**小**——无需排期。
- **风险**：
  - 痛点 4（中断可视化弱）持续存在，用户中断后无视觉反馈，体验劣于 4/4 同类项目。
  - 痛点 5（大输出硬截断）持续存在，长 diff/长工具输出无法查看被截断部分。
  - `display.py#L141` `contextlib.suppress(Exception)` 持续掩盖渲染异常，潜在 bug 难以暴露。
  - 与 4 个同类项目的体验差距随时间扩大，竞品压力下可能被迫紧急重构。

### 路线 2：Rich + prompt_toolkit 渐进增强（A 档 9 条）

- **一句话描述**：在现有 Rich + prompt_toolkit 架构上落地 9 条 A 档改进，覆盖 82% 候选改进点，不引入 textual。
- **覆盖的候选改进点**（引用 [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) A 档）：
  - 候选 1：AbortController 统一取消入口（`asyncio.CancelledError` 替代 `_graceful_shutdown` 标志）。
  - 候选 2：两段式中断确认 + 实时状态提示（首次 Ctrl+C + 5s 定时器 + Rich Live 提示）。
  - 候选 3：SSE 流式 16ms 批处理节流（delta 队列 + `asyncio.sleep(0.016)` + 单次 panel 重建）。
  - 候选 4：工具调用专属组件分流 + InlineTool/BlockTool 双形态 + 可折叠（`_panels.py` 重构 + `/expand` 命令）。
  - 候选 6：AbortController + MessageAbortedError 静默处理（单独 `except asyncio.CancelledError` + 黄色 "interrupted" 面板）。
  - 候选 7：模态栈/对话框系统（`/help`/`/config`/`/stats` 改为 prompt_toolkit `Application` 全屏 `Dialog`）。
  - 候选 8：语法高亮（Rich `Syntax` + pygments，`diff_view._build_diff_text` + `_panels.build_tool_result_panel`）。
  - 候选 9：大输出可折叠 + 虚拟滚动（`/expand <tool_id>` 命令 + prompt_toolkit `Application` 全屏查看模式）。
  - 候选 10：双击 ESC/Ctrl+C 中断 + 输入清空优先（`PromptSession.buffer.reset()` + 优先级状态机）。
- **成本量级**：**中**——9 条改进均在不引入新框架前提下进行，单条改动范围可控（多数在 `ui/` 子包或 `_repl.py` 内），但需协调多条改进的优先级与发布节奏。
- **时间量级**：**中**——按 9 条改进分阶段排期，每条 1-3 天，总计 2-3 个迭代周期可落地全部 A 档。
- **风险**：
  - 候选 5（持久化分屏）与候选 11（Diff Viewer 全屏插件）只能做 50% 等价（底部状态栏 + 简化 diff overlay），痛点 1（信息线性堆叠）只能部分缓解。
  - 候选 4/9 的"可折叠"降级为 slash 命令式交互（`/expand <tool_id>`），体验劣于 kilocode/opencode 的鼠标点击式展开。
  - prompt_toolkit `Application` 全屏模式与 Rich Live 协作需手工桥接（Rich 渲染产物转 prompt_toolkit formatted text），存在性能与体验损耗。
  - 多条改进涉及 `_repl.py` 信号处理与 `display.py` 流式管线的重构，需同步建立测试基础设施防止回归。

### 路线 3：引入 textual 重构 UI 层（A + B 档 11 条）

- **一句话描述**：引入 textual 框架，重写 `ui/` 子包全部 7 文件为 textual widget 树，落地 11 条候选改进点（A 档 9 条 + B 档 2 条）。
- **覆盖的候选改进点**（引用 [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) A 档 9 条 + B 档 2 条）：
  - A 档 9 条同路线 2。
  - 候选 5：持久化分屏布局（textual `App` + `Container` + `CSS` + `HSplit`/`VSplit`，宽屏侧栏常驻 + 窄屏浮层）。
  - 候选 11：独立 Diff Viewer 全屏插件（textual `Tree` 文件树 + `ScrollableContainer` diff 滚动 + `Static` 内容 + `CSS` 审查标记灰显 + `on_event` 按键导航）。
- **成本量级**：**大**——`ui/` 子包 7 个文件（display.py / _live_panel.py / _panels.py / _slash.py / diff_view.py / banner.py / __init__.py）全部重写为 textual widget 树；`_repl.py` 的 prompt_toolkit `PromptSession` 需替换为 textual `TextArea` 或保留 prompt_toolkit 但解决事件循环冲突；ADR-008 需作废或大幅修订。
- **时间量级**：**大**——textual 重构涉及 UI 层、信号处理、流式管线、键绑定、模态系统全量重写，预计 4-6 个迭代周期；后续需补充 textual widget 测试基础设施。
- **风险**：
  - ADR-008 前提 B（textual 与 LLM 流式集成不如 Rich Live 自然）仍成立——`display.py#L132-L142` 的 `on_text_delta` + `live.update` + `transient=False` 简洁路径需替换为 textual reactive 桥接 + `Static.update` 调度，链路更长，流式体验可能劣化。
  - textual 全屏 alt-screen 模式改变 CodePilot 当前"线性滚动缓冲"根本形态，用户失去终端原生滚屏回看能力。
  - textual 与 prompt_toolkit 共存时事件循环冲突（textual 自管 asyncio event loop），需二选一——若弃用 prompt_toolkit 则失去 ADR-008 第 31-35 行列出的多行编辑/历史记录/Vi-Emacs 键绑定能力（textual `TextArea` 在 Vi 模式与历史持久化上不如 prompt_toolkit 成熟）。
  - 重构期间无 TUI 可用，需主干分支长期并行，发布风险高。
  - 重构后需补全 textual widget 测试，否则将重蹈 langcli 自研内核零测试的覆辙（[13-langcli](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/13-langcli.md) 维度 11 反模式）。

---

## 5. 推荐路线

### 推荐结论

**推荐路线 2：Rich + prompt_toolkit 渐进增强（A 档 9 条）**。

### 3 条最强理由

1. **A 档覆盖率 82%，ROI 占优**：9/11 候选改进点可经 Rich + prompt_toolkit 渐进增强达成完整或 80% 等价（[30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 3 节），已覆盖 CodePilot 5 痛点中的痛点 4（中断可视化）全部、痛点 5（大输出硬截断）70%、痛点 3（slash 视图混杂）80%。剩余 2 条 B 档（持久化分屏、Diff Viewer 全屏插件）在当前阶段非阻塞痛点，可观察后再评估。
2. **ADR-008 核心理由仍成立，无需作废**：[30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 第 5 节确认前提 A（对话式与完整 TUI 不兼容）虽被 4 项目推翻，但前提 B（textual 与 LLM 流式集成不如 Rich Live 自然）仍成立；`display.py#L132-L142` 的 `on_text_delta` + `live.update` + `transient=False` 是当前最简洁的流式渲染路径，textual 重构会破坏这一优势。路线 2 维持 ADR-008 决策不变，避免架构震荡。
3. **重构成本与风险可控**：路线 2 单条改进改动范围可控（多数在 `ui/` 子包或 `_repl.py` 内），不引入新框架、不重写 `ui/` 全部文件、不改变"线性滚动缓冲"根本形态、不与 prompt_toolkit 事件循环冲突；而路线 3 的重构成本（4-6 个迭代周期）与风险（流式体验劣化、失去 Vi/Emacs 键绑定、长期并行分支）远超 2 条 B 档候选的收益。

### 采纳后下一步该开的 spec

**`enhance-rich-pt-streaming`** —— 实现 SSE 16ms batch + AbortController 取消（候选 1 + 候选 3 合并），目标是把 `display.py#L132-L142` 的"每 delta 重建 panel"改为"delta 队列 + 16ms flush + 单次 panel 重建"，并把 `_repl.py#L49-L55` 的标志位替换为 `asyncio.CancelledError` 真正中断。这是 9 条 A 档中 ROI 最高、技术风险最低、最能立即改善用户体验的 spec。

---

## 6. 后续 spec 建议

按优先级排序（A 档 9 条 + B 档 2 条，A 档优先于 B 档；A 档内按"痛点解决价值 × 实现难度"排序）：

1. **`enhance-rich-pt-streaming`** —— 实现 SSE 16ms batch + AbortController 取消（候选 1 + 候选 3），delta 队列 + `asyncio.sleep(0.016)` + `asyncio.CancelledError` 真正中断 LLM 请求与工具执行。
2. **`enhance-rich-pt-interrupt`** —— 两段式中断确认 + 状态栏提示 + MessageAbortedError 静默处理（候选 2 + 候选 6 + 候选 10），首次 Ctrl+C + 5s 定时器 + Rich Live 提示 + 输入清空优先 + 黄色 "interrupted" 面板。
3. **`enhance-rich-pt-tool-display`** —— 工具调用专属组件分流 + InlineTool/BlockTool 双形态 + `/expand` 命令展开（候选 4 + 候选 9），`_panels.py` 重构为 `_dispatch_tool_panel`，Read/Glob/Grep 单行 inline，Shell/Write/Edit 多行 block，`/expand <tool_id>` 二次打印完整输出。
4. **`enhance-rich-pt-statusbar`** —— 常驻底部状态栏（候选 5 的 A 档部分），用 prompt_toolkit `Application` 全屏 + `HSplit` + 底部 `FormattedTextControl` 显示 token/上下文/模型名，替代一次性 `_print_usage_panel`。
5. **`enhance-rich-pt-syntax`** —— 语法高亮（候选 8），Rich `Syntax` + pygments 在 `diff_view._build_diff_text` 与 `_panels.build_tool_result_panel` 中启用，零新依赖。
6. **`enhance-rich-pt-modal`** —— 模态栈/对话框系统（候选 7），`/help`/`/config`/`/stats`/`/history`/`/sessions` 改为 prompt_toolkit `Application` 全屏 `Dialog`，ESC 关闭返回对话，不污染主对话流。
7. **`enhance-rich-pt-diff-overlay`** —— 简化版 Diff Viewer 全屏 overlay（候选 11 的降级版，B 档降级为 A 档），prompt_toolkit `Application` 全屏 + `HSplit`（文件列表 + diff 滚动区 + 快捷键提示），ESC 关闭，先做 50% 等价方案。
8. **（待评估）`textual-split-layout`** —— 持久化分屏布局（候选 5 的 B 档完整版），仅在路线 2 落地后痛点 1/2 仍为用户强需求时评估，引入 textual `App` + `Container` + `CSS` 实现宽屏侧栏常驻 + 窄屏浮层。
9. **（待评估）`textual-diff-viewer`** —— 独立 Diff Viewer 全屏插件（候选 11 的 B 档完整版），仅在路线 2 落地后维度 11 仍为用户强需求时评估，textual `Tree` + `ScrollableContainer` + `Static` 实现文件树导航 + hunk 跳转 + 审查标记。

---

## 7. 调研局限性

本次调研存在以下不足，需在后续 spec 落地时补充验证：

1. **4 个项目都是 TS/Go，Python 生态对照靠推断**：kilocode/opencode/continue 是 TypeScript，langcli 是 TypeScript + 自研 yoga TS 端口，无 Python 同类项目对照。`asyncio.CancelledError` 与 `AbortController` 的等价性、Rich `Syntax` 与 tree-sitter 的视觉差异、prompt_toolkit `Application` 全屏模式与 OpenTUI 分屏的体验差异均基于文档推断，未实测。
2. **未实际运行 4 个项目体验 TUI**：本次调研基于源码静态分析，未在真实终端中运行 kilocode/opencode/continue/langcli 体验其 TUI 交互（如两段式中断的时序手感、`<scrollbox>` 的滚动流畅度、`<diff>` 的语法高亮视觉效果）。后续 spec 落地前应至少运行 1-2 个同类项目做对照体验。
3. **性能数据来自源码分析，未实测**：SSE 16ms 批处理的实际 CPU/IO 压力改善、Rich Live `refresh_per_second=60` 的终端兼容性、`asyncio.CancelledError` 在 LLM HTTP 请求中的传播延迟均未实测。后续 spec 落地时需在 CodePilot 真实环境中做性能基准测试。
4. **A/B/C 三档分档基于单人工评估，未做多人工对照**：[30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 的 9 条 A 档 / 2 条 B 档分档由单次评估得出，"候选 4 可折叠降级为 slash 命令是否仍算 A 档"、"候选 7 模态栈 80% 等价是否足以替代 textual `ModalScreen`"等判断可能存在主观偏差。后续 spec 落地前应邀请 1-2 位团队成员复核分档。
5. **prompt_toolkit `Application` 全屏模式与 Rich Live 协作的可行性未做 POC**：路线 2 的候选 5（底部状态栏）、候选 7（模态栈）、候选 9（虚拟滚动）均依赖 prompt_toolkit `Application` 全屏模式与 Rich Live 的桥接（Rich 渲染产物转 prompt_toolkit formatted text），但本次调研未做 POC 验证桥接的可行性与性能。建议在 `enhance-rich-pt-statusbar` spec 中先做 1 天 POC 验证桥接路径。
6. **未评估 4 个项目的用户反馈与问题追踪**：本次调研未查阅 4 个项目的 GitHub issues / discussions 中关于 TUI 体验的用户反馈，可能存在"源码看似合理但用户实际抱怨"的盲区。后续若路线 2 落地后仍有痛点，可补充用户反馈调研。
7. **textual 版本与 Python 生态演进未深入调研**：本次调研对 textual 的评估基于 ADR-008 当年的判断 + [30-applicability](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/30-codepilot-applicability.md) 的源码复核，未深入调研 textual 2024-2026 版本在流式集成、Vi 模式、asyncio 兼容性上的改进。若未来重新评估路线 3，应补充 textual 最新版本的能力调研。

---

## 附：报告统计

- 引用前置文档：7 份（00-baseline / 10-kilocode / 11-opencode / 12-continue / 13-langcli / 20-matrix / 30-applicability）
- 核心发现：5 条
- 演进路线：3 条（路线 1 保持现状 / 路线 2 Rich+PT 渐进增强 / 路线 3 引入 textual 重构）
- 推荐路线：路线 2（Rich + prompt_toolkit 渐进增强，A 档 9 条）
- 后续 spec：9 个（A 档 7 个优先 + B 档 2 个待评估）
- 调研局限性：7 条
