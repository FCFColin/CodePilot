# 横向对比矩阵 — 30 维度 × 6 项目

> **对比项目**：CodePilot（基线）、kilocode、opencode、continue、langcli、cline
> **对比日期**：2026-07-05
> **对比范围**：非 TUI 核心模块
> **评分标准**：★★★ 远超 CodePilot | ★★ 明显优于 CodePilot | ★ 略优于 CodePilot | — 相当或弱于 CodePilot | CodePilot 强 优于该维度

---

## A 组：已有模块对标（13 维）

### A1. Agent Loop / Pipeline

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `AgentLoop` + `Pipeline` + `LoopDetector`（滚动哈希窗口 5/重复 3 次）+ `rate_guard` + `lint_retry` + `dry_run` + act/plan 双模式 |
| **kilocode** | ★★ | 继承 opencode Session Runner + Agent `mode: "subagent" \| "primary" \| "all"` 三态 + 事件驱动 Agent/Model 切换 |
| **opencode** | ★★ | Agent 可配置实体（ID + 颜色 + 描述 + 权限）+ `resolve`/`select` 灵活选择 + subagent 嵌套 |
| **continue** | ★ | 无独立 Pipeline（耦合在 `streamChatResponse`）+ 两阶段压缩嵌入循环 |
| **langcli** | ★★ | `QueryEngine` + 7 种 TaskType + 文件快照嵌入循环 + 记忆加载嵌入循环 |
| **cline** | ★★★ | 双层运行时（`AgentRuntime` + `SessionRuntimeOrchestrator`）+ `LoopDetectionTracker`（软/硬升级）+ `MistakeTracker`（连续错误 + 恢复通知 + onLimitReached）+ `registerLeadAgent` + `shutdown` |

### A2. 工具系统

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `ToolRegistry` + `BaseTool` + `TrackedToolWrapper`（undo 追踪 + Git auto-commit）+ `MCPToolWrapper` + 约 10 个工具 |
| **kilocode** | ★★★ | 30+ 工具 + ToolSearch + Feature flag 条件加载 + TrackedToolWrapper + MCP 工具适配 |
| **opencode** | ★★★ | 20+ 工具 + `removeTools` 动态移除 + `tool.ID` 唯一标识 + subagent 工具池 |
| **continue** | ★★ | 20+ 工具 + MCP + 系统消息工具 + 内联补全工具 + 代码索引工具 |
| **langcli** | ★★★ | 40+ 工具 + ToolSearch 动态搜索 + Feature flag 条件加载 + 丰富 ToolProgressData 类型 |
| **cline** | ★★ | 9 默认 + MCP + Plugin + Team（20+ 团队操作）+ ToolPresets（act/plan/search/minimal）+ `model-tool-routing` 模型能力路由 + apply-patch |

### A3. 安全沙箱与审批

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `Sandbox`（路径验证）+ `ApprovalManager`（敏感操作确认）+ `CommandFilter`（约 100 行危险命令匹配）+ SSRF 保护 |
| **kilocode** | — | 继承 opencode 的权限系统 |
| **opencode** | ★★ | `SessionConfig.permissions`（allow/deny/ask 三态规则）+ `app` 权限组 + 命令前缀匹配 |
| **continue** | ★★★ | 终端命令安全评估引擎（AST 解析 + 语义分析 + 危险命令分类 + 前缀树匹配 + 上下文感知）|
| **langcli** | ★★★ | 2500+ 行 Bash 安全引擎 + Zsh 防护（20+ 危险命令）+ ML 分类器 + 沙箱适配器 + sed 验证 + 命令语义分析 |
| **cline** | ★ | `AutoApprovalSettings`（二分法 safe/all）+ `SubprocessSandbox`（Plugin 沙箱 + IPC + 超时）+ 版本号竞态防护。无专门命令过滤器和路径沙箱 |

