# CodePilot 适用性评估 — 从 5 个编码智能体项目中可借鉴的能力

> **评估对象**：CodePilot（基线）← kilocode、opencode、continue、langcli、cline
> **评估日期**：2026-07-05
> **评估范围**：非 TUI 核心模块
> **评估维度**：30 维度（13 已有模块对标 + 17 缺失/薄弱能力）
> **硬约束**：① Rich + prompt_toolkit UI 不替换 ② asyncio 单进程本地 CLI ③ Python 3.11-3.13 优先复用 PyPI 包

---

## 评估方法论

每个能力按以下维度评估：

| 维度 | 说明 |
|------|------|
| **适用性** | ✅ 高度适用 / ⚠️ 部分适用 / ❌ 不适用 |
| **实现难度** | 🟢 小（<1 周）/ 🟡 中（1-4 周）/ 🔴 大（>4 周）|
| **优先级** | P0（立即）/ P1（近期）/ P2（中期）/ P3（远期）|
| **参考项目** | 最佳借鉴来源 |
| **Python 生态** | 可复用的 PyPI 包 |
| **CodePilot 影响** | 需要修改的现有模块 |

---

## P0：立即实施（高价值 + 低难度）

### 1. Question / Clarification 工具

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟢 小（2-3 天）|
| **优先级** | P0 |
| **参考项目** | langcli（`AskUserQuestionTool` + 多选项 + 延迟阻塞）、cline（`ask_question`）|
| **Python 生态** | 无需外部包，基于现有 `ApprovalManager` 的 UI 回调扩展 |
| **CodePilot 影响** | 新增 `tools/_impl/question.py` + 扩展 `ApprovalManager` 或新增 `QuestionManager` |

**实施方案**：
- 新增 `question` 工具（`BaseTool` 子类），接受 `question` + `options` + `allow_free_text` 参数。
- 复用 `ApprovalManager` 的 UI 回调机制（`UICallback` Protocol），新增 `on_question` 回调。
- Rich 渲染多选项面板（`radiolist_dialog` 或自定义面板），prompt_toolkit 处理输入。
- Agent 循环中 `question` 工具执行时阻塞等待用户回答（类似 `ApprovalManager` 的 Y/N/A/! 机制）。
- **不采用延迟阻塞**（langcli 的 Deferred Blocking），因为 CodePilot 是单进程同步等待更简单。

**借鉴要点**：
- langcli 的多选项 + 自由文本双模式。
- cline 的预设启用/禁用（在 `ModeConfig` 中配置 `enable_ask_question`）。

### 2. 模型目录 / Model Registry

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟢 小（3-5 天）|
| **优先级** | P0 |
| **参考项目** | cline（`catalog/` 生成/在线/推荐/别名）、opencode（模型目录）|
| **Python 生态** | `pydantic` 模型定义 + `httpx` 拉取在线目录 + `pyyaml` 本地 YAML |
| **CodePilot 影响** | 替换 `cost/tracker.py` 的 `PRICE_TABLE` + 新增 `models/registry.py` |

**实施方案**：
- 新增 `ModelInfo` Pydantic 模型（`name`/`provider`/`context_window`/`pricing`/`capabilities`/`tool_call_support`）。
- 新增 `ModelRegistry` 类，支持从本地 YAML + 在线 API（如 `models.dev`）加载。
- 替换 `PRICE_TABLE` 硬编码为 `ModelRegistry.get_model(name).pricing`。
- 支持会话内模型切换（`/model` 命令已存在，扩展为从注册表选择）。
- **不采用 cline 的 AI SDK 集成**（Vercel AI SDK 是 TypeScript 专属），但借鉴其模型目录分层（生成/在线/推荐/别名）。

**借鉴要点**：
- cline 的模型目录分层（`catalog.generated.ts` + `catalog-live.ts` + `catalog-cline-recommended.ts` + `model-id-aliases.ts`）。
- cline 的 `GatewayModelDefinition`（`id`/`name`/`providerId`/`capabilities`）。

### 3. MistakeTracker + LoopDetection 增强

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟢 小（2-3 天）|
| **优先级** | P0 |
| **参考项目** | cline（`MistakeTracker` + `LoopDetectionTracker`）|
| **Python 生态** | 无需外部包 |
| **CodePilot 影响** | 增强 `agent/loop_detector.py` + 新增 `agent/mistake_tracker.py` |

