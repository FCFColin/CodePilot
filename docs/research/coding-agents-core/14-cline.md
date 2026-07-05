# cline 调研笔记 — 非 TUI 核心模块

> **项目名**：cline
> **技术栈**：TypeScript + Bun + Zod + AI SDK（Vercel），monorepo（sdk/packages/ + apps/）
> **本地路径**：`docs/research/coding-agents-core/_repos/cline/`
> **调研日期**：2026-07-05
> **调研范围**：非 TUI 核心模块（TUI 由 research-tui-clis 负责）
> **备注**：cline 是 5 个项目中架构最成熟的——分层 SDK（shared → llms → agents → core → apps），12+ provider 系列，完整 Multi-Agent Teams + Kanban + Cron + Connectors + Hub/Daemon 模式。SDK 是独立可用的引擎，驱动 CLI、VSCode 扩展、JetBrains 插件和 Kanban 四种宿主。

---

## A 组：已有模块对标（13 维【主】）

### A1. Agent Loop / Pipeline

- **有此能力**：是。`AgentRuntime`（`@cline/agents`）+ `SessionRuntimeOrchestrator`（`@cline/core`）双层架构。
- **实现细节**：
  - `sdk/packages/agents/src/agent-runtime.ts:46-100`：`AgentRuntime`——接受 `AgentRuntimeConfig`（两种形式：预构建 `AgentModel` 或 providerId+modelId），内部执行 agent 迭代循环。`AgentRunInput` = `string | AgentMessage | readonly AgentMessage[]`，`AgentEventListener` 接收 `AgentRuntimeEvent`。
  - `sdk/packages/core/src/runtime/orchestration/session-runtime.ts:38-85`：`BuiltRuntime` 接口——`tools`/`hooks`/`logger`/`telemetry`/`teamRuntime`/`delegatedAgentConfigProvider`/`extensions`/`completionPolicy`/`registerLeadAgent`/`shutdown`。`SessionRuntime` 接口——`start`/`send`/`abort`/`stop`/`poll`。
  - `sdk/packages/core/src/runtime/orchestration/runtime-builder.ts`：运行时构建器——组装工具、hooks、扩展、团队运行时。
  - `sdk/packages/core/src/runtime/orchestration/session-runtime-orchestrator.ts`：会话运行时编排器。
  - `sdk/packages/core/src/runtime/safety/loop-detection.ts:20-80`：`LoopDetectionTracker`——`LoopDetectionState`（`lastToolName`/`lastToolSignature`/`consecutiveIdenticalCount`）、`checkRepeatedToolCall`（softWarning + hardEscalation）、`toolCallSignature`（排序键后 JSON 序列化）。
  - `sdk/packages/core/src/runtime/safety/mistake-tracker.ts:44-80`：`MistakeTracker`——`MistakeReason`（`api_error`/`invalid_tool_call`/`tool_execution_failed`）、`RecordMistakeInput`（`iteration`/`reason`/`details`/`forceAtLimit`）、`MistakeOutcome`（`continue` + guidance 或 `stop` + message）、`maxConsecutiveMistakes` 限制 + `onLimitReached` 回调。
  - `sdk/packages/core/src/runtime/turn-queue/`：轮次队列管理。
  - `apps/cli/src/runtime/interactive/session-runtime.ts`：CLI 交互式会话运行时。
- **比 CodePilot 强**：双层运行时架构（AgentRuntime + SessionRuntimeOrchestrator），`LoopDetectionTracker`（软/硬升级），`MistakeTracker`（连续错误追踪 + 恢复通知），`BuiltRuntime.registerLeadAgent`（主 Agent 注册），`shutdown` 优雅关闭。CodePilot 有 Pipeline 但无循环检测和错误追踪。
- **可借鉴**：`LoopDetectionTracker`（软/硬升级 + 签名去重）、`MistakeTracker`（连续错误追踪 + 恢复通知 + onLimitReached 回调）、`BuiltRuntime.registerLeadAgent`、`shutdown` 优雅关闭。

### A2. 工具系统

- **有此能力**：是。9 个默认工具 + MCP 工具 + Plugin 工具 + Team 工具 + Skills，ToolPresets 预设组合。
- **实现细节**：
  - `apps/vscode/src/shared/tools.ts:8-35`：`ClineDefaultTool` 枚举——26 个工具 ID（ASK/ATTEMPT/BASH/FILE_EDIT/FILE_READ/FILE_NEW/SEARCH/LIST_FILES/LIST_CODE_DEF/BROWSER/MCP_USE/MCP_ACCESS/MCP_DOCS/NEW_TASK/PLAN_MODE/ACT_MODE/TODO/WEB_FETCH/WEB_SEARCH/CONDENSE/SUMMARIZE_TASK/REPORT_BUG/NEW_RULE/APPLY_PATCH/USE_SKILL/USE_SUBAGENTS）。
  - `sdk/packages/core/src/extensions/tools/constants.ts:12-37`：`DefaultToolNames`——9 个 SDK 默认工具（READ_FILES/SEARCH_CODEBASE/RUN_COMMANDS/FETCH_WEB_CONTENT/APPLY_PATCH/EDITOR/SKILLS/ASK/SUBMIT_AND_EXIT）。
  - `sdk/packages/core/src/extensions/tools/definitions.ts:1-100`：`createDefaultTools` 工厂——通过 `CreateDefaultToolsOptions` 配置各工具启用/禁用，使用 Zod schema 验证输入。
  - `sdk/packages/core/src/extensions/tools/presets.ts:20-100`：`ToolPresets`——4 种预设（`act`：全功能开发、`plan`：只读分析、`search`：搜索聚焦、`minimal`：最小工具集）。每种预设配置 `enableReadFiles`/`enableSearch`/`enableBash`/`enableWebFetch`/`enableApplyPatch`/`enableEditor`/`enableSkills`/`enableAskQuestion`/`enableSubmitAndExit`/`enableSpawnAgent`/`enableAgentTeams`。
  - `sdk/packages/core/src/extensions/tools/model-tool-routing.ts`：模型工具路由——根据模型能力路由工具。
  - `sdk/packages/core/src/extensions/tools/executors/`：执行器——`bash.ts`（spawn + 超时 + 输出截断）、`file-read.ts`、`search.ts`、`editor.ts`、`apply-patch.ts`（patch 解析 + 应用）、`web-fetch.ts`。
  - `sdk/packages/core/src/extensions/tools/team/`：团队工具——`team-tools.ts`（20+ 团队操作）、`spawn-agent-tool.ts`（子 Agent 生成）、`configured-agent-tool.ts`（配置式 Agent）、`delegated-agent.ts`（委托 Agent）。
  - `sdk/packages/core/src/extensions/tools/runtime.ts`：工具运行时。
- **比 CodePilot 强**：ToolPresets 预设组合（act/plan/search/minimal），`model-tool-routing` 根据模型能力路由工具，apply-patch 补丁工具，team 工具（20+ 团队操作），configured-agent-tool 配置式 Agent。CodePilot 有 ToolRegistry 但无预设和模型路由。
- **可借鉴**：ToolPresets 预设组合（act/plan/search/minimal）、`model-tool-routing` 模型能力路由、apply-patch 补丁工具。

### A3. 安全沙箱与审批

- **有此能力**：是。AutoApprovalSettings + SubprocessSandbox（Plugin 沙箱）+ ToolApproval + LoopDetection + MistakeTracker。
- **实现细节**：
  - `apps/vscode/src/shared/AutoApprovalSettings.ts:1-44`：`AutoApprovalSettings`——`actions`（`readFiles`/`editFiles`/`executeSafeCommands`/`executeAllCommands`/`useBrowser`/`useMcp`）+ `enableNotifications` + 版本号（竞态防护）。
  - `sdk/packages/core/src/runtime/tools/subprocess-sandbox.ts:1-60`：`SubprocessSandbox`——子进程沙箱，通过 IPC 消息（`call`/`response`/`event`）与沙箱进程通信，支持 `bootstrapScript`/`bootstrapFile`/`runtimeExecutable`，超时控制。
  - `sdk/packages/core/src/extensions/plugin/plugin-sandbox.ts:1-60`：`PluginSandbox`——Plugin 沙箱，基于 `SubprocessSandbox`，支持 `importTimeoutMs`/`hookTimeoutMs`/`contributionTimeoutMs`，转发 `workspaceInfo`/`session`/`client`/`user`/`logger`。
  - `sdk/packages/core/src/runtime/orchestration/session-runtime.ts:70-73`：`requestToolApproval`——工具审批回调，`ToolApprovalRequest` → `ToolApprovalResult`。
  - `sdk/packages/core/src/extensions/tools/executors/bash.ts:34-73`：Bash 执行器——`shell`（默认 bash/PowerShell）、`timeoutMs`（30s 默认）、`maxOutputChars`（48000，中间截断保留头尾）、`env` 环境变量、`combineOutput`。
  - `sdk/packages/core/src/runtime/safety/loop-detection.ts`：循环检测——软警告 + 硬升级。
  - `sdk/packages/core/src/runtime/safety/mistake-tracker.ts`：错误追踪——连续错误限制 + 恢复通知。
  - `apps/cli/src/runtime/interactive/approvals.ts`：CLI 审批处理。
  - `apps/cli/src/runtime/tool-policies.ts`：工具策略。
