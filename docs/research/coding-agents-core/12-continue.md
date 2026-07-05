# continue 调研笔记 — 非 TUI 核心模块

> **项目名**：continue
> **技术栈**：TypeScript + Node.js，monorepo（core/ + packages/ + extensions/{vscode,intellij,cli}）
> **本地路径**：`docs/research/coding-agents-core/_repos/continue/`
> **调研日期**：2026-07-05
> **调研范围**：非 TUI 核心模块（TUI 由 research-tui-clis 负责）
> **备注**：continue 是 VS Code/JetBrains 扩展起家的编码智能体，后新增 CLI（`cn` 命令）。核心亮点是内联补全（autocomplete）、代码索引（LanceDB+FTS）、Claude Code 兼容 Hooks 系统、终端命令安全评估引擎。

---

## A 组：已有模块对标（13 维【主】）

### A1. Agent Loop / Pipeline

- **有此能力**：是。CLI 扩展中的 `streamChatResponse` 实现工具循环。
- **实现细节**：
  - `extensions/cli/src/stream/streamChatResponse.ts:1-40`：导入 `handleToolCalls`、`handleNormalAutoCompaction`、`handlePreApiCompaction`、`chatCompletionStreamWithBackoff`。
  - `extensions/cli/src/stream/handleToolCalls.ts`：`getRequestTools`（获取请求工具集）+ `handleToolCalls`（处理 LLM 返回的工具调用）。
  - `extensions/cli/src/stream/streamChatResponse.helpers.ts`：`processChunkContent`（流式内容处理）、`processToolCallDelta`（工具调用增量处理）、`recordStreamTelemetry`（遥测记录）、`trackFirstTokenTime`（首 token 时间追踪）。
  - `core/core.ts:89-100`：`Core` 类——核心单例，持有 `configHandler`、`codeBaseIndexer`、`completionProvider`、`nextEditProvider`。
  - `extensions/cli/src/stream/streamChatResponse.compactionHelpers.ts`：`handleNormalAutoCompaction`（正常自动压缩）、`handlePreApiCompaction`（API 前压缩）、`handlePostToolValidation`（工具后验证）。
- **比 CodePilot 强**：将压缩逻辑嵌入到流式响应循环中（pre-API 和 normal 两阶段），CodePilot 的压缩是独立的 ContextManager 职责。
- **比 CodePilot 弱**：无独立 Pipeline 抽象，逻辑耦合在 `streamChatResponse` 函数中。
- **可借鉴**：两阶段压缩（pre-API + normal）、流式遥测（首 token 时间追踪）。

### A2. 工具系统

- **有此能力**：是。20+ 内置工具 + MCP 工具 + 系统消息工具。
- **实现细节**：
  - `core/tools/builtIn.ts:1-24`：`BuiltInToolNames` 枚举——`ReadFile`、`ReadFileRange`、`EditExistingFile`、`SingleFindAndReplace`、`MultiEdit`、`RunTerminalCommand`、`GrepSearch`、`FileGlobSearch`、`SearchWeb`、`ViewDiff`、`LSTool`、`CreateRuleBlock`、`RequestRule`、`FetchUrlContent`、`CodebaseTool`、`ReadSkill`、`ViewRepoMap`、`ViewSubdirectory`。
  - `core/tools/definitions/index.ts`：工具定义。
  - `core/tools/implementations/`：20+ 工具实现文件。
  - `core/tools/callTool.ts`：工具调用分发。
  - `core/tools/systemMessageTools/`：系统消息工具子系统——`buildToolsSystemMessage`、`detectToolCallStart`、`interceptSystemToolCalls`、`parseSystemToolCall`。支持不原生支持 tool calling 的模型通过系统消息解析工具调用。
  - `core/tools/policies/fileAccess.ts:10-26`：`evaluateFileAccessPolicy`——工作区外文件需要权限。
  - `extensions/cli/src/tools/types.ts`：CLI 工具类型定义（含 `ToolCallPreview`、`evaluateToolCallPolicy` 动态策略评估）。
  - `extensions/cli/src/tools/allBuiltIns.ts`：所有内置工具集合。
- **比 CodePilot 强**：
  - 系统消息工具（为不支持原生 tool calling 的模型提供工具能力），CodePilot 无此机制。
  - 动态策略评估（`evaluateToolCallPolicy`），CodePilot 只有静态黑/白名单。
  - 工具预览（`ToolCallPreview`），CodePilot 无。
  - `CodebaseTool`（代码库语义搜索工具），CodePilot 无。
- **可借鉴**：系统消息工具解析、动态策略评估、工具预览、`CodebaseTool` 语义搜索。

### A3. 安全沙箱与审批