**实施方案**：
- 增强 `LoopDetector`：添加软/硬升级机制（cline 的 `softWarning`/`hardEscalation`），当前只有硬判定。
- 新增 `MistakeTracker`：追踪连续错误（`api_error`/`invalid_tool_call`/`tool_execution_failed`），达到 `maxConsecutiveMistakes` 时触发 `onLimitReached` 回调（停止 + 通知用户）。
- 添加 `appendRecoveryNotice` 机制：在对话中追加恢复通知消息，帮助 LLM 理解之前的错误。
- **不采用 cline 的 `LeveledLog`**，复用现有 `structlog`。

**借鉴要点**：
- cline 的 `MistakeTracker`（`MistakeReason` + `maxConsecutiveMistakes` + `onLimitReached` + `appendRecoveryNotice`）。
- cline 的 `LoopDetectionTracker`（`softWarning`/`hardEscalation` + `toolCallSignature` 排序键去重）。

### 4. apply_patch 工具

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟢 小（1-2 天）|
| **优先级** | P0 |
| **参考项目** | cline（`apply-patch-parser.ts` + `apply-patch.ts`）、opencode（`patch.ts`）|
| **Python 生态** | `patch` 库（PyPI）或自研 unified-diff 解析 |
| **CodePilot 影响** | 新增 `tools/_impl/apply_patch.py` |

**实施方案**：
- 新增 `apply_patch` 工具，接受 unified-diff 格式的补丁输入。
- 使用 `patch` 库或自研解析器应用补丁。
- 复用 `TrackedToolWrapper` 进行 undo 追踪和 Git auto-commit。

### 5. Skills 系统（基础版）

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟢 小（3-5 天）|
| **优先级** | P0 |
| **参考项目** | cline（frontmatter + 按需加载）、opencode（Skill 注册 + 来源 + 权限）|
| **Python 生态** | `python-frontmatter`（PyPI）解析 YAML frontmatter |
| **CodePilot 影响** | 新增 `skills/` 模块 + 扩展 `ToolRegistry` |

**实施方案**：
- 新增 `.codepilot/skills/` 目录约定。
- 使用 `python-frontmatter` 解析 SKILL.md 文件（`name`/`description`/`triggers`）。
- 新增 `SkillRegistry` 类：启动时扫描目录并解析 frontmatter（不加载完整内容），激活时才加载 `instructions`。
- 新增 `use_skill` 工具，Agent 可主动调用技能。
- **不采用 langcli 的 16 内置 Skill**（过多且场景不同），但借鉴其 Skill 改进调查机制。

**借鉴要点**：
- cline 的按需加载（启动时只解析 frontmatter，激活时才加载完整内容）。
- cline 的 `source: "global" | "project"` 来源区分。
- opencode 的 Skill 注册 + `ID.make` 唯一标识。

---

## P1：近期实施（高价值 + 中难度）

### 6. Sub-agent / Multi-Agent 编排（基础版）

| 维度 | 评估 |
|------|------|
| **适用性** | ⚠️ 部分适用（单进程内并行，非分布式）|
| **实现难度** | 🟡 中（2-3 周）|
| **优先级** | P1 |
| **参考项目** | cline（`spawn_agent` + 委托 Agent）、opencode（subagent 嵌套）|
| **Python 生态** | `asyncio` 原生协程并行 |
| **CodePilot 影响** | 重构 `AgentLoop` 支持嵌套调用 + 新增 `agent/subagent.py` |

**实施方案**：
- 引入 `SubAgentOrchestrator`：主 Agent 通过 `spawn_subagent` 工具派发子任务。
- 子 Agent 复用 `AgentLoop` 但使用独立的 `Pipeline` 配置（工具池、system prompt、模型）。
- 使用 `asyncio.gather` 实现并行子任务执行。
- 子 Agent 结果汇总到主 Agent 对话中。
- **不采用 cline 的完整 Teams 系统**（20+ 工具 + 邮箱 + 成果管理），过于复杂。
- **不采用 langcli 的 Swarm/远程 Agent**，单进程不需要。
- **不采用 Kanban**（cline），需要 Web UI 超出 CLI 范围。

