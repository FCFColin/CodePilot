# langcli 调研笔记 — 非 TUI 核心模块

> **项目名**：langcli
> **技术栈**：TypeScript + Bun + React/Ink + Zod，monorepo（src/ + packages/ + packages/@ant/）
> **本地路径**：`docs/research/coding-agents-core/_repos/langcli/`
> **调研日期**：2026-07-05
> **调研范围**：非 TUI 核心模块（TUI 由 research-tui-clis 负责）
> **备注**：langcli 是 Claude Code 的 fork/重制版，功能极其丰富——40+ 工具、Multi-Agent Teams/Swarm、Cron 定时任务、Worktree 隔离、LSP 集成、Computer Use 浏览器自动化、VCR HTTP 录制、Plugin 市场。是 5 个项目中功能覆盖面最广的。

---

## A 组：已有模块对标（13 维【主】）

### A1. Agent Loop / Pipeline

- **有此能力**：是。`QueryEngine.ts` 实现 Agent 循环，基于 Anthropic SDK。
- **实现细节**：
  - `src/QueryEngine.ts:1-100`：`QueryEngine` 导入 `query`（`./query.js`）、`processUserInput`、`fetchSystemPromptParts`、`fileHistoryMakeSnapshot`、`getMainLoopModel`、`parseUserSpecifiedModel`、`loadAllPluginsCacheOnly`。
  - `src/QueryEngine.ts:52-56`：`FileHistoryState` + `fileHistoryMakeSnapshot`——每轮循环前制作文件快照。
  - `src/QueryEngine.ts:34`：`loadMemoryPrompt`——每轮加载记忆。
  - `src/query.ts`：核心查询函数——调用 Anthropic API 流式响应。
  - `src/Task.ts:6-13`：`TaskType`——`local_bash`/`local_agent`/`remote_agent`/`in_process_teammate`/`local_workflow`/`monitor_mcp`/`dream`。7 种任务类型。
  - `src/Task.ts:15-29`：`TaskStatus`——`pending`/`running`/`completed`/`failed`/`killed` + `isTerminalTaskStatus`。
- **比 CodePilot 强**：7 种 TaskType（CodePilot 只有 code/ask/plan），文件快照嵌入循环，记忆加载嵌入循环。
- **可借鉴**：TaskType 多类型设计、文件快照嵌入循环、记忆加载嵌入循环。

### A2. 工具系统

- **有此能力**：是。40+ 内置工具 + MCP 工具 + Plugin 工具 + ToolSearch。
- **实现细节**：
  - `src/tools.ts:1-80`：工具注册——`AgentTool`、`SkillTool`、`BashTool`、`FileEditTool`、`FileReadTool`、`FileWriteTool`、`GlobTool`、`NotebookEditTool`、`WebFetchTool`、`TaskStopTool`、`BriefTool`、`REPLTool`（ant-only）、`WebSearchTool`、`TodoWriteTool`、`ExitPlanModeV2Tool`、`GrepTool`、`TungstenTool`、`TeamCreateTool`/`TeamDeleteTool`、`SendMessageTool`、`AskUserQuestionTool`、`LSPTool`、`ListMcpResourcesTool`/`ReadMcpResourceTool`、`ToolSearchTool`、`EnterPlanModeTool`/`EnterWorktreeTool`/`ExitWorktreeTool`、`ConfigTool`、`TaskCreateTool`/`TaskGetTool`/`TaskListTool`/`TaskUpdateTool`/`TaskOutputTool`、`ScheduleCronTool`（CronCreate/Delete/List）、`RemoteTriggerTool`、`MonitorTool`、`PowerShellTool`、`WorkflowTool`、`WebBrowserTool`、`SnipTool`、`VerifyPlanExecutionTool`、`SleepTool`、`SendUserFileTool`、`PushNotificationTool`、`SubscribePRTool`。
  - `src/Tool.ts:1-80`：`Tool` 类型定义——`ToolInputJSONSchema`、`ToolUseContext`、`ToolPermissionContext`、`CanUseToolFn`、`PermissionMode`、`PermissionResult`、各种 `ToolProgressData`（`AgentToolProgress`/`BashProgress`/`MCPProgress`/`REPLToolProgress`/`SkillToolProgress`/`TaskOutputProgress`/`WebSearchProgress`）。
  - `src/tools/ToolSearchTool/ToolTool.ts`：工具搜索——当工具太多时动态搜索。
  - `src/tools.ts:16-51`：Feature flag 条件加载——`REPLTool`（ant-only）、`SleepTool`（PROACTIVE/KAIROS）、`cronTools`、`RemoteTriggerTool`（AGENT_TRIGGERS_REMOTE）、`MonitorTool`（MONITOR_TOOL）、`SendUserFileTool`（KAIROS）、`PushNotificationTool`（KAIROS）、`SubscribePRTool`（KAIROS_GITHUB_WEBHOOKS）。
- **比 CodePilot 强**：40+ 工具（CodePilot 约 10 个），ToolSearch 动态搜索，Feature flag 条件加载，丰富的 Progress 类型。
- **可借鉴**：ToolSearch 动态搜索、Feature flag 条件加载、丰富的 ToolProgressData 类型。

### A3. 安全沙箱与审批

- **有此能力**：是。Bash 安全引擎（2500+ 行）+ 权限分类器 + 沙箱适配器 + Zsh 防护。
- **实现细节**：
  - `src/tools/BashTool/bashSecurity.ts:1-80`：2500+ 行安全引擎——`COMMAND_SUBSTITUTION_PATTERNS`（`$()`/`${}`/`$[]`/`<()`/`>()`/`=()`/Zsh glob qualifiers/PowerShell 注释）、`ZSH_DANGEROUS_COMMANDS`（`zmodload`/`emulate`/`sysopen`/`syswrite`/`zpty`/`ztcp`/`zsocket`/`zf_rm`/`zf_mv`/`zf_chmod`/`zf_chown` 等 20+ Zsh 危险命令）。
  - `src/tools/BashTool/bashPermissions.ts:1-80`：权限引擎——`classifyBashCommand`（分类器）、`PermissionRule`/`PermissionRuleValue`、`ShellPermissionRule` + `matchWildcardPattern` + `parsePermissionRule` + `suggestionForExactCommand`/`suggestionForPrefix`、`checkCommandOperatorPermissions`、`checkPathConstraints`、`checkSedConstraints`、`shouldUseSandbox`。
  - `src/tools/BashTool/bashPermissions.ts:67`：`SandboxManager`——沙箱适配器。
  - `src/tools/BashTool/commandSemantics.ts`：命令语义分析。
  - `src/tools/BashTool/destructiveCommandWarning.ts`：破坏性命令警告。
  - `src/tools/BashTool/readOnlyValidation.ts`：只读验证。
  - `src/tools/BashTool/pathValidation.ts`：路径验证。
  - `src/tools/BashTool/sedValidation.ts`：sed 验证。
  - `src/tools/BashTool/modeValidation.ts`：模式验证。
  - `src/tools/BashTool/shouldUseSandbox.ts`：沙箱决策。
  - `src/utils/permissions/bashClassifier.ts`：Bash 命令分类器——ML/规则分类。
  - `src/utils/permissions/PermissionRule.ts`：权限规则。
  - `src/utils/permissions/permissions.ts`：权限工具函数。
  - `src/utils/permissions/shellRuleMatching.ts`：Shell 规则匹配。
  - `src/utils/sandbox/sandbox-adapter.ts`：`SandboxManager`——沙箱适配器。
