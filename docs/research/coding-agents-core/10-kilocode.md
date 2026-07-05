# kilocode 调研笔记 — 非 TUI 核心模块

> **项目名**：kilocode
> **技术栈**：TypeScript 87.9% + Kotlin 8.4%（JetBrains）+ Bun + Turbo monorepo
> **本地路径**：`docs/research/coding-agents-core/_repos/kilocode/`
> **调研日期**：2026-07-05
> **调研范围**：非 TUI 核心模块（TUI 由 research-tui-clis 负责）
> **备注**：kilocode 是 opencode 的 fork，核心架构与 opencode 共享（Effect-TS + Drizzle SQLite）。本笔记重点标注 kilocode **相对 opencode 的差异和新增包**，与 opencode 共享部分标注"同 opencode"。

---

## A 组：已有模块对标（13 维【主】）

### A1. Agent Loop / Pipeline

- **有此能力**：是。kilocode 继承 opencode 的 Session Runner 架构。
- **实现细节**：
  - `packages/core/src/agent.ts:19-47`：`AgentV2.Info` 定义 Agent 配置，包含 `mode: "subagent" | "primary" | "all"`（line 25），支持子智能体模式。
  - `packages/core/src/agent.ts:67`：`Service` 通过 Effect Context 依赖注入，`Layer.effect` 创建服务层（line 71）。
  - `packages/core/src/session-message.ts`：定义丰富的会话消息类型——`AgentSwitched`（line 20）、`ModelSwitched`（line 26）、`User`（line 32）、`Synthetic`（line 44）、`Shell`（line 51）、`AssistantTool`（line 96）、`AssistantText`（line 113）、`AssistantReasoning`（line 118）、`Compaction`（line 157）。
  - `packages/core/src/session-event.ts:39-77`：事件类型包括 `AgentSwitched`、`ModelSwitched`、`Prompted`、`Synthetic`，使用 `EventV2.define` 定义强类型事件。
- **比 CodePilot 强**：会话内 Agent/Model 切换是事件驱动的（`AgentSwitched`/`ModelSwitched` 事件），CodePilot 仅通过 `AgentRole` 单选切换。
- **可借鉴**：Agent 模式 `"subagent" | "primary" | "all"` 三态设计，CodePilot 只有 code/ask/plan。

### A2. Provider 抽象与流式

- **有此能力**：是。继承 opencode 的 Provider 抽象。
- **实现细节**：
  - `packages/core/src/provider.ts`：Provider 抽象（同 opencode）。
  - `packages/kilo-gateway/src/index.ts:1-40`：**kilocode 独有** — Kilo.ai 网关，500+ 模型。导出 `createKilo`（line 9）、`authenticateWithDeviceAuth`（line 17）、`fetchKiloModels`（line 37）。
  - `packages/kilo-gateway/src/auth/`：设备认证流程（`device-auth.ts`、`device-auth-tui.ts`、`token.ts`、`polling.ts`、`legacy-migration.ts`）。
  - `packages/kilo-gateway/src/api/`：API 客户端（`profile.ts`、`kilo-pass.ts`、`models.ts`）。
- **比 CodePilot 强**：有独立的 LLM 网关包（500+ 模型），CodePilot 无模型目录。设备认证流程 CodePilot 完全没有。
- **可借鉴**：模型目录 + 设备认证流程。

### A3. 工具系统

- **有此能力**：是。继承 opencode 的工具系统。
- **实现细节**：
  - `packages/core/src/tool-output.ts:4-9`：`TextContent`、`FileContent` 工具输出类型。
  - `packages/core/src/config/tool-output.ts:6`：`ConfigV2.ToolOutput` 工具输出配置。
  - 工具定义通过 `Tool.make` + `withPermission` + `Location-scoped`（同 opencode）。
- **比 CodePilot 强**：工具输出有结构化类型（`TextContent`/`FileContent`），CodePilot 的 `ToolResult` 只有 `data: str`。
- **可借鉴**：结构化工具输出。

### A4. 安全层