- **比 CodePilot 弱**：无专门的命令过滤器（CodePilot 有 `CommandFilter` 约 100 行危险命令匹配），cline 依赖 `AutoApprovalSettings` 的 `executeSafeCommands`/`executeAllCommands` 二分法。无路径沙箱验证（CodePilot 有 `Sandbox` 路径验证）。
- **比 CodePilot 强**：`SubprocessSandbox` Plugin 沙箱（子进程隔离 + IPC），`PluginSandbox` 超时控制（import/hook/contribution），版本号竞态防护。
- **可借鉴**：`SubprocessSandbox` 子进程沙箱模式（IPC 通信 + 超时控制）、版本号竞态防护、`maxOutputChars` 中间截断（保留头尾）。

### A4. 上下文管理与压缩

- **有此能力**：是。双策略压缩——agentic（LLM 摘要）+ basic（截断），auto/manual 模式。
- **实现细节**：
  - `sdk/packages/core/src/extensions/context/compaction.ts:1-100`：主压缩模块——`ContextPipelinePrepareTurnInput`/`ContextPipelinePrepareTurnResult`、`ContextCompactionMode`（`auto`/`manual`）、`BuiltinCompactionStrategyRunner`、`resolveMaxInputTokens`（从 config/model/contextWindow 解析）、`MIN_CONTEXT_DERIVED_INPUT_RATIO = 0.5`、`LONG_CONVERSATION_TARGET_RATIO = 0.5`。
  - `sdk/packages/core/src/extensions/context/agentic-compaction.ts:1-80`：Agentic 压缩——`runAgenticCompaction`，使用 LLM 生成摘要（`generateSummary`），`findCutIndex`（基于 `preserveRecentTokens` 找切割点），`serializeConversation`（序列化对话），`extractFileOps`（提取文件操作），`buildSummaryMessage`（构建摘要消息），`findLatestSummaryIndex`（查找最新摘要）。
  - `sdk/packages/core/src/extensions/context/basic-compaction.ts`：Basic 压缩——简单截断。
  - `sdk/packages/core/src/extensions/context/compaction-shared.ts`：共享工具——`createTokenEstimator`、`DEFAULT_MAX_INPUT_TOKENS`、`DEFAULT_PRESERVE_RECENT_TOKENS`、`DEFAULT_RESERVE_TOKENS`、`DEFAULT_TARGET_RATIO`、`DEFAULT_THRESHOLD_RATIO`、`resolveSummarizerConfig`。
  - `apps/cli/src/runtime/interactive/compaction.ts`：CLI 交互式压缩。
  - `sdk/packages/core/src/services/telemetry/core-events.ts`：`captureCompactionExecuted`/`captureCompactionSkipped` 遥测。
- **比 CodePilot 强**：双策略压缩（agentic LLM 摘要 + basic 截断），auto/manual 模式，`TelemetryCompactionStrategy` 遥测，长对话目标比率（`LONG_CONVERSATION_TARGET_RATIO = 0.5`），`resolveSummarizerConfig` 摘要器配置解析。CodePilot 有 4 种策略（summary/truncate/hybrid/layered）但无 auto/manual 模式和遥测。
- **比 CodePilot 弱**：只有 2 种策略（CodePilot 有 4 种：summary/truncate/hybrid/layered）。
- **可借鉴**：auto/manual 压缩模式、`TelemetryCompactionStrategy` 遥测、`LONG_CONVERSATION_TARGET_RATIO` 长对话比率、`resolveSummarizerConfig` 摘要器配置、`findLatestSummaryIndex` 查找已有摘要避免重复压缩。

### A5. Provider 抽象与流式

- **有此能力**：是。`@cline/llms` 独立包 + Gateway 架构 + 12+ provider 系列 + AI SDK 集成。
- **实现细节**：
  - `sdk/packages/llms/src/providers/registry.ts:1-100`：`GatewayRegistry`——`providers`/`providerConfigs` Map，`cloneManifest`（深拷贝 manifest）、`mergeModels`（合并 manifest + config 模型）、`mergeProviderMetadata`（合并路由元数据，promptCache/reasoning 分支边界合并）、`createUnregisteredModel`（未注册模型创建）。
  - `sdk/packages/llms/src/providers/gateway.ts:37-51`：`Gateway` 接口——`registerProvider`/`configureProvider`/`listProviders`/`listModels`/`createAgentModel`/`stream`。`GatewayModelAdapter` 实现 `AgentModel`。
  - `sdk/packages/llms/src/providers/builtins.ts:54-87`：`ProviderFamily` = 12 种（`openai`/`openai-compatible`/`anthropic`/`google`/`vertex`/`bedrock`/`mistral`/`claude-code`/`openai-codex`/`opencode`/`dify`/`sap-ai-core`）。`BuiltinSpec` 接口——`id`/`name`/`family`/`protocol`/`client`/`capabilities`/`modelsFactory`/`env`/`apiKeyEnv`/`defaults`/`configFields`/`metadata`。
  - `sdk/packages/llms/src/providers/ai-sdk.ts:1-80`：AI SDK 集成——使用 Vercel AI SDK 的 `streamText`，`formatMessagesForAiSdk`（消息格式转换）、`applyPromptCacheToLastTextPart`（Anthropic prompt cache）、`shouldIncludeReasoningHistory`（推理历史包含决策）、`composeAiSdkProviderOptions`（provider options 组合）。
  - `sdk/packages/llms/src/providers/handler.ts:25-69`：`ApiHandler` 接口——`getMessages`/`createMessage`/`getModel`/`getApiStreamUsage`/`abort`/`setAbortSignal`。`SingleCompletionHandler` 接口——`completePrompt`。
  - `sdk/packages/llms/src/providers/stream.ts:8-80`：`ApiStream` = `AsyncGenerator<ApiStreamChunk>`，`ApiStreamChunk` = text/reasoning/usage/tool_calls/done。`ApiStreamReasoningChunk`——`reasoning`/`details`/`signature`/`redacted_data`。`ApiStreamUsageChunk`——`inputTokens`/`outputTokens`/`cacheWriteTokens`/`cacheReadTokens`/`thoughtsTokenCount`/`totalCost`。
  - `sdk/packages/llms/src/providers/routing/`：路由——`anthropic-compatible.ts`（Anthropic/Qwen cache routing）、`glm-thinking.ts`（GLM 思维路由）、`minimax-thinking.ts`（MiniMax 思维路由）、`provider-options.ts`（provider options 组合）、`reasoning-codecs.ts`（推理编解码）。
  - `sdk/packages/llms/src/catalog/`：模型目录——`catalog.generated.ts`（生成目录）、`catalog-live.ts`（在线目录）、`catalog-cline-recommended.ts`（推荐目录）、`model-id-aliases.ts`（模型 ID 别名）。
  - `sdk/packages/llms/src/services/langfuse-telemetry.ts`：Langfuse 遥测集成。
  - `sdk/packages/core/src/services/llms/handler-factory.ts:1-60`：`handler-factory`——`buildGatewayProviderOptions`（构建 gateway provider options，支持 region/apiLine/openRouterProviderSorting/azure/bedrock 等），`usesOpenAICompatibleClient`（OpenAI 兼容客户端检测），`createHandlerAsync`（异步创建 handler）。
- **比 CodePilot 强**：`@cline/llms` 独立包（CodePilot 内嵌），Gateway 架构（`GatewayRegistry` + `Gateway` 接口），12+ provider 系列（CodePilot 有 OpenAI/Anthropic/Failover），AI SDK 集成（Vercel `streamText`），路由系统（Anthropic cache/GLM thinking/MiniMax thinking），模型目录（生成/在线/推荐/别名），Langfuse 遥测，推理编解码，`ApiStreamReasoningChunk`（推理内容流式），`redacted_data`（密文推理）。
- **可借鉴**：Gateway 架构（`GatewayRegistry` + `Gateway` 接口 + `GatewayModelAdapter`）、AI SDK 集成（`streamText` + `formatMessagesForAiSdk`）、路由系统（Anthropic prompt cache/GLM thinking/MiniMax thinking）、模型目录（生成/在线/推荐/别名）、`ApiStreamReasoningChunk`（推理内容流式 + `redacted_data`）、Langfuse 遥测。