- **比 CodePilot 强**：2500+ 行 Bash 安全引擎（CodePilot 的 CommandFilter 约 100 行），Zsh 特定防护（20+ 危险命令），ML 分类器，沙箱适配器，sed 验证，命令语义分析。
- **可借鉴**：Zsh 危险命令防护、ML 命令分类器、沙箱适配器、sed 验证、命令语义分析、通配符规则匹配 + 建议提示。

### A4. 上下文管理与压缩

- **有此能力**：是。多策略压缩——micro/auto/reactive/snip/sessionMemory + 前后 Hook。
- **实现细节**：
  - `src/services/compact/compact.ts:1-80`：主压缩模块——`executePreCompactHooks` + `executePostCompactHooks`（前后 Hook）、`runForkedAgent`（fork 子进程压缩）、`analyzeContext`（上下文分析）、`createCompactBoundaryMessage`。
  - `src/services/compact/microCompact.ts`：微压缩——小范围压缩。
  - `src/services/compact/autoCompact.ts`：自动压缩。
  - `src/services/compact/reactiveCompact.ts`：反应式压缩。
  - `src/services/compact/snipCompact.ts` + `snipProjection.ts`：片段压缩 + 投影。
  - `src/services/compact/sessionMemoryCompact.ts`：会话记忆压缩。
  - `src/services/compact/apiMicrocompact.ts`：API 微压缩。
  - `src/services/compact/cachedMicrocompact.ts` + `cachedMCConfig.ts`：缓存微压缩。
  - `src/services/compact/grouping.ts`：消息分组。
  - `src/services/compact/postCompactCleanup.ts`：压缩后清理。
  - `src/services/compact/compactWarningHook.ts` + `compactWarningState.ts`：压缩警告。
  - `src/services/compact/prompt.ts`：压缩提示词。
  - `src/services/compact/timeBasedMCConfig.ts`：基于时间的微压缩配置。
- **比 CodePilot 强**：6 种压缩策略（CodePilot 有 4 种），前后 Hook，fork 子进程压缩，API 微压缩，缓存微压缩，基于时间的配置。
- **可借鉴**：microCompact 微压缩、API 微压缩、缓存微压缩、前后 Hook、fork 子进程压缩、基于时间的配置。

### A5. Provider 抽象与流式

- **有此能力**：是。`@ant/model-provider` 独立包 + 4 provider + 依赖注入钩子。
- **实现细节**：
  - `packages/@ant/model-provider/src/index.ts:1-60`：独立模型提供者包——`registerHooks`/`getHooks`（依赖注入钩子）、`registerClientFactories`/`getClientFactories`（客户端工厂）、`resolveOpenAIModel`/`resolveGrokModel`/`resolveGeminiModel`（模型映射）、`anthropicMessagesToGemini`/`anthropicToolsToGemini`（Gemini 转换）、`adaptGeminiStreamToAnthropic`（流适配）、`anthropicMessagesToOpenAI`（OpenAI 转换）、`formatAPIError`/`sanitizeAPIError`/`getSSLErrorHint`（错误处理）。
  - `packages/@ant/model-provider/src/providers/gemini/`：Gemini provider——`convertMessages.ts`、`convertTools.ts`、`modelMapping.ts`、`streamAdapter.ts`。
  - `packages/@ant/model-provider/src/providers/grok/`：Grok provider——`modelMapping.ts`。
  - `packages/@ant/model-provider/src/providers/openai/`：OpenAI provider——`modelMapping.ts`。
  - `packages/@ant/model-provider/src/shared/`：共享 OpenAI 转换——`openaiConvertMessages.ts`、`openaiConvertTools.ts`、`openaiStreamAdapter.ts`。
  - `packages/@ant/model-provider/src/hooks/`：钩子——`ModelProviderHooks` 类型。
  - `packages/@ant/model-provider/src/client/`：客户端工厂——`ClientFactories` 类型。
  - `src/services/api/`：API 服务——`claude.ts`、`logging.ts`、`errors.ts`、`withRetry.ts`、`emptyUsage.ts`、`gemini/`、`grok/`、`openai/`。
  - `src/utils/model/model.ts`：`getMainLoopModel`、`parseUserSpecifiedModel`、`getCanonicalName`——模型管理。
  - `src/utils/model/agent.ts`：`getAgentModel`——Agent 模型获取。
  - `src/utils/modelCost.ts`：`calculateUSDCost`——费用计算。
- **比 CodePilot 强**：独立 `@ant/model-provider` 包（CodePilot 内嵌），4 provider（Anthropic/OpenAI/Gemini/Grok），依赖注入钩子，模型映射函数，SSL 错误提示。
- **可借鉴**：独立模型提供者包、依赖注入钩子（`registerHooks`/`registerClientFactories`）、模型映射函数、Gemini/Grok 消息和工具转换。

### A6. 会话持久化与 resume

- **有此能力**：是。JSON 文件 + 粘贴内容外部存储 + 会话转录。
- **实现细节**：
  - `src/history.ts:1-80`：历史管理——`appendFile`/`writeFile`、`hashPastedText`/`retrievePastedText`/`storePastedText`（粘贴内容外部存储）、`parseReferences`（解析 `[Pasted text #N]` / `[Image #N]` 引用）、`readLinesReverse`（反向读取）、`lock`（文件锁）、`MAX_HISTORY_ITEMS = 100`。
  - `src/utils/sessionStorage.ts`：`recordTranscript`、`flushSessionStorage`、`recordFileHistorySnapshot`、`getProjectDir`、`getTranscriptPath`——会话存储。
  - `src/services/sessionTranscript/sessionTranscript.ts`：会话转录（KAIROS feature）。
  - `src/services/SessionMemory/`：会话记忆服务。
  - `src/services/contextCollapse/persist.ts`：上下文折叠持久化。
- **比 CodePilot 强**：粘贴内容外部存储（hash 引用），CodePilot 无。会话转录，CodePilot 无。
- **比 CodePilot 弱**：无事件溯源（opencode 有）。
- **可借鉴**：粘贴内容外部存储（hash 引用 + 大内容分离）、文件锁、会话转录。

### A7. Hooks 系统

- **有此能力**：是。85 个 React Hooks（UI 层）+ 事件 Hooks（`executePreCompactHooks`/`executePostCompactHooks`/`processSessionStartHooks`）。
- **实现细节**：
  - `src/hooks/`：85 个 React Hook 文件——包括 `useCanUseTool.tsx`（工具权限）、`useScheduledTasks.ts`（定时任务）、`useSwarmInitialization.ts`（Swarm 初始化）、`useSwarmPermissionPoller.ts`（Swarm 权限轮询）、`useTasksV2.ts`（任务管理）、`useFileHistorySnapshotInit.ts`（文件快照初始化）、`useMainLoopModel.ts`（主循环模型）、`useReplBridge.tsx`（REPL 桥接）、`useMailboxBridge.ts`（邮箱桥接）、`useInboxPoller.ts`（收件箱轮询）、`useSessionBackgrounding.ts`（会话后台化）、`useTeleportResume.tsx`（远程恢复）、`useSSHSession.ts`（SSH 会话）等。
  - `src/hooks/toolPermission/`：工具权限 Hook——`PermissionContext.ts`、`permissionLogging.ts`、`handlers/coordinatorHandler.ts`。
  - `src/hooks/notifs/`：17 个通知 Hook。
  - `src/utils/hooks.ts`：`executePreCompactHooks`、`executePostCompactHooks`——事件 Hook 执行。
  - `src/utils/hooks/hookHelpers.ts`：`registerStructuredOutputEnforcement`——Hook 辅助。
  - `src/utils/sessionStart.ts`：`processSessionStartHooks`——会话启动 Hook。