- **有此能力**：是。继承 opencode 的权限系统 + kilocode 独有沙箱。
- **实现细节**：
  - `packages/core/src/permission.ts:6-45`：`PermissionV2` 权限引擎——`Action` 为 `"allow" | "deny" | "ask"`（line 6），`Rule` 由 `permission` + `pattern` + `action` 组成（line 9-13），`evaluate()` 使用通配符匹配 + `findLast` 优先取最后匹配规则（line 21-31）。
  - `packages/kilo-sandbox/src/index.ts:1-8`：**kilocode 独有** — 沙箱包，导出 `assertWrite`、`enabled`、`run`、`unrestricted`（line 2）、`decorateFileSystem`、`ensureDirectory`（line 3）、`assertNetwork`、`decorateHttpClient`、`httpLayer`（line 4）、`batchMutations`、`mutate`、`withRunner`（line 5）。
  - `packages/kilo-sandbox/src/`：`bubblewrap.ts`（Bubblewrap 沙箱）、`seatbelt.ts`（Seatbelt 沙箱）、`seatbelt-network.ts`（网络隔离）、`filesystem.ts`（文件系统隔离）、`network.ts`（网络隔离）、`profile.ts`（沙箱配置文件）、`mutation-protocol.ts`（变更协议）。
  - `packages/kilo-sandbox/src/backend.ts`：`backendSupport`、`prepareCommand` 后端支持。
- **比 CodePilot 强**：
  - 权限引擎更灵活——`allow/deny/ask` 三态 + 通配符匹配 + 规则优先级，CodePilot 只有黑/白名单 + Y/N/A/YOLO。
  - 有独立沙箱包（Bubblewrap/Seatbelt），CodePilot 的沙箱只是路径校验。
  - 网络隔离（`assertNetwork`、`decorateHttpClient`），CodePilot 只有 SSRF 检查。
- **可借鉴**：`allow/deny/ask` 三态权限引擎、通配符规则匹配、独立沙箱包（文件系统 + 网络隔离）。

### A5. 上下文管理与压缩

- **有此能力**：是。继承 opencode 的上下文压缩。
- **实现细节**：
  - `packages/core/src/session/compaction.ts`（同 opencode）：`DEFAULT_BUFFER = 20_000`、`DEFAULT_KEEP_TOKENS = 8_000`、`TOOL_OUTPUT_MAX_CHARS = 2_000`、`SUMMARY_OUTPUT_TOKENS = 4_096`。
  - `SUMMARY_TEMPLATE`（同 opencode）：结构化摘要模板（Objective / Important Details / Work State / Next Move）。
  - `packages/core/src/session/context-epoch.ts`（同 opencode）：Context Epoch 机制——`initialize()` 和 `prepare()` 函数管理上下文快照基线。
  - `packages/core/src/session-message.ts:157`：`Compaction` 消息类型记录压缩事件。
- **比 CodePilot 强**：Context Epoch 机制（上下文快照基线 + 恢复），CodePilot 只有压缩策略无快照恢复。结构化摘要模板比 CodePilot 的自由摘要更有约束力。
- **可借鉴**：Context Epoch 机制、结构化摘要模板。

### A6. 会话持久化与 resume

- **有此能力**：是。继承 opencode 的事件溯源 + durable aggregate。
- **实现细节**：
  - `packages/core/src/session-event.ts:27-29`：事件使用 `aggregate: "sessionID"` 聚合 + `version: 1` 版本控制。
  - `packages/core/src/session-message-updater.ts`：会话消息更新器，基于事件重建状态。
  - 事件存储在 SQLite 数据库中（同 opencode）。
- **比 CodePilot 强**：事件溯源（durable aggregate + seq + replay），CodePilot 只有 JSON 快照。
- **可借鉴**：事件溯源会话持久化。

### A7. 记忆