### A6. 会话持久化与 resume

- **有此能力**：是。SQLite 存储 + JSON manifest + 团队持久化 + OCC 重试。
- **实现细节**：
  - `sdk/packages/core/src/services/storage/sqlite-session-store.ts:25-80`：`SqliteSessionStore`——`sessionsDirPath`（默认 `resolveDbDataDir()`），`sessions.db` 数据库，`ensureSessionSchema`（含 legacy migrations），`run`/`queryOne`/`queryAll`/`insertSession`/`updateSession`/`getSession`/`listSessions`/`deleteSession`。
  - `sdk/packages/core/src/session/services/persistence-service.ts:41-100`：`UnifiedSessionPersistenceService`——`SessionManifestStore`（manifest 存储）+ `TeamChildSessionManager`（团队子会话管理），`OCC_MAX_RETRIES = 4`（乐观并发控制重试），`toPersistedMessages`（消息持久化 + 元数据），`STALE_REASON = "failed_external_process_exit"`（陈旧会话标记），`TEAM_HEARTBEAT_LOG_INTERVAL_MS = 30_000`（团队心跳）。
  - `sdk/packages/core/src/session/models/`：`session-graph.ts`（会话图）、`session-manifest.ts`（会话 manifest）、`session-row.ts`（会话行）。
  - `sdk/packages/core/src/session/stores/`：`conversation-store.ts`（对话存储）、`session-manifest-store.ts`（manifest 存储）、`team-persistence-store.ts`（团队持久化存储）。
  - `sdk/packages/core/src/session/session-snapshot.ts`：会话快照。
  - `sdk/packages/core/src/session/session-versioning-service.ts`：会话版本控制。
  - `sdk/packages/core/src/services/storage/team-store.ts` / `sqlite-team-store.ts`：团队存储。
  - `sdk/packages/core/src/services/storage/provider-settings-manager.ts`：Provider 设置管理。
- **比 CodePilot 强**：SQLite 存储（CodePilot 用 JSON 文件），OCC 乐观并发控制（4 次重试），团队子会话管理 + 心跳，会话版本控制，陈旧会话标记，`SessionManifestStore` manifest 存储。CodePilot 有 JSON 存储 + 事件溯源但无 SQLite/OCC/团队持久化。
- **可借鉴**：SQLite 会话存储、OCC 乐观并发控制（`OCC_MAX_RETRIES = 4`）、团队子会话管理 + 心跳、会话版本控制、陈旧会话标记。

### A7. Hooks 系统

- **有此能力**：是。子进程 Hooks + 文件配置 Hooks + 审计 Hooks + 生命周期 Hooks。
- **实现细节**：
  - `sdk/packages/core/src/hooks/subprocess.ts:1-80`：子进程 Hooks——`HookEventName`（`PreToolUse`/`PostToolUse`/`TaskStart`/`TaskComplete`/`TaskCancel`/`TaskResume`/`UserPromptSubmit`/`PreCompact`/`SessionShutdown`/`AgentStart`/`AgentEnd`/`AgentError`/`AgentAbort`/`AgentResume`）、`HookOutput`（`contextModification`/`cancel`/`review`/`errorMessage`/`context`/`overrideInput`）、`HookOutputSchema`（Zod 验证）、`createSubprocessHooks`（创建子进程 hooks）。
  - `sdk/packages/core/src/hooks/hook-file-hooks.ts`：文件配置 Hooks——`createHookConfigFileHooks`（从文件加载 hooks）、`mergeAgentHooks`（合并 hooks）、`createHookAuditHooks`（审计 hooks）。
  - `sdk/packages/core/src/hooks/hook-file-config.ts`：Hook 文件配置——`HOOKS_CONFIG_DIRECTORY_NAME`、`HOOK_CONFIG_FILE_EVENT_MAP`、`HookConfigFileName`、`listHookConfigFiles`、`resolveHooksConfigSearchPaths`。
  - `sdk/packages/core/src/hooks/hook-extension.ts`：`createAgentHooksExtension`——创建 Agent hooks 扩展。
  - `sdk/packages/core/src/hooks/subprocess-runner.ts`：`runSubprocessEvent`——运行子进程事件。
  - `sdk/packages/core/src/hooks/checkpoint-hooks.ts`：检查点 hooks——`CheckpointEntry`/`CheckpointMetadata`、`deleteCheckpointRefs`。
  - `sdk/packages/core/src/hooks/index.ts`：导出所有 hooks 模块。
- **比 CodePilot 强**：14 种 Hook 事件（CodePilot 约 5-6 种），子进程 Hooks（隔离执行 + 超时），文件配置 Hooks（从 `.clinehooks/` 目录加载），`HookOutput` 支持 `contextModification`/`cancel`/`review`/`overrideInput`，审计 Hooks，检查点 Hooks。CodePilot 的 Hook 系统只是简单的事件回调。
- **可借鉴**：子进程 Hooks（隔离执行 + 超时控制）、文件配置 Hooks（从目录加载 + 事件映射）、`HookOutput`（`contextModification`/`cancel`/`review`/`overrideInput`）、审计 Hooks、检查点 Hooks、`PreCompactData` 压缩前 Hook。

### A8. MCP 集成

- **有此能力**：是。`InMemoryMcpManager` + `McpHub` + OAuth + Plugin Server 注册 + 名称转换。
- **实现细节**：
  - `sdk/packages/core/src/extensions/mcp/manager.ts:39-100`：`InMemoryMcpManager`——`registerServer`/`unregisterServer`/`connectServer`/`disconnectServer`/`setServerDisabled`，`ManagedServerState`（`registration`/`client`/`status`/`lastError`/`toolCache`/`toolCacheUpdatedAt`），`DEFAULT_TOOLS_CACHE_TTL_MS = 5000`（工具缓存 TTL），`operationLocks`（操作锁，互斥执行），传输变更检测（`didTransportChange`）。
  - `sdk/packages/core/src/extensions/mcp/client.ts`：MCP 客户端。
  - `sdk/packages/core/src/extensions/mcp/config-loader.ts`：MCP 配置加载器。
  - `sdk/packages/core/src/extensions/mcp/oauth.ts`：MCP OAuth 认证。
  - `sdk/packages/core/src/extensions/mcp/policies.ts`：MCP 策略。
  - `sdk/packages/core/src/extensions/mcp/tools.ts`：MCP 工具适配。
  - `sdk/packages/core/src/extensions/mcp/name-transform.ts`：MCP 工具名称转换。
  - `sdk/packages/core/src/extensions/mcp/plugin-server-registration.ts`：Plugin MCP 服务器注册。
  - `apps/vscode/src/services/mcp/McpHub.ts`：VSCode MCP Hub——完整的 MCP 管理器。
  - `apps/vscode/src/services/mcp/McpOAuthManager.ts`：MCP OAuth 管理器。
  - `apps/vscode/src/services/mcp/StreamableHttpReconnectHandler.ts`：HTTP 可流式重连处理器。
  - `apps/vscode/src/services/mcp/settingsLock.ts`：设置锁。
- **比 CodePilot 强**：`InMemoryMcpManager` 带工具缓存（TTL 5s）和操作锁，传输变更检测，MCP OAuth 认证，Plugin MCP 服务器注册，名称转换，HTTP 可流式重连，`McpHub` 完整管理器。CodePilot 有 `MCPClientManager` 但无缓存/OAuth/重连。
- **可借鉴**：工具缓存 TTL（`DEFAULT_TOOLS_CACHE_TTL_MS = 5000`）、操作锁（互斥执行）、传输变更检测、MCP OAuth 认证、Plugin MCP 服务器注册、HTTP 可流式重连处理器。

### A9. Git 集成

- **有此能力**：是。Worktree 完整操作（创建/删除/切换/合并/检出/列表）+ 分支操作。
- **实现细节**：
  - `apps/vscode/src/core/controller/worktree/`：11 个 worktree 操作——`createWorktree.ts`、`createWorktreeInclude.ts`、`deleteWorktree.ts`、`switchWorktree.ts`、`mergeWorktree.ts`、`checkoutBranch.ts`、`getAvailableBranches.ts`、`getWorktreeDefaults.ts`、`getWorktreeIncludeStatus.ts`、`listWorktrees.ts`、`trackWorktreeViewOpened.ts`。
  - `sdk/packages/core/src/services/workspace/workspace-manager.ts`：工作区管理器。
  - `apps/vscode/src/core/controller/file/searchCommits.ts`：提交搜索。