- **比 CodePilot 强**：85 个 React Hook 覆盖 UI/业务全层面，CodePilot 的 Hook 系统只是简单的事件回调。事件 Hook 有前/后压缩、会话启动。
- **可借鉴**：React Hook 模式（`useCanUseTool`/`useScheduledTasks`/`useSwarmInitialization`）、事件 Hook 前/后执行模式。

### A8. MCP 集成

- **有此能力**：是。24+ 文件的完整 MCP 子系统 + OAuth + InProcess + VSCode SDK。
- **实现细节**：
  - `src/services/mcp/`：24+ 文件——`MCPConnectionManager.tsx`（连接管理）、`client.ts`（客户端）、`config.ts`（配置）、`auth.ts`（认证）、`oauthPort.ts`（OAuth 端口）、`InProcessTransport.ts`（进程内传输）、`SdkControlTransport.ts`（SDK 控制传输）、`vscodeSdkMcp.ts`（VSCode SDK MCP）、`elicitationHandler.ts`（引导处理器）、`channelAllowlist.ts`/`channelPermissions.ts`/`channelNotification.ts`（频道权限）、`officialRegistry.ts`（官方注册表）、`envExpansion.ts`（环境变量展开）、`headersHelper.ts`（请求头辅助）、`normalization.ts`（标准化）、`mcpStringUtils.ts`（工具函数）。
  - `src/tools/MCPTool/`：MCP 工具。
  - `src/tools/ListMcpResourcesTool/`：列出 MCP 资源工具。
  - `src/tools/ReadMcpResourceTool/`：读取 MCP 资源工具。
  - `src/tools/McpAuthTool/`：MCP 认证工具。
- **比 CodePilot 强**：24+ 文件的完整 MCP 子系统（CodePilot 约 1 个文件），InProcess 传输，VSCode SDK MCP，频道权限，引导处理器，官方注册表。
- **可借鉴**：InProcess 传输、频道权限、引导处理器、官方注册表、VSCode SDK MCP。

### A9. Git 集成

- **有此能力**：是。Git 状态 + Worktree + 分支操作 + 提交。
- **实现细节**：
  - `src/context.ts:36-77`：`getGitStatus`——并行获取 branch/mainBranch/status/log/userName，`MAX_STATUS_CHARS = 2000`。
  - `src/utils/git.ts`：`getBranch`、`getDefaultBranch`、`getIsGit`、`gitExe`、`findCanonicalGitRoot`——Git 工具函数。
  - `src/utils/gitSettings.ts`：`shouldIncludeGitInstructions`——Git 设置。
  - `src/utils/commitAttribution.ts`：`AttributionState`——提交归因。
  - `src/tools/EnterWorktreeTool/EnterWorktreeTool.ts:52-68`：`EnterWorktreeTool`——创建隔离 worktree 并切换会话。
  - `src/tools/ExitWorktreeTool/ExitWorktreeTool.ts`：退出 worktree。
  - `src/commands/commit.ts`：提交命令。
  - `src/commands/commit-push-pr.ts`：提交-推送-PR 命令。
  - `src/commands/branch/`：分支命令。
  - `src/utils/worktree.ts`：`createWorktreeForSession`、`getCurrentWorktreeSession`、`validateWorktreeSlug`——Worktree 工具。
- **比 CodePilot 强**：Worktree 隔离（`EnterWorktreeTool`/`ExitWorktreeTool`），CodePilot 无。提交-推送-PR 一体化命令。
- **可借鉴**：Worktree 隔离工具、提交-推送-PR 一体化命令、提交归因。

### A10. 记忆系统

- **有此能力**：是。`memdir/` 自动记忆 + `MEMORY.md` 入口 + 记忆提取 + 团队记忆同步。
- **实现细节**：
  - `src/memdir/memdir.ts:34-60`：`ENTRYPOINT_NAME = 'MEMORY.md'`、`MAX_ENTRYPOINT_LINES = 200`、`MAX_ENTRYPOINT_BYTES = 25_000`、`truncateEntrypointContent`（行+字节截断）、`loadMemoryPrompt`——加载记忆提示词。
  - `src/memdir/paths.ts`：`getAutoMemPath`、`isAutoMemoryEnabled`——自动记忆路径。
  - `src/memdir/memoryTypes.ts`：`MEMORY_FRONTMATTER_EXAMPLE`、`TRUSTING_RECALL_SECTION`、`TYPES_SECTION_INDIVIDUAL`、`WHAT_NOT_TO_SAVE_SECTION`、`WHEN_TO_ACCESS_SECTION`——记忆类型模板。
  - `src/services/extractMemories/extractMemories.ts` + `prompts.ts`：自动记忆提取——从对话中提取记忆。
  - `src/services/teamMemorySync/`：团队记忆同步——多 Agent 间共享记忆。
  - `src/utils/claudemd.ts`：`getClaudeMds`、`getMemoryFiles`、`filterInjectedMemoryFiles`——Claude.md 文件加载。
- **比 CodePilot 强**：自动记忆提取（从对话中提取），团队记忆同步（多 Agent 共享），MEMORY.md 入口文件 + 行/字节限制，记忆类型模板。CodePilot 有 MemoryManager 但无自动提取和团队同步。
- **可借鉴**：自动记忆提取、团队记忆同步、MEMORY.md 入口文件 + 行/字节限制、记忆类型模板。

### A11. RepoMap / 代码理解

- **有此能力**：部分。无 tree-sitter RepoMap，但有 ToolSearch + LSP + Grep/Glob。
- **实现细节**：
  - `src/tools/ToolSearchTool/ToolSearchTool.ts`：工具搜索——当工具太多时动态搜索。
  - `src/tools/GrepTool/GrepTool.ts`：Grep 搜索。
  - `src/tools/GlobTool/GlobTool.ts`：Glob 搜索。
  - `src/tools/LSPTool/LSPTool.ts`：LSP 工具——符号搜索、定义跳转。
  - 无 tree-sitter RepoMap（CodePilot 有 tree-sitter + PageRank）。
- **比 CodePilot 弱**：无 tree-sitter + PageRank RepoMap，只有 LSP + Grep/Glob。
- **可借鉴**：ToolSearch 动态搜索。

### A12. 费用/可观测/审计