- **有此能力**：是。**kilocode 独有独立记忆包**（kilo-memory）。
- **实现细节**：
  - `packages/kilo-memory/src/memory.ts:13-60`：`Memory` 命名空间，`Block` 类型（scope/text/bytes/estimatedTokens/truncated），`Trigger` 类型（`"explicit" | "turn-close" | "rebuild"`）。
  - `packages/kilo-memory/src/capture/`：记忆捕获——`capture.ts`、`diff.ts`（差异捕获）、`digest.ts`（摘要）、`digest-text.ts`（文本摘要）、`ops.ts`（操作）、`outcome.ts`（结果）、`parse.ts`（解析）、`plan.ts`（计划）、`redact.ts`（脱敏）、`reject.ts`（拒绝）。
  - `packages/kilo-memory/src/recall/`：记忆召回——`recall.ts`、`indexer.ts`（索引器）、`budget.ts`（预算）、`token.ts`（token 计数）、`topics.ts`（主题）、`index-format.ts`（索引格式）。
  - `packages/kilo-memory/src/storage/`：存储——`store.ts`、`fs.ts`（文件系统）、`markdown.ts`（Markdown 格式）、`paths.ts`（路径）、`sessions.ts`（会话）、`sources.ts`（来源）、`state.ts`（状态）、`audit.ts`（审计）。
  - `packages/kilo-memory/src/effect/`：Effect-TS 集成——`service.ts`、`config.ts`、`events.ts`、`instance.ts`、`turn.ts`（轮次管理）、`timers.ts`（定时器）、`ports.ts`（端口）。
  - `packages/kilo-memory/src/prompts/`：提示模板——`session-digest.txt`、`typed-consolidation.txt`。
- **比 CodePilot 强**：独立记忆包，有捕获/召回/存储三层架构，支持 diff 捕获和摘要。CodePilot 只有简单的 JSON CRUD。
- **可借鉴**：记忆捕获/召回分离架构、diff 捕获、token 预算控制、主题索引。

### A8. Git 集成

- **有此能力**：是。继承 opencode 的 Git 集成 + snapshot。
- **实现细节**：
  - `packages/core/src/snapshot.ts:44-60`（同 opencode）：`Interface` 定义 `capture`（内容寻址快照）、`files`（列出变更文件）、`diff`（生成 diff）、`preview`（预览恢复）、`restore`（选择性恢复）。
  - 快照基于 Git tree 内容寻址，`RestoreInput.files` 为 `ReadonlyMap<RelativePath, ID>` 支持选择性恢复。
- **比 CodePilot 强**：内容寻址快照 + 选择性恢复，CodePilot 只有自动提交/撤销。
- **可借鉴**：内容寻址快照、选择性恢复。

### A9. RepoMap / 代码理解

- **有此能力**：是。**kilocode 独有独立索引包**（kilo-indexing）。
- **实现细节**：
  - `packages/kilo-indexing/src/index.ts`：主入口。
  - `packages/kilo-indexing/src/indexing/`：索引核心——`manager.ts`（管理器）、`orchestrator.ts`（编排器）、`search-service.ts`（搜索服务）、`state-manager.ts`（状态管理）、`runtime.ts`（运行时）、`config-manager.ts`（配置管理）、`cache-manager.ts`（缓存管理）。
  - `packages/kilo-indexing/src/indexing/embedders/`：**10 个嵌入器**——`openai.ts`、`openai-compatible.ts`、`openrouter.ts`、`ollama.ts`、`bedrock.ts`、`gemini.ts`、`mistral.ts`、`voyage.ts`、`vercel-ai-gateway.ts`、`kilo.ts`。
  - `packages/kilo-indexing/src/indexing/vector-store/`：向量存储——`lancedb-vector-store.ts`（LanceDB）、`lancedb-loader.ts`（加载器）、`qdrant-client.ts`（Qdrant）。
  - `packages/kilo-indexing/src/tree-sitter/`：tree-sitter 解析，**29 种语言**查询文件（python/typescript/go/rust/java/...）。
  - `packages/kilo-indexing/src/indexing/processors/`：处理器——`file-watcher.ts`（文件监视）、`parser.ts`（解析器）、`scanner.ts`（扫描器）。
  - `packages/kilo-indexing/src/indexing/worktree-overlay.ts`：worktree 覆盖层。
- **比 CodePilot 强**：向量化检索（LanceDB/Qdrant）+ 10 种嵌入器 + 29 种语言 tree-sitter，CodePilot 只有 PageRank 排序。
- **可借鉴**：向量化检索、多嵌入器支持、文件监视 + 增量索引。

### A10. 费用追踪