- **比 CodePilot 强**：完整 Worktree 操作（创建/删除/切换/合并/检出/列表/包含/默认值/状态/视图追踪），CodePilot 只有基本的 Git 操作（auto-commit/undo）。
- **可借鉴**：Worktree 完整操作（特别是 `mergeWorktree` 合并和 `createWorktreeInclude` 包含特定文件）。

### A10. 记忆系统

- **有此能力**：部分。`.clinerules` 文件 + Skills 系统，无独立记忆管理器。
- **实现细节**：
  - `apps/vscode/src/shared/cline-rules.ts`：`ClineRulesToggles = Record<string, boolean>`——规则文件启用/禁用。
  - `sdk/packages/core/src/extensions/config/user-instruction-config-loader.ts`：用户指令配置加载器——加载 `.clinerules` 文件。
  - `sdk/packages/core/src/extensions/config/user-instruction-service.ts`：用户指令服务——管理规则、技能、hooks 配置。
  - `sdk/packages/core/src/extensions/config/unified-config-file-watcher.ts`：统一配置文件监视器。
  - `apps/vscode/src/shared/skills.ts`：`SkillMetadata`（`name`/`description`/`path`/`source`）+ `SkillContent`（+ `instructions`）——按需加载技能内容。
  - `apps/vscode/src/core/controller/file/createRuleFile.ts` / `createSkillFile.ts`：创建规则/技能文件。
  - `docs/best-practices/memory-bank.mdx`：Memory Bank 最佳实践文档（用户指导，非代码实现）。
- **比 CodePilot 弱**：无独立记忆管理器（CodePilot 有 `MemoryManager` 支持项目/用户级记忆 + 文件/SQLite 存储），无自动记忆提取（langcli 有），无团队记忆同步（langcli 有）。cline 依赖 `.clinerules` 文件和 Skills 系统。
- **可借鉴**：`.clinerules` 文件 + 规则启用/禁用切换、Skills 按需加载（只解析 frontmatter，激活时才加载完整内容）。

### A11. RepoMap / 代码理解

- **有此能力**：部分。`search_codebase` + ripgrep + file-search，无 tree-sitter RepoMap。
- **实现细节**：
  - `sdk/packages/core/src/extensions/tools/executors/search.ts`：代码搜索执行器。
  - `apps/vscode/src/services/search/file-search.ts:1-60`：文件搜索——ripgrep `--files` 模式，排除 `node_modules`/`.git`/`out`/`dist` 等，支持 `host_index`（JetBrains FilenameIndex）和 `ripgrep` 两种后端。
  - `apps/vscode/src/services/glob/list-files.ts`：文件列表。
  - 无 tree-sitter RepoMap（CodePilot 有 tree-sitter + PageRank）。
- **比 CodePilot 弱**：无 tree-sitter + PageRank RepoMap，只有 ripgrep 搜索 + 文件列表。
- **可借鉴**：`host_index` 后端（JetBrains FilenameIndex 集成）。

### A12. 费用/可观测/审计

- **有此能力**：是。使用量追踪 + OpenTelemetry + Langfuse + 遥测服务 + 诊断集成。
- **实现细节**：
  - `sdk/packages/core/src/services/usage.ts:1-80`：使用量追踪——`SessionAccumulatedUsage`（`inputTokens`/`outputTokens`/`cacheReadTokens`/`cacheWriteTokens`/`totalCost`）、`createInitialAccumulatedUsage`/`accumulateUsageTotals`/`sumUsageTotals`/`summarizeUsageFromMessages`（从消息元数据提取使用量）、`getCurrentContextSize`（当前上下文大小）。
  - `sdk/packages/core/src/services/telemetry/`：15 个遥测文件——`TelemetryService.ts`、`OpenTelemetryAdapter.ts`/`OpenTelemetryProvider.ts`（OpenTelemetry 适配器/提供者）、`TelemetryLoggerSink.ts`（日志 sink）、`core-events.ts`（核心事件——`captureCompactionExecuted`/`captureCompactionSkipped`/`captureRunCommandsTimeout`/`captureSdkError`/`captureAgentUnexpectedReasoningTokens`）、`distinct-id.ts`（唯一 ID）、`tool-context.ts`（工具上下文遥测）、`ITelemetryAdapter.ts`（适配器接口）。
  - `sdk/packages/llms/src/services/langfuse-telemetry.ts`：Langfuse 遥测集成。
  - `sdk/packages/llms/src/providers/provider-request-capture.ts`：Provider 请求捕获——`recordProviderRequestCapture`/`wrapFetchForProviderRequestCapture`。
  - `apps/vscode/src/services/error/`：错误服务——`ClineError.ts`/`ErrorProviderFactory.ts`/`ErrorService.ts` + providers。
  - `apps/vscode/src/integrations/diagnostics/index.ts:1-77`：诊断集成——`getNewDiagnostics`（增量诊断）、`diagnosticsToProblemsString`（诊断转字符串）、`severityToString`（严重性转字符串）。
  - `sdk/packages/core/src/services/feature-flags/`：Feature Flags 服务。
  - `apps/vscode/src/services/logging/distinctId.ts`：唯一 ID 日志。
- **比 CodePilot 强**：OpenTelemetry 适配器 + 提供者（CodePilot 无），Langfuse 遥测（CodePilot 无），`core-events.ts` 核心事件捕获，Provider 请求捕获（`wrapFetchForProviderRequestCapture`），`getCurrentContextSize` 当前上下文大小，诊断集成（增量诊断 + 严重性），Feature Flags 服务，错误服务（`ErrorProviderFactory`）。CodePilot 只有 JSONL 审计 + PRICE_TABLE。
- **可借鉴**：OpenTelemetry 适配器/提供者、Langfuse 遥测、`core-events.ts` 核心事件捕获、Provider 请求捕获（`wrapFetchForProviderRequestCapture`）、`getCurrentContextSize`、诊断集成（增量诊断）、Feature Flags 服务。

### A13. 错误恢复与韧性

- **有此能力**：是。MistakeTracker + LoopDetection + 错误分类 + Abort + ClinePass 订阅错误。
- **实现细节**：
  - `sdk/packages/core/src/runtime/safety/mistake-tracker.ts:44-80`：`MistakeTracker`——`MistakeReason`（`api_error`/`invalid_tool_call`/`tool_execution_failed`）、`maxConsecutiveMistakes` 限制、`onLimitReached` 回调（返回 `ConsecutiveMistakeLimitDecision`）、`appendRecoveryNotice`（恢复通知追加到对话）。
  - `sdk/packages/core/src/runtime/safety/loop-detection.ts:66-80`：`checkRepeatedToolCall`——`LoopCheckResult`（`softWarning`/`hardEscalation`），连续相同工具调用检测。
  - `sdk/packages/llms/src/providers/errors.ts:1-72`：错误类——`ClineNotSubscribedError`（ClinePass 订阅错误）、`ClineOrgIndividualInferenceSubscriptionError`（组织账户错误）、`isClineNotSubscribedMessage`/`isClineOrgIndividualInferenceSubscriptionMessage`（消息检测）。
  - `sdk/packages/llms/src/providers/format.ts`：错误格式化——`extractErrorMessage`。
  - `sdk/packages/llms/src/providers/stream.ts`：`ApiStreamDoneChunk`——`success`/`error`，流式错误处理。
  - `sdk/packages/llms/src/providers/handler.ts:58-69`：`abort()`/`setAbortSignal()`——请求中止。
  - `apps/vscode/src/services/error/`：错误服务——`ErrorProviderFactory`（按 provider 错误处理）。
- **比 CodePilot 强**：`MistakeTracker`（连续错误追踪 + 恢复通知 + onLimitReached 回调），`LoopDetectionTracker`（软/硬升级），ClinePass 订阅错误类，`ErrorProviderFactory`（按 provider 错误处理），流式错误处理（`ApiStreamDoneChunk`）。CodePilot 有 aiobreaker 断路器 + tenacity 重试但无 MistakeTracker/LoopDetection。
- **可借鉴**：`MistakeTracker`（连续错误追踪 + 恢复通知 + `onLimitReached` 回调）、`LoopDetectionTracker`（软/硬升级）、`ErrorProviderFactory`（按 provider 错误处理）、流式错误处理（`ApiStreamDoneChunk` 的 `success`/`error`）。

---

## B 组：缺失/薄弱能力（17 维）

### B1. Sub-agent / Multi-Agent 编排【主】