- **有此能力**：是。详细费用追踪 + OpenTelemetry + Langfuse + 分析 + Sentry。
- **实现细节**：
  - `src/cost-tracker.ts:1-80`：费用追踪——`totalCostUSD`、`totalAPIDuration`/`totalAPIDurationWithoutRetries`、`totalToolDuration`、`totalLinesAdded`/`totalLinesRemoved`、`totalInputTokens`/`totalOutputTokens`、`totalCacheReadInputTokens`/`totalCacheCreationInputTokens`、`totalWebSearchRequests`、`modelUsage`（按模型统计）、`hasUnknownModelCost`、`calculateUSDCost`、`StoredCostState`（持久化状态）。
  - `src/services/langfuse/`：Langfuse 集成——`client.ts`、`convert.ts`、`index.ts`、`sanitize.ts`、`tracing.ts`。
  - `src/services/analytics/`：分析——`config.ts`、`datadog.ts`、`firstPartyEventLogger.ts`、`growthbook.ts`（A/B 测试）、`metadata.ts`、`sink.ts`、`sinkKillswitch.ts`。
  - `src/services/internalLogging.ts`：内部日志。
  - `src/services/diagnosticTracking.ts`：诊断追踪。
  - `src/services/tokenEstimation.ts`：Token 估算。
  - `src/services/toolUseSummary/`：工具使用摘要。
  - `package.json`：OpenTelemetry（traces/metrics/logs + OTLP gRPC/HTTP/Proto + Prometheus）、Sentry、Langfuse。
- **比 CodePilot 强**：OpenTelemetry 全栈（traces + metrics + logs + 多 exporter），Langfuse 追踪，GrowthBook A/B 测试，Datadog，Sentry，按模型统计，缓存 token 追踪，Web 搜索次数追踪，行数变更追踪。CodePilot 只有 JSONL 审计 + PRICE_TABLE。
- **可借鉴**：OpenTelemetry 全栈、Langfuse 追踪、GrowthBook A/B 测试、按模型统计、缓存 token 追踪、行数变更追踪、StoredCostState 持久化。

### A13. 错误恢复与韧性

- **有此能力**：是。`withRetry` + 错误分类 + 速率限制处理。
- **实现细节**：
  - `src/services/api/withRetry.ts`：`withRetry`——带重试的 API 调用。
  - `src/services/api/errors.ts`：`categorizeRetryableAPIError`——错误分类（可重试 vs 不可重试）。
  - `src/services/api/promptCacheBreakDetection.ts`：Prompt 缓存破坏检测。
  - `src/services/claudeAiLimits.ts` + `claudeAiLimitsHook.ts`：Claude AI 限制。
  - `src/services/rateLimitMessages.ts` + `rateLimitMocking.ts` + `mockRateLimits.ts`：速率限制消息 + 模拟。
  - `src/services/policyLimits/`：策略限制。
  - `src/utils/abortController.ts`：`createAbortController`——中止控制器。
- **比 CodePilot 强**：错误分类（可重试 vs 不可重试），速率限制处理 + 模拟，策略限制，Prompt 缓存破坏检测。
- **可借鉴**：错误分类器、速率限制处理 + 模拟、策略限制、Prompt 缓存破坏检测。

---

## B 组：缺失/薄弱能力（17 维）

### B1. Sub-agent / Multi-Agent 编排【主】

- **有此能力**：是。AgentTool + Team/Swarm + 远程 Agent + 进程内 Teammate + 工作流。
- **实现细节**：
  - `src/tools/AgentTool/AgentTool.tsx:1-80`：AgentTool——`assembleToolPool`（组装工具池）、`runAgent`/`forkSubagent`/`resumeAgent`（运行/fork/恢复 agent）、`LocalAgentTask`/`RemoteAgentTask`（本地/远程任务）、`isAgentSwarmsEnabled`（Swarm 启用检测）、`isInProcessTeammate`（进程内 Teammate）、`teleportToRemote`（远程传送）、`getAgentModel`（Agent 模型）、`filterDeniedAgents`/`getDenyRuleForAgent`（Agent 权限过滤）。
  - `src/tools/AgentTool/loadAgentsDir.ts`：`AgentDefinition`——从目录加载 Agent 定义。
  - `src/tools/AgentTool/builtInAgents.ts` + `built-in/`：6 个内置 Agent。
  - `src/tools/AgentTool/agentMemory.ts` + `agentMemorySnapshot.ts`：Agent 记忆 + 快照。
  - `src/tools/AgentTool/agentColorManager.ts`：Agent 颜色管理。
  - `src/tools/TeamCreateTool/TeamCreateTool.ts:37-56`：`TeamCreateTool`——`team_name` + `description` + `agent_type`，创建团队 + 生成 lead_agent_id + 写入 team 文件。
  - `src/tools/TeamDeleteTool/TeamDeleteTool.ts`：删除团队。
  - `src/tools/SendMessageTool/SendMessageTool.ts`：向 Teammate 发送消息。
  - `src/tasks/LocalAgentTask/LocalAgentTask.ts`：本地 Agent 任务——`registerAsyncAgent`/`completeAsyncAgent`/`failAsyncAgent`/`killAsyncAgent`/`registerAgentForeground`/`updateAgentProgress`。
  - `src/tasks/RemoteAgentTask/RemoteAgentTask.ts`：远程 Agent 任务——`checkRemoteAgentEligibility`/`registerRemoteAgentTask`/`getRemoteTaskSessionUrl`。
  - `src/utils/swarm/`：Swarm 子系统——`backends/registry.ts`（后端注册）、`constants.ts`（`TEAM_LEAD_NAME`）、`teamHelpers.ts`（团队辅助）、`teammateLayoutManager.ts`（Teammate 布局管理）。
  - `src/utils/teammate.ts`：`getParentSessionId`/`isTeammate`——Teammate 工具。
  - `src/utils/teammateContext.ts`：`isInProcessTeammate`——进程内 Teammate 检测。
  - `src/utils/teleport.ts`：`teleportToRemote`——远程传送。
  - `src/tools/WorkflowTool/WorkflowTool.ts`：工作流工具。
  - `src/coordinator/coordinatorMode.ts`：`isCoordinatorMode`——协调器模式。
  - `src/hooks/useSwarmInitialization.ts` + `useSwarmPermissionPoller.ts`：Swarm 初始化 + 权限轮询。
  - `src/hooks/useTeammateViewAutoExit.ts`：Teammate 视图自动退出。
  - `src/hooks/notifs/useTeammateShutdownNotification.ts`：Teammate 关闭通知。
  - `src/services/AgentSummary/agentSummary.ts`：Agent 摘要。
  - `src/Task.ts:6-13`：`TaskType` 包括 `in_process_teammate`、`remote_agent`、`local_workflow`。
- **比 CodePilot 强**：完整 Multi-Agent 系统——Team/Swarm + 本地/远程 Agent + 进程内 Teammate + 工作流 + 协调器模式 + 远程传送 + Agent 记忆 + 颜色管理 + 摘要。CodePilot 完全没有。
- **可借鉴**：Team/Swarm 模式、本地/远程 Agent 任务、进程内 Teammate、远程传送、Agent 记忆 + 快照、协调器模式。

### B2. Skills 系统【主】

