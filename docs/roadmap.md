# CodePilot 路线图（Roadmap）

> 本文件定义 CodePilot 的产品边界。**核心原则：把本地 CLI 做到优秀。**
> CodePilot 是单用户、单进程的终端编码智能体，不追求多用户、托管服务或分布式扩展。

---

## 当前定位

CodePilot 是一个 **单用户、单进程的本地终端编码智能体 CLI**。成功标准：

- 可靠的 agentic 工具调用循环
- 严格的安全沙箱 + 命令过滤 + 人工审批
- 文件操作可撤销、Git 自动提交可回退
- 自动上下文压缩，避免"上下文腐烂"
- 会话持久化与断点续跑
- Windows / macOS / Linux 一致的开发体验

---

## 已交付能力

| 能力 | 状态 |
|------|------|
| Provider 抽象（OpenAI 兼容 + Anthropic） | 已交付 |
| Agentic 工具循环 + 循环检测 | 已交付 |
| 10 个内置工具 + MCP 工具适配 | 已交付 |
| 安全沙箱 / 命令过滤 / 人工审批 / YOLO | 已交付 |
| 上下文压缩（summary/truncate/hybrid/layered，单一可配置子系统） | 已交付 |
| 会话持久化（JSON 文件）+ 断点续跑 | 已交付 |
| Git 自动提交 / 撤销栈 | 已交付 |
| 跨会话记忆 / RepoMap | 已交付 |
| 费用追踪（按模型定价）/ Rich UI | 已交付 |
| 本地结构化日志（structlog + request_id） | 已交付 |
| 熔断器/限流器替换为成熟库（aiobreaker / aiolimiter，见 ADR-014） | 已交付 |
| 精简为本地 CLI：移除 Prometheus / OTel / 合规审计（见 ADR-014） | 已交付 |

---

## 进行中 / 规划中

| 能力 | 状态 |
|------|------|
| Windows/macOS/Linux CI 矩阵门禁 | 规划中 |
| Windows 沙箱语义与 Unix 对齐 | 持续改进 |
| AgentLoop / App 模块化拆分 | 进行中 |

---

## 明确不做（当前阶段）

- 多用户 / 认证授权 / RBAC
- 数据库后端（PostgreSQL 等）
- Kubernetes / 分布式部署
- 多维度分布式限流
- SaaS 托管服务

若未来出现真实的多用户协作需求，应作为**独立项目或新仓库**评估，而非在本 CLI 主线中预埋企业级设施。