**借鉴要点**：
- cline 的 `spawn_agent` 工具（`systemPrompt` + `task` 输入）。
- cline 的 `DelegatedAgentConfigProvider`（委托 Agent 配置）。
- opencode 的 subagent 嵌套 + `removeTools` 工具池控制。

### 7. Plugin 系统（基础版）

| 维度 | 评估 |
|------|------|
| **适用性** | ⚠️ 部分适用（进程内加载，非子进程沙箱）|
| **实现难度** | 🟡 中（2-3 周）|
| **优先级** | P1 |
| **参考项目** | cline（Plugin 沙箱 + 市场 + 定向匹配）、opencode（Plugin Host + transform API）|
| **Python 生态** | `importlib.metadata.entry_points`（已有）+ `pluggy`（PyPI，hook 插件框架）|
| **CodePilot 影响** | 重写 `extension.py` + 新增 `plugin/` 模块 |

**实施方案**：
- 重写 `ExtensionRegistry`：定义类型化插件接口（`PluginManifest` + `capabilities` + `setup()` + `teardown()`）。
- 使用 `pluggy` 管理插件 hook（`pre_tool_use`/`post_tool_use`/`pre_compact`/`session_start`/`session_end`）。
- 支持 `providerIds`/`modelIds` 定向匹配（cline 的 `PluginTargeting`）。
- **不采用 cline 的 `SubprocessSandbox`**（子进程隔离），因为 Python 进程内 `pluggy` 更轻量且 CodePilot 是单用户本地 CLI。
- **不采用市场服务**（cline），初期支持本地目录 + entry_points 加载。

**借鉴要点**：
- cline 的 `PluginManifest`（`capabilities`/`providerIds`/`modelIds`）+ 定向匹配。
- cline 的 `PluginSandbox` 超时控制（`importTimeoutMs`/`hookTimeoutMs`/`contributionTimeoutMs`）。
- opencode 的 `transform` API（插件可转换消息/工具/系统提示词）。

### 8. Snapshot / Checkpoint 系统

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（1-2 周）|
| **优先级** | P1 |
| **参考项目** | cline（Git stash/commit + 历史 + 差异 + 选择性恢复）、opencode（内容寻址树）|
| **Python 生态** | 复用现有 `GitManager`（subprocess git）|
| **CodePilot 影响** | 增强 `git/manager.py` + 新增 `session/checkpoint.py` |

**实施方案**：
- 基于 Git stash/commit 实现检查点（cline 模式）：每轮 Agent 执行前创建 Git stash，记录 `CheckpointEntry`（`ref`/`createdAt`/`runCount`/`kind`）。
- 检查点历史存储在 session 元数据中。
- 新增 `checkpoint diff` 命令：对比检查点与当前工作区。
- 新增 `checkpoint restore` 命令：恢复到指定检查点（按 runCount）。
- **不采用 opencode 的内容寻址树**（过于复杂），Git stash/commit 足够且复用现有 `GitManager`。

**借鉴要点**：
- cline 的 `CheckpointEntry`（`ref`/`createdAt`/`runCount`/`kind: "stash" | "commit"`）。
- cline 的 `compareCheckpointToWorkspace`（差异对比）。
- cline 的 `findCheckpointForRun`（按 runCount 选择性恢复）。
- cline 的 `recovery_notice` 消息过滤（恢复时跳过恢复通知消息）。

### 9. 压缩系统增强

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（1 周）|
| **优先级** | P1 |
| **参考项目** | cline（auto/manual 模式 + 遥测 + 长对话比率）、langcli（微压缩 + 前后 Hook）|
| **Python 生态** | 无需外部包 |
| **CodePilot 影响** | 增强 `context/manager.py` + `context/compressor.py` |

**实施方案**：
- 添加 auto/manual 压缩模式（cline）：auto 自动触发，manual 用户手动触发（`/compact` 命令）。
- 添加 `findLatestSummaryIndex`（cline）：查找已有摘要避免重复压缩。
- 添加压缩前后 Hook（langcli）：`PreCompact`/`PostCompact` 事件。
- 添加 `LONG_CONVERSATION_TARGET_RATIO`（cline）：长对话使用更激进的压缩比率。
- 添加压缩遥测（cline）：`captureCompactionExecuted`/`captureCompactionSkipped`。
- **不采用 langcli 的 6 种策略**（过于复杂），保持 4 种策略 + 增强。