- **有此能力**：是。Bundled Skills + 目录加载 + MCP Skills + 搜索 + 改进调查。
- **实现细节**：
  - `src/skills/bundled/`：16 个内置 Skill——`batch.ts`、`claudeApi.ts`、`claudeInChrome.ts`、`debug.ts`、`dream.ts`、`keybindings.ts`、`loop.ts`、`remember.ts`、`scheduleRemoteAgents.ts`、`simplify.ts`、`skillify.ts`、`stuck.ts`、`updateConfig.ts`、`verify.ts`/`verifyContent.ts` + `verify/SKILL.md`。
  - `src/skills/bundledSkills.ts`：Bundled Skills 注册。
  - `src/skills/loadSkillsDir.ts`：从目录加载 Skills。
  - `src/skills/mcpSkillBuilders.ts` + `mcpSkills.ts`：MCP Skills 构建器。
  - `src/tools/SkillTool/SkillTool.ts`：Skill 工具。
  - `src/tools/DiscoverSkillsTool/prompt.ts`：发现 Skills 提示词。
  - `src/services/skillSearch/`：7 个 Skill 搜索文件。
  - `src/hooks/useSkillsChange.ts`：Skills 变更 Hook。
  - `src/hooks/useSkillImprovementSurvey.ts`：Skill 改进调查 Hook。
- **比 CodePilot 强**：完整 Skills 系统（16 内置 + 目录加载 + MCP Skills + 搜索 + 改进调查），CodePilot 完全没有。
- **可借鉴**：Bundled Skills 模式、MCP Skills 构建器、Skill 搜索、Skill 改进调查。

### B3. Plugin / SDK 扩展【主】

- **有此能力**：是。Plugin 市场安装 + 版本管理 + 依赖解析 + 策略阻止。
- **实现细节**：
  - `src/services/plugins/pluginOperations.ts:1-60`：Plugin 操作——安装/卸载/启用/禁用/更新。`loadInstalledPluginsFromDisk`/`loadInstalledPluginsV2`、`removePluginInstallation`、`getMarketplace`/`getPluginById`/`loadKnownMarketplacesConfig`、`installResolvedPlugin`/`formatResolutionError`、`cachePlugin`/`copyPluginToVersionedCache`/`getVersionedCachePath`、`findReverseDependents`/`formatReverseDependentsSuffix`（反向依赖解析）、`isPluginBlockedByPolicy`（策略阻止）、`calculatePluginVersion`（版本计算）、`deletePluginDataDir`/`deletePluginOptions`。
  - `src/services/plugins/PluginInstallationManager.ts`：Plugin 安装管理器。
  - `src/services/plugins/pluginCliCommands.ts`：Plugin CLI 命令。
  - `src/plugins/`：Plugin 模块。
  - `src/utils/plugins/`：Plugin 工具——`pluginLoader.ts`、`cacheUtils.ts`、`dependencyResolver.ts`、`installedPluginsManager.ts`、`marketplaceManager.ts`、`pluginDirectories.ts`、`pluginIdentifier.ts`、`pluginInstallationHelpers.ts`、`pluginOptionsStorage.ts`、`pluginPolicy.ts`、`pluginStartupCheck.ts`、`pluginVersioning.ts`。
  - `src/types/plugin.ts`：`LoadedPlugin`、`PluginManifest` 类型。
  - `src/hooks/useManagePlugins.tsx`：管理 Plugin Hook。
  - `src/hooks/notifs/usePluginAutoupdateNotification.tsx` + `usePluginInstallationStatus.tsx`：Plugin 自动更新 + 安装状态通知。
- **比 CodePilot 强**：完整 Plugin 系统（市场 + 安装/卸载/启用/禁用/更新 + 版本管理 + 依赖解析 + 策略阻止 + 缓存 + CLI 命令），CodePilot 只有 entry_points 占位。
- **可借鉴**：Plugin 市场安装、版本管理、反向依赖解析、策略阻止、缓存管理。

### B4. LSP 集成【主】

- **有此能力**：是。完整 LSP 子系统——Client + ServerManager + DiagnosticRegistry + LSPTool。
- **实现细节**：
  - `src/services/lsp/LSPClient.ts:1-80`：`createLSPClient`——使用 `vscode-jsonrpc` 创建 LSP 客户端，`StreamMessageReader`/`StreamMessageWriter`（stdio 传输）、`InitializeParams`/`InitializeResult`/`ServerCapabilities`、`start`/`initialize`/`sendRequest`/`sendNotification`/`onNotification`/`onRequest`/`stop`、`onCrash` 回调（进程崩溃重启）、`pendingHandlers`（连接前注册处理器队列）。
  - `src/services/lsp/LSPServerInstance.ts`：LSP Server 实例。
  - `src/services/lsp/LSPServerManager.ts`：LSP Server 管理器——多 Server 管理。
  - `src/services/lsp/LSPDiagnosticRegistry.ts`：LSP 诊断注册表。
  - `src/services/lsp/manager.ts`：LSP 管理器。
  - `src/services/lsp/config.ts`：LSP 配置。
  - `src/services/lsp/types.ts`：LSP 类型。
  - `src/services/lsp/passiveFeedback.ts`：LSP 被动反馈。
  - `src/tools/LSPTool/LSPTool.ts`：LSP 工具——Agent 可调用 LSP 功能（符号搜索、定义跳转等）。
  - `src/tools/LSPTool/formatters.ts` + `schemas.ts` + `symbolContext.ts`：LSP 工具辅助。
  - `src/hooks/notifs/useLspInitializationNotification.tsx`：LSP 初始化通知。
  - `src/hooks/useLspPluginRecommendation.tsx`：LSP Plugin 推荐。
  - `package.json`：`vscode-languageserver-protocol` + `vscode-languageserver-types` + `vscode-jsonrpc` 依赖。
- **比 CodePilot 强**：完整 LSP 子系统（Client + ServerManager + DiagnosticRegistry + LSPTool + 配置 + 被动反馈），CodePilot 完全没有。
- **可借鉴**：`createLSPClient` 工厂模式（vscode-jsonrpc + stdio + 崩溃重启 + 处理器队列）、LSPServerManager 多 Server 管理、LSPDiagnosticRegistry 诊断注册表、LSPTool Agent 可调用 LSP。

### B5. Snapshot / Checkpoint / Undo【主】

- **有此能力**：是。文件历史快照 + 内容寻址备份 + diff 统计 + 快照序列号。
- **实现细节**：
  - `src/utils/fileHistory.ts:31-78`：`FileHistoryBackup`（`backupFileName` + `version` + `backupTime`）、`FileHistorySnapshot`（`messageId` + `trackedFileBackups` + `timestamp`）、`FileHistoryState`（`snapshots` + `trackedFiles` + `snapshotSequence`——单调递增计数器）、`MAX_SNAPSHOTS = 100`、`fileHistoryEnabled`（检查 `fileCheckpointingEnabled` 配置 + `CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING` 环境变量 + SDK 模式 `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING`）、`DiffStats`（`filesChanged` + `insertions` + `deletions`）。
  - `src/utils/fileHistory.ts:1-30`：使用 `createHash`（内容寻址）、`diffLines`（diff 计算）、`copyFile`/`link`/`unlink`（文件操作）、`recordFileHistorySnapshot`（会话存储记录）。
  - `src/hooks/useFileHistorySnapshotInit.ts`：文件历史快照初始化 Hook。
  - `src/hooks/useDiffData.ts` + `useTurnDiffs.ts`：diff 数据 + 轮次 diff Hook。
  - `src/hooks/useDiffInIDE.ts`：IDE 中显示 diff Hook。
  - `src/commands/diff/`：diff 命令。
  - `src/services/contextCollapse/`：上下文折叠——`index.ts`、`operations.ts`、`persist.ts`。
