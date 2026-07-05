# 调研：参考 4 个 CLI 项目的 TUI 实现方案

> 本 spec 是一份**调研执行计划**，不是调研结论。它定义"如何执行调研"，执行 `tasks.md` 后产出的研究笔记与综合报告才是真正的调研结果。

## Why

CodePilot 当前 UI 基线是 **Rich（渲染）+ prompt_toolkit（输入）** 的非完整 TUI 架构（见 [ADR-008](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md)）。该方案当年以"对话式交互"为由放弃 textual，但随之带来若干长期痛点：

- 无持久化分屏布局（流式输出与历史无法并存）
- 工具调用、token 状态、上下文压缩等"侧边信息"只能顺序滚屏，无法常驻
- 没有模态/Tab/侧边栏，复杂交互（diff 审批、plan 编辑、MCP 调试）只能退化为面板序列
- 中断、取消、多任务并发的可视性弱

用户明确表示"本项目没有 TUI 这一点比较头疼"。在决定是否演进 TUI（以及如何演进）之前，需要先了解业界同类 CLI 编码智能体是如何做 TUI 的，避免凭空设计。

## What Changes

本变更**不改动任何代码**，只产出调研交付物：

- 新增 4 份**单项目研究笔记**（每份对应一个参考仓库）
- 新增 1 份**跨项目横向对比表**
- 新增 1 份**CodePilot 适用性评估**（针对 Python + Rich 基线）
- 新增 1 份**综合调研报告 + 推荐**
- 在 [docs/adr/](file:///d:/Project/编码智能体CLI/docs/adr) 下沉淀一份新 ADR 草案：是否/如何引入 TUI（仅当调研结果支持时）

调研对象（按用户指定）：

| 仓库 | 备注 |
|---|---|
| https://github.com/kilo-org/kilocode | 主要为 VSCode 扩展（Roo Code fork），TUI 部分可能有限，需在调研中确认 |
| https://github.com/anomalyco/opencode | Go 编写的终端 AI 编码助手，疑似 Bubble Tea TUI |
| https://github.com/continuedev/continue | VSCode/JetBrains 扩展为主，TUI 部分需确认 |
| https://github.com/LangcliTeam/langcli | 待确认技术栈与 TUI 形态 |

## Impact

- **Affected specs**: 无（纯调研，不改既有能力 spec）
- **Affected code**: 无代码改动；调研结论可能在未来触发新 spec（如 `introduce-textual-tui` 或 `enhance-rich-pt-layout`），那将是独立变更
- **Affected docs**: 调研交付物落在 `docs/research/tui-clis/`；可能新增一份 ADR 草案
- **依赖**: 调研期间需要联网访问 GitHub；建议本地克隆 4 个仓库以便 grep/读源码

## ADDED Requirements

### Requirement: 调研执行计划应可重复执行

调研计划 SHALL 以有序、可验证的任务形式给出，使得任意执行者（人或 sub-agent）按 `tasks.md` 顺序执行后，能得到完整、可比、可审计的调研结论。

#### Scenario: 执行者按计划完成调研

- **WHEN** 执行者依次完成 `tasks.md` 中所有任务
- **THEN** `docs/research/tui-clis/` 下存在 4 份单项目笔记 + 1 份对比表 + 1 份适用性评估 + 1 份综合报告
- **AND** 每份笔记均覆盖 `spec.md` 第 "调研维度" 章节定义的全部维度（或显式标注"该项目无此维度"）
- **AND** 综合报告包含明确的"是否演进 TUI / 如何演进"建议

### Requirement: 调研维度对所有项目对齐

为保证可比性，每个项目的调研笔记 MUST 按统一的 12 个维度组织（见下方"调研维度"）。任一维度在该项目不存在时，需写明"不适用 + 原因"，而非留空。

### Requirement: 适用性评估必须锚定 CodePilot 现状

适用性评估 MUST 以 [ADR-008](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md) 与当前 `src/codepilot/ui/` 实现为锚点，回答：

- 哪些模式能在**不替换 Rich+prompt_toolkit** 的前提下渐进增强
- 哪些模式**必须**引入新框架（如 textual）才能实现
- 哪些模式对 Python 生态不适用（如 Go Bubble Tea 特有），但有可移植的设计思想

## 调研维度（每个项目都按此 12 维作答）

> 这是本计划的核心"详"处。每个维度的回答需引用具体源码文件/行号或 commit hash，禁止泛泛而谈。

1. **TUI 技术栈选型**：用了什么框架（Bubble Tea / Textual / Ink / blessed / 自研 / 无 TUI）？版本？为什么选它（commit/PR/README 证据）？
2. **架构分层**：TUI 代码如何组织？组件/状态/渲染/输入四层的边界在哪？有无目录结构图？
3. **状态管理**：用 Model-View-Update / Elm 架构 / Observable / Redux-like / 自研？状态如何分发到组件？
4. **渲染管线**：流式输出如何增量刷新？全量重绘还是 diff？滚动/虚拟化策略？大输出（万行）性能如何？
5. **输入处理**：多行编辑、历史、补全、键绑定（Vi/Emacs）、paste、撤销如何实现？
6. **布局能力**：是否支持分屏/Tab/侧边栏/模态/浮层？布局是声明式还是命令式？
7. **LLM 流式集成**：SSE/WebSocket 到 TUI 帧刷新之间如何衔接？背压、取消、错误重试如何呈现？
8. **工具调用展示**：tool call 的发起、进度、结果、错误如何在 TUI 中呈现？是否有可折叠/过滤？
9. **中断与取消**：Ctrl+C / ESC / Ctrl+D 的语义？正在进行的 LLM 请求与工具执行如何取消？
10. **Diff / 代码展示**：代码块、diff、文件路径如何渲染？是否支持语法高亮、行号、可交互审批？
11. **TUI 测试方式**：是否有快照测试、组件测试、e2e TUI 测试？测试如何 mock 终端？
12. **可借鉴与反模式**：调研者主观总结 3 条最值得借鉴 + 1 条反模式（需给依据）。

## MODIFIED Requirements

无（本计划不修改既有 spec）。

## REMOVED Requirements

无。
