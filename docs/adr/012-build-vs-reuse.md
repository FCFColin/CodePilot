> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-012: Agent 核心自研 vs 复用成熟开源框架

## 状态

已采纳 — 2026-06-25

## 上下文

CodePilot 自研了大量本可复用社区方案的能力：Agent tool-use 循环（`agent/loop.py`）、
工具注册与 schema 双向转换（`tools/registry.py`）、上下文压缩（`context/`）、
安全沙箱与审批（`security/`）、熔断器（`resilience.py`）、限流器（`rate_limiter.py`）、
MCP 客户端适配（`mcp/client.py`）等。

2026 年生态已相当成熟，存在多种可复用方案：

- **Agent 框架**：OpenAI Agents SDK、Pydantic-AI、LangGraph、smolagents
- **编码 Agent 参考实现**：Aider、OpenHands、SWE-agent
- **弹性组件**：pybreaker（熔断）、aiolimiter/aiometer（限流/并发）

此前未明确记录"为何自研"，导致两类风险：(1) 外部贡献者无法判断自研是有意为之还是
重复造轮子；(2) 自研组件与上游脱节，provider API 变化时需自行追赶。本 ADR 明确策略。

## 决策

**核心循环与差异化能力自研；通用基础设施在维护成本超过收益时优先替换为成熟库。**

具体分层：

| 组件 | 决策 | 理由 |
|------|------|------|
| Provider 抽象 + AgentEvent 事件流 | 自研保留 | 这是项目核心抽象，需精确控制 OpenAI/Anthropic 差异与流式语义 |
| Agent tool-use 循环 | 自研保留（持续评估） | 循环行为、循环检测、审批插入点与本项目安全模型强耦合；迁移成本见 ADR 评估（见下） |
| 安全沙箱 / 命令过滤 / 审批 | 自研保留 | 这是本工具的核心价值与差异化所在，无直接可替换的等价库 |
| 上下文压缩 | 自研保留 | 压缩策略与 token 预算、provider 计费强相关 |
| 熔断器 `resilience.py` | **已替换 → aiobreaker** | 自研实现已删除，provider 自持 `aiobreaker.CircuitBreaker`（原生异步）；见 ADR-014 |
| 限流器 `rate_limiter.py` | **已替换 → aiolimiter** | 全局单例已删除，改用 `aiolimiter.AsyncLimiter` 经组合根注入 `AgentLoop`；见 ADR-014 |
| MCP 客户端 | 跟随官方 `mcp` SDK | 已依赖官方 SDK，仅做 BaseTool 适配 |

## 理由

1. **差异化集中投入**：本项目的核心价值是"安全的本地编码 Agent"——沙箱、审批、撤销、
   压缩。这些没有现成等价库，自研是合理的，应是打磨重点。

2. **避免重复造通用轮子**：熔断、限流这类通用弹性原语有成熟库，自研只会增加维护面
   且更易出错。原标记为"可替换候选"的两项已于精简改造中实际迁移（aiobreaker/aiolimiter，
   见 ADR-014）。

3. **与上游对齐**：MCP 跟随官方 SDK；provider 适配尽量薄，降低 API 变更的追赶成本。

4. **保持可迁移性**：通过 Protocol 注入（见 ADR-003）让组件可替换，为未来引入框架或
   替换实现留出接缝。

## 不复用整框架（LangGraph/Aider/OpenHands 等）的原因

- 这些框架体量大、抽象多，会把"单用户本地 CLI"拖入重依赖与不必要的复杂度；
- 它们的安全/审批模型与本项目不一致，强行适配反而更复杂；
- 但它们是优秀的设计参考，核心循环若需重构应优先借鉴其经验（见 `docs/roadmap.md`）。

## 后果

### 优势

- 明确了自研边界，减少"什么都自己写"的盲目性
- 给出可替换组件清单，为后续减负提供路线

### 劣势

- "可替换候选"仍需后续投入实际迁移，本 ADR 只定策略不含实施
- 自研核心循环需持续跟进 provider API 变化