- **比 CodePilot 强**：文件历史快照（`messageId` 关联 + `trackedFileBackups` 版本映射 + `snapshotSequence` 单调递增 + `MAX_SNAPSHOTS` 上限 + 内容寻址 + diff 统计），CodePilot 只有 UndoTracker。
- **可借鉴**：文件历史快照（`messageId` 关联 + `trackedFileBackups` + `snapshotSequence`）、`MAX_SNAPSHOTS` 上限 + 淘汰、内容寻址备份、diff 统计、上下文折叠持久化。

### B6. 权限策略引擎【主】

- **有此能力**：是。Bash 分类器 + 权限规则 + Shell 规则匹配 + 模式验证 + 沙箱决策。
- **实现细节**：
  - `src/tools/BashTool/bashPermissions.ts:33-80`：`classifyBashCommand`（Bash 命令分类器——ML/规则分类）、`isClassifierPermissionsEnabled`、`getBashPromptAllowDescriptions`/`getBashPromptAskDescriptions`/`getBashPromptDenyDescriptions`（权限描述）、`PermissionRule`/`PermissionRuleValue`（权限规则）、`ShellPermissionRule` + `matchWildcardPattern` + `parsePermissionRule` + `permissionRuleExtractPrefix` + `suggestionForExactCommand`/`suggestionForPrefix`（Shell 规则匹配 + 建议）、`checkCommandOperatorPermissions`（操作符权限检查）、`checkPathConstraints`（路径约束检查）、`checkSedConstraints`（sed 约束检查）、`shouldUseSandbox`（沙箱决策）。
  - `src/utils/permissions/bashClassifier.ts`：`ClassifierBehavior`/`ClassifierResult`——Bash 命令 ML 分类器。
  - `src/utils/permissions/PermissionRule.ts`：`PermissionRule`/`PermissionRuleValue`——权限规则类型。
  - `src/utils/permissions/PermissionResult.ts`：`PermissionResult`/`PermissionDecisionReason`——权限结果。
  - `src/utils/permissions/PermissionUpdate.ts` + `PermissionUpdateSchema.ts`：`extractRules`——权限更新提取。
  - `src/utils/permissions/permissions.ts`：`createPermissionRequestMessage`/`getRuleByContentsForTool`——权限工具函数。
  - `src/utils/permissions/shellRuleMatching.ts`：`parsePermissionRule`/`matchWildcardPattern`/`permissionRuleExtractPrefix`/`suggestionForExactCommand`/`suggestionForPrefix`——Shell 规则匹配。
  - `src/utils/permissions/permissionRuleParser.ts`：`permissionRuleValueToString`——规则值转字符串。
  - `src/utils/permissions/denialTracking.ts`：`DenialTrackingState`——拒绝追踪。
  - `src/utils/sandbox/sandbox-adapter.ts`：`SandboxManager`——沙箱适配器。
  - `src/types/permissions.ts`：`PermissionMode`/`PermissionResult`/`PendingClassifierCheck`/`AdditionalWorkingDirectory`——权限类型。
  - `src/utils/permissions/PermissionMode.ts`：`permissionModeSchema`——权限模式 Schema。
  - `src/hooks/useCanUseTool.tsx`：`CanUseToolFn`——工具使用权限 Hook。
  - `src/hooks/toolPermission/`：工具权限 Hook——`PermissionContext.ts`、`permissionLogging.ts`、`handlers/coordinatorHandler.ts`。
- **比 CodePilot 强**：ML 命令分类器，Shell 规则匹配 + 建议，操作符/路径/sed 约束检查，沙箱决策，拒绝追踪，权限模式 Schema。CodePilot 只有黑/白名单 + Y/N/A/YOLO。
- **可借鉴**：ML 命令分类器、Shell 规则匹配 + 建议提示、操作符/路径/sed 约束检查、沙箱决策、拒绝追踪、权限模式 Schema。

### B7. Question / Clarification 工具【主】

- **有此能力**：是。AskUserQuestionTool + multiSelect + preview + 2-4 选项 + header。
- **实现细节**：
  - `src/tools/AskUserQuestionTool/AskUserQuestionTool.tsx:23-70`：`questionOptionSchema`——`label` + `description` + `preview`（可选预览内容）。`questionSchema`——`question` + `header`（chip 标签，max `ASK_USER_QUESTION_TOOL_CHIP_WIDTH` 字符）+ `options`（2-4 选项）+ `multiSelect`（多选）。
  - `src/tools/AskUserQuestionTool/AskUserQuestionTool.tsx:72-80`：`annotationsSchema`——`preview` + `notes`（注释）。
  - `src/tools/AskUserQuestionTool/prompt.ts`：提示词。
  - 提示词指导：`There should be no 'Other' option, that will be provided automatically.`——自动提供"其他"选项。
- **比 CodePilot 强**：完整 Question 系统（multiSelect + preview + header + 2-4 选项 + 自动"其他"选项），CodePilot 完全没有。
- **可借鉴**：multiSelect 多选、preview 预览内容、header chip 标签、2-4 选项限制 + 自动"其他"。

### B8. 模型目录 + 会话内切换【主】

- **有此能力**：是。模型解析 + 会话内切换 + Agent 模型 + Fast 模式。
- **实现细节**：
  - `src/utils/model/model.ts`：`getMainLoopModel`（主循环模型）、`parseUserSpecifiedModel`（解析用户指定模型）、`getCanonicalName`（规范化模型名）。
  - `src/utils/model/agent.ts`：`getAgentModel`——Agent 模型获取。
  - `src/utils/modelCost.ts`：`calculateUSDCost`——费用计算。
  - `src/hooks/useMainLoopModel.ts`：主循环模型 Hook——会话内切换。
  - `src/utils/fastMode.ts`：`isFastModeEnabled`/`getFastModeState`——Fast 模式。
  - `src/commands/fast/`：Fast 模式命令。
  - `src/commands/effort/`：Effort 命令——调整模型努力程度。
  - `src/commands/extra-usage/`：额外用量命令。
  - `src/services/api/gemini/` + `grok/` + `openai/`：多 provider API。
  - `packages/@ant/model-provider/src/providers/`：3 个 provider modelMapping。
- **比 CodePilot 强**：会话内模型切换 + Fast 模式 + Effort 调整 + 多 provider 模型映射。CodePilot 无会话内切换。
- **可借鉴**：会话内模型切换、Fast 模式、Effort 调整、多 provider 模型映射。

### B9. PTY 持久终端【次】

- **有此能力**：否。langcli 使用 subprocess 执行 Bash/PowerShell 命令，无 PTY。
- **不适用**。

### B10. 多模态 / 图像【次】