### A4. 上下文管理与压缩

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 4 种策略（summary/truncate/hybrid/layered）+ `ContextEpoch` + `ContextManager` |
| **kilocode** | — | 继承 opencode 的压缩系统 |
| **opencode** | ★★★ | `summarize` + `truncate` + `fork` + `split` + `judgesplit`（LLM 判断分割）+ 5 种阈值策略 |
| **continue** | ★ | 两阶段压缩（pre-API + normal）+ `handleNormalAutoCompaction` + `handlePreApiCompaction` |
| **langcli** | ★★★ | 6 种策略（micro/auto/reactive/snip/sessionMemory + API 微压缩）+ 前后 Hook + fork 子进程 + 缓存微压缩 + 基于时间的配置 |
| **cline** | ★★ | 双策略（agentic LLM 摘要 + basic 截断）+ auto/manual 模式 + 遥测 + 长对话比率 + `resolveSummarizerConfig` + `findLatestSummaryIndex` |

### A5. Provider 抽象与流式

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `BaseProvider` ABC + `OpenAICompatProvider` + `AnthropicProvider` + `FailoverProvider`（健康状态 + 自动恢复）+ SSE 解析 + 熔断器 |
| **kilocode** | ★★★ | 继承 opencode + Kilo.ai 网关（500+ 模型）+ 设备认证 |
| **opencode** | ★★★ | 15+ provider + `@openrouter/ai-sdk-provider` + `provider.ts` 动态加载 + usage 追踪 + 模型目录 |
| **continue** | ★★ | `ILLM` 接口 + `BaseLLM` 抽象 + 20+ provider + autocomplete 专用 provider + `streamChat` + `streamFim`（FIM 补全） |
| **langcli** | ★★★ | `@ant/model-provider` 独立包 + 4 provider（Anthropic/OpenAI/Gemini/Grok）+ 依赖注入钩子 + 模型映射 + SSL 错误提示 |
| **cline** | ★★★ | `@cline/llms` 独立包 + `Gateway` 架构 + 12+ provider 系列 + AI SDK（Vercel `streamText`）+ 路由系统（Anthropic cache/GLM thinking/MiniMax thinking）+ 模型目录（生成/在线/推荐/别名）+ Langfuse 遥测 + 推理编解码 + `ApiStreamReasoningChunk`（推理流式 + `redacted_data`）|

### A6. 会话持久化与 resume

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | JSON 文件 + 事件溯源 + `SessionManager`（敏感数据脱敏）+ session list + resume |
| **kilocode** | — | 继承 opencode 的 SQLite 存储 |
| **opencode** | ★★★ | SQLite（Drizzle ORM）+ 事件溯源（`EventV2.define` + 序列号 + 聚合处理）+ 会话消息 + 分享 |
| **continue** | ★ | JSON 文件 + `DevDataSqliteDb` + `buildMessagesFromSession` |
| **langcli** | ★★ | JSON 文件 + 粘贴内容外部存储（hash 引用）+ 会话转录 + 文件锁 + `MAX_HISTORY_ITEMS = 100` |
| **cline** | ★★ | SQLite 存储 + JSON manifest + 团队持久化 + OCC 乐观并发控制（4 次重试）+ 会话版本控制 + 陈旧会话标记 + 团队心跳 |

### A7. Hooks 系统

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `HookRegistry` + `HookEvent`（约 5-6 种）+ 简单事件回调 + `lint_retry` 通过 Hook 实现 |
| **kilocode** | — | 继承 opencode 的 Hooks |
| **opencode** | ★★★ | Claude Code 兼容 Hooks（`PreToolUse`/`PostToolUse`/`Notification`/`Stop`/`SubagentStop`/`UserPromptSubmit`/`SessionStart`/`PreCompact`）+ 非阻塞 + JSON/stdout 输出 + stdin 传入数据 |
| **continue** | ★★ | Claude Code 兼容 Hooks（`PreToolUse`/`PostToolUse`/`Notification`/`Stop`/`SubagentStop`/`UserPromptSubmit`/`SessionStart`/`PreCompact`）+ 匹配器 |
| **langcli** | ★★★ | 85 个 React Hooks（UI/业务全层面）+ 事件 Hooks（前/后压缩、会话启动）+ 工具权限 Hook + 17 个通知 Hook |
| **cline** | ★★★ | 14 种 Hook 事件 + 子进程 Hooks（隔离执行 + 超时）+ 文件配置 Hooks（`.clinehooks/` 目录）+ `HookOutput`（`contextModification`/`cancel`/`review`/`overrideInput`）+ 审计 Hooks + 检查点 Hooks |