**借鉴要点**：
- cline 的 auto/manual 模式 + `ContextCompactionMode`。
- cline 的 `findLatestSummaryIndex`（避免重复压缩）。
- cline 的 `LONG_CONVERSATION_TARGET_RATIO = 0.5`。
- langcli 的 `executePreCompactHooks`/`executePostCompactHooks`。
- cline 的 `TelemetryCompactionStrategy` 遥测。

### 10. Hooks 系统增强

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（1 周）|
| **优先级** | P1 |
| **参考项目** | cline（14 种事件 + `HookOutput`）、opencode（Claude Code 兼容 Hooks）|
| **Python 生态** | `pluggy`（PyPI）或自研 |
| **CodePilot 影响** | 增强 `hooks/registry.py` |

**实施方案**：
- 扩展 `HookEvent` 从 6 种到 14 种（cline）：添加 `PreToolUse`/`PostToolUse`（已有 `TOOL_CALL_BEFORE`/`AFTER`，重命名对齐）、`PreCompact`/`PostCompact`、`UserPromptSubmit`、`SessionShutdown`、`AgentStart`/`AgentEnd`/`AgentError`/`AgentAbort`/`AgentResume`。
- 扩展 `HookResult`：添加 `contextModification`（修改上下文）、`overrideInput`（覆盖工具输入）、`review`（标记需审查）。
- 支持 `HookOutput` 的 `cancel` 操作（取消当前操作）。
- **不采用 cline 的子进程 Hooks**（隔离执行），进程内 `pluggy` 更简单。
- **不采用 cline 的文件配置 Hooks**（`.clinehooks/` 目录），初期通过 `pluggy` entry_points 加载。

**借鉴要点**：
- cline 的 14 种 Hook 事件类型。
- cline 的 `HookOutput`（`contextModification`/`cancel`/`review`/`overrideInput`）。
- opencode 的 Claude Code 兼容 Hooks 事件名。

### 11. Provider 路由增强

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（1-2 周）|
| **优先级** | P1 |
| **参考项目** | cline（Gateway + 路由系统 + AI SDK）、langcli（依赖注入钩子）|
| **Python 生态** | `httpx` + 自研路由 |
| **CodePilot 影响** | 增强 `providers/base.py` + 新增 `providers/routing/` |

**实施方案**：
- 新增 `ProviderRouting` 模块：根据模型/提供商路由不同的消息格式和选项。
- Anthropic prompt cache 路由（cline）：对 Anthropic 模型自动添加 `cache_control` 到最后一条 user 消息。
- 推理内容路由（cline）：支持 `reasoning`/`thinking` 内容的流式传输（`ThinkingDelta` 已有，扩展为完整的 `ApiStreamReasoningChunk`）。
- **不采用 cline 的 Gateway 架构**（`GatewayRegistry` + `Gateway` 接口），CodePilot 的 `BaseProvider` ABC 已足够，只需增强路由。
- **不采用 cline 的 AI SDK 集成**（Vercel AI SDK 是 TypeScript 专属）。
- **不采用 cline 的模型目录分层**（已在 P0 模型目录中实施）。

**借鉴要点**：
- cline 的 `applyPromptCacheToLastTextPart`（Anthropic prompt cache）。
- cline 的 `ApiStreamReasoningChunk`（`reasoning`/`details`/`signature`/`redacted_data`）。
- cline 的路由系统（`anthropic-compatible.ts`/`glm-thinking.ts`/`minimax-thinking.ts`）。
- langcli 的依赖注入钩子（`registerHooks`/`registerClientFactories`）。

---

## P2：中期实施（中等价值 + 中-大难度）

### 12. LSP 集成

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（2-3 周）|
| **优先级** | P2 |
| **参考项目** | langcli（完整 LSP 子系统）、cline（VSCode 诊断集成）|
| **Python 生态** | `multilspy`（PyPI，多语言 LSP 客户端）、`pylsp`（Python LSP）|
| **CodePilot 影响** | 新增 `lsp/` 模块 + 新增 `lsp_tools`（goto_def/hover/references）|