- **有此能力**：是。Sharp 图像处理 + Computer Use MCP + Chrome MCP。
- **实现细节**：
  - `src/tools/FileReadTool/imageProcessor.ts:1-60`：`getImageProcessor`——优先加载 `image-processor-napi`（原生模块），回退到 `sharp`。支持 `resize`/`jpeg`/`png`/`webp` 转换。
  - `packages/@ant/computer-use-mcp/src/mcpServer.ts:1-60`：Computer Use MCP Server——`bindSessionContext`（会话上下文绑定）、`createComputerUseMcpServer`（创建 MCP Server）、`ComputerUseOverrides`/`ComputerUseSessionContext`/`CuPermissionResponse`/`AppGrant`/`CuGrantFlags`（权限 + 应用授权）、`handleToolCall`（工具调用处理）、`buildComputerUseTools`（构建工具）、`defersLockAcquire`（锁获取——防止多会话同时使用计算机）。
  - `packages/@ant/computer-use-mcp/src/`：`executor.ts`（执行器）、`tools.ts`（工具定义）、`toolCalls.ts`（工具调用）、`deniedApps.ts`（拒绝应用列表）、`sentinelApps.ts`（哨兵应用）、`subGates.ts`（子门控）、`keyBlocklist.ts`（按键黑名单）、`pixelCompare.ts`（像素比较）、`imageResize.ts`（图像缩放）。
  - `packages/@ant/computer-use-swift/src/backends/`：`darwin.ts`/`linux.ts`/`win32.ts`——Swift 后端。
  - `packages/@ant/computer-use-input/src/backends/`：`darwin.ts`/`linux.ts`/`win32.ts`——输入后端。
  - `packages/@ant/claude-for-chrome-mcp/src/`：Chrome MCP——`bridgeClient.ts`/`browserTools.ts`/`mcpServer.ts`/`mcpSocketClient.ts`/`toolCalls.ts`。
  - `src/tools/WebBrowserTool/`：Web 浏览器工具。
  - `src/tools/FileReadTool/limits.ts`：图像读取限制。
- **比 CodePilot 强**：完整 Computer Use 系统（MCP Server + 执行器 + 权限 + 应用授权 + 按键黑名单 + 像素比较 + 多平台后端），Chrome MCP 浏览器自动化，Sharp 图像处理 + NAPI 原生加速。CodePilot 完全没有。
- **可借鉴**：Computer Use MCP Server 模式（锁 + 权限 + 应用授权）、Chrome MCP 浏览器自动化、NAPI 原生图像处理加速。

### B11. Codemode / 代码执行沙箱【次】

- **有此能力**：部分。REPLTool（ant-only）+ SandboxManager。
- **实现细节**：
  - `src/tools/REPLTool/`：REPL 工具（ant-only，`process.env.USER_TYPE === 'ant'`）。
  - `src/tools/REPLTool/constants.ts`：`isReplModeEnabled`。
  - `src/utils/sandbox/sandbox-adapter.ts`：`SandboxManager`——沙箱适配器。
  - `src/tools/BashTool/shouldUseSandbox.ts`：`shouldUseSandbox`——沙箱决策。
  - `@anthropic-ai/sandbox-runtime`：沙箱运行时依赖。
- **比 CodePilot 强**：有 REPLTool 和 SandboxManager，CodePilot 无。
- **可借鉴**：SandboxManager 沙箱适配器、`shouldUseSandbox` 沙箱决策。

### B12. 持久化事件总线 / 事件溯源【次】

- **有此能力**：部分。上下文折叠持久化 + 会话转录，无完整事件溯源。
- **实现细节**：
  - `src/services/contextCollapse/persist.ts`：上下文折叠持久化。
  - `src/services/contextCollapse/operations.ts`：上下文折叠操作。
  - `src/services/sessionTranscript/sessionTranscript.ts`：会话转录（KAIROS feature）。
- **比 CodePilot 弱**：无完整事件溯源（opencode 有 durable aggregate + seq + replay）。
- **可借鉴**：上下文折叠持久化。

### B13. 内联补全【次】

- **有此能力**：否。langcli 是 CLI 工具，不提供内联补全。
- **不适用**。

### B14. 运行模式与外部触发【主】

- **有此能力**：是。Plan 模式 + Worktree + Cron 定时 + Team/Swarm + 远程触发 + Monitor + 后台化 + 推送通知 + PR 订阅。
- **实现细节**：
  - `src/tools/EnterPlanModeTool/EnterPlanModeTool.ts` + `ExitPlanModeV2Tool.ts`：Plan 模式进入/退出。
  - `src/tools/VerifyPlanExecutionTool/`：Plan 执行验证。
  - `src/tools/EnterWorktreeTool/EnterWorktreeTool.ts:52-68`：Worktree 隔离——创建 git worktree 并切换会话。
  - `src/tools/ExitWorktreeTool/ExitWorktreeTool.ts`：退出 Worktree。
  - `src/tools/ScheduleCronTool/CronCreateTool.ts:27-42`：Cron 定时任务——`cron`（5 字段 cron 表达式）+ `prompt` + `recurring`（true=循环/false=一次性）+ `durable`（true=持久化到 `.claude/scheduled_tasks.json`/false=内存）。`MAX_JOBS = 50`。
  - `src/tools/ScheduleCronTool/CronDeleteTool.ts` + `CronListTool.ts`：Cron 删除/列出。
  - `src/tools/RemoteTriggerTool/`：远程触发工具（AGENT_TRIGGERS_REMOTE feature）。
  - `src/tools/MonitorTool/`：监控工具（MONITOR_TOOL feature）。
  - `src/tools/SendUserFileTool/`：发送用户文件（KAIROS feature）。
  - `src/tools/PushNotificationTool/`：推送通知（KAIROS feature）。
  - `src/tools/SubscribePRTool/`：订阅 PR（KAIROS_GITHUB_WEBHOOKS feature）。
  - `src/hooks/useScheduledTasks.ts`：定时任务 Hook。
  - `src/hooks/useSessionBackgrounding.ts`：会话后台化 Hook。
  - `src/hooks/useInboxPoller.ts`：收件箱轮询 Hook。
  - `src/hooks/useMailboxBridge.ts`：邮箱桥接 Hook。
  - `src/services/autoDream/`：自动 Dream 模式——`autoDream.ts`/`config.ts`/`consolidationLock.ts`/`consolidationPrompt.ts`。
  - `src/services/preventSleep.ts`：防止休眠。
  - `src/services/notifier.ts`：通知服务。
  - `src/services/voice.ts` + `voiceStreamSTT.ts` + `voiceKeyterms.ts`：语音服务。
  - `src/commands/connect/`：连接命令。
  - `src/commands/desktop/`：桌面命令。
  - `src/commands/ide/`：IDE 命令。
  - `src/bridge/`：远程桥接——25+ 文件（`bridgeApi.ts`/`bridgeConfig.ts`/`bridgeMain.ts`/`bridgeMessaging.ts`/`replBridge.ts`/`sessionRunner.ts`/`jwtUtils.ts`/`webhookSanitizer.ts`等）。
  - `src/remote/`：远程功能。
  - `src/ssh/`：SSH 集成。
  - `src/daemon/`：守护进程。
  - `src/server/`：HTTP 服务器。
  - `src/proactive/`：主动模式。
  - `src/jobs/`：作业系统。
  - `src/assistant/`：Assistant 会话发现/历史。
- **比 CodePilot 强**：极其丰富的运行模式——Plan + Worktree + Cron 定时 + Team/Swarm + 远程触发 + Monitor + 后台化 + 推送通知 + PR 订阅 + 自动 Dream + 语音 + 远程桥接 + SSH + 守护进程 + HTTP 服务器。CodePilot 只有 code/ask/plan 三角色。
- **可借鉴**：Cron 定时任务（durable + recurring）、远程桥接、会话后台化、推送通知、PR 订阅、自动 Dream 模式、语音集成。

### B15. Apply-patch / References【次】