- **有此能力**：是。继承 opencode 的模型目录。
- **实现细节**：
  - `packages/core/src/catalog.ts:1-60`：`Catalog` 模型目录——`ProviderRecord`（provider + models Map）、`DefaultModel`、`ProviderNotFoundError`、`ModelNotFoundError`、`PolicyActions`。
  - `packages/core/src/catalog.ts:34-41`：`Event.ModelUpdated` 事件——模型更新事件。
  - `packages/core/src/models-dev.ts`：models.dev API 集成（同 opencode）。
  - `packages/core/src/kilocode/cost/max-cost-nudge.ts`：**kilocode 独有** — 费用上限提醒。
- **比 CodePilot 强**：模型目录（provider × model 矩阵）+ models.dev API + 事件驱动更新，CodePilot 只有硬编码 PRICE_TABLE。
- **可借鉴**：模型目录注册表、models.dev API 集成、费用上限提醒。

### A11. MCP 集成

- **有此能力**：是。继承 opencode 的 MCP 集成。
- **实现细节**：同 opencode（MCP client + server + sandbox proxy）。
- **比 CodePilot 强**：同 opencode，MCP OAuth 支持。
- **可借鉴**：MCP OAuth。

### A12. 韧性

- **有此能力**：是。继承 opencode 的 Effect-TS Layer 失败传播。
- **实现细节**：
  - `packages/core/src/effect/keyed-mutex.ts`（同 opencode）：`KeyedMutex` 防插件循环加载。
  - Effect-TS 的 `Layer` / `Effect` / `Exit` 提供结构化失败传播。
- **比 CodePilot 强**：Effect-TS 的结构化失败传播比 aiobreaker + tenacity 更类型安全。
- **可借鉴**：KeyedMutex 模式。

### A13. 审计/日志

- **有此能力**：是。继承 opencode 的事件溯源 + owner claim。
- **实现细节**：
  - `packages/core/src/event.ts:21-32`：`latestSequence` 函数——查询聚合的最新序列号，`row?.seq ?? -1`。
  - `packages/core/src/event.ts:63-80`：`readAggregate` 函数——从数据库读取聚合事件流，支持 `after`（从某序列号后）和 `limit`（限制数量）。
  - `packages/core/src/event.ts:42-61`：`InvalidDurableEventError` + `decodeSerializedEvent`——事件反序列化 + 校验。
  - `packages/kilo-memory/src/storage/audit.ts`：记忆操作审计。
- **比 CodePilot 强**：事件溯源 + seq + owner claim，CodePilot 只有 JSONL append。
- **可借鉴**：事件序列号管理、owner claim。

---

## B 组：缺失/薄弱能力（17 维）

### B1. 子智能体编排 / Multi-Agent Teams【主】

- **有此能力**：部分。kilocode 支持 `"subagent" | "primary" | "all"` 三态 Agent 模式（`agent.ts:25`），`plugin/agent.ts` 支持插件级 Agent 注册。
- **实现细节**：
  - `packages/core/src/agent.ts:25`：`mode: Schema.Literals(["subagent", "primary", "all"])` — subagent 模式允许 Agent 作为子智能体运行。
  - `packages/core/src/plugin/agent.ts`：插件可以注册自定义 Agent。
  - `packages/core/src/config/agent.ts:13`：`ConfigV2.Agent` 配置。
- **比 CodePilot 强**：有 subagent 模式概念，CodePilot 完全没有。
- **可借鉴**：subagent/primary/all 三态模式。但 kilocode 没有像 cline 那样的 Multi-Agent Teams（coordinator + specialist + 团队状态持久），只是单层 subagent。

### B2. Skills 系统【主】

- **有此能力**：是。继承 opencode 的 Skills 系统。
- **实现细节**：
  - `packages/core/src/skill.ts:15-31`（同 opencode）：`DirectorySource`、`UrlSource`、`EmbeddedSource` 三种 Skill 来源。`available()` 函数检查权限（line 30-31）。
  - `packages/core/src/skill.ts:33-38`：`Frontmatter` 解析——`name`、`description`、`slash` 字段。
  - `packages/core/src/plugin/skill/`：插件级 Skill 支持。