- **有此能力**：是。完整 Multi-Agent Teams 系统——Team 工具 + AgentTeamsRuntime + 委托 Agent + 配置式 Agent + 团队持久化。
- **实现细节**：
  - `sdk/packages/core/src/extensions/tools/team/multi-agent.ts:1-100`：`AgentTeamsRuntime`——`TeamMemberConfig`（extends `AgentConfig` + `role`）、`AgentTask`/`TaskResult`、`TeamEvent`（`TaskStart`/`TaskEnd`/`AgentEvent`/`TeammateSpawned`），`TeamRuntimeState`/`TeamRuntimeSnapshot`/`TeamRunRecord`/`TeamTask`/`TeamOutcome`/`TeamOutcomeFragment`/`MissionLogEntry`/`TeamMailboxMessage`。
  - `sdk/packages/core/src/extensions/tools/team/team-tools.ts:1-80`：20+ 团队工具——`TeamRunTaskInput`（运行任务）、`TeamAwaitRunsInput`（等待运行）、`TeamSendMessageInput`（发送消息）、`TeamReadMailboxInput`（读邮箱）、`TeamBroadcastInput`（广播）、`TeamCancelRunInput`（取消运行）、`TeamCleanupInput`（清理）、`TeamCreateOutcomeInput`（创建成果）、`TeamAttachOutcomeFragmentInput`（附加成果片段）、`TeamReviewOutcomeFragmentInput`（审查成果片段）、`TeamFinalizeOutcomeInput`（完成成果）、`TeamListOutcomesInput`（列出成果）、`TeamListRunsInput`（列出运行）、`TeamStatusInput`（状态）、`TeamTaskInput`（任务）、`TeamSpawnTeammateInput`（生成队友）、`TeamShutdownTeammateInput`（关闭队友）、`TeamMissionLogInput`（任务日志）。
  - `sdk/packages/core/src/extensions/tools/team/spawn-agent-tool.ts:30-60`：`SpawnAgentInputSchema`——`systemPrompt` + `task`，`SpawnAgentOutput`——`text`/`iterations`/`finishReason`/`usage`，`SubAgentStartContext`/`SubAgentEndContext`。
  - `sdk/packages/core/src/extensions/tools/team/delegated-agent.ts`：`createDelegatedAgent`——委托 Agent 创建，`DelegatedAgentConfigProvider`/`DelegatedAgentRuntimeConfig`。
  - `sdk/packages/core/src/extensions/tools/team/configured-agent-tool.ts`：配置式 Agent 工具。
  - `sdk/packages/core/src/extensions/tools/team/subagent-prompts.ts`：子 Agent 提示词。
  - `sdk/packages/core/src/extensions/tools/team/projections.ts`：团队投影。
  - `sdk/packages/core/src/extensions/tools/team/runtime.ts`：团队运行时。
  - `sdk/packages/core/src/session/team/`：`TeamChildSessionManager`（团队子会话管理）、`TeamSessionCoordinator`（团队会话协调器）。
  - `sdk/packages/core/src/services/storage/sqlite-team-store.ts` / `file-team-store.ts`：团队存储（SQLite + 文件）。
  - `sdk/packages/core/src/session/services/session-service.team-persistence.test.ts`：团队持久化测试。
  - `apps/cli/src/commands/kanban.ts`：Kanban 命令——多 Agent 并行任务板。
  - `apps/examples/multi-agent/`：多 Agent 示例。
- **比 CodePilot 强**：完整 Multi-Agent Teams 系统——20+ 团队工具（运行/等待/消息/邮箱/广播/取消/清理/成果/日志/队友生成/关闭），`AgentTeamsRuntime`（TeamEvent/TeamRuntimeState/TeamMailboxMessage），委托 Agent + 配置式 Agent，团队持久化（SQLite + 文件），Kanban 多 Agent 并行任务板。CodePilot 完全没有。
- **可借鉴**：Team 工具设计（20+ 操作）、`AgentTeamsRuntime`（TeamEvent/TeamRuntimeState/TeamMailboxMessage）、委托 Agent + 配置式 Agent、团队持久化（SQLite + 文件）、Kanban 多 Agent 并行任务板、`TeamOutcome`/`TeamOutcomeFragment` 成果管理、`MissionLogEntry` 任务日志、邮箱系统。

### B2. Skills 系统【主】

- **有此能力**：是。Skills 加载 + frontmatter 解析 + 按需加载 + use_skill 工具 + 技能文件管理。
- **实现细节**：
  - `apps/vscode/src/shared/skills.ts:1-18`：`SkillMetadata`（`name`/`description`/`path`/`source: "global" | "project"`）+ `SkillContent`（+ `instructions`）——启动时只解析 frontmatter，激活时才加载完整内容。
  - `sdk/packages/core/src/extensions/tools/definitions.ts`：`SkillsInputSchema`/`SkillsExecutorWithMetadata`——Skills 工具定义。
  - `sdk/packages/core/src/extensions/config/skill-frontmatter-toggle.ts`：Skill frontmatter 切换。
  - `sdk/packages/core/src/extensions/config/user-instruction-service.ts`：用户指令服务——管理技能配置。
  - `apps/vscode/src/core/controller/file/createSkillFile.ts` / `deleteSkillFile.ts` / `toggleSkill.ts` / `refreshSkills.ts`：技能文件管理。
  - `apps/cli/src/commands/skill.ts`：CLI 技能命令。
  - `apps/cli/src/commands/skill.test.ts`：技能命令测试。
  - `apps/vscode/src/skills-lock.json` / `apps/cli/src/skills-lock.json`：技能锁定文件。
- **比 CodePilot 强**：完整 Skills 系统（frontmatter 解析 + 按需加载 + use_skill 工具 + 文件管理 + CLI 命令 + 锁定文件），CodePilot 完全没有。
- **可借鉴**：Skills 按需加载（启动时只解析 frontmatter，激活时才加载完整内容）、`source: "global" | "project"` 来源区分、技能锁定文件、CLI 技能命令。

### B3. Plugin / SDK 扩展【主】

- **有此能力**：是。完整 Plugin 系统——加载 + 沙箱 + 配置 + 市场 + 安装/卸载 + 定向匹配。
- **实现细节**：
  - `sdk/packages/core/src/extensions/plugin/plugin-loader.ts:1-80`：`LoadAgentPluginFromPathOptions`——`exportName`/`cwd`/`useCache`/`session`/`client`/`user`/`workspaceInfo`/`automation`/`logger`/`telemetry`，`validatePluginManifest`（验证 `manifest.capabilities`/`providerIds`/`modelIds`），`matchesPluginManifestTargeting`（定向匹配）。
  - `sdk/packages/core/src/extensions/plugin/plugin-sandbox.ts:1-60`：`PluginSandbox`——基于 `SubprocessSandbox`，`importTimeoutMs`（默认 4000ms）/`hookTimeoutMs`/`contributionTimeoutMs`，`CLINE_PLUGIN_IMPORT_TIMEOUT_MS` 环境变量，转发 `workspaceInfo`/`session`/`client`/`user`/`logger`。
  - `sdk/packages/core/src/extensions/plugin/plugin-config-loader.ts`：Plugin 配置加载器。
  - `sdk/packages/core/src/extensions/plugin/plugin-module-import.ts`：Plugin 模块导入。
  - `sdk/packages/core/src/extensions/plugin/plugin-targeting.ts`：Plugin 定向匹配——`PluginTargeting`。
  - `sdk/packages/core/src/extensions/plugin/plugin-load-report.ts`：Plugin 加载报告——`PluginInitializationFailure`/`PluginInitializationWarning`。
  - `sdk/packages/core/src/services/marketplace.ts`：市场服务。
  - `sdk/packages/core/src/services/plugin-install.ts` / `plugin-uninstall.ts`：Plugin 安装/卸载。
  - `sdk/packages/core/src/services/plugin-tools.ts`：Plugin 工具。
  - `sdk/packages/core/src/services/plugin-mcp-settings.ts`：Plugin MCP 设置。
  - `apps/cli/src/commands/plugin.ts` / `plugin.test.ts`：CLI Plugin 命令。
  - `apps/vscode/src/core/controller/marketplace/`：市场控制器——`getMarketplaceCatalog`/`installMarketplaceEntry`/`listMarketplaceInstalledEntries`/`uninstallMarketplaceEntry`/`toggleMarketplaceLocalInstalledEntry`。
  - `sdk/packages/core/src/extensions/mcp/plugin-server-registration.ts`：Plugin MCP 服务器注册。
  - SDK README 示例：`import { Agent, createTool } from "@cline/sdk"` —— `createTool` + `new Agent({ tools: [deployTool] })`。
- **比 CodePilot 强**：完整 Plugin 系统（加载 + 沙箱 + 配置 + 市场 + 安装/卸载 + 定向匹配 + MCP 服务器注册 + CLI 命令），CodePilot 只有 entry_points 占位。
- **可借鉴**：Plugin 沙箱（`SubprocessSandbox` + 超时控制 + IPC 通信）、Plugin 定向匹配（`providerIds`/`modelIds`）、市场服务、Plugin MCP 服务器注册、`createTool` + `new Agent` SDK API 设计。