**实施方案**：
- 使用 `multilspy` 作为 LSP 客户端（支持 Python/JS/TS/Go/Rust 等多语言）。
- 新增 `LSPManager`：管理多语言 server，按文件扩展名 spawn。
- 新增 LSP 工具：`goto_definition`、`hover`、`find_references`、`workspace_symbols`。
- 诊断实时推送：LSP 诊断变化时触发 `HookEvent.TOOL_CALL_AFTER`。
- **不采用 langcli 的自研 LSP 客户端**（`vscode-jsonrpc`），`multilspy` 更适合 Python 生态。
- **不采用 cline 的 VSCode 诊断集成**（依赖 VSCode API），CodePilot 是 CLI 工具。

**借鉴要点**：
- langcli 的 `LSPClient`（`StreamMessageReader`/`StreamMessageWriter` + `InitializeParams`/`ServerCapabilities`）。
- langcli 的 `onCrash` 回调（进程崩溃重启）。
- langcli 的 `LSPDiagnosticRegistry`（诊断注册表）。
- cline 的增量诊断（`getNewDiagnostics` 对比新旧找出新问题）。

### 13. Browser 自动化

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（1-2 周）|
| **优先级** | P2 |
| **参考项目** | cline（Puppeteer-core + 截图 + 远程）、langcli（Computer Use）|
| **Python 生态** | `playwright`（PyPI，比 Puppeteer 更强大的 Python 浏览器自动化）|
| **CodePilot 影响** | 新增 `browser/` 模块 + 新增 `browser_action` 工具 |

**实施方案**：
- 使用 `playwright` 作为浏览器自动化引擎（Python 原生支持，比 Puppeteer-core 更适合）。
- 新增 `BrowserSession` 类：管理浏览器连接、页面、截图。
- 新增 `browser_action` 工具：navigate/click/type/screenshot/scroll/evaluate。
- 支持 Chrome 发现（cline 的 `discoverChromeInstances`）和远程连接。
- 截图优化：WebP 格式 + 尺寸限制。
- **不采用 cline 的 Puppeteer-core**（Node.js 库），`playwright` 是 Python 生态最佳选择。

**借鉴要点**：
- cline 的 `BrowserSession`（连接/启动/截图/鼠标/远程）。
- cline 的 `BrowserDiscovery`（Chrome 实例发现）。
- cline 的 WebP 截图优化。
- cline 的遥测追踪（`sessionStartTime`/`browserActions`）。

### 14. VCR / Evals 系统

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（2-3 周）|
| **优先级** | P2 |
| **参考项目** | cline（Provider VCR + gRPC 录制 + 评估系统）、opencode（VCR HTTP 录制）|
| **Python 生态** | `vcrpy`（PyPI，HTTP 录制回放）、`pytest`（测试框架）|
| **CodePilot 影响** | 新增 `evals/` 目录 + 新增 `testing/vcr.py` |

**实施方案**：
- 使用 `vcrpy` 录制 LLM API 请求/响应（cassette 模式）。
- 新增 `evals/` 目录：测试用例（prompt + expected behavior）+ 评分标准 + CI 集成。
- 评估框架：运行 Agent 对测试用例，检查工具调用序列/文件变更/输出内容。
- Provider 请求捕获（cline 的 `wrapFetchForProviderRequestCapture`）：用 `httpx` interceptor。
- **不采用 cline 的 gRPC 录制**（CodePilot 无 gRPC），但借鉴其评估系统架构。

**借鉴要点**：
- cline 的 Provider VCR（JSON 录制 + 回放）。
- cline 的评估系统架构（benchmarks + e2e + smoke-tests + analysis）。
- cline 的 Provider 请求捕获。
- opencode 的 VCR HTTP 录制。

### 15. Cron / Scheduled Agents

| 维度 | 评估 |
|------|------|
| **适用性** | ⚠️ 部分适用（单进程定时器，非持久化守护进程）|
| **实现难度** | 🟡 中（1-2 周）|
| **优先级** | P2 |
| **参考项目** | cline（完整 Cron 系统）、langcli（`ScheduleCronTool`）|
| **Python 生态** | `APScheduler`（PyPI，高级 Python 调度器）、`schedule`（PyPI）|
| **CodePilot 影响** | 新增 `scheduler/` 模块 + 新增 `schedule_cron` 工具 |

