> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-013: AgentLoop 迁移到成熟框架的可行性评估

## 状态

Accepted — 2026-06-25（**决策：暂不迁移，保持自研；记录评估以备后续重估**）

## 上下文

ADR-012 将 Agent tool-use 循环列为"自研保留（持续评估）"。本 ADR 对"把
`agent/loop.py` 迁移到成熟框架"做一次性可行性评估，仅产出决策，不含实施。

候选框架：OpenAI Agents SDK、Pydantic-AI、LangGraph、smolagents。

## 当前 AgentLoop 承担的职责

`src/codepilot/agent/loop.py`（约 980 行）耦合了以下与本项目强相关的逻辑：

1. **多 provider 流式事件归一**：消费 `AgentEvent` 流（TextDelta/ThinkingDelta/ToolCall/Usage/Done）
2. **安全校验插入点**：工具执行前的 sandbox 校验 + 审批（`_execute_tool`）
3. **限流**：LLM 调用前 `llm_rate_limiter.check`，工具调用前 `tool_rate_limiter.check`
4. **Hook 重试**：lint 失败触发重试（`_handle_lint_retry`）
5. **循环检测**：`LoopDetector` 防止重复工具调用死循环
6. **会话记录 / UI 回调 / 成本与指标**：`_record_tool_outcome` 串联 session、display、metrics
7. **熔断**：provider 调用包裹熔断器

## 评估

| 维度 | 自研现状 | 框架迁移后 |
|------|---------|-----------|
| provider 差异控制 | 完全可控 | 受框架抽象约束，星火/DeepSeek 等兼容端点支持度需验证 |
| 安全/审批插入 | 在循环内精确插桩 | 需框架提供中间件/钩子，能力与时机受限 |
| 依赖体量 | 轻（openai+anthropic SDK） | 显著增重（尤其 LangGraph 系） |
| 维护面 | 自行维护循环逻辑 | 跟随框架升级，但失去对核心路径的完全控制 |
| 学习/调试 | 代码集中、可读 | 引入框架心智模型 |

## 决策

**暂不迁移，保持自研。** 理由：

1. 当前循环与本项目的安全模型（沙箱/审批/限流/循环检测插桩点）深度耦合，框架的
   中间件机制难以等价表达这些"逐工具调用"的安全插桩；
2. 本项目定位为轻量本地 CLI，引入重框架与"做减法"的整体方向相悖；
3. 主要痛点是 `loop.py` 体量过大（见 ADR / Task 6.2 的拆分计划），这是**内部重构**
   问题，不需要靠引入外部框架解决。

## 重估触发条件（未来）

满足以下任一条件时重新评估：

- 需要支持复杂的多 Agent 编排（当前为单 Agent 单循环）
- provider 数量显著增长，自行维护流式归一成本过高
- 社区框架对安全中间件/审批插桩提供了一等公民支持

## 后续行动（非本 ADR 实施）

- 优先做 `loop.py` 的**内部拆分**（工具执行 / 循环编排 / 结果记录分离），见 Task 6.2
- 借鉴 Aider/OpenHands 的循环与 repo-map 经验做局部改进，而非整体替换