### B4. LSP 集成【主】

- **有此能力**：部分。VSCode 诊断集成（增量诊断 + 严重性），无独立 LSP 客户端。
- **实现细节**：
  - `apps/vscode/src/integrations/diagnostics/index.ts:1-77`：诊断集成——`getNewDiagnostics`（增量诊断，对比新旧诊断找出新问题）、`diagnosticsToProblemsString`（诊断转字符串，含文件路径/行号/严重性/来源/消息）、`singleFileDiagnosticsToProblemsString`（单文件诊断转字符串）、`severityToString`（DIAGNOSTIC_ERROR/WARNING/INFORMATION/HINT）。
  - `apps/vscode/src/integrations/editor/`：编辑器集成——3 个文件。
  - 无独立 LSP 客户端（langcli 有完整 LSP 子系统）。
  - `apps/vscode/src/shared/proto/index.cline`：使用 Proto 定义 `Diagnostic`/`DiagnosticSeverity`/`FileDiagnostics`。
- **比 CodePilot 弱**：只有 VSCode 诊断集成，无独立 LSP 客户端。CodePilot 也无 LSP。langcli 有完整 LSP 子系统（Client + ServerManager + DiagnosticRegistry + LSPTool）。
- **可借鉴**：增量诊断（`getNewDiagnostics` 对比新旧找出新问题）、诊断转字符串格式（文件路径/行号/严重性/来源/消息）。

### B5. Snapshot / Checkpoint 系统【主】

- **有此能力**：是。Git-based 检查点——stash/commit + 历史记录 + 差异对比 + 选择性恢复。
- **实现细节**：
  - `sdk/packages/core/src/session/checkpoint-restore.ts:1-100`：检查点恢复——`CheckpointRestorePlan`（`checkpoint`/`messages`/`cwd`）、`readSessionCheckpointHistory`（从 session 元数据读取检查点历史）、`createRestoredCheckpointMetadata`（创建恢复元数据）、`findCheckpointForRun`（按 runCount 查找检查点）、`findCheckpointMessageIndex`（按 runCount 查找消息索引）、恢复时过滤 `recovery_notice` 消息。
  - `sdk/packages/core/src/session/checkpoint-diff.ts`：检查点差异对比——`compareCheckpointToWorkspace`。
  - `sdk/packages/core/src/hooks/checkpoint-hooks.ts`：检查点 Hooks——`CheckpointEntry`（`ref`/`createdAt`/`runCount`/`kind: "stash" | "commit"`）、`CheckpointMetadata`（`latest`/`history`）、`deleteCheckpointRefs`。
  - `apps/vscode/src/core/controller/checkpoints/checkpointRestore.ts`：检查点恢复控制器。
- **比 CodePilot 强**：Git-based 检查点（stash/commit），检查点历史记录，差异对比（`compareCheckpointToWorkspace`），选择性恢复（按 runCount 查找），`recovery_notice` 消息过滤。CodePilot 有 Git auto-commit/undo 但无检查点历史/差异对比。
- **可借鉴**：检查点历史记录（`CheckpointEntry` 含 `ref`/`createdAt`/`runCount`/`kind`）、差异对比（`compareCheckpointToWorkspace`）、选择性恢复（按 runCount 查找）、`recovery_notice` 消息过滤。

### B6. Question / Clarification 工具【主】

- **有此能力**：是。`ask_question` 工具 + `ASK` 工具 ID。
- **实现细节**：
  - `sdk/packages/core/src/extensions/tools/definitions.ts`：`AskQuestionInputSchema`/`AskQuestionExecutor`——提问工具定义。
  - `apps/vscode/src/shared/tools.ts:9`：`ClineDefaultTool.ASK = "ask_followup_question"`——追问问题工具。
  - `sdk/packages/core/src/extensions/tools/presets.ts:33,51,69`：`enableAskQuestion`——在 act/plan/search 预设中启用。
- **比 CodePilot 强**：有专门的提问工具。CodePilot 无（依赖用户交互）。
- **可借鉴**：`ask_question` 工具设计、在预设中配置启用/禁用。

### B7. Browser 自动化【主】

- **有此能力**：是。Puppeteer-core 浏览器自动化——连接/启动/截图/鼠标/远程连接。
- **实现细节**：
  - `apps/vscode/src/services/browser/BrowserSession.ts:38-80`：`BrowserSession`——`Browser`/`Page`（puppeteer-core），`currentMousePosition`/`cachedWebSocketEndpoint`/`isConnectedToRemote`/`useWebp`，`testConnection`（远程连接测试），`getConnectionInfo`（连接信息），`getDetectedChromePath`（Chrome 路径检测），遥测追踪（`sessionStartTime`/`browserActions`/`ulid`）。
  - `apps/vscode/src/services/browser/BrowserDiscovery.ts`：浏览器发现——`discoverChromeInstances`/`isPortOpen`/`testBrowserConnection`。
  - `apps/vscode/src/services/browser/UrlContentFetcher.ts`：URL 内容获取。
  - `apps/vscode/src/services/browser/utils.ts`：`ensureChromiumExists`——确保 Chromium 存在。
  - `apps/vscode/src/core/controller/browser/`：浏览器控制器——`discoverBrowser`/`getBrowserConnectionInfo`/`getDetectedChromePath`/`relaunchChromeDebugMode`/`testBrowserConnection`。
  - `apps/vscode/src/shared/BrowserSettings.ts`：浏览器设置。
  - `DEBUG_PORT = 9222`——Chrome 调试端口。
- **比 CodePilot 强**：完整浏览器自动化（Puppeteer-core + 截图 + 鼠标 + 远程连接 + Chrome 发现 + URL 内容获取），CodePilot 完全没有。
- **可借鉴**：Puppeteer-core 浏览器自动化、远程浏览器连接（`cachedWebSocketEndpoint`）、Chrome 实例发现（`discoverChromeInstances`）、WebP 截图优化。

### B8. HTTP 录制 / VCR / Evals【主】

- **有此能力**：是。Provider VCR 测试 + Evals 系统 + gRPC 录制 + 冒烟测试。
- **实现细节**：
  - `sdk/packages/llms/src/tests/provider-vcr/`：Provider VCR 测试——4 个 JSON 录制文件（`anthropic-claude-sonnet-4-6.json`/`cline-anthropic-sonnet.json`/`openai-codex-gpt-5-4.json`/`openai-compatible-deepseek-v4-pro.json`），`provider-vcr.test.ts`。
  - `sdk/packages/llms/src/providers/provider-request-capture.ts`：Provider 请求捕获——`recordProviderRequestCapture`/`wrapFetchForProviderRequestCapture`。
  - `evals/`：完整评估系统——`ARCHITECTURE.md`、`benchmarks/tool-precision/`、`cline-bench/`、`e2e/`、`smoke-tests/`、`analysis/`。
  - `apps/vscode/src/core/controller/grpc-recorder/`：gRPC 录制——`grpc-recorder.builder.ts`/`grpc-recorder.ts`/`log-file-handler.ts`/`test-hooks.ts`。
  - `apps/cli/src/cli.e2e.test.ts` / `cli.interactive.e2e.test.ts`：CLI E2E 测试。
  - `sdk/packages/core/src/vitest.e2e.config.ts` / `sdk/packages/core/src/vitest.smoke.json`：E2E 和冒烟测试配置。
- **比 CodePilot 强**：Provider VCR 测试（JSON 录制 + 回放），gRPC 录制（`grpc-recorder`），完整评估系统（benchmarks + cline-bench + e2e + smoke-tests + analysis），Provider 请求捕获。CodePilot 无。
- **可借鉴**：Provider VCR 测试（JSON 录制 + 回放）、gRPC 录制、评估系统架构（benchmarks + e2e + smoke-tests + analysis）、Provider 请求捕获（`wrapFetchForProviderRequestCapture`）。

### B9. Kanban / 任务看板【主】

- **有此能力**：是。Web 多 Agent 并行任务板 + 每卡片独立 worktree + 自动提交 + 依赖链。
- **实现细节**：
  - `apps/cli/src/commands/kanban.ts` / `kanban.test.ts`：Kanban CLI 命令。
  - `apps/cli/src/kanban-migration/`：Kanban 迁移——3 个文件。
  - `apps/cline-hub/`：Cline Hub 应用——独立 app，7 个 src 文件。
  - `docs/kanban/`：Kanban 文档——2 个文件。
  - README 描述："Run many agents in parallel from a web-based task board. Each card gets its own worktree, auto-commit, and dependency chains."
  - `npm i -g kanban`——独立安装。
- **比 CodePilot 强**：完整 Kanban 系统（Web 多 Agent 并行任务板 + 每卡片独立 worktree + 自动提交 + 依赖链 + 独立安装），CodePilot 完全没有。
- **可借鉴**：Kanban 多 Agent 并行任务板设计（每卡片独立 worktree + 自动提交 + 依赖链）、独立 Hub 应用。