### A8. MCP 集成

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `MCPClientManager` + `MCPToolWrapper` 适配 + 双传输模式（stdio/SSE）|
| **kilocode** | — | 继承 opencode 的 MCP |
| **opencode** | ★★★ | 50+ 文件的完整 MCP 子系统 + InProcess 传输 + OAuth + 提示词 + 资源 + 服务发现 |
| **continue** | ★★ | `SDKWrapper` + MCP 客户端 + 工具格式转换 |
| **langcli** | ★★★ | 24+ 文件 + OAuth + InProcess + VSCode SDK + 频道权限 + 引导处理器 + 官方注册表 |
| **cline** | ★★ | `InMemoryMcpManager`（工具缓存 TTL 5s + 操作锁）+ `McpHub` + OAuth + Plugin 服务器注册 + 名称转换 + HTTP 可流式重连 |

### A9. Git 集成

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `GitManager`（subprocess）+ auto-commit + undo + branch info |
| **kilocode** | — | 继承 opencode 的 Git 集成 |
| **opencode** | ★★ | `SessionConfig.git`（commit/commitMessage/autoCommit）+ diff 生成 + Git 状态 |
| **continue** | ★ | `diffManager` + `GitService` |
| **langcli** | ★★★ | Git 状态（并行获取）+ Worktree 隔离（`EnterWorktreeTool`/`ExitWorktreeTool`）+ 提交-推送-PR 一体化 + 提交归因 |
| **cline** | ★★★ | 完整 Worktree 操作（11 个：创建/删除/切换/合并/检出/列表/包含/默认值/状态/视图追踪）+ Kanban 每卡片独立 Worktree |

### A10. 记忆系统

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `MemoryManager`（项目/用户级 + 文件/SQLite 存储）|
| **kilocode** | — | 继承 opencode 的记忆 |
| **opencode** | CodePilot 强 | 无独立记忆管理器，依赖 `AGENTS.md` + 指令文件 |
| **continue** | CodePilot 强 | `@memory/` 目录 + `.continuerules` + `systemMessage`，无独立管理器 |
| **langcli** | ★★★ | `memdir/` 自动记忆 + `MEMORY.md` 入口（行/字节限制）+ 记忆提取（从对话提取）+ 团队记忆同步 |
| **cline** | CodePilot 强 | `.clinerules` 文件 + Skills 系统，无独立记忆管理器 |

### A11. RepoMap / 代码理解

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `RepoMapper`（tree-sitter + PageRank + SQLite 缓存）|
| **kilocode** | CodePilot 强 | 无 tree-sitter RepoMap |
| **opencode** | CodePilot 强 | 无 tree-sitter RepoMap |
| **continue** | ★★ | LanceDB 向量索引 + FTS5 全文索引 + `@indexing` 代码索引 + `codeBaseIndexer` + `retrieveFts` |
| **langcli** | CodePilot 强 | 无 tree-sitter RepoMap，只有 LSP + Grep/Glob + ToolSearch |
| **cline** | CodePilot 强 | 无 tree-sitter RepoMap，只有 ripgrep + file-search + `host_index` |

### A12. 费用/可观测/审计

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `CostTracker` + `PRICE_TABLE` + JSONL 审计 + structlog |
| **kilocode** | — | 继承 opencode |
| **opencode** | ★★ | SQLite usage 追踪 + 成本计算 + `formatCost` + `msg.cost` |
| **continue** | ★★ | `tokenCounter` + 18 个遥测事件 + `sessionComplete` + `trackFirstTokenTime` |
| **langcli** | ★★★ | OpenTelemetry 全栈 + Langfuse + GrowthBook A/B + Datadog + Sentry + 按模型统计 + 缓存 token + 行数变更 + Web 搜索次数 |
| **cline** | ★★★ | `SessionAccumulatedUsage` + OpenTelemetry 适配器/提供者 + Langfuse + `core-events`（15 个事件捕获）+ Provider 请求捕获 + 诊断集成 + Feature Flags + `getCurrentContextSize` |