- **比 CodePilot 强**：完整的 Skills 系统（三种来源 + frontmatter + 权限控制），CodePilot 完全没有。
- **可借鉴**：三来源 Skill（目录/URL/嵌入）、frontmatter 解析、权限控制。

### B3. Plugin / SDK 扩展【主】

- **有此能力**：是。继承 opencode 的 Plugin 系统 + SDK。
- **实现细节**：
  - `packages/core/src/plugin.ts:10-55`：`PluginV2` — `ID` 品牌类型、`Event.Added` 事件、`HookSpec` 定义 4 种 Hook（`catalog.transform`、`account.switched`、`aisdk.language`、`aisdk.sdk`）。
  - `packages/core/src/plugin.ts:57-60`：`Hooks` 类型——Hook 输入输出类型映射。
  - `packages/sdk/src/`：独立 SDK 包。
  - `packages/plugin/src/`：Plugin 包。
- **比 CodePilot 强**：完整的 Plugin 系统（Hook 规范 + SDK 包 + 事件驱动），CodePilot 只有 entry_points 占位。
- **可借鉴**：类型化 Hook 规范、独立 SDK 包、Plugin Added 事件。

### B4. LSP 集成【主】

- **有此能力**：是。继承 opencode 的 LSP 集成。
- **实现细节**：
  - `packages/core/src/config/lsp.ts:9-15`（同 opencode）：`ConfigV2.LSP.Server` — `command`（命令数组）、`extensions`（文件扩展名）、`disabled`、`env`、`initialization`（初始化参数）。
  - 多语言 server 按扩展名 spawn（同 opencode）。
- **比 CodePilot 强**：完整 LSP 集成，CodePilot 完全没有。
- **可借鉴**：LSP server 配置格式、按扩展名 spawn。

### B5. Snapshot / Checkpoint / Undo【主】

- **有此能力**：是。继承 opencode 的 Snapshot 系统。
- **实现细节**：
  - `packages/core/src/snapshot.ts:44-60`（同 opencode）：`Interface` — `capture`（内容寻址快照）、`files`（变更文件列表）、`diff`（结构化 diff）、`preview`（恢复预览）、`restore`（选择性恢复）。
  - `RestoreInput.files: ReadonlyMap<RelativePath, ID>`（line 36）：按文件粒度选择性恢复。
- **比 CodePilot 强**：内容寻址快照 + 选择性恢复，CodePilot 只有 UndoTracker（文件操作撤销）。
- **可借鉴**：内容寻址快照、选择性恢复。

### B6. Question / Clarification 工具【主】

- **有此能力**：是。继承 opencode 的 Question 系统。
- **实现细节**：
  - `packages/core/src/question.ts:1-60`（同 opencode）：`QuestionV2` — `Deferred` 阻塞机制、`AskInput`（sessionID + questions + tool）、`ReplyInput`（requestID + answers）。
  - `RejectedError`（line 35-39）：用户拒绝时抛出。
  - `NotFoundError`（line 41-43）：问题未找到。
- **比 CodePilot 强**：完整的 Question 系统（Deferred 阻塞 + 多选项 + 拒绝处理），CodePilot 完全没有。
- **可借鉴**：Deferred 阻塞机制、多选项问题、拒绝处理。

### B7. 模型目录 / Marketplace【次】

- **有此能力**：是。继承 opencode 的 Catalog + kilocode 独有 Kilo.ai 网关。
- **实现细节**：
  - `packages/core/src/catalog.ts:43-60`（同 opencode）：模型目录——provider × model 矩阵。
  - `packages/kilo-gateway/src/api/models.ts`：Kilo.ai 500+ 模型 API。
  - `packages/kilo-gateway/src/api/embedding-models.ts`：嵌入模型目录。
- **可借鉴**：模型目录 + 网关 API。

### B8. PTY 持久终端【主】