### B10. Scheduled Agents (Cron)【主】

- **有此能力**：是。完整 Cron 系统——SQLite 存储 + 调度器 + 监视器 + 物化器 + 运行器 + 对账器 + 事件入口 + 报告。
- **实现细节**：
  - `sdk/packages/core/src/cron/service/cron-service.ts:35-80`：`CronService`——编排器，组装 `SqliteCronStore` + `CronReconciler` + `CronWatcher` + `CronMaterializer` + `CronRunner` + `CronEventIngress`。`CronServiceOptions`——`workspaceRoot`/`specs`/`runtimeHandlers`/`dbPath`/`pollIntervalMs`/`claimLeaseSeconds`/`globalMaxConcurrency`/`watcherDebounceMs`。
  - `sdk/packages/core/src/cron/store/sqlite-cron-store.ts`：SQLite Cron 存储——`CronRunRecord`/`CronSpecRecord`/`ListEventLogsOptions`/`ListRunsOptions`/`ListSpecsOptions`。
  - `sdk/packages/core/src/cron/schedule/scheduler.ts`：调度器。
  - `sdk/packages/core/src/cron/specs/cron-reconciler.ts`：对账器——磁盘 → DB 同步。
  - `sdk/packages/core/src/cron/specs/cron-watcher.ts`：监视器——文件系统事件监视。
  - `sdk/packages/core/src/cron/specs/cron-spec-parser.ts`：Cron 规格解析器。
  - `sdk/packages/core/src/cron/runner/cron-runner.ts`：运行器——认领 + 执行 + 报告。
  - `sdk/packages/core/src/cron/runner/cron-materializer.ts`：物化器——队列物化。
  - `sdk/packages/core/src/cron/runner/resource-limiter.ts`：资源限制器。
  - `sdk/packages/core/src/cron/events/cron-event-ingress.ts`：事件入口。
  - `sdk/packages/core/src/cron/reports/cron-report-writer.ts`：报告写入器。
  - `apps/cli/src/commands/schedule/`：CLI 调度命令——`client.ts`/`common.ts`/`handlers.ts`/`import-export.ts`/`types.ts`。
  - `apps/cli/src/commands/schedule.ts` / `schedule.test.ts`：CLI 调度命令 + 测试。
  - README 示例：`cline schedule create "PR summary" --cron "0 9 * * MON-FRI" --prompt "..." --workspace /path/to/repo`
- **比 CodePilot 强**：完整 Cron 系统（SQLite 存储 + 调度器 + 监视器 + 物化器 + 运行器 + 对账器 + 事件入口 + 报告 + 资源限制器 + CLI 命令），CodePilot 完全没有。
- **可借鉴**：Cron 系统架构（Store + Reconciler + Watcher + Materializer + Runner + EventIngress + ReportWriter）、`claimLeaseSeconds` 认领租约、`globalMaxConcurrency` 全局并发限制、`watcherDebounceMs` 防抖、文件系统事件监视 + 磁盘→DB 对账。

### B11. Connectors (消息平台)【主】

- **有此能力**：是。6 个连接器（Discord/GChat/Linear/Slack/Telegram/WhatsApp）+ 平台定义 + 安全配置。
- **实现细节**：
  - `sdk/packages/shared/src/connectors/platforms.ts:6-36`：`CONNECTOR_CATALOG`——6 个连接器（`discord`/`gchat`/`linear`/`slack`/`telegram`/`whatsapp`），每个含 `name`/`description`。`ConnectorPlatformDef`——`id`/`name`/`type: "polling" | "webhook" | "hybrid"`/`hint`/`fields`/`security`。`ConnectorFieldDef`——`flag`/`label`/`placeholder`/`required`/`help`/`initialValue`/`options`/`includeWhen`。
  - `apps/cli/src/connectors/adapters/`：16 个适配器文件——`discord.ts`/`gchat.ts`/`linear.ts`/`slack.ts`/`telegram.ts`/`whatsapp.ts` + 测试 + 格式化 + 提示词。
  - `apps/cli/src/connectors/base.ts`：连接器基类。
  - `apps/cli/src/connectors/chat-runtime.ts`：聊天运行时。
  - `apps/cli/src/connectors/common.ts`：通用工具。
  - `apps/cli/src/commands/connect.ts`：连接命令。
  - README 示例：`cline connect telegram -k $BOT_TOKEN` / `cline connect slack --bot-token $SLACK_TOKEN --signing-secret $SECRET --base-url $URL`
- **比 CodePilot 强**：6 个消息平台连接器（Discord/GChat/Linear/Slack/Telegram/WhatsApp），每个有独立适配器 + 测试 + 格式化，支持 polling/webhook/hybrid 三种模式，安全配置。CodePilot 完全没有。
- **可借鉴**：连接器平台定义（`ConnectorPlatformDef` 含 `type: "polling" | "webhook" | "hybrid"`）、`ConnectorFieldDef` 条件字段（`includeWhen`）、每个平台独立适配器 + 格式化。

### B12. Hub / Daemon 模式【主】

- **有此能力**：是。完整 Hub 系统——Server + Client + Daemon + 发现 + 远程运行时。
- **实现细节**：
  - `sdk/packages/core/src/hub/server/`：21+ 文件——`index.ts`（Hub 服务器）、`hub-websocket-server.ts`（WebSocket 服务器）、`hub-server-transport.ts`（传输）、`hub-server-options.ts`（选项）、`hub-server-logging.ts`（日志）、`hub-session-records.ts`（会话记录）、`hub-notifications.ts`（通知）、`hub-schedule-events.ts`（调度事件）、`hub-client-contributions.ts`（客户端贡献）、`native-transport.ts`（原生传输）、`browser-websocket.ts`（浏览器 WebSocket）、`command-transport.ts`（命令传输）、`handlers/`（6 个处理器——approval/capability/client/connector/run/session）。
  - `sdk/packages/core/src/hub/client/`：7 文件——`index.ts`/`connect.ts`/`session-client.ts`/`ui-client.ts`。
  - `sdk/packages/core/src/hub/daemon/`：7 文件——`entry.ts`/`index.ts`/`runtime-handlers.ts`/`start-shared-server.ts`。
  - `sdk/packages/core/src/hub/discovery/`：5 文件——`index.ts`/`defaults.ts`/`workspace.ts`。
  - `sdk/packages/core/src/hub/runtime-host/`：3 文件——`hub-runtime-host.ts`/`remote-runtime-host.ts`。
  - `apps/cline-hub/`：Cline Hub 独立应用。
- **比 CodePilot 强**：完整 Hub/Daemon 系统（Server + Client + Daemon + 发现 + 远程运行时 + WebSocket + 原生传输 + 6 个处理器），CodePilot 完全没有。
- **可借鉴**：Hub/Daemon 架构（Server + Client + Daemon + Discovery + RemoteRuntimeHost）、WebSocket + 原生传输双模式、6 个处理器分离（approval/capability/client/connector/run/session）。

### B13. Plan / Act 模式【主】

- **有此能力**：是。ToolPresets 预设组合（act/plan/search/minimal）+ Plan/Act 工具 ID。
- **实现细节**：
  - `sdk/packages/core/src/extensions/tools/presets.ts:20-100`：`ToolPresets`——4 种预设：
    - `act`：全功能开发（read/search/bash/webFetch/editor/skills/ask/spawnAgent/agentTeams，无 applyPatch/submitAndExit）。
    - `plan`：只读分析（read/search/bash/webFetch/skills/ask/spawnAgent/agentTeams，无 editor/applyPatch/submitAndExit）。
    - `search`：搜索聚焦（read/search/spawnAgent/agentTeams，无 bash/webFetch/editor/applyPatch/skills/ask/submitAndExit）。
    - `minimal`：最小工具集。
  - `apps/vscode/src/shared/tools.ts:23-24`：`PLAN_MODE = "plan_mode_respond"` / `ACT_MODE = "act_mode_respond"`——Plan/Act 模式工具 ID。
  - README 描述："Toggle between Plan mode and Act mode. In Plan mode, Cline explores your codebase, asks clarifying questions, and lays out a strategy. Once you're aligned, switch to Act mode and Cline executes the plan."
  - `apps/cli/src/runtime/interactive/mode.ts`：CLI 模式管理。
- **比 CodePilot 强**：4 种预设组合（act/plan/search/minimal），Plan/Act 模式切换。CodePilot 有 code/ask/plan 任务类型但无预设工具组合。
- **可借鉴**：ToolPresets 预设组合设计（每种预设配置各工具启用/禁用）、Plan/Act 模式切换。