- **有此能力**：是。终端命令安全评估引擎 + 权限策略引擎 + YAML 配置。
- **实现细节**：
  - `packages/terminal-security/src/evaluateTerminalCommandSecurity.ts:32-101`：`evaluateTerminalCommandSecurity`——使用 `shell-quote` 解析命令，返回 `disabled`/`allowedWithPermission`/`allowedWithoutPermission` 三态。
  - `packages/terminal-security/src/evaluateTerminalCommandSecurity.ts:402-560`：`isCriticalCommand`——检测 `mkfs`、`rm -rf /`、`sudo`、`chmod 777`、`dd of=/dev/`、`del /s /q C:\` 等危险命令。
  - `packages/terminal-security/src/evaluateTerminalCommandSecurity.ts:565-974`：`isHighRiskCommand`——检测包管理器安装、网络工具、脚本解释器、容器/云 CLI、用户管理、注册表修改、DNS 工具等 20+ 类高风险命令。
  - `packages/terminal-security/src/evaluateTerminalCommandSecurity.ts:979-1095`：`isSafeCommand`——`ls`/`cat`/`grep`/`git status`/`npm test` 等安全命令自动放行。
  - `packages/terminal-security/src/evaluateTerminalCommandSecurity.ts:1100-1241`：`hasCommandSubstitution` + `extractSubstitutedCommands` + `hasObfuscationPatterns`——检测命令替换（`$()`、反引号）和混淆（base64、hex、unicode 转义）。
  - `extensions/cli/src/permissions/types.ts:1-32`：`PermissionPolicy = "allow" | "ask" | "exclude"`、`PermissionMode = "normal" | "plan" | "auto"`、`ToolPermissionPolicy`（tool + permission + argumentMatches）。
  - `extensions/cli/src/permissions/permissionChecker.ts:17-61`：`matchesToolPattern`——支持 `*`/`?` 通配符 + `Bash(ls*)` 特殊命令模式。
  - `extensions/cli/src/permissions/permissionChecker.ts:128-181`：`checkToolPermission`——按顺序匹配策略，支持动态策略评估。
  - `extensions/cli/src/permissions/permissionsYamlLoader.ts:11-179`：从 `~/.continue/permissions.yaml` 加载权限配置，支持 `allow`/`ask`/`exclude` 三列表 + `Bash(npm install)` 参数模式。
  - `extensions/cli/src/permissions/permissionManager.ts:10-98`：`ToolPermissionManager`——EventEmitter 异步权限请求（`requestPermission` 返回 Promise，UI 通过 `approveRequest`/`rejectRequest` 回复）。
  - `extensions/cli/src/permissions/precedenceResolver.ts`：优先级解析器。
  - `extensions/cli/src/permissions/policyWriter.ts`：策略写入器。
  - `core/tools/policies/fileAccess.ts:10-26`：`evaluateFileAccessPolicy`——工作区外文件需要权限。
- **比 CodePilot 强**：
  - 终端命令安全评估引擎是 5 个项目中最详细的——shell-quote 解析 + 20+ 类风险检测 + 命令替换 + 混淆检测 + Windows/macOS 特定命令。CodePilot 的 `CommandFilter` 只是正则黑名单。
  - `allow/ask/exclude` 三态权限 + 通配符 + `Bash(command)` 参数模式 + YAML 配置。CodePilot 只有黑/白名单 + Y/N/A/YOLO。
  - 动态策略评估（工具可自定义 `evaluateToolCallPolicy`），CodePilot 无。
  - 权限优先级解析器 + 策略写入器，CodePilot 无。
- **可借鉴**：shell-quote 命令解析 + 20+ 类风险检测、`allow/ask/exclude` 三态 + `Bash(command)` 参数模式、YAML 权限配置、动态策略评估、工作区外文件权限。

### A4. 上下文管理与压缩

- **有此能力**：是。自动压缩 + 两阶段压缩 + 历史裁剪。
- **实现细节**：
  - `extensions/cli/src/compaction.ts:19-20`：`AUTO_COMPACT_BUFFER_CAP = 15_000`、`AUTO_COMPACT_BUFFER_RATIO = 0.8`。
  - `extensions/cli/src/compaction.ts:40-41`：`COMPACTION_PROMPT`——自由格式摘要提示词（不强制结构化模板）。
  - `extensions/cli/src/compaction.ts:53-167`：`compactChatHistory`——流式压缩，创建摘要消息并替换历史。`pruneLastMessage`（line 195-220）在历史过长时裁剪，确保以 assistant 或 tool 消息结尾。
  - `extensions/cli/src/compaction.ts:266-315`：`shouldAutoCompact`——计算 inputTokens vs compactionThreshold，考虑系统消息和工具定义的 token 占用。
  - `extensions/cli/src/stream/streamChatResponse.compactionHelpers.ts`：`handleNormalAutoCompaction`（正常阶段自动压缩）、`handlePreApiCompaction`（API 调用前压缩）、`handlePostToolValidation`（工具后验证）。
  - `extensions/cli/src/compaction.ts:222-238`：`getHistoryForLLM`——从压缩索引处截取历史。
- **比 CodePilot 强**：两阶段压缩（pre-API + normal），考虑工具定义 token 占用。CodePilot 只有单阶段压缩。
- **比 CodePilot 弱**：无结构化摘要模板（opencode 有 Objective/Important Details/Work State/Next Move），无 Context Epoch 机制。
- **可借鉴**：两阶段压缩、工具定义 token 计算、`pruneLastMessage` 确保历史以合法消息结尾。

### A5. Provider 抽象与流式

- **有此能力**：是。`ILLM` 接口 + 81 个 provider 实现 + OpenAI 适配器包。
- **实现细节**：
  - `core/llm/index.ts:1-80`：`LLMError`、`LLM` 类——导入 `constructLlmApi`、`autodetectPromptTemplates`、`withExponentialBackoff`。支持 `ChatMessage`、`CompletionOptions`、`ModelCapability`、`ToolOverride`、`Usage` 等类型。
  - `core/llm/llms/`：81 个 provider 实现文件（OpenAI、Anthropic、Gemini、Ollama、Lemonade 等）。
  - `packages/openai-adapters/src/`：OpenAI 适配器包——`apis/`（32 个 API 实现）、`openaiToVercelMessages`、`vercelStreamConverter`、`convertToolsToVercel`。
  - `packages/llm-info/src/`：LLM 信息包——17 个 provider 信息文件。
  - `core/llm/fetchModels.ts:241-258`：`fetchModels`——从 Ollama/OpenRouter/Anthropic/Gemini API 拉取模型列表。
  - `core/llm/autodetect.ts`：`autodetectPromptTemplates`、`autodetectTemplateType`、`modelSupportsImages`。
  - `core/llm/countTokens.ts`：token 计数。
  - `core/llm/streamChat.ts`：流式聊天。
- **比 CodePilot 强**：81 个 provider 实现（CodePilot 约 5 个）、独立 openai-adapters 包、Vercel AI SDK 兼容、模型自动检测。
- **可借鉴**：独立 openai-adapters 包、Vercel AI SDK 兼容、模型自动检测、多 provider 模型列表拉取。

### A6. 会话持久化与 resume

- **有此能力**：是。JSON 文件存储 + UUID 会话 ID + resume。
- **实现细节**：
  - `extensions/cli/src/session.ts:35-59`：`getSessionDir`——`~/.continue/sessions/` 目录。
  - `extensions/cli/src/session.ts:71-205`：`SessionManager` 单例——`currentSession`、`sessionUsage`（totalCost + promptTokens + completionTokens + cachedTokens + cacheWriteTokens）。
  - `extensions/cli/src/session.ts:279-296`：`saveSession`——过滤 system 消息后保存。
  - `extensions/cli/src/session.ts:301-332`：`loadSession`——按 mtime 排序加载最新会话。
  - `extensions/cli/src/session.ts:451-500`：`listSessions`——列出所有会话 + 首条用户消息预览。
  - `extensions/cli/src/session.ts:505-531`：`loadOrCreateSessionById`——按 ID 加载或创建（用于 `cn serve` 长驻进程）。
  - `extensions/cli/src/services/ChatHistoryService.ts:23-71`：`ChatHistoryService`——不可变更新 + undo/redo 栈 + React 集成。
- **比 CodePilot 强**：ChatHistoryService 有 undo/redo 栈，CodePilot 无。
- **比 CodePilot 弱**：无事件溯源（opencode/kilocode 有 durable aggregate + seq），只有 JSON 快照。
- **可借鉴**：ChatHistoryService undo/redo 栈、首条用户消息预览、`loadOrCreateSessionById` 用于长驻进程。

### A7. Hooks 系统

- **有此能力**：是。Claude Code 兼容 Hooks 系统（17 个事件 + 4 种处理器）。
- **实现细节**：
  - `extensions/cli/src/hooks/types.ts:12-30`：`HOOK_EVENT_NAMES`——17 个事件：`PreToolUse`、`PostToolUse`、`PostToolUseFailure`、`PermissionRequest`、`UserPromptSubmit`、`SessionStart`、`SessionEnd`、`Stop`、`Notification`、`SubagentStart`、`SubagentStop`、`PreCompact`、`ConfigChange`、`TeammateIdle`、`TaskCompleted`、`WorktreeCreate`、`WorktreeRemove`。
  - `extensions/cli/src/hooks/types.ts:39-90`：4 种 Hook 处理器——`CommandHookHandler`（shell 命令）、`HttpHookHandler`（HTTP POST）、`PromptHookHandler`（单轮 LLM）、`AgentHookHandler`（多轮 subagent）。
  - `extensions/cli/src/hooks/types.ts:93-110`：`HookMatcherGroup`——正则匹配器 + 处理器组。`HooksConfig` = `Partial<Record<HookEventName, HookMatcherGroup[]>>`。
  - `extensions/cli/src/hooks/types.ts:116-262`：17 种 `HookInput` 类型——每个事件有专属输入字段（如 `PreToolUseInput` 含 `tool_name`/`tool_input`/`tool_use_id`）。
  - `extensions/cli/src/hooks/types.ts:269-348`：`HookOutput`——`continue?`、`suppressOutput?`、`decision?`（approve/block）、`hookSpecificOutput`（按事件类型有专属输出，如 `PreToolUseHookOutput.permissionDecision`）。
  - `extensions/cli/src/hooks/types.ts:400-424`：`MATCHER_FIELD_MAP`——每个事件的匹配器字段映射（如 `PreToolUse` 匹配 `tool_name`）。
  - `extensions/cli/src/hooks/hookRunner.ts`：Hook 执行器。
  - `extensions/cli/src/hooks/HookService.ts`：Hook 服务。
  - `extensions/cli/src/hooks/fireHook.ts`：Hook 触发。
  - `extensions/cli/src/hooks/hookConfig.ts`：Hook 配置。
- **比 CodePilot 强**：Claude Code 兼容（任何 Claude Code hook 直接可用），17 个事件 vs CodePilot 的 ~8 个，4 种处理器类型（command/http/prompt/agent）vs CodePilot 的纯 Python 回调，正则匹配器 + 事件专属输入/输出。
- **可借鉴**：Claude Code 兼容设计、4 种处理器类型、正则匹配器、事件专属输入/输出 schema、`PreToolUse.permissionDecision`（allow/deny/ask）。

### A8. MCP 集成

- **有此能力**：是。4 种传输 + OAuth + 状态管理。
- **实现细节**：
  - `core/context/mcp/MCPConnection.ts:1-80`：`MCPConnection` 类——`@modelcontextprotocol/sdk` 集成，支持 `StdioClientTransport`、`SSEClientTransport`、`StreamableHTTPClientTransport`、`WebSocketClientTransport` 四种传输。
  - `core/context/mcp/MCPConnection.ts:36`：`DEFAULT_MCP_TIMEOUT = 20_000`（20 秒超时）。
  - `core/context/mcp/MCPConnection.ts:39-47`：`WINDOWS_BATCH_COMMANDS`——Windows 上需要 `cmd.exe` 执行的命令（`npx`/`uv`/`uvx`/`pnpx`/`dlx`/`nx`/`bunx`）。
  - `core/context/mcp/MCPOauth.ts`：MCP OAuth 认证。
  - `core/context/mcp/MCPManagerSingleton.ts`：MCP 管理器单例。
  - `core/context/mcp/json/loadJsonMcpConfigs.ts`：JSON MCP 配置加载。
  - `extensions/cli/src/services/MCPService.ts`：CLI MCP 服务。
  - `extensions/cli/src/services/mcpTransports.ts`：CLI MCP 传输。
- **比 CodePilot 强**：4 种传输（CodePilot 有 stdio + SSE），MCP OAuth 支持（CodePilot 无），Windows 批处理命令适配。
- **可借鉴**：WebSocket 传输、MCP OAuth、Windows 批处理命令适配。

### A9. Git 集成

- **有此能力**：部分。Git diff 缓存 + AI 集成服务，无自动提交/撤销。
- **实现细节**：
  - `core/autocomplete/snippets/gitDiffCache.ts`：`GitDiffCache` + `getDiffFn`——Git diff 缓存用于 autocomplete 上下文。
  - `extensions/cli/src/services/GitAiIntegrationService.ts`：Git AI 集成服务。
  - `extensions/cli/src/tools/gitAiIntegration.test.ts`：Git AI 集成测试。
  - `extensions/cli/src/tools/viewDiff.ts`：查看 diff 工具。
  - `extensions/cli/src/systemMessage.ts:58`：系统消息包含 `gitStatus` 快照。
- **比 CodePilot 弱**：无自动提交/撤销（CodePilot 有 TrackedToolWrapper + Git auto-commit + UndoTracker），只有 diff 缓存和 AI 集成。
- **可借鉴**：Git AI 集成服务概念。

### A10. 记忆系统

- **有此能力**：否。continue 没有独立记忆系统。
- **实现细节**：无 MemoryManager 等价物。有 `CodebaseRulesCache`（`core/config/markdown/loadCodebaseRules.ts`）加载项目规则，但不是记忆系统。
- **比 CodePilot 弱**：CodePilot 有 MemoryManager（项目级 + 用户级 + SQLite 存储），continue 完全没有。
- **可借鉴**：无。

### A11. RepoMap / 代码理解

- **有此能力**：是。LanceDB 向量索引 + FTS + 代码片段 + tree-sitter。
- **实现细节**：
  - `core/indexing/CodebaseIndexer.ts:48-80`：`CodebaseIndexer` 类——`filesPerBatch = 200`，4 种索引：`ChunkCodebaseIndex`（分块）、`CodeSnippetsCodebaseIndex`（代码片段）、`FullTextSearchCodebaseIndex`（全文搜索）、`LanceDbIndex`（向量搜索）。
  - `core/indexing/LanceDbIndex.ts`：LanceDB 向量索引。
  - `core/indexing/FullTextSearchCodebaseIndex.ts`：SQLite FTS5 全文搜索。
  - `core/indexing/CodeSnippetsIndex.ts`：代码片段索引（tree-sitter 提取函数/类签名）。
  - `core/indexing/walkDir.ts`：目录遍历。
  - `core/indexing/shouldIgnore.ts`：`.continueignore` + gitignore 集成。
  - `core/indexing/refreshIndex.ts`：索引刷新——`getComputeDeleteAddRemove` + `IndexLock`。
  - `core/util/treeSitter.ts`：`getSymbolsForManyFiles`——tree-sitter 符号提取。
  - `core/tools/implementations/viewRepoMap.ts`：RepoMap 工具。
  - `core/tools/implementations/codebaseTool.ts`：代码库语义搜索工具。
- **比 CodePilot 强**：LanceDB 向量索引 + FTS5 全文搜索 + 代码片段索引三路并进，CodePilot 只有 tree-sitter + PageRank + SQLite 缓存。有 `CodebaseTool` 语义搜索工具。
- **比 CodePilot 弱**：无 PageRank 算法（CodePilot 有）。
- **可借鉴**：LanceDB 向量索引、FTS5 全文搜索、`.continueignore` + gitignore 集成、`CodebaseTool` 语义搜索工具。

### A12. 费用/可观测/审计

- **有此能力**：部分。会话级费用追踪 + 遥测 + LLM 日志。
- **实现细节**：
  - `extensions/cli/src/session.ts:74-82`：`SessionUsage`——`totalCost`、`promptTokens`、`completionTokens`、`promptTokensDetails`（`cachedTokens` + `cacheWriteTokens`）。
  - `extensions/cli/src/session.ts:149-178`：`trackUsage`——累积费用和 token 计数。
  - `extensions/cli/src/telemetry/`：遥测服务。
  - `core/llm/logger.ts`：`LLMLogger`——LLM 交互日志。
  - `core/data/log.ts`：`DataLogger`——数据日志。
  - `core/data/devdataSqlite.ts`：`DevDataSqliteDb`——开发数据 SQLite 存储。
  - `extensions/cli/src/services/ResourceMonitoringService.ts`：资源监控服务。
  - `extensions/cli/src/stream/streamChatResponse.helpers.ts`：`recordStreamTelemetry`——流式遥测记录。
- **比 CodePilot 强**：缓存 token 追踪（`cachedTokens` + `cacheWriteTokens`），CodePilot 无。资源监控服务，CodePilot 无。
- **比 CodePilot 弱**：无独立审计日志（CodePilot 有 `AuditLogger` JSONL），无 PRICE_TABLE 硬编码价格表。
- **可借鉴**：缓存 token 追踪、资源监控服务、流式遥测。

### A13. 错误恢复与韧性

- **有此能力**：部分。指数退避 + AbortController + 上下文长度验证。
- **实现细节**：
  - `core/llm/index.ts:40`：`withExponentialBackoff`——指数退避重试。
  - `extensions/cli/src/stream/streamChatResponse.ts:17-19`：`chatCompletionStreamWithBackoff`、`isContextLengthError`、`withExponentialBackoff`。
  - `extensions/cli/src/util/tokenizer.ts`：`validateContextLength`——上下文长度验证。
  - `core/util/isAbortError.ts`：`isAbortError`——Abort 错误检测。
  - `core/core.ts:98-100`：`messageAbortControllers` Map——按消息 ID 管理 AbortController。
  - `extensions/cli/src/util/processTerminalStates.ts`：`isProcessBackgrounded`、`killTerminalProcess`、`markProcessAsBackgrounded`——后台进程管理。
  - `extensions/cli/src/services/BackgroundJobService.ts`：后台任务服务。
- **比 CodePilot 弱**：无断路器（CodePilot 有 aiobreaker），无结构化失败传播。
- **可借鉴**：后台进程管理（`markProcessAsBackgrounded` + `killTerminalProcess`）、上下文长度预验证。

---

## B 组：缺失/薄弱能力（17 维）

### B1. Sub-agent / Multi-Agent 编排【主】

- **有此能力**：是。Subagent 工具 + 子会话执行 + 临时全权限。
- **实现细节**：
  - `extensions/cli/src/subagent/index.ts:3-28`：`SUBAGENT_TOOL_META`——工具定义（`description` + `prompt` + `subagent_name` 参数）。
  - `extensions/cli/src/subagent/executor.ts:14-213`：`executeSubAgent`——在子会话中执行 subagent：
    - line 63-89：临时设置全权限 `policies: [{ tool: "*", permission: "allow" }]`。
    - line 92-112：构建 agent 系统消息 + 临时覆盖 `getSystemMessage` + 禁用 ChatHistoryService 防止干扰。
    - line 114-162：构建子会话 chatHistory + 流式执行 + 输出累积。
    - line 180-199：恢复原始系统消息、ChatHistoryService、权限状态。
  - `extensions/cli/src/subagent/get-agents.ts`：`getSubagent`、`getSubagentNames`、`generateSubagentToolDescription`——从 `ModelServiceState` 获取可用 subagent 列表。
  - `extensions/cli/src/tools/subagent.ts:15-115`：`subagentTool`——完整工具实现（preprocess 预览 + run 执行 + 输出流式更新）。
  - `extensions/cli/src/hooks/types.ts:193-206`：`SubagentStartInput` + `SubagentStopInput`——Hook 事件支持 subagent 生命周期。
- **比 CodePilot 强**：有完整 subagent 系统（工具 + 执行器 + agent 配置 + Hook 生命周期），CodePilot 完全没有。
- **可借鉴**：subagent 子会话执行模式、临时全权限 + 恢复机制、agent 配置从 ModelServiceState 获取、subagent Hook 生命周期。

### B2. Skills 系统【主】

- **有此能力**：是。Markdown Skills + SKILL.md frontmatter + 加载器 + 工具。
- **实现细节**：
  - `extensions/cli/src/tools/skills.ts:8-27`：`SKILLS_TOOL_META`——Skills 工具定义（`skill_name` 参数）。
  - `extensions/cli/src/tools/skills.ts:29-82`：`skillsTool`——从 `loadMarkdownSkills()` 加载 skills，工具描述动态包含可用 skill 列表。`run` 返回 `<skill_name>` + `<skill_description>` + `<skill_content>` + `<skill_files>` XML 标签。
  - `extensions/cli/src/tools/skills.ts:84-115`：`buildImportSkillPrompt`——导入 skill 的提示词（从 URL 或名称搜索 → 写入 `~/.continue/skills/<name>/`）。
  - `extensions/cli/src/util/loadMarkdownSkills.ts`：`loadMarkdownSkills`——加载 markdown skills。
  - `skills/cn-check/SKILL.md`：示例 skill——YAML frontmatter（`name`、`description`、`license`、`metadata`）+ markdown 内容。
  - `core/tools/definitions/readSkill.ts`：`ReadSkill` 工具定义。
  - `core/tools/implementations/readSkill.ts`：`ReadSkill` 工具实现。
- **比 CodePilot 强**：完整 Skills 系统（frontmatter + 加载器 + 工具 + 导入提示词），CodePilot 完全没有。
- **可借鉴**：SKILL.md frontmatter 格式、`loadMarkdownSkills` 加载器、skill 导入提示词、skill 工具动态描述。

### B3. Plugin / SDK 扩展【主】

- **有此能力**：部分。continue-sdk 包（OpenAPI 生成）+ 配置 YAML 包，但无插件 Host。
- **实现细节**：
  - `packages/continue-sdk/`：SDK 包——`openapi.yaml`（OpenAPI 规范）、`typescript/`（TypeScript 客户端）、`python/`（Python 客户端）。
  - `packages/config-yaml/`：配置 YAML 包——`converter.ts`、`load/`（加载器）、`markdown/`（markdown 配置）、`schemas/`（JSON Schema）。
  - `packages/config-types/`：配置类型包。
  - `packages/fetch/`：独立 fetch 包——`certs.ts`（证书）、`stream.ts`（流式）、`getAgentOptions.ts`（代理选项）。
  - `packages/llm-info/`：LLM 信息包——17 个 provider 信息文件。
  - `packages/openai-adapters/`：OpenAI 适配器包。
  - `extensions/`：vscode/intellij/cli 三平台扩展。
- **比 CodePilot 强**：有独立 SDK 包（OpenAPI 生成 TypeScript + Python 客户端），CodePilot 无。
- **比 CodePilot 弱**：无 Plugin Host（opencode 有 PluginHost.make + transform API），无插件级 Hook 注册。
- **可借鉴**：OpenAPI 规范生成 SDK、独立配置 YAML 包、独立 fetch 包（证书 + 代理）。

### B4. LSP 集成【主】

- **有此能力**：部分。LSP 类型定义 + autocomplete 使用 LSP 定义，但无完整 LSP server 集成。
- **实现细节**：
  - `core/index.d.ts:927-2012`：LSP 类型定义——`SymbolKind`、`SymbolTag`、`DocumentSymbol` 等，引用 LSP 3.17 规范。
  - `core/config/types.ts:752`：LSP 配置类型。
  - `core/autocomplete/CompletionProvider.ts:47`：`getDefinitionsFromLsp: GetLspDefinitionsFunction`——构造函数注入 LSP 定义获取函数。
  - `core/autocomplete/types.ts`：`GetLspDefinitionsFunction` 类型。
  - `core/nextEdit/context/autocompleteContextFetching.ts:26`：`getDefinitionsFromLsp`——LSP 定义用于 autocomplete 上下文。
  - `core/autocomplete/snippets/getAllSnippets.ts:39`：注释说明 JetBrains 和 VS Code 有不同的"LSP-equivalent"系统。
- **比 CodePilot 强**：有 LSP 类型定义和 autocomplete 集成，CodePilot 完全没有。
- **比 CodePilot 弱**：无 opencode 那样的完整 LSP server 配置（command + extensions + initialization + 按扩展名 spawn），只用于 autocomplete 定义获取。
- **可借鉴**：LSP 类型定义引用 3.17 规范、`GetLspDefinitionsFunction` 注入模式。

### B5. Snapshot / Checkpoint / Undo【主】

- **有此能力**：部分。ChatHistoryService undo/redo 栈，无文件系统快照。
- **实现细节**：
  - `extensions/cli/src/services/ChatHistoryService.ts:24-26`：`private past: ChatHistoryItem[][] = []`、`private future: ChatHistoryItem[][] = []`——undo/redo 栈。
  - `extensions/cli/src/services/ChatHistoryService.ts:44-71`：`setHistoryInternal`——`recordUndo: true` 时将当前历史推入 `past` 栈并清空 `future`。
  - `extensions/cli/src/services/ChatHistoryService.test.ts:427-466`：undo/redo 测试——`service.undo()` 撤销最后一次更改，支持工具状态更新的撤销。
  - `extensions/cli/src/session.ts:233-259`：`getSessionPersistenceSnapshot` + `getCompleteStateSnapshot`——会话状态快照（含 `isProcessing` + `messageQueueLength` + `pendingPermission`）。
  - `extensions/cli/src/index.ts:322`：上传会话快照到 Continue-managed 存储。
- **比 CodePilot 强**：ChatHistoryService 有 undo/redo 栈，CodePilot 的 UndoTracker 只跟踪文件操作。
- **比 CodePilot 弱**：无内容寻址快照（opencode 有 Git tree 内容寻址 + 选择性恢复），无文件系统快照。
- **可借鉴**：ChatHistoryService undo/redo 栈模式、会话状态快照（含处理状态 + 队列长度 + 待处理权限）。

### B6. 权限策略引擎【主】

- **有此能力**：是。allow/ask/exclude 三态 + 通配符 + Bash(command) 参数模式 + YAML 配置 + 优先级解析。
- **实现细节**：
  - `extensions/cli/src/permissions/types.ts:3`：`PermissionPolicy = "allow" | "ask" | "exclude"`。
  - `extensions/cli/src/permissions/types.ts:5`：`PermissionMode = "normal" | "plan" | "auto"`——三种模式（plan 模式只读，auto 模式自动放行）。
  - `extensions/cli/src/permissions/permissionChecker.ts:17-61`：`matchesToolPattern`——支持 `*`/`?` 通配符 + `Bash(ls*)` 命令模式匹配。
  - `extensions/cli/src/permissions/permissionChecker.ts:67-104`：`matchesArguments`——参数级别 glob 匹配。
  - `extensions/cli/src/permissions/permissionChecker.ts:128-181`：`checkToolPermission`——按顺序匹配策略 + 动态策略评估。
  - `extensions/cli/src/permissions/permissionsYamlLoader.ts:11-179`：YAML 配置加载——`allow`/`ask`/`exclude` 三列表 + `parseToolPattern` 解析 `Write(pattern)` / `Bash(npm install)` 格式。
  - `extensions/cli/src/permissions/precedenceResolver.ts`：优先级解析器。
  - `extensions/cli/src/permissions/policyWriter.ts`：策略写入器。
  - `extensions/cli/src/permissions/runtimeOverrides.ts`：运行时覆盖。
  - `extensions/cli/src/permissions/defaultPolicies.ts`：默认策略。
- **比 CodePilot 强**：完整的权限策略引擎（三态 + 通配符 + 参数匹配 + YAML 配置 + 优先级解析 + 策略写入 + 运行时覆盖 + 动态评估），CodePilot 只有黑/白名单 + Y/N/A/YOLO。
- **可借鉴**：`allow/ask/exclude` 三态 + `Bash(command)` 参数模式 + YAML 配置 + 优先级解析 + 策略写入器 + `PermissionMode`（normal/plan/auto）。

### B7. Question / Clarification 工具【主】

- **有此能力**：是。AskQuestion 工具 + QuizService + 多选项 + 默认答案。
- **实现细节**：
  - `extensions/cli/src/tools/askQuestion.ts:5-61`：`askQuestionTool`——`question` + `options` + `defaultAnswer` 参数。`run` 调用 `quizService.askQuestion`，返回 `User selected option X: "answer"` 或 `User provided custom answer: "answer"`。
  - `extensions/cli/src/services/QuizService.ts`：`QuizService`——问题服务。
  - 提示词指导：`DO NOT supply "other" or "none of the above"`——用户始终可以提供自由格式答案。
- **比 CodePilot 强**：有 Question 工具 + 多选项 + 默认答案，CodePilot 完全没有。
- **比 CodePilot 弱**：无 opencode 的 Deferred 异步阻塞机制（Effect-TS Deferred），只有同步 Promise。
- **可借鉴**：AskQuestion 工具设计、多选项 + 默认答案、`QuizService` 模式。

### B8. 模型目录 + 会话内切换【主】

- **有此能力**：是。fetchModels 从多 provider 拉取 + ModelService 管理模型状态。
- **实现细节**：
  - `core/llm/fetchModels.ts:241-258`：`fetchModels`——从 Ollama（`fetchOllamaModels` 爬取 ollama.com/library）、OpenRouter（`fetchOpenRouterModels` 调用 API）、Anthropic（`fetchAnthropicModels` 调用 API）、Gemini（`fetchGeminiModels` 调用 API）拉取模型列表。
  - `core/llm/fetchModels.ts:3-11`：`FetchedModel`——`name`、`modelId`、`description`、`icon`、`contextLength`、`maxTokens`、`supportsTools`。
  - `extensions/cli/src/services/ModelService.ts`：`ModelService`——模型状态管理。
  - `extensions/cli/src/services/types.ts`：`ModelServiceState`——模型服务状态。
  - `extensions/cli/src/config/selectedModels.ts`：已选模型管理。
  - `extensions/cli/src/services/ModelService.workflow-priority.test.ts`：工作流优先级测试。
- **比 CodePilot 强**：从 4 个 provider API 动态拉取模型列表（CodePilot 只有硬编码 PRICE_TABLE），有 ModelService 状态管理。
- **可借鉴**：多 provider 模型列表拉取、`FetchedModel` 类型（含 `supportsTools`）、ModelService 状态管理。

### B9. PTY 持久终端【次】

- **有此能力**：否。continue 使用 subprocess 执行终端命令，无 PTY。
- **不适用**。

### B10. 多模态 / 图像【次】

- **有此能力**：部分。模型图像支持检测，无图像处理。
- **实现细节**：
  - `core/llm/autodetect.ts`：`modelSupportsImages`——检测模型是否支持图像。
  - `core/llm/index.ts:26`：`ModelCapability` 类型。
  - `extensions/cli/src/session.ts:416-418`：处理多模态消息内容（数组类型时查找 `text` part）。
- **比 CodePilot 弱**：无图像处理（opencode 有 photon WASM resizer + 尺寸/字节限制），只有模型能力检测。
- **可借鉴**：`modelSupportsImages` 检测。

### B11. Codemode / 代码执行沙箱【次】

- **有此能力**：否。continue 无 AST 解释器或代码执行沙箱。
- **不适用**。

### B12. 持久化事件总线 / 事件溯源【次】

- **有此能力**：否。continue 使用 JSON 快照存储，无事件溯源。
- **不适用**。

### B13. 内联补全【次】

- **有此能力**：是。这是 continue 的核心功能——`CompletionProvider` + 多层过滤 + 上下文检索 + LRU 缓存。
- **实现细节**：
  - `core/autocomplete/CompletionProvider.ts:33-60`：`CompletionProvider` 类——`autocompleteCache`（LRU 缓存）、`bracketMatchingService`（括号匹配）、`debouncer`（防抖）、`completionStreamer`（流式补全）、`contextRetrievalService`（上下文检索）、`getDefinitionsFromLsp`（LSP 定义）。
  - `core/autocomplete/classification/`：`shouldCompleteMultiline`——多行补全分类。
  - `core/autocomplete/context/`：5 个上下文检索文件——`ContextRetrievalService`。
  - `core/autocomplete/filtering/`：`BracketMatchingService`——括号匹配过滤。
  - `core/autocomplete/generation/`：7 个生成文件——`CompletionStreamer`。
  - `core/autocomplete/postprocessing/`：2 个后处理文件。
  - `core/autocomplete/prefiltering/`：1 个预过滤文件。
  - `core/autocomplete/snippets/`：5 个代码片段文件——`getAllSnippets`。
  - `core/autocomplete/templating/`：9 个模板文件——`renderPromptWithTokenLimit`。
  - `core/autocomplete/util/`：12 个工具文件——`AutocompleteDebouncer`、`AutocompleteLruCache`、`HelperVars`。
  - `core/nextEdit/`：`NextEditProvider` + `NextEditPrefetchQueue`——下一步编辑预测 + 预取队列。
  - `core/nextEdit/context/`：`aggregateEdits`、`diffFormatting`、`processSmallEdit`——编辑上下文。
- **比 CodePilot 强**：continue 是 5 个项目中唯一有完整内联补全系统的，CodePilot 完全没有。
- **可借鉴**：`CompletionProvider` 架构（多层过滤 + 上下文检索 + LRU 缓存 + 防抖）、`NextEditProvider` 下一步编辑预测、`AutocompleteLruCache`。

### B14. 运行模式与外部触发【主】

- **有此能力**：是。Plan/Act 模式 + Headless 模式 + `cn check` + `cn serve` + Worktree。
- **实现细节**：
  - `extensions/cli/src/permissions/types.ts:5`：`PermissionMode = "normal" | "plan" | "auto"`——plan 模式只读，auto 模式自动放行。
  - `extensions/cli/src/stream/streamChatResponse.ts:46-55`：`isHeadless` 参数——headless 模式不显示内容。
  - `skills/cn-check/SKILL.md`：`cn check`——AI 代码检查（diff + worktree + 并行检查 + patch 输出）。
  - `extensions/cli/src/index.ts`：CLI 入口——支持 `cn serve`（HTTP 服务器模式）。
  - `extensions/cli/src/hooks/types.ts:235-243`：`WorktreeCreateInput` + `WorktreeRemoveInput`——Worktree 生命周期 Hook。
  - `extensions/cli/src/hooks/types.ts:220-233`：`TeammateIdleInput` + `TaskCompletedInput`——团队协作 Hook（多 Agent 协作）。
  - `extensions/cli/src/services/BackgroundJobService.ts`：后台任务服务。
  - `extensions/cli/src/tools/checkBackgroundJob.ts`：检查后台任务工具。
- **比 CodePilot 强**：Plan/Act 模式 + Headless 模式 + `cn check` AI 代码检查 + `cn serve` HTTP 服务器 + Worktree + 团队协作 Hook，CodePilot 只有 code/ask/plan 三角色。
- **可借鉴**：`cn check` AI 代码检查（diff + worktree + 并行 + patch）、`cn serve` HTTP 服务器模式、Worktree 生命周期 Hook、团队协作 Hook（`TeammateIdle` + `TaskCompleted`）。

### B15. Apply-patch / References【次】

- **有此能力**：部分。流式 diff 编辑 + Myers diff，无 apply-patch 格式。
- **实现细节**：
  - `core/edit/streamDiffLines.ts:1-45`：`streamDiffLines`——流式 diff 编辑，使用 `streamDiff` + `streamLines` + `recursiveStream`。`constructEditPrompt` + `constructApplyPrompt`。
  - `core/diff/myers.ts`：`myersDiff`——Myers diff 算法。
  - `core/diff/streamDiff.ts`：`streamDiff`——流式 diff。
  - `core/edit/searchAndReplace/`：10 个搜索替换文件。
  - `core/edit/lazy/`：12 个懒加载编辑文件。
  - `core/edit/recursiveStream.ts`：递归流。
  - `core/edit/applyAbortManager.ts`：`ApplyAbortManager`——编辑中止管理。
  - `core/edit/streamDiffLines.ts`：流式 diff 行编辑。
  - `core/tools/implementations/viewDiff.ts`：查看 diff 工具。
- **比 CodePilot 强**：流式 diff 编辑 + Myers diff 算法 + 搜索替换，CodePilot 只有简单的字符串替换编辑。
- **可借鉴**：流式 diff 编辑、Myers diff 算法、`ApplyAbortManager` 编辑中止管理。

### B16. Credential / OAuth / ACP【次】

- **有此能力**：部分。MCP OAuth + AuthService，无完整凭据管理。
- **实现细节**：
  - `core/context/mcp/MCPOauth.ts`：`getOauthToken` + `performAuth` + `removeMCPAuth`——MCP OAuth 认证。
  - `extensions/cli/src/services/AuthService.ts`：`AuthService`——认证服务。
  - `extensions/cli/src/auth/`：4 个认证文件。
  - `extensions/cli/src/services/StorageSyncService.ts`：存储同步服务。
  - `extensions/cli/src/services/ApiClientService.ts`：API 客户端服务。
- **比 CodePilot 强**：有 MCP OAuth 认证，CodePilot 无。
- **可借鉴**：MCP OAuth 认证流程。

### B17. Evals / HTTP 录制 / 浏览器自动化【次】

- **有此能力**：部分。eval 目录 + E2E 测试，无 HTTP 录制或浏览器自动化。
- **实现细节**：
  - `eval/`：评估目录。
  - `extensions/cli/src/e2e/`：18 个 E2E 测试文件。
  - `extensions/cli/src/__mocks__/`：10 个 mock 文件。
  - `extensions/cli/src/test-helpers/`：10 个测试辅助文件。
  - `extensions/cli/vitest.e2e.config.ts`：E2E vitest 配置。
  - `extensions/cli/vitest.smoke-api.config.ts`：smoke API vitest 配置。
  - `extensions/cli/smoke-test.mjs`：smoke 测试。
  - `extensions/cli/src/smoke-api/`：smoke API 测试。
  - `core/test/`：7 个核心测试文件。
- **比 CodePilot 强**：有完整 E2E 测试 + smoke 测试 + mock 系统，CodePilot 无。
- **可借鉴**：E2E 测试框架、smoke 测试、mock 系统。

---

## 5 条差异化亮点

1. **终端命令安全评估引擎**：`shell-quote` 解析 + 20+ 类风险检测（critical/high-risk/safe 三档）+ 命令替换检测 + 混淆检测（base64/hex/unicode）+ Windows/macOS 特定命令 + 多行命令逐行评估 + 管道链分析 + 变量展开双评估。是 5 个项目中最详细的终端安全引擎。(`packages/terminal-security/src/evaluateTerminalCommandSecurity.ts`)

2. **Claude Code 兼容 Hooks 系统**：17 个事件 × 4 种处理器（command/http/prompt/agent）× 正则匹配器 × 事件专属输入/输出 schema。任何 Claude Code hook 直接可用。`PreToolUse.permissionDecision`（allow/deny/ask）+ `PermissionRequest.decision`（allow/deny + updatedInput）实现 Hook 驱动的权限控制。(`extensions/cli/src/hooks/types.ts`)

3. **内联补全系统**：5 个项目中唯一有完整内联补全的——`CompletionProvider`（多层过滤 + 上下文检索 + LRU 缓存 + 防抖 + 括号匹配）+ `NextEditProvider`（下一步编辑预测 + 预取队列）+ 81 个 provider 实现 + LSP 定义集成。(`core/autocomplete/`)

4. **权限策略引擎**：`allow/ask/exclude` 三态 + `Bash(command)` 参数模式 + 通配符匹配 + YAML 配置（`~/.continue/permissions.yaml`）+ 优先级解析 + 策略写入器 + 运行时覆盖 + 动态策略评估（`evaluateToolCallPolicy`）+ `PermissionMode`（normal/plan/auto）。(`extensions/cli/src/permissions/`)

5. **`cn check` AI 代码检查**：diff → worktree 隔离 → 并行检查 agent → patch 输出 → 自动修复（`--fix`）。每个 check agent 在独立 worktree 中运行，支持 Hub API + 本地 `.continue/agents/*.md` + `--agent` 标志三来源。(`skills/cn-check/SKILL.md`)

## 1 条反模式

- **Core 类巨型化**：`core/core.ts` 的 `Core` 类是一个巨型单例，持有 `configHandler`、`codeBaseIndexer`、`completionProvider`、`nextEditProvider`、`docsService`、`globalContext`、`llmLogger`、`messageAbortControllers` 等大量状态，并且包含 1000+ 行方法。这导致核心逻辑高度耦合，难以测试和扩展。CLI 扩展（`extensions/cli/src/`）通过 ServiceContainer 模式部分缓解了这个问题，但 Core 类本身仍然是技术债。Python 生态中应避免这种 God Object 模式，采用依赖注入 + Protocol 接口分离。