- **有此能力**：是。继承 opencode 的 PTY 系统。
- **实现细节**：
  - `packages/core/src/pty.ts:14`（同 opencode）：`BUFFER_LIMIT = 1024 * 1024 * 2`（2MB 环形 buffer）。
  - `packages/core/src/pty.ts:17`：`EXITED_LIMIT = 25`（退出会话保留上限）。
  - `packages/core/src/pty.ts:20-27`：`Subscriber` 类型——`onData`、`onEnd`、`active`、`detached`、`pending`、`end`。
  - `packages/core/src/pty.ts:52-59`：`AttachInput` — `cursor`（从指定位置回放）、`onData`、`onEnd`。
- **比 CodePilot 强**：完整 PTY 系统（2MB 环形 buffer + attach/replay + 多订阅者），CodePilot 使用 subprocess 无 PTY。
- **可借鉴**：环形 buffer、attach/replay、多订阅者。

### B9. 多模态（图像）【次】

- **有此能力**：是。继承 opencode 的 Image 系统。
- **实现细节**：
  - `packages/core/src/image.ts:8-33`（同 opencode）：`ResizerUnavailableError`、`DecodeError`、`SizeError`（width/height/bytes/maxWidth/maxHeight/maxBytes）。
  - `packages/core/src/image.ts:51-55`：`photon` WASM resizer（懒加载）。
- **可借鉴**：WASM resizer + 尺寸/字节限制。

### B10. Codemode（受限代码执行沙箱）【主】

- **有此能力**：是。**kilocode 独有独立沙箱包**（kilo-sandbox）。
- **实现细节**：
  - `packages/kilo-sandbox/src/`：独立沙箱包——`bubblewrap.ts`（Bubblewrap 沙箱）、`seatbelt.ts`（Seatbelt 沙箱，macOS）、`seatbelt-network.ts`（网络隔离）、`filesystem.ts`（文件系统隔离）、`network.ts`（网络隔离）、`profile.ts`（沙箱配置文件）。
  - `packages/kilo-sandbox/src/mutation.ts`：`batchMutations`、`mutate`、`withRunner` — 变更操作管理。
  - `packages/kilo-sandbox/src/mutation-protocol.ts`：变更协议。
  - `packages/kilo-sandbox/src/context.ts`：`assertWrite`、`enabled`、`run`、`unrestricted` — 沙箱上下文。
  - 继承 opencode 的 codemode 包（acorn AST 解释器）。
- **比 CodePilot 强**：有独立沙箱包（Bubblewrap/Seatbelt 双后端），CodePilot 完全没有。
- **可借鉴**：Bubblewrap/Seatbelt 双后端沙箱、文件系统 + 网络隔离、变更协议。

### B11. 持久事件总线 / 事件溯源【主】

- **有此能力**：是。继承 opencode 的事件溯源系统。
- **实现细节**：
  - `packages/core/src/event.ts:21-32`（同 opencode）：`latestSequence` — 查询聚合最新序列号。
  - `packages/core/src/event.ts:63-80`：`readAggregate` — 从数据库读取聚合事件流。
  - `packages/core/src/event.ts:42-61`：`InvalidDurableEventError` + `decodeSerializedEvent` — 事件反序列化 + 校验。
  - `packages/core/src/event.ts:1-6`：使用 Drizzle ORM + `EventSequenceTable` + `EventTable`。
  - `packages/core/src/session-event.ts:27-29`：事件 `aggregate: "sessionID"` + `version: 1`。
- **比 CodePilot 强**：完整事件溯源（durable aggregate + seq + projector + replay），CodePilot 只有 JSONL append。
- **可借鉴**：事件序列号管理、聚合读取、事件校验。

### B12. Inline autocomplete【次】

- **有此能力**：有限。kilocode 主要是 VSCode 扩展，README 提到补全功能。
- **不适用**：CLI 场景不适用。

### B13. Run modes / 外部触发【主】

- **有此能力**：部分。
- **实现细节**：
  - `packages/kilo-gateway/src/auth/device-auth.ts`：设备认证流程。
  - `packages/containers/`：容器化部署支持（base/bun-node/jetbrains/rust/tauri-linux）。
  - `github/action.yml`：GitHub Action 集成 — `kilo run --auto` 模式。
  - 继承 opencode 的 headless 模式。
- **比 CodePilot 强**：GitHub Action 集成 + 容器化部署，CodePilot 完全没有。
- **可借鉴**：GitHub Action 集成、容器化。