### B14. Focus Chain (Todo)【主】

- **有此能力**：是。`focus_chain` 工具 + FocusChainSettings + 定期提醒。
- **实现细节**：
  - `apps/vscode/src/shared/tools.ts:25`：`TODO = "focus_chain"`——Focus Chain 工具 ID。
  - `apps/vscode/src/shared/FocusChainSettings.ts:1-12`：`FocusChainSettings`——`enabled`（启用/禁用）+ `remindClineInterval = 6`（每 6 条消息提醒一次）。`DEFAULT_FOCUS_CHAIN_SETTINGS = { enabled: true, remindClineInterval: 6 }`。
  - `apps/vscode/src/shared/focus-chain-utils.ts`：Focus Chain 工具函数。
- **比 CodePilot 强**：有 Focus Chain 工具 + 定期提醒（每 6 条消息）。CodePilot 有 TodoWrite 但无定期提醒。
- **可借鉴**：`remindClineInterval` 定期提醒机制（每 N 条消息提醒 Agent 检查 Focus Chain）。

### B15. Worktree 隔离【主】

- **有此能力**：是。完整 Worktree 操作（创建/删除/切换/合并/检出/列表/包含/默认值/状态/视图追踪）。
- **实现细节**：
  - `apps/vscode/src/core/controller/worktree/`：11 个 Worktree 操作：
    - `createWorktree.ts`：创建 Worktree。
    - `createWorktreeInclude.ts`：创建 Worktree 并包含特定文件。
    - `deleteWorktree.ts`：删除 Worktree。
    - `switchWorktree.ts`：切换 Worktree。
    - `mergeWorktree.ts`：合并 Worktree。
    - `checkoutBranch.ts`：检出分支。
    - `getAvailableBranches.ts`：获取可用分支。
    - `getWorktreeDefaults.ts`：获取 Worktree 默认值。
    - `getWorktreeIncludeStatus.ts`：获取包含状态。
    - `listWorktrees.ts`：列出 Worktree。
    - `trackWorktreeViewOpened.ts`：追踪视图打开。
  - Kanban 每卡片独立 Worktree——"Each card gets its own worktree"。
- **比 CodePilot 强**：完整 Worktree 操作（11 个操作），Kanban 每卡片独立 Worktree。CodePilot 完全没有 Worktree 隔离。
- **可借鉴**：Worktree 完整操作（特别是 `createWorktreeInclude` 包含特定文件、`mergeWorktree` 合并、`trackWorktreeViewOpened` 视图追踪）、Kanban 每卡片独立 Worktree 设计。

### B16. Remote Config【主】

- **有此能力**：是。远程配置集成 + 托管指令物化。
- **实现细节**：
  - `sdk/packages/core/src/remote-config/integration.ts`：远程配置集成。
  - `apps/vscode/src/core/controller/remoteConfig/`：远程配置控制器——2 个文件。
  - `apps/vscode/src/shared/remote-config/`：远程配置共享——3 个文件。
  - `sdk/packages/shared/`：`shared` 包——"remote-config schemas, managed instruction materialization, telemetry normalization, and blob upload primitives"。
- **比 CodePilot 强**：远程配置集成 + 托管指令物化。CodePilot 无。
- **可借鉴**：远程配置集成 + 托管指令物化（managed instruction materialization）。

### B17. Feature Flags【主】

- **有此能力**：是。Feature Flags 服务 + 多提供者 + 全局设置。
- **实现细节**：
  - `sdk/packages/core/src/services/feature-flags/`：5 个文件——`FeatureFlagsService.ts`/`FeatureFlagsProviderFactory.ts`/`index.ts`/`providers/`（2 个提供者）。
  - `sdk/packages/core/src/ClineCore.ts:99`：`ClineCore.featureFlags: FeatureFlagsService`——核心 SDK 暴露 Feature Flags。
  - `apps/vscode/src/services/feature-flags/`：VSCode Feature Flags 服务——`FeatureFlagsProviderFactory.ts`/`FeatureFlagsService.ts`/`index.ts`/`providers/`（2 个提供者）。
  - `sdk/packages/core/src/services/global-settings.ts`：全局设置——Feature Flags 配置存储。
- **比 CodePilot 强**：完整 Feature Flags 系统（服务 + 多提供者 + 全局设置 + 核心 SDK 暴露），CodePilot 完全没有。
- **可借鉴**：Feature Flags 系统（多提供者 + 全局设置 + 核心 SDK 暴露 `ClineCore.featureFlags`）。

---

## 总结

### cline 相比 CodePilot 的核心优势

| 维度 | cline | CodePilot | 差距 |
|------|-------|-----------|------|
| Agent Loop | 双层运行时 + LoopDetection + MistakeTracker | Pipeline | ★★★ |
| 工具系统 | 9 默认 + MCP + Plugin + Team + ToolPresets + 模型路由 | ~10 工具 + ToolRegistry | ★★★ |
| 安全沙箱 | SubprocessSandbox + AutoApproval + 版本号竞态 | Sandbox + CommandFilter + ApprovalManager | ★★ |
| 上下文压缩 | agentic + basic + auto/manual + 遥测 | 4 种策略 | ★★ |
| Provider | @cline/llms 独立包 + Gateway + 12+ 系列 + AI SDK | OpenAI/Anthropic/Failover | ★★★ |
| 会话持久化 | SQLite + OCC + 团队持久化 + 版本控制 | JSON + 事件溯源 | ★★ |
| Hooks | 14 种事件 + 子进程 + 文件配置 + 审计 | 简单事件回调 | ★★★ |
| MCP | InMemoryMcpManager + 缓存 + OAuth + 重连 | MCPClientManager | ★★ |
| Git | 完整 Worktree（11 操作） | auto-commit/undo | ★★★ |
| 记忆 | .clinerules + Skills（弱） | MemoryManager + SQLite | CodePilot 强 |
| RepoMap | ripgrep + file-search（弱） | tree-sitter + PageRank | CodePilot 强 |
| 费用/可观测 | OpenTelemetry + Langfuse + 诊断 + Feature Flags | JSONL + PRICE_TABLE | ★★★ |
| 错误恢复 | MistakeTracker + LoopDetection + ErrorProviderFactory | aiobreaker + tenacity | ★★ |
| Multi-Agent | 完整 Teams（20+ 工具 + Kanban） | 无 | ★★★ |
| Skills | frontmatter + 按需加载 | 无 | ★★★ |
| Plugin | 沙箱 + 市场 + 安装/卸载 | entry_points 占位 | ★★★ |
| Checkpoint | Git stash/commit + 历史 + 差异 | auto-commit/undo | ★★ |
| Browser | Puppeteer-core + 远程 + 发现 | 无 | ★★★ |
| VCR/Evals | VCR + gRPC 录制 + benchmarks | 无 | ★★★ |
| Kanban | Web 多 Agent 并行任务板 | 无 | ★★★ |
| Cron | 完整系统（Store + Runner + Watcher + Reconciler） | 无 | ★★★ |
| Connectors | 6 平台（Discord/Slack/Telegram/...） | 无 | ★★★ |
| Hub/Daemon | Server + Client + Daemon + Discovery | 无 | ★★★ |
| Plan/Act | 4 种 ToolPresets | code/ask/plan | ★★ |
| Worktree | 11 操作 | 无 | ★★★ |
| Remote Config | 集成 + 物化 | 无 | ★★ |
| Feature Flags | 服务 + 多提供者 | 无 | ★★ |

### 最值得 CodePilot 借鉴的 5 项

1. **Gateway 架构 + AI SDK 集成**：`@cline/llms` 独立包 + `GatewayRegistry` + `Gateway` 接口 + Vercel AI SDK `streamText` + 路由系统（Anthropic prompt cache/GLM thinking/MiniMax thinking）+ 模型目录（生成/在线/推荐/别名）。
2. **Multi-Agent Teams 系统**：20+ 团队工具 + `AgentTeamsRuntime` + 委托 Agent + 配置式 Agent + 团队持久化 + Kanban 并行任务板 + 邮箱系统 + 成果管理 + 任务日志。
3. **Cron 定时任务系统**：`CronService` 编排器 + SQLite 存储 + 调度器 + 监视器 + 物化器 + 运行器 + 对账器 + 事件入口 + 报告 + 资源限制器 + 租约认领。
4. **Plugin 沙箱系统**：`SubprocessSandbox` 子进程隔离 + IPC 通信 + 超时控制 + 定向匹配（providerIds/modelIds）+ 市场服务 + MCP 服务器注册。
5. **Hub/Daemon 模式**：Server + Client + Daemon + Discovery + RemoteRuntimeHost + WebSocket + 原生传输 + 6 个处理器分离 + Connectors 6 平台集成。