### A13. 错误恢复与韧性

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `aiobreaker` 熔断器 + `tenacity` 重试（指数退避）+ `aiolimiter` 限流 + `FailoverProvider` |
| **kilocode** | — | 继承 opencode |
| **opencode** | ★ | `retryWithBackoff` + 错误日志 |
| **continue** | ★★ | `streamChatWithBackoff`（指数退避 + jitter）+ `backoffManager` + 错误分类 |
| **langcli** | ★★ | `withRetry` + 错误分类（可重试 vs 不可重试）+ 速率限制处理 + 模拟 + 策略限制 + Prompt 缓存破坏检测 |
| **cline** | ★★ | `MistakeTracker`（连续错误 + 恢复通知 + onLimitReached）+ `LoopDetectionTracker`（软/硬升级）+ ClinePass 订阅错误类 + `ErrorProviderFactory` + 流式错误处理 |

---

## B 组：缺失/薄弱能力（17 维）

### B1. Sub-agent / Multi-Agent 编排

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | ★★★ | Agent `mode: "subagent"` + subagent 嵌套 |
| **opencode** | ★★★ | Agent 可配置实体 + subagent 模式 + `removeTools` 工具池 |
| **continue** | — | 无 |
| **langcli** | ★★★ | AgentTool + Team/Swarm + 远程 Agent + 进程内 Teammate + 工作流 + 协调器模式 + 远程传送 + Agent 记忆 + 颜色管理 |
| **cline** | ★★★ | 完整 Teams（20+ 工具 + `AgentTeamsRuntime` + 委托 Agent + 配置式 Agent + 团队持久化 + Kanban 并行 + 邮箱 + 成果管理 + 任务日志）|

### B2. Skills 系统

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 继承 opencode 的 Skills |
| **opencode** | ★★★ | Skill 注册 + 来源（global/project）+ 权限检查 + `ID.make` |
| **continue** | — | 无 |
| **langcli** | ★★★ | 16 内置 Skill + 目录加载 + MCP Skills + 搜索 + 改进调查 |
| **cline** | ★★ | frontmatter 解析 + 按需加载 + use_skill 工具 + 文件管理 + CLI 命令 + 锁定文件 |

### B3. Plugin / SDK 扩展

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | `ExtensionRegistry`（entry_points 占位）|
| **kilocode** | ★★ | Plugin Host + transform API（同 opencode）|
| **opencode** | ★★★ | Plugin Host + `transform` API + 独立 `@opencode/plugin` 包 + 独立 `@opencode/sdk` 包 |
| **continue** | ★★ | `ContinueConfig` + `continueConfig` JSON + 扩展机制 |
| **langcli** | ★★★ | Plugin 市场 + 版本管理 + 依赖解析 + 策略阻止 + 缓存 + CLI 命令 |
| **cline** | ★★★ | Plugin 沙箱（`SubprocessSandbox` + IPC + 超时）+ 配置加载 + 定向匹配 + 市场 + 安装/卸载 + MCP 服务器注册 + `createTool` SDK API |

### B4. LSP 集成

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | — | 无 |
| **continue** | ★★ | IDE 原生诊断 + 代码索引 |
| **langcli** | ★★★ | 完整 LSP 子系统（Client + ServerManager + DiagnosticRegistry + LSPTool + 崩溃重启）|
| **cline** | ★ | VSCode 诊断集成（增量诊断 + 严重性），无独立 LSP 客户端 |

### B5. Snapshot / Checkpoint 系统

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | Git auto-commit/undo |
| **kilocode** | — | 继承 opencode |
| **opencode** | ★★★ | 内容寻址树 + 选择性恢复 + 分支 + 路径过滤 + 文件状态 |
| **continue** | — | 无 |
| **langcli** | ★★ | 文件快照嵌入循环（`fileHistoryMakeSnapshot`）|
| **cline** | ★★ | Git-based（stash/commit）+ 历史记录 + 差异对比 + 选择性恢复（按 runCount）+ `recovery_notice` 过滤 |

### B6. Question / Clarification 工具

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无（依赖用户交互）|
| **kilocode** | — | 继承 opencode |
| **opencode** | — | 无 |
| **continue** | — | 无 |
| **langcli** | ★★★ | `AskUserQuestionTool` + 多选项 + 延迟阻塞 |
| **cline** | ★ | `ask_question` 工具 |

### B7. Browser 自动化

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | — | 无 |
| **continue** | — | 无 |
| **langcli** | ★★★ | Computer Use 浏览器自动化 + `WebBrowserTool` |
| **cline** | ★★★ | Puppeteer-core + 截图 + 鼠标 + 远程连接 + Chrome 发现 + URL 内容获取 + WebP 优化 |