### B14. Apply-patch / References【次】

- **有此能力**：是。继承 opencode 的 patch + reference。
- **实现细节**：
  - `packages/core/src/patch.ts:25-60`（同 opencode）：`parse` 函数 — 解析 `*** Begin Patch` / `*** End Patch` 格式，支持 `Add File` / `Delete File` / `Update File` / `Move to` 操作。
  - `packages/core/src/reference.ts:13-25`（同 opencode）：`LocalSource`、`GitSource` — 本地和 Git 仓库引用。
- **可借鉴**：apply_patch 格式、References 远程仓库缓存。

### B15. Credential / OAuth / ACP【次】

- **有此能力**：是。继承 opencode 的 Credential + Integration + kilocode 独有 Kilo.ai 认证。
- **实现细节**：
  - `packages/core/src/credential.ts:14-47`（同 opencode）：`OAuth`、`Key`、`Value` 凭据类型，CRUD 接口。
  - `packages/core/src/integration.ts:45-55`（同 opencode）：`OAuthMethod`、`KeyMethod`、`EnvMethod` 三种认证方法。
  - `packages/kilo-gateway/src/auth/`：Kilo.ai 设备认证 — `device-auth.ts`、`polling.ts`、`token.ts`、`legacy-migration.ts`。
- **可借鉴**：OAuth 流程、三种认证方法、设备认证。

### B16. Evals / HTTP recording / Browser【主】

- **有此能力**：是。**kilocode 独有 HTTP 录制包** + 视觉回归。
- **实现细节**：
  - `packages/http-recorder/src/index.ts:1-25`：HTTP 录制 — `CassetteMetadata`、`HttpInteraction`、`Interaction`、`RequestSnapshot`、`ResponseSnapshot`、`WebSocketFrame`、`WebSocketInteraction` 类型。
  - `packages/http-recorder/src/`：`cassette.ts`（磁带管理）、`matching.ts`（请求匹配）、`redaction.ts`（脱敏 — `redactHeaders`、`redactUrl`、`secretFindings`）、`effect.ts`（Effect-TS 集成 — `cassetteLayer`、`recordingLayer`）、`websocket.ts`（WebSocket 录制）。
  - `packages/core/test/`：22 个测试文件。
  - `packages/storybook/`：视觉回归测试。
- **比 CodePilot 强**：完整的 HTTP 录制回放（cassette + 脱敏 + WebSocket），CodePilot 完全没有。
- **可借鉴**：cassette 模式、请求匹配、脱敏、WebSocket 录制。

### B17. Kanban / Scheduled Agents【主】

- **有此能力**：否。kilocode 没有 Kanban 或 Scheduled Agents。
- **不适用**。

---

## 5 条差异化亮点

1. **kilo-memory 独立记忆包**：捕获/召回/存储三层架构，支持 diff 捕获、摘要、脱敏、token 预算、主题索引。是 5 个项目中最完整的记忆系统。(`packages/kilo-memory/src/`)
2. **kilo-indexing 向量化检索**：10 种嵌入器 + LanceDB/Qdrant 双向量存储 + 29 种语言 tree-sitter，远超 CodePilot 的 PageRank。(`packages/kilo-indexing/src/`)
3. **kilo-sandbox 双后端沙箱**：Bubblewrap（Linux）+ Seatbelt（macOS）双后端，文件系统 + 网络隔离 + 变更协议。(`packages/kilo-sandbox/src/`)
4. **HTTP 录制回放**：cassette 模式 + 请求匹配 + 脱敏 + WebSocket 支持，用于测试和 eval。(`packages/http-recorder/src/`)
5. **Kilo.ai 网关**：500+ 模型 + 设备认证 + 嵌入模型目录 + Kilo Pass 状态。(`packages/kilo-gateway/src/`)

## 1 条反模式

- **fork 耦合陷阱**：kilocode 是 opencode 的 fork，核心代码与 opencode 高度耦合（`packages/core/` 几乎相同），升级 opencode 上游变更时合并冲突风险高。kilocode 特有功能分散在独立包中（kilo-*），但 `packages/core/` 中的修改难以维护。应考虑将核心修改提取为补丁或插件而非直接 fork。
