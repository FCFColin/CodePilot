# CodePilot 路线图

> 核心原则：把本地 CLI 做到优秀。

## 当前定位

单用户、单进程的本地编码智能体，支持 CLI / TUI / Electron 桌面入口。

## 设计原则

1. **安全第一** — Sandbox、CommandFilter、ApprovalManager 是核心架构组件
2. **统一入口** — 所有操作经过 AgentLoop 工具调用路径和沙箱校验
3. **端用户裁判** — 危险操作默认审批，YOLO 模式需显式确认
4. **上下文不腐烂** — 语义压缩优先于响应速度
5. **可观测** — 每次操作都有结构化日志
6. **只做本地** — 不预埋企业级设施（ADR-001）
7. **配置驱动** — CLI 参数 > 环境变量 > YAML > 默认值

## 已交付

- Provider 抽象（9+ 适配器，1 个 config-driven 聚合多预设）+ retryEffect 指数退避重试
- Agentic 工具循环 + 循环检测
- 7 内置工具 + 10+ 高级工具 + MCP 工具
- 安全沙箱 / 命令过滤 / 人工审批
- 上下文压缩（summary/truncate/hybrid/layered）
- 会话持久化 + 断点续跑
- Git 自动提交 / 撤销栈
- 跨会话记忆 / RepoMap
- TUI（OpenTUI + SolidJS）+ Desktop（Electron）

## 规划中

- Windows/macOS/Linux CI 矩阵门禁
- Windows 沙箱语义与 Unix 对齐
