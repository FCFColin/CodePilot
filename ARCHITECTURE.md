# CodePilot 架构设计文档

> **文档关系**：本文档是 CodePilot 的**设计规范（What & Why）**，定义核心设计原则与架构决策理由。
> [docs/architecture.md](docs/architecture.md) 是**实现指南（How & Where）**，描述 Crate 结构、模块细节与数据流。
> [docs/adr/](docs/adr/) 是**详细决策记录**，每条 ADR 展开一个具体技术决策的上下文、方案对比与后果。
> [docs/capacity-budget.md](docs/capacity-budget.md) 是**容量硬约束**，定义量化指标与降解策略。
> [docs/roadmap.md](docs/roadmap.md) 是**产品边界**，定义"做什么"和"明确不做"。
>
> 当本文档与 `docs/architecture.md` 出现重叠时，以本文档为准。

---

## 核心设计原则

详见 [docs/roadmap.md](docs/roadmap.md#设计原则) 的 7 条原则，摘要如下：

1. **安全是第一特性，不是附加模块** — 所有外部操作必须经过完整校验链
2. **统一入口，没有后门** — 所有操作必须经过 AgentLoop 的工具路径
3. **端用户是最终裁判** — 危险操作须审批，YOLO 需显式确认
4. **上下文腐烂是头号敌人** — 压缩优先级高于响应速度
5. **可观测性不是事后追加** — 没有日志的操作等于没有发生
6. **只做本地 CLI，做到优秀** — 不预埋企业级设施
7. **配置可追溯，不改代码** — CLI 参数 > 环境变量 > YAML > 默认值

---

## 为什么自研 Agent 框架而非复用 LangChain/AutoGPT

**核心原因：差异化能力无法通过框架组合实现。**

CodePilot 的核心竞争力在于：
- **严格的安全沙箱**（路径越界检查 + 命令黑名单 + URL 编码绕过检测）
- **用户审批流程**（Y/N/A/YOLO 四态 + 会话级自动批准）
- **上下文压缩引擎**（summary / truncate / hybrid / layered 四种策略）

LangChain 和 AutoGPT 都假设你可以"插拔"安全组件，但它们的安全层是在框架之上叠加的，不是框架内建的。结果是：任何 Agent 框架的 tool-use 循环都无处安放"执行前先过沙箱→审批→执行→结果回传"这个流程。

**详见** [ADR-012: Agent 核心自研 vs 复用开源框架](docs/adr/012-build-vs-reuse.md)

---

## 为什么用组合根模式而非依赖注入框架

组合根（Composition Root）模式：在 `app.py` 的 `App` 类中显式实例化所有依赖（Sandbox、ToolRegistry、ContextManager 等），然后传入 `AgentLoop`。

替代方案 | 排除理由
---------|----------
**依赖注入框架**（如 `dependency-injector`） | 引入额外复杂度，对单进程 CLI 项目过度设计；CodePilot 的依赖图是线性的（无循环依赖），手写组合根更透明
**全局单例** | 阻止测试替换（无法 mock），且违反"统一入口"原则
**延迟初始化** | 错误延迟到运行时才暴露（如配置缺失应 fail-fast）

组合根的好处：
- 所有依赖在启动时一次性组装，配置验证在此之前已完成
- 测试时用 `MagicMock` 替换任意组件，无需框架支持
- 新增依赖时只需修改一个位置（`App.__init__`），变更影响范围明确

---

## 安全性架构：为什么不是纯黑名单

CodePilot 的安全模型是**三层嵌套**，而非单纯的黑/白名单：

```
用户输入 → AgentLoop → Sandbox.validate_path/validate_command → 
CommandFilter（黑/白名单）→ ApprovalManager（用户审批）→ 工具执行
```

纯黑名单的问题：
1. 总有新攻击手法绕开现有黑名单（如 URL 编码绕过）
2. 无法区分"误触敏感路径"和"意图攻击"
3. 用户对危险操作无感知

三层嵌套的设计哲学：
- **Sandbox** 兜底"能不能做"（技术可行性）
- **CommandFilter** 过滤"显然不该做"（比如 `rm -rf /`）
- **ApprovalManager** 让用户决定"该不该做"（业务合理性）

三层各自独立，一层失守还有下一层兜底。

**详见** [docs/architecture.md 第 3 节](docs/architecture.md#3-安全校验流程)

---

## Provider 接口：为什么用 async generator + typed events

`BaseProvider.chat()` 返回 `AsyncIterator[AgentEvent]`，通过 `async for` 消费。

选择这个方案的理由：

| 方案 | 排除理由 |
|------|---------|
| **回调函数** `on_text=..., on_tool=...` | 嵌套深、错误传播复杂、无法表达"流结束"语义 |
| **Queue-based** `asyncio.Queue` | 单消费者场景过度设计，引入额外任务管理 |
| **直接返回完整响应** | 无法流式显示，用户体验差 |
| **透传 SDK Stream 对象** | 泄露 Provider 实现细节，与 Anthropic 不兼容 |

**详见** [ADR-016: Provider 流式接口采用 async generator + typed events](docs/adr/016-event-based-provider-streaming.md)

---

## 上下文压缩：为什么摘要优先于截断

CodePilot 提供四层压缩策略，默认使用 **summary**（语义摘要）而非简单的截断：

1. **截断（truncate）** 直接丢最早消息 → 关键信息可能丢失
2. **摘要（summary）** 让 LLM 压缩历史为结构化摘要 → 保留变量名、文件路径、错误信息、设计决策
3. **混合（hybrid）** 工具输出截断 + 对话部分摘要 → 折中方案
4. **分层（layered）** 四层渐进压缩（40%/60%/75%/88% 阈值） → 极端的最后防线

设计哲学：**宁可多花 2s 做摘要，也不能让模型在腐烂的上下文中工作。**

- 最近 `preserve_recent_turns` 轮对话始终逐字保留
- 摘要提示词明确要求保留：文件路径、函数/类名、错误信息及解决方案、设计决策及理由
- 压缩后显示可视化通知：`📦 Context compressed: 85,234 → 32,100 tokens (62% reduction)`

**详见** [docs/architecture.md 4 节](docs/architecture.md#4-工具系统) 和 `context/compressor.py`

---

## UI 架构：Rich + Prompt Toolkit 而非 Textual

CodePilot 是对话式 CLI，不是仪表盘 TUI。选择 **Rich + Prompt Toolkit** 组合：

- **Rich** — Markdown 渲染、语法高亮、Live 面板（流式输出）、diff 着色
- **Prompt Toolkit** — 多行编辑、历史记录、自动补全、Vi/Emacs 键绑定

Textual（全功能 TUI 框架）适合复杂布局应用（如 htop 替代品），但对"对话式交互"模式过重，且与 LLM 流式输出的集成不如 Rich Live 自然。

**详见** [ADR-008: 使用 Rich + Prompt Toolkit 构建 CLI 界面](docs/adr/008-rich-prompt-toolkit.md)

---

## 不做什么（设计边界）

- **多用户 / 认证授权 / RBAC** — CodePilot 是单用户本地 CLI
- **数据库后端** — 会话和记忆使用本地 JSON/JSONL 文件，不引入 PostgreSQL 等数据库
- **Kubernetes / 分布式部署** — 单进程架构
- **托管 SaaS 服务** — 无服务器端组件
- **企业级合规审计** — 已移除 Prometheus、OpenTelemetry（详见 ADR-014）

---

## 关键 ADR 索引

| 编号 | 决策 | 文件 |
|------|------|------|
| ADR-001 | Pydantic v2 替代 dataclasses | [adr/001-pydantic-v2.md](docs/adr/001-pydantic-v2.md) |
| ADR-002 | structlog 替代 stdlib logging | [adr/002-structlog.md](docs/adr/002-structlog.md) |
| ADR-003 | Protocol 替代 ABC 做依赖注入 | [adr/003-protocol-vs-abc.md](docs/adr/003-protocol-vs-abc.md) |
| ADR-008 | Rich + Prompt Toolkit 构建 UI | [adr/008-rich-prompt-toolkit.md](docs/adr/008-rich-prompt-toolkit.md) |
| ADR-012 | Agent 核心自研 vs 复用开源框架 | [adr/012-build-vs-reuse.md](docs/adr/012-build-vs-reuse.md) |
| ADR-014 | 精简为本地 CLI，移除企业级设施 | [adr/014-strip-enterprise-infra.md](docs/adr/014-strip-enterprise-infra.md) |
| ADR-016 | Provider 流式接口采用 async generator | [adr/016-event-based-provider-streaming.md](docs/adr/016-event-based-provider-streaming.md) |

完整清单见 [docs/adr/](docs/adr/)。