### B8. HTTP 录制 / VCR / Evals

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 继承 opencode |
| **opencode** | ★★★ | VCR HTTP 录制 + 评估框架 + `eval.ts` |
| **continue** | ★ | 评估脚本 |
| **langcli** | — | 无 |
| **cline** | ★★★ | Provider VCR（JSON 录制 + 回放）+ gRPC 录制 + 评估系统（benchmarks + cline-bench + e2e + smoke-tests + analysis）+ Provider 请求捕获 |

### B9. Kanban / 任务看板

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | — | 无 |
| **continue** | — | 无 |
| **langcli** | — | 无 |
| **cline** | ★★★ | Web 多 Agent 并行任务板 + 每卡片独立 Worktree + 自动提交 + 依赖链 + 独立安装 |

### B10. Scheduled Agents (Cron)

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | — | 无 |
| **continue** | — | 无 |
| **langcli** | ★★★ | `ScheduleCronTool`（CronCreate/Delete/List）+ 远程触发 + 监控 |
| **cline** | ★★★ | 完整系统（`CronService` + SQLite 存储 + 调度器 + 监视器 + 物化器 + 运行器 + 对账器 + 事件入口 + 报告 + 资源限制器 + 租约认领）|

### B11. Connectors (消息平台)

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | ★★ | `@opencode/slack` 包 |
| **continue** | — | 无 |
| **langcli** | — | 无 |
| **cline** | ★★★ | 6 平台（Discord/GChat/Linear/Slack/Telegram/WhatsApp）+ 适配器 + 测试 + 格式化 + polling/webhook/hybrid 三模式 + 安全配置 |

### B12. Hub / Daemon 模式

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | ★★★ | `@opencode/server` 独立包 + LSP 服务器 + WebSocket 传输 |
| **continue** | — | 无 |
| **langcli** | — | 无 |
| **cline** | ★★★ | 完整 Hub（Server + Client + Daemon + Discovery + RemoteRuntimeHost + WebSocket + 原生传输 + 6 处理器）|

### B13. Plan / Act 模式

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | code/ask/plan 三角色 + `ModeConfig` |
| **kilocode** | ★ | Agent `mode: "subagent" \| "primary" \| "all"` |
| **opencode** | ★★ | Agent 可配置 + subagent 模式 |
| **continue** | — | 无 |
| **langcli** | ★ | 7 种 TaskType |
| **cline** | ★★ | 4 种 ToolPresets（act/plan/search/minimal）+ Plan/Act 模式切换 |

### B14. Focus Chain (Todo)

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | TodoWrite（无定期提醒）|
| **kilocode** | — | 继承 opencode |
| **opencode** | — | 无 |
| **continue** | — | 无 |
| **langcli** | ★ | `TodoWriteTool` |
| **cline** | ★ | `focus_chain` 工具 + `remindClineInterval = 6`（每 6 条消息提醒）|

### B15. Worktree 隔离

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | — | 无 |
| **continue** | — | 无 |
| **langcli** | ★★★ | `EnterWorktreeTool`/`ExitWorktreeTool` |
| **cline** | ★★★ | 11 个 Worktree 操作 + Kanban 每卡片独立 Worktree |

### B16. Remote Config

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 无 |
| **opencode** | ★★ | 远程配置 + 同步 |
| **continue** | — | 无 |
| **langcli** | — | 无 |
| **cline** | ★★ | 远程配置集成 + 托管指令物化 |

### B17. Feature Flags

| 项目 | 评分 | 核心差异 |
|------|------|----------|
| **CodePilot** | — | 无 |
| **kilocode** | — | 继承 opencode |
| **opencode** | — | 无 |
| **continue** | — | 无 |
| **langcli** | ★★★ | Feature flag 条件加载 + GrowthBook A/B 测试 |
| **cline** | ★★ | `FeatureFlagsService` + 多提供者 + 全局设置 + 核心 SDK 暴露 |

---

## 综合评分汇总