**实施方案**：
- 使用 `APScheduler` 作为调度引擎（支持 cron 表达式 + 持久化 + 进程内调度）。
- 新增 `SchedulerManager`：管理定时任务，支持 create/list/delete。
- 定时任务持久化到 SQLite（复用现有 `DatabaseManager`）。
- 新增 `schedule_cron` 工具：Agent 可创建定时任务。
- **不采用 cline 的完整 Cron 系统**（CronService + CronReconciler + CronWatcher + CronMaterializer + CronRunner + CronEventIngress + CronReportWriter），过于复杂。
- **不采用 cline 的 Hub/Daemon 模式**（需要独立守护进程），CodePilot 是单进程 CLI。
- 调度只在 CodePilot 运行时生效（非跨重启持久），除非配合 headless 模式。

**借鉴要点**：
- cline 的 `claimLeaseSeconds`（任务认领租约，防止重复执行）。
- cline 的 `globalMaxConcurrency`（全局并发限制）。
- cline 的 `watcherDebounceMs`（防抖）。
- langcli 的 `ScheduleCronTool`（CronCreate/Delete/List 工具设计）。

### 16. Worktree 隔离

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（1 周）|
| **优先级** | P2 |
| **参考项目** | cline（11 个 Worktree 操作）、langcli（`EnterWorktreeTool`/`ExitWorktreeTool`）|
| **Python 生态** | 复用现有 `GitManager`（subprocess git worktree）|
| **CodePilot 影响** | 增强 `git/manager.py` + 新增 `worktree` 命令 |

**实施方案**：
- 增强 `GitManager`：添加 `create_worktree`/`delete_worktree`/`switch_worktree`/`list_worktrees` 方法。
- 新增 `worktree` 命令：`codepilot worktree create/switch/list/delete`。
- Worktree 与 session 关联：每个 worktree 可以有独立的 session。
- **不采用 cline 的 11 个操作**（过于详细），实现核心 4 个（create/switch/list/delete）即可。
- **不采用 cline 的 Kanban 每卡片 Worktree**（需要 Kanban 系统支持）。

**借鉴要点**：
- cline 的 `createWorktreeInclude`（创建 Worktree 并包含特定文件）。
- cline 的 `mergeWorktree`（合并 Worktree）。
- langcli 的 `EnterWorktreeTool`/`ExitWorktreeTool`（工具化设计）。

---

## P3：远期/不适用

### 17. Kanban / 任务看板

| 维度 | 评估 |
|------|------|
| **适用性** | ❌ 不适用（需要 Web UI，超出 CLI 范围）|
| **优先级** | P3 |
| **参考项目** | cline（Web 多 Agent 并行任务板）|

**不采用原因**：CodePilot 是 CLI 工具（约束 ①），Kanban 需要 Web UI。如需多 Agent 并行，使用 Sub-agent 编排（P1）+ Worktree 隔离（P2）替代。

### 18. Connectors (消息平台)

| 维度 | 评估 |
|------|------|
| **适用性** | ❌ 不适用（需要持久 webhook 服务器，超出单进程 CLI 范围）|
| **优先级** | P3 |
| **参考项目** | cline（6 平台连接器）|

**不采用原因**：CodePilot 是单进程本地 CLI（约束 ②），消息平台连接器需要持久 webhook 服务器。如需远程触发，使用 Headless 模式 + cron 替代。

### 19. Hub / Daemon 模式

| 维度 | 评估 |
|------|------|
| **适用性** | ❌ 不适用（需要独立守护进程，超出单进程 CLI 范围）|
| **优先级** | P3 |
| **参考项目** | cline（完整 Hub 系统）、opencode（`@opencode/server`）|

**不采用原因**：CodePilot 是单进程本地 CLI（约束 ②），Hub/Daemon 需要独立守护进程。

### 20. Feature Flags

| 维度 | 评估 |
|------|------|
| **适用性** | ⚠️ 部分适用（本地配置文件，非远程服务）|
| **实现难度** | 🟢 小（2-3 天）|
| **优先级** | P3 |
| **参考项目** | cline（`FeatureFlagsService` + 多提供者）、langcli（GrowthBook A/B）|

**实施方案**：如需实施，使用本地 YAML 配置文件 + `pydantic` 模型。不采用远程 Feature Flag 服务（GrowthBook/LaunchDarkly）。