- **有此能力**：是。FileEditTool 搜索替换 + NotebookEditTool + 粘贴内容引用。
- **实现细节**：
  - `src/tools/FileEditTool/FileEditTool.ts`：文件编辑工具——搜索替换模式。
  - `src/tools/FileEditTool/utils.ts`：编辑工具函数。
  - `src/tools/NotebookEditTool/`：Notebook 编辑工具。
  - `src/tools/SnipTool/`：片段工具。
  - `src/history.ts:47-74`：粘贴内容引用——`formatPastedTextRef`（`[Pasted text #N +M lines]`）、`formatImageRef`（`[Image #N]`）、`parseReferences`（解析引用）、`hashPastedText`/`retrievePastedText`/`storePastedText`（hash 引用 + 外部存储）。
  - `src/tools/BriefTool/`：Brief 工具——`attachments.ts` + `upload.ts`。
- **比 CodePilot 强**：粘贴内容引用系统（`[Pasted text #N]` / `[Image #N]` 格式 + hash 外部存储），CodePilot 无。
- **可借鉴**：粘贴内容引用格式（`[Pasted text #N +M lines]`）、hash 引用 + 外部存储。

### B16. Credential / OAuth / ACP【次】

- **有此能力**：是。OAuth 服务 + MCP 认证 + ACP + JWT + 信任设备。
- **实现细节**：
  - `src/services/oauth/`：6 个 OAuth 文件。
  - `src/services/mcp/auth.ts`：MCP 认证。
  - `src/services/mcp/oauthPort.ts`：OAuth 端口。
  - `src/services/mcp/elicitationHandler.ts`：引导处理器。
  - `src/services/acp/`：ACP（Agent Client Protocol）——`agent.ts`/`bridge.ts`/`entry.ts`/`permissions.ts`/`promptConversion.ts`。
  - `src/bridge/jwtUtils.ts`：JWT 工具。
  - `src/bridge/trustedDevice.ts`：信任设备。
  - `src/bridge/workSecret.ts`：工作密钥。
  - `src/tools/McpAuthTool/`：MCP 认证工具。
  - `package.json`：`@agentclientprotocol/sdk` + `@anthropic-ai/sdk` + `@aws-sdk/credential-provider-node` + `@azure/identity` + `google-auth-library`。
- **比 CodePilot 强**：完整 Credential/OAuth/ACP 系统（OAuth 服务 + MCP 认证 + ACP + JWT + 信任设备 + 多云认证），CodePilot 只有 Fernet+keyring。
- **可借鉴**：ACP 集成、OAuth 服务、JWT 工具、信任设备、多云认证（AWS/Azure/GCP）。

### B17. Evals / HTTP 录制 / 浏览器自动化【次】

- **有此能力**：是。VCR HTTP 录制 + Computer Use 浏览器自动化 + Chrome MCP。
- **实现细节**：
  - `src/services/vcr.ts:1-60`：VCR（Video Cassette Recorder）——HTTP 录制回放。`shouldUseVCR`（测试模式或 FORCE_VCR）、`withFixture`（fixture 管理——SHA1 hash 输入 → 缓存/读取/写入 fixture 文件）、`addToTotalSessionCost`/`calculateUSDCost`（费用追踪）。
  - `packages/@ant/computer-use-mcp/src/mcpServer.ts`：Computer Use MCP Server——浏览器/桌面自动化。
  - `packages/@ant/claude-for-chrome-mcp/src/`：Chrome MCP——浏览器工具桥接。
  - `src/tools/WebBrowserTool/`：Web 浏览器工具。
  - `src/tests/`：测试目录。
  - `src/tools/testing/`：测试工具。
  - `src/services/analytics/metadata.ts`：`AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS`——分析元数据标记。
- **比 CodePilot 强**：VCR HTTP 录制回放（fixture 管理 + SHA1 hash + 缓存），Computer Use 浏览器自动化（MCP Server + 执行器 + 权限 + 多平台后端），Chrome MCP 浏览器桥接。CodePilot 完全没有。
- **可借鉴**：VCR HTTP 录制回放（fixture 管理 + SHA1 hash）、Computer Use MCP Server 模式、Chrome MCP 浏览器桥接。

---

## 5 条差异化亮点

1. **Multi-Agent Teams/Swarm 系统**：TeamCreate/TeamDelete + SendMessage + LocalAgentTask/RemoteAgentTask + in_process_teammate + Swarm 初始化/权限轮询 + 远程传送 + Agent 记忆/快照/颜色/摘要 + 协调器模式。是 5 个项目中最完整的 Multi-Agent 系统。(`src/tools/AgentTool/` + `src/tools/TeamCreateTool/` + `src/tasks/` + `src/utils/swarm/`)

2. **Bash 安全引擎（2500+ 行）**：tree-sitter AST 分析 + Zsh 20+ 危险命令防护（`zmodload`/`sysopen`/`zpty`/`ztcp`/`zsocket`/`zf_*`）+ 命令替换检测（`$()`/`${}`/`$[]`/`<()`/`>()`/`=()`/Zsh glob qualifiers）+ ML 分类器 + 操作符/路径/sed 约束 + 沙箱决策 + 拒绝追踪。(`src/tools/BashTool/bashSecurity.ts` + `bashPermissions.ts`)

3. **Computer Use + Chrome MCP 浏览器自动化**：完整 Computer Use MCP Server（执行器 + 权限 + 应用授权 + 按键黑名单 + 像素比较 + 锁防并发 + Swift/原生多平台后端）+ Chrome MCP 桥接。是 5 个项目中唯一有浏览器自动化能力的。(`packages/@ant/computer-use-mcp/` + `packages/@ant/claude-for-chrome-mcp/`)

4. **Cron 定时任务 + 远程触发 + 推送通知**：CronCreateTool（5 字段 cron 表达式 + recurring + durable 持久化到 `.claude/scheduled_tasks.json`）+ RemoteTriggerTool + MonitorTool + PushNotificationTool + SubscribePRTool + 自动 Dream 模式 + 会话后台化 + 收件箱轮询 + 邮箱桥接。是 5 个项目中运行模式最丰富的。(`src/tools/ScheduleCronTool/` + `src/tools/RemoteTriggerTool/` + `src/services/autoDream/`)

5. **VCR HTTP 录制 + Plugin 市场 + LSP 完整集成**：VCR HTTP 录制回放（fixture 管理 + SHA1 hash）+ Plugin 市场安装/卸载/版本管理/依赖解析/策略阻止 + 完整 LSP 子系统（Client + ServerManager + DiagnosticRegistry + LSPTool + 崩溃重启 + 处理器队列）。(`src/services/vcr.ts` + `src/services/plugins/` + `src/services/lsp/`)

## 1 条反模式

- **Feature flag 碎片化**：langcli 使用 `bun:bundle` 的 `feature()` 函数进行编译时 feature flag，导致代码中大量 `feature('KAIROS')`/`feature('PROACTIVE')`/`feature('AGENT_TRIGGERS_REMOTE')`/`feature('MONITOR_TOOL')`/`feature('TEAMMEM')` 等条件分支。这使得代码可读性差、测试覆盖困难（不同 feature 组合需要不同测试）、维护成本高。许多工具和功能只在特定 feature flag 下可用，但代码结构没有清晰隔离，而是散布在各模块中。Python 生态中应避免这种编译时 feature flag 模式，改用运行时配置 + 插件系统。