| 维度 | kilocode | opencode | continue | langcli | cline | CodePilot 强项 |
|------|----------|----------|----------|---------|-------|----------------|
| A1. Agent Loop | ★★ | ★★ | ★ | ★★ | ★★★ | — |
| A2. 工具系统 | ★★★ | ★★★ | ★★ | ★★★ | ★★ | — |
| A3. 安全沙箱 | — | ★★ | ★★★ | ★★★ | ★ | — |
| A4. 上下文压缩 | — | ★★★ | ★ | ★★★ | ★★ | — |
| A5. Provider | ★★★ | ★★★ | ★★ | ★★★ | ★★★ | — |
| A6. 会话持久化 | — | ★★★ | ★ | ★★ | ★★ | — |
| A7. Hooks | — | ★★★ | ★★ | ★★★ | ★★★ | — |
| A8. MCP | — | ★★★ | ★★ | ★★★ | ★★ | — |
| A9. Git | — | ★★ | ★ | ★★★ | ★★★ | — |
| A10. 记忆 | — | 弱 | 弱 | ★★★ | 弱 | ✓ |
| A11. RepoMap | 弱 | 弱 | ★★ | 弱 | 弱 | ✓ |
| A12. 费用/可观测 | — | ★★ | ★★ | ★★★ | ★★★ | — |
| A13. 错误恢复 | — | ★ | ★★ | ★★ | ★★ | — |
| B1. Multi-Agent | ★★★ | ★★★ | — | ★★★ | ★★★ | — |
| B2. Skills | — | ★★★ | — | ★★★ | ★★ | — |
| B3. Plugin | ★★ | ★★★ | ★★ | ★★★ | ★★★ | — |
| B4. LSP | — | — | ★★ | ★★★ | ★ | — |
| B5. Checkpoint | — | ★★★ | — | ★★ | ★★ | — |
| B6. Question | — | — | — | ★★★ | ★ | — |
| B7. Browser | — | — | — | ★★★ | ★★★ | — |
| B8. VCR/Evals | — | ★★★ | ★ | — | ★★★ | — |
| B9. Kanban | — | — | — | — | ★★★ | — |
| B10. Cron | — | — | — | ★★★ | ★★★ | — |
| B11. Connectors | — | ★★ | — | — | ★★★ | — |
| B12. Hub/Daemon | — | ★★★ | — | — | ★★★ | — |
| B13. Plan/Act | ★ | ★★ | — | ★ | ★★ | — |
| B14. Todo | — | — | — | ★ | ★ | — |
| B15. Worktree | — | — | — | ★★★ | ★★★ | — |
| B16. Remote Config | — | ★★ | — | — | ★★ | — |
| B17. Feature Flags | — | — | — | ★★★ | ★★ | — |

### 评分统计

| 项目 | ★★★ 数量 | ★★ 数量 | ★ 数量 | CodePilot 强 | 总优异数（★★★+★★）|
|------|----------|----------|--------|-------------|---------------------|
| **cline** | 10 | 9 | 3 | 2 | 19 |
| **langcli** | 13 | 3 | 2 | 2 | 16 |
| **opencode** | 8 | 6 | 1 | 2 | 14 |
| **kilocode** | 4 | 1 | 2 | 3 | 5 |
| **continue** | 1 | 6 | 4 | 2 | 7 |
| **CodePilot** | — | — | — | — | 2（记忆、RepoMap）|

### 关键发现

1. **cline 是综合最强的项目**（19 个优异数），在 Multi-Agent Teams、Kanban、Cron、Connectors、Hub/Daemon、Worktree、Plugin 沙箱等维度独占优势。
2. **langcli 是功能覆盖面最广的项目**（13 个 ★★★），在工具数量、安全引擎、上下文压缩、Multi-Agent、Skills、Plugin、LSP、Browser、Cron、Feature Flags 等维度领先。
3. **opencode 是架构最成熟的项目**（14 个优异数），Effect-TS + 事件溯源 + 分层 SDK + Plugin Host + VCR + Hub/Daemon。
4. **CodePilot 的独有优势**在 tree-sitter + PageRank RepoMap 和 MemoryManager（项目/用户级 + SQLite），这两个维度 5 个项目中均无对手。
5. **CodePilot 的最大短板**是缺乏 Multi-Agent、Skills、Plugin、Cron、Kanban、Connectors、Hub/Daemon、Worktree、Browser 等高级能力。