### 21. PTY 持久终端

| 维度 | 评估 |
|------|------|
| **适用性** | ✅ 高度适用 |
| **实现难度** | 🟡 中（1-2 周）|
| **优先级** | P3（TUI 调研决定优先级）|
| **参考项目** | opencode（PTY + 环形 buffer + 多订阅者）|
| **Python 生态** | `ptyprocess`/`pexpect`（PyPI）|

**说明**：PTY 实现由 TUI 调研（research-tui-clis）决定优先级，此处仅标注 Python 生态路径。

---

## 总结：优先级路线图

### P0（立即，1-2 周内完成）

| # | 能力 | 难度 | 参考项目 | 预计工时 |
|---|------|------|----------|----------|
| 1 | Question 工具 | 🟢 | langcli/cline | 2-3 天 |
| 2 | 模型目录 / Model Registry | 🟢 | cline | 3-5 天 |
| 3 | MistakeTracker + LoopDetection 增强 | 🟢 | cline | 2-3 天 |
| 4 | apply_patch 工具 | 🟢 | cline/opencode | 1-2 天 |
| 5 | Skills 系统（基础版） | 🟢 | cline/opencode | 3-5 天 |

### P1（近期，1-2 月内完成）

| # | 能力 | 难度 | 参考项目 | 预计工时 |
|---|------|------|----------|----------|
| 6 | Sub-agent 编排（基础版） | 🟡 | cline/opencode | 2-3 周 |
| 7 | Plugin 系统（基础版） | 🟡 | cline/opencode | 2-3 周 |
| 8 | Snapshot / Checkpoint | 🟡 | cline | 1-2 周 |
| 9 | 压缩系统增强 | 🟡 | cline/langcli | 1 周 |
| 10 | Hooks 系统增强 | 🟡 | cline/opencode | 1 周 |
| 11 | Provider 路由增强 | 🟡 | cline/langcli | 1-2 周 |

### P2（中期，3-6 月内完成）

| # | 能力 | 难度 | 参考项目 | 预计工时 |
|---|------|------|----------|----------|
| 12 | LSP 集成 | 🟡 | langcli | 2-3 周 |
| 13 | Browser 自动化 | 🟡 | cline | 1-2 周 |
| 14 | VCR / Evals | 🟡 | cline/opencode | 2-3 周 |
| 15 | Cron / Scheduled Agents | 🟡 | cline/langcli | 1-2 周 |
| 16 | Worktree 隔离 | 🟡 | cline/langcli | 1 周 |

### P3（远期/不适用）

| # | 能力 | 原因 |
|---|------|------|
| 17 | Kanban | 需要 Web UI |
| 18 | Connectors | 需要持久服务器 |
| 19 | Hub/Daemon | 需要独立守护进程 |
| 20 | Feature Flags | 可选，本地配置文件 |
| 21 | PTY 持久终端 | TUI 调研决定 |

---

## CodePilot 保持的独有优势

以下能力 CodePilot 已有且 5 个项目中均无对手，应继续保持和优化：

1. **tree-sitter + PageRank RepoMap**：`RepoMapper` 使用 tree-sitter 解析 + networkx PageRank 排序 + SQLite 缓存，是 6 个项目中唯一的代码结构理解能力。
2. **MemoryManager（项目/用户级 + SQLite）**：双层记忆 + 文件/SQLite 双存储 + filelock 跨进程同步，是 6 个项目中最完整的记忆系统（langcli 的 `memdir/` 也有但实现路径不同）。
3. **三层安全（路径沙箱 + 命令过滤 + 用户审批）**：`Sandbox` + `CommandFilter` + `ApprovalManager` 三层安全，虽然 langcli 的 2500+ 行 Bash 安全引擎更强大，但 CodePilot 的三层架构在 Python 生态中已足够。
4. **四策略压缩（summary/truncate/hybrid/layered）**：4 种策略 + `LayeredCompressor` 四层渐进压缩 + 两阶段锁策略，虽然 langcli 有 6 种策略，但 CodePilot 的 4 种已覆盖主要场景。
5. **FailoverProvider + aiobreaker + tenacity**：Failover 自动故障切换 + 熔断器 + 指数退避重试 + 限流，韧性工程在 6 个项目中最完整。
