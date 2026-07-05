# opencode 调研笔记 — 非 TUI 核心模块

> **项目名**：opencode
> **技术栈**：TypeScript + Effect-TS + Drizzle SQLite，monorepo（packages/core/llm/opencode/plugin/codemode/sdk/schema/protocol/server/slack/...）
> **本地路径**：`opencode-temp/repo/`
> **调研日期**：2026-07-05
> **调研范围**：非 TUI 核心模块（TUI 由 research-tui-clis 负责）
> **备注**：opencode 是 5 个项目中功能最完整的编码智能体框架，Effect-TS 提供类型安全的函数式架构。

---

## A 组：已有模块对标（13 维【主】）

### A1. Agent Loop / Pipeline

- **有此能力**：是。
- **实现细节**：
  - `packages/core/src/agent.ts:8-15`：`AgentV2.ID`、`defaultID = ID.make("build")`（line 10）、`Info`（从 `@opencode-ai/schema/agent` 导入）。
  - `packages/core/src/agent.ts:17-41`：`Selection` 接口（id + info）、`Interface` 接口——`get`、`default`、`resolve`（按 ID 或字符串解析）、`select`（选择 Agent）、`all`。
  - `packages/core/src/agent.ts:43`：`Service` 通过 `@opencode/v2/Agent` Context Key 注入。
  - `packages/core/src/session/execution.ts`：Session Runner — 执行 Agent 循环。
  - `packages/core/src/session/execution/`：执行子模块。
  - Agent 支持嵌套——subagent 模式允许一个 Agent 作为另一个 Agent 的子智能体运行。
- **比 CodePilot 强**：
  - Agent 是可配置的实体（有 ID、颜色、描述、权限规则集），CodePilot 的 Agent 只是 code/ask/plan 三角色。
  - `resolve` 和 `select` 支持按字符串或 ID 灵活选择 Agent。
  - 会话内 Agent 切换是事件驱动的。
- **可借鉴**：Agent 作为可配置实体（ID + 权限 + 模型 + 描述）、`resolve` 按字符串解析。

### A2. Provider 抽象与流式

- **有此能力**：是。
- **实现细节**：
  - `packages/core/src/provider.ts`：Provider 抽象。
  - `packages/llm/src/`：LLM 包——独立的 LLM 抽象层，`LLM`、`LLMError`、`LLMEvent`、`Message`、`LLMRequest`、`Model` 类型。
  - `packages/core/src/aisdk.ts`：AI SDK 集成——`AISDK.Service`、`hook.sdk`、`hook.language` 钩子。
  - `packages/core/src/catalog.ts:13-16`：`ProviderRecord`（provider + models Map）、`DefaultModel`。
  - `packages/core/src/models-dev.ts`：models.dev API 集成——从 models-dev 拉取模型元数据。
  - Provider 支持 Route 四轴（Protocol/Endpoint/Auth/Framing）。
- **比 CodePilot 强**：独立 LLM 包（`packages/llm/`）、AI SDK 钩子（`hook.sdk`/`hook.language`）、models.dev API 集成。CodePilot 的 Provider 是内嵌的，无独立包。
- **可借鉴**：独立 LLM 包、AI SDK 钩子、models.dev API。

### A3. 工具系统

- **有此能力**：是。
- **实现细节**：
  - `packages/core/src/tool/`：18 个工具文件——`read.ts`、`write.ts`、`edit.ts`、`bash.ts`、`grep.ts`、`glob.ts`、`webfetch.ts`、`websearch.ts`、`apply-patch.ts`、`question.ts`、`skill.ts`、`todowrite.ts`、`read-filesystem.ts`、`http-body.ts`、`application-tools.ts`、`builtins.ts`、`registry.ts`、`tool.ts`。
  - `packages/core/src/tool/tool.ts`：`Tool.make` 工厂 + `withPermission` + `Location-scoped`。
  - `packages/core/src/tool/registry.ts`：工具注册表。
  - `packages/core/src/tool/builtins.ts`：内置工具注册。
  - `packages/core/src/tool-output-store.ts`：工具输出存储。
  - `packages/core/src/tool-output.ts`：`TextContent`、`FileContent` 结构化输出。
- **比 CodePilot 强**：
  - 工具数量更多（18 vs 10），包括 `apply-patch`、`question`、`skill`、`todowrite`、`websearch`。
  - `Tool.make` + `withPermission` 统一权限控制。
  - `Location-scoped` 工具（工具绑定到特定 Location/项目）。
  - 结构化工具输出（`TextContent`/`FileContent`）。
- **可借鉴**：`Tool.make` + `withPermission` 模式、`Location-scoped` 工具、`todowrite` 工具、结构化输出。

### A4. 安全层

- **有此能力**：是。RBAC + saved rules + Policy 分离。
- **实现细节**：
  - `packages/core/src/permission.ts:14-15`：`Permission.Effect`、`Permission.Rule`、`Permission.Ruleset` 从 schema 导入。`missingAgentPermissions` 默认拒绝所有（line 15）。
  - `packages/core/src/permission.ts:23-30`：`RequestFields` — `sessionID`、`action`、`resources`、`save`、`metadata`、`source`。
  - `packages/core/src/permission.ts:38-49`：`AssertInput`（id + request fields + agent）、`ReplyInput`（requestID + reply + message）。
  - `packages/core/src/permission/saved.ts`：`PermissionSaved` — 保存的权限规则。
  - `packages/core/src/permission/sql.ts`：权限规则 SQLite 存储。
  - `packages/core/src/policy.ts`：Policy 分离 — 独立的策略引擎。
  - 权限使用 `allow/deny/ask` 三态 + 通配符匹配 + `findLast` 规则优先级。
  - `Deferred` 机制（line 4）— 权限请求可以异步等待用户回复。
- **比 CodePilot 强**：
  - RBAC 权限引擎（`allow/deny/ask` + 通配符 + 规则优先级），CodePilot 只有黑/白名单 + Y/N/A/YOLO。
  - 权限规则持久化（SQLite 存储 + saved rules）。
  - Policy 分离（独立策略引擎）。
  - `Deferred` 异步权限请求（Agent 可以等待用户回复）。
  - `source` 字段追踪权限来源。
- **可借鉴**：`allow/deny/ask` 三态、通配符匹配、规则持久化、Policy 分离、`Deferred` 异步请求。

### A5. 上下文管理与压缩

- **有此能力**：是。SystemContext 代数 + Context Epoch + compaction autocontinue + Durable Prompt Admission。
- **实现细节**：
  - `packages/core/src/session/compaction.ts:12-39`：`DEFAULT_BUFFER = 20_000`、`DEFAULT_KEEP_TOKENS = 8_000`、`TOOL_OUTPUT_MAX_CHARS = 2_000`、`SUMMARY_OUTPUT_TOKENS = 4_096`。
  - `packages/core/src/session/compaction.ts:16-39`：`SUMMARY_TEMPLATE` — 结构化摘要模板（Objective / Important Details / Work State / Next Move），强制保留所有 section，使用简洁要点而非段落。
  - `packages/core/src/session/context-epoch.ts:23-38`：`initialize()` 和 `prepare()` — Context Epoch 机制。`Prepared` 包含 `baseline`（基线快照）和 `baselineSeq`（基线序列号）。
  - `packages/core/src/system-context/`：SystemContext 子系统 — 代数式上下文组合。
  - `packages/core/src/instruction-context.ts`：指令上下文。
  - compaction 使用 `auto` 设置（`Settings.auto`），支持自动连续压缩。
  - 压缩通过事件系统触发（`Dependencies.events`），压缩结果作为 `Compaction` 事件持久化。
- **比 CodePilot 强**：
  - Context Epoch 机制（快照基线 + 恢复），CodePilot 无此机制。
  - 结构化摘要模板（强制格式），CodePilot 的 summary 是自由格式。
  - compaction autocontinue（自动连续压缩），CodePilot 需要手动触发。
  - SystemContext 代数式组合，CodePilot 的 SystemContext 是简单的插件接口。
- **可借鉴**：Context Epoch、结构化摘要模板、compaction autocontinue、SystemContext 代数。

### A6. 会话持久化与 resume

- **有此能力**：是。事件溯源 + durable aggregate + replay。
- **实现细节**：
  - `packages/core/src/event.ts:21-32`：`latestSequence` — 查询聚合最新序列号（`row?.seq ?? -1`）。
  - `packages/core/src/event.ts:63-80`：`readAggregate` — 从数据库读取聚合事件流，支持 `after`（从某序列号后）、`limit`（限制数量）。
  - `packages/core/src/event.ts:42-61`：`InvalidDurableEventError` + `decodeSerializedEvent` — 事件反序列化 + 类型校验。
  - `packages/core/src/event.ts:1-6`：使用 Drizzle ORM + `EventSequenceTable` + `EventTable`。
  - `packages/core/src/session/`：Session 子系统 — `compaction.ts`、`context-epoch.ts`、`error.ts`、`event.ts`、`execution.ts`、`history.ts`、`input.ts`、`message.ts`、`schema.ts`、`store.ts`、`sql.ts` 等 20+ 文件。
  - `packages/core/src/session/store.ts`：SessionStore — 会话存储。
- **比 CodePilot 强**：完整事件溯源（durable aggregate + seq + replay + owner claim），CodePilot 只有 JSON 快照。
- **可借鉴**：事件溯源会话持久化、序列号管理、聚合读取。

### A7. 记忆

- **有此能力**：部分。无独立记忆包（kilocode 有 kilo-memory），但有 instruction-context 和 system-context。
- **实现细节**：
  - `packages/core/src/instruction-context.ts`：指令上下文 — 从文件加载项目指令。
  - `packages/core/src/system-context/`：SystemContext 子系统。
- **比 CodePilot 弱**：无独立记忆系统（项目级 + 用户级记忆 CRUD），CodePilot 有 MemoryManager。
- **可借鉴**：SystemContext 代数式组合。

### A8. Git 集成

- **有此能力**：是。内容寻址快照 + selective restore + revert。
- **实现细节**：
  - `packages/core/src/snapshot.ts:44-60`：`Interface` — `capture`（内容寻址快照）、`files`（变更文件列表）、`diff`（结构化 diff）、`preview`（恢复预览）、`restore`（选择性恢复）。
  - `packages/core/src/snapshot.ts:15`：`Snapshot.ID` 品牌类型。
  - `packages/core/src/snapshot.ts:18-22`：`Error` — 操作类型 `capture/files/diff/preview/restore`。
  - `packages/core/src/snapshot.ts:34-37`：`RestoreInput.files: ReadonlyMap<RelativePath, ID>` — 按文件粒度选择性恢复。
  - `packages/core/src/git.ts`：Git 操作。
  - `packages/core/src/repository.ts`：仓库管理。
  - `packages/core/src/repository-cache.ts`：仓库缓存。
- **比 CodePilot 强**：内容寻址快照 + 选择性恢复 + 结构化 diff，CodePilot 只有自动提交/撤销。
- **可借鉴**：内容寻址快照、选择性恢复、结构化 diff。

### A9. RepoMap / 代码理解

- **有此能力**：部分。
- **实现细节**：
  - `packages/core/src/filesystem/search.ts`：文件系统搜索。
  - `packages/core/src/ripgrep.ts` + `packages/core/src/ripgrep/binary.ts`：ripgrep 集成。
  - `packages/core/src/tool/grep.ts`、`packages/core/src/tool/glob.ts`：grep 和 glob 工具。
  - 无 tree-sitter RepoMap（kilocode 有 kilo-indexing）。
- **比 CodePilot 弱**：无 tree-sitter + PageRank RepoMap，只有 ripgrep 搜索。CodePilot 有 tree-sitter + PageRank + SQLite 缓存。
- **可借鉴**：ripgrep 二进制检测。

### A10. 费用追踪

- **有此能力**：是。模型目录 + small model 智能选择。
- **实现细节**：
  - `packages/core/src/catalog.ts:13-16`：`ProviderRecord`（provider + models Map）、`DefaultModel`。
  - `packages/core/src/catalog.ts:20-30`：`ProviderNotFoundError`、`ModelNotFoundError` — 错误处理。
  - `packages/core/src/catalog.ts:32`：`PolicyActions = Schema.Literals(["provider.use"])` — 策略动作。
  - `packages/core/src/catalog.ts:34-41`：`Event.ModelUpdated` — 模型更新事件。
  - `packages/core/src/catalog.ts:43-60`：`Data` — providers Map + defaultModel。`Editor` — provider/model CRUD 接口。
  - `packages/core/src/models-dev.ts`：models.dev API 集成。
- **比 CodePilot 强**：模型目录（provider × model 矩阵）+ models.dev API + 事件驱动更新 + small model 智能选择。CodePilot 只有硬编码 PRICE_TABLE。
- **可借鉴**：模型目录注册表、models.dev API、事件驱动更新、small model 选择。

### A11. MCP 集成

- **有此能力**：是。
- **实现细节**：
  - `packages/core/src/config/mcp.ts`：MCP 配置。
  - MCP client + server + sandbox proxy（同 kilocode）。
  - MCP OAuth 支持。
- **比 CodePilot 强**：MCP OAuth 支持，CodePilot 没有。
- **可借鉴**：MCP OAuth。

### A12. 韧性

- **有此能力**：是。Effect-TS Layer 失败传播 + KeyedMutex。
- **实现细节**：
  - `packages/core/src/effect/keyed-mutex.ts`：`KeyedMutex` — 按键互斥锁，防插件循环加载。
  - `packages/core/src/effect/memo-map.ts`：`MemoMap` — 记忆化 Map。
  - `packages/core/src/effect/runtime.ts`：运行时配置。
  - Effect-TS 的 `Layer` / `Effect` / `Exit` / `Cause` 提供结构化失败传播。
  - `packages/core/src/effect/layer-node.ts`：Layer 节点。
  - `packages/core/src/effect/service-use.ts`：服务使用。
- **比 CodePilot 强**：Effect-TS 的结构化失败传播比 aiobreaker + tenacity 更类型安全。KeyedMutex 防插件循环加载，CodePilot 无此机制。
- **可借鉴**：KeyedMutex 模式、MemoMap、结构化失败传播。

### A13. 审计/日志

- **有此能力**：是。事件溯源 + owner claim + seq 校验。
- **实现细节**：
  - `packages/core/src/event.ts:21-32`：`latestSequence` — 序列号查询。
  - `packages/core/src/event.ts:63-80`：`readAggregate` — 聚合事件流读取。
  - `packages/core/src/event.ts:42-61`：`InvalidDurableEventError` — 事件校验。
  - `packages/core/src/observability.ts` + `packages/core/src/observability/`：可观测性 — `logging.ts`、`otlp.ts`（OTLP 导出）、`shared.ts`。
  - `packages/core/src/public-event-manifest.ts`：公共事件清单。
- **比 CodePilot 强**：事件溯源 + seq + owner claim + OTLP 导出，CodePilot 只有 JSONL append。
- **可借鉴**：事件序列号校验、OTLP 导出、公共事件清单。

---

## B 组：缺失/薄弱能力（17 维）

### B1. 子智能体编排 / Multi-Agent Teams【主】

- **有此能力**：部分。subagent 模式（`@general`）。
- **实现细节**：
  - `packages/core/src/agent.ts:8-10`：`defaultID = ID.make("build")` — 默认 Agent。
  - Agent 支持 `mode: "subagent" | "primary" | "all"`（从 schema 导入）。
  - `packages/core/src/plugin/agent.ts`：插件可注册自定义 Agent。
  - subagent 可以被主 Agent 调用，但无团队状态持久化（不像 cline 的 Multi-Agent Teams）。
- **比 CodePilot 强**：有 subagent 模式概念，CodePilot 完全没有。
- **可借鉴**：subagent 模式。

### B2. Skills 系统【主】

- **有此能力**：是。
- **实现细节**：
  - `packages/core/src/skill.ts:15-25`：三种 Skill 来源——`DirectorySource`（目录）、`UrlSource`（URL）、`EmbeddedSource`（嵌入）。
  - `packages/core/src/skill.ts:30-31`：`available()` — 按权限过滤可用 Skill。
  - `packages/core/src/skill.ts:33-38`：`Frontmatter` — `name`、`description`、`slash` 字段解析。
  - `packages/core/src/skill/discovery.ts`：`SkillDiscovery` — Skill 发现服务。
  - `packages/core/src/plugin/skill.ts`：插件级 Skill。
  - `packages/core/src/tool/skill.ts`：Skill 工具 — Agent 可调用 Skill。
  - `packages/core/src/plugin/skill/customize-opencode.md`：嵌入示例 Skill。
- **比 CodePilot 强**：完整 Skills 系统（三来源 + frontmatter + 权限 + 发现 + 工具），CodePilot 完全没有。
- **可借鉴**：三来源 Skill、frontmatter 解析、Skill 发现服务、Skill 工具。

### B3. Plugin / SDK 扩展【主】

- **有此能力**：是。Plugin Host transform API + SDK Contract IR。
- **实现细节**：
  - `packages/core/src/plugin.ts:10-55`：`PluginV2` — `ID` 品牌类型、`Event.Added` 事件、`HookSpec` 定义 4 种 Hook（`catalog.transform`、`account.switched`、`aisdk.language`、`aisdk.sdk`）。
  - `packages/core/src/plugin/host.ts:20-160`：`PluginHost.make` — 创建插件上下文，暴露 `agent`（reload/transform）、`aisdk`（sdk/language 钩子）、`catalog`（transform）、`command`、`credential`、`integration`、`reference`、`skill` 等接口。
  - `packages/core/src/plugin/provider/`：32 个 Provider 插件。
  - `packages/core/src/plugin/internal.ts`：插件内部逻辑。
  - `packages/core/src/plugin/promise.ts`：Promise 桥接。
  - `packages/core/src/plugin/variant.ts`：变体支持。
  - `packages/core/src/plugin/models-dev.ts`：models-dev 插件。
  - `packages/sdk/src/`：独立 SDK 包。
  - `packages/sdk-next/src/`：下一代 SDK。
  - `packages/plugin/src/`：Plugin 包。
- **比 CodePilot 强**：完整 Plugin 系统（类型化 Hook + Host transform API + 独立 SDK 包 + 32 个 Provider 插件），CodePilot 只有 entry_points 占位。
- **可借鉴**：类型化 HookSpec、PluginHost transform API、独立 SDK 包、Provider 插件模式。

### B4. LSP 集成【主】

- **有此能力**：是。
- **实现细节**：
  - `packages/core/src/config/lsp.ts:9-15`：`ConfigV2.LSP.Server` — `command`（命令数组）、`extensions`（文件扩展名过滤）、`disabled`、`env`（环境变量）、`initialization`（初始化参数）。
  - `packages/core/src/config/lsp.ts:5-7`：`Disabled` — 禁用配置。
  - `packages/core/src/tool/edit.ts`：编辑工具使用 LSP 诊断。
  - `packages/core/src/tool/builtins.ts`：内置工具集成 LSP。
  - `packages/core/src/file-mutation.ts`：文件变更触发 LSP 诊断。
  - 多语言 server 按扩展名 spawn。
  - 支持 hover/goto-def/references/workspace symbols/call hierarchy。
- **比 CodePilot 强**：完整 LSP 集成，CodePilot 完全没有。
- **可借鉴**：LSP server 配置格式、按扩展名 spawn、编辑工具集成 LSP 诊断。

### B5. Snapshot / Checkpoint / Undo【主】

- **有此能力**：是。Git tree 内容寻址 + selective restore + revert。
- **实现细节**：
  - `packages/core/src/snapshot.ts:44-60`：`Interface` — `capture`（捕获当前文件系统状态为内容寻址 tree）、`files`（列出变更文件）、`diff`（生成结构化 diff）、`preview`（恢复预览）、`restore`（选择性恢复）。
  - `packages/core/src/snapshot.ts:34-37`：`RestoreInput.files: ReadonlyMap<RelativePath, ID>` — 按文件粒度选择性恢复。
  - `packages/core/src/snapshot.ts:24-32`：`CompareInput`（from + to）、`DiffInput`（+ context + paths）、`PreviewInput`（+ context）。
  - `packages/core/src/snapshot.ts:3-13`：依赖 `Git`、`File`、`FSUtil`、`Hash` — 使用 Git tree 和哈希。
- **比 CodePilot 强**：内容寻址快照 + 选择性恢复 + 结构化 diff + 恢复预览，CodePilot 只有 UndoTracker（文件操作撤销）。
- **可借鉴**：内容寻址快照、选择性恢复、恢复预览、结构化 diff。

### B6. Question / Clarification 工具【主】

- **有此能力**：是。Deferred 阻塞 + 多选项 + Location-scoped。
- **实现细节**：
  - `packages/core/src/question.ts:4`：`Deferred` from Effect — 异步阻塞机制。
  - `packages/core/src/question.ts:45-54`：`AskInput`（sessionID + questions + tool）、`ReplyInput`（requestID + answers）。
  - `packages/core/src/question.ts:56-60`：`Interface` — `ask`（提问，返回 Answer 数组）、`reply`（回复）、`reject`（拒绝）、`list`（列出待答问题）。
  - `packages/core/src/question.ts:35-39`：`RejectedError` — 用户拒绝时抛出。
  - `packages/core/src/question.ts:41-43`：`NotFoundError` — 问题未找到。
  - `packages/core/src/tool/question.ts`：Question 工具 — Agent 可调用提问。
  - Question schema 从 `@opencode-ai/schema/question` 导入（`Question.ID`、`Question.Option`、`Question.Info`、`Question.Prompt`、`Question.Tool`、`Question.Request`、`Question.Answer`、`Question.Reply`、`Question.Event`）。
- **比 CodePilot 强**：完整 Question 系统（Deferred 阻塞 + 多选项 + 拒绝处理 + Location-scoped + 工具），CodePilot 完全没有。
- **可借鉴**：Deferred 阻塞机制、多选项问题、Question 工具、拒绝处理。

### B7. 模型目录 / Marketplace【次】

- **有此能力**：是。catalog.ts + models-dev。
- **实现细节**：
  - `packages/core/src/catalog.ts:43-60`：模型目录——provider × model 矩阵 + defaultModel。
  - `packages/core/src/models-dev.ts`：models.dev API 集成。
  - `packages/core/src/catalog.ts:34-41`：`Event.ModelUpdated` — 模型更新事件。
  - 支持 small model 智能选择。
- **可借鉴**：模型目录、models.dev API、small model 选择。

### B8. PTY 持久终端【主】

- **有此能力**：是。2MB 环形 buffer + attach/replay + 多订阅者。
- **实现细节**：
  - `packages/core/src/pty.ts:14`：`BUFFER_LIMIT = 1024 * 1024 * 2`（2MB 环形 buffer）。
  - `packages/core/src/pty.ts:17`：`EXITED_LIMIT = 25`（退出会话保留上限，防止无限积累）。
  - `packages/core/src/pty.ts:20-27`：`Subscriber` 类型——`onData`（数据回调）、`onEnd`（结束回调）、`active`、`detached`、`pending`（待处理数据）、`end`（结束事件）。
  - `packages/core/src/pty.ts:29-37`：`Active` 类型——`info`、`process`（Proc）、`buffer`（环形 buffer）、`bufferCursor`（游标）、`cursor`、`subscribers`（Map）、`listeners`（Disp[]）。
  - `packages/core/src/pty.ts:52-59`：`AttachInput` — `cursor`（从指定位置回放，-1 为尾部，省略为全部）、`onData`、`onEnd`。
  - `packages/core/src/pty/`：PTY 子模块——`protocol.ts`、`pty.bun.ts`（Bun 实现）、`pty.node.ts`（Node 实现）、`schema.ts`、`ticket.ts`。
  - `packages/core/src/pty.ts:18`：`lazy(() => import("#pty"))` — 懒加载原生 PTY 模块。
- **比 CodePilot 强**：完整 PTY 系统（2MB 环形 buffer + attach/replay + 多订阅者 + Bun/Node 双实现），CodePilot 使用 subprocess 无 PTY。
- **可借鉴**：环形 buffer、attach/replay、多订阅者、Bun/Node 双实现、懒加载原生模块。

### B9. 多模态（图像）【次】

- **有此能力**：是。photon WASM resizer + 尺寸/字节限制。
- **实现细节**：
  - `packages/core/src/image.ts:8-33`：`ResizerUnavailableError`、`DecodeError`（resource）、`SizeError`（width/height/bytes/maxWidth/maxHeight/maxBytes）。
  - `packages/core/src/image.ts:35-43`：`Interface.normalize` — 标准化图像（base64 编码 + 尺寸/字节校验）。
  - `packages/core/src/image.ts:51-55`：`photon` WASM resizer（懒加载 + cached）。
  - `packages/core/src/image/photon.ts`：photon WASM 适配器。
- **比 CodePilot 强**：完整图像处理（WASM resizer + 尺寸/字节限制 + 解码错误处理），CodePilot 完全没有。
- **可借鉴**：WASM resizer、尺寸/字节限制、懒加载 + cached。

### B10. Codemode（受限代码执行沙箱）【主】

- **有此能力**：是。acorn AST 解释器 + 无 ambient authority + 三限制。
- **实现细节**：
  - `packages/codemode/src/index.ts:1-22`：导出 `CodeMode`、`ExecuteInputSchema`、`ExecuteResultSchema`、`ToolError`、`Tool`、`OpenAPI`、`ToolDefinition`、`JsonSchema`、`ToolSchema`、`ToolCall`、`ToolCallHooks`、`Diagnostic`、`ExecuteResult`、`ExecuteSuccess`、`ExecuteFailure`、`ExecutionLimits` 等。
  - `packages/codemode/src/codemode.ts`：核心 — acorn AST 解释器，无 ambient authority（不能访问 require/import/process 等）。
  - `packages/codemode/src/tool.ts`：工具定义。
  - `packages/codemode/src/tool-runtime.ts`：工具运行时 — `ToolCallStarted`、`ToolCallEnded`、`ToolCallHooks`。
  - `packages/codemode/src/openapi/`：OpenAPI 集成。
  - `packages/codemode/codemode.md`：文档。
  - `ExecutionLimits`：三限制——时间/内存/IO。
  - `packages/codemode/test/`：8 个测试文件。
- **比 CodePilot 强**：完整 Codemode（acorn AST 解释器 + 无 ambient authority + 三限制 + OpenAPI 集成 + 工具运行时），CodePilot 完全没有。
- **可借鉴**：AST 解释器、无 ambient authority、三限制、OpenAPI 集成、工具运行时钩子。

### B11. 持久事件总线 / 事件溯源【主】

- **有此能力**：是。durable aggregate + seq + projector + replay + owner claim。
- **实现细节**：
  - `packages/core/src/event.ts:1-6`：使用 Drizzle ORM + `EventSequenceTable` + `EventTable` + `Database`。
  - `packages/core/src/event.ts:12`：`Durable` from `@opencode-ai/schema/durable-event-manifest` — durable 事件清单。
  - `packages/core/src/event.ts:21-32`：`latestSequence` — 查询聚合最新序列号。
  - `packages/core/src/event.ts:34-40`：`SerializedEvent` — 序列化事件（id + type + seq + aggregateID + data）。
  - `packages/core/src/event.ts:42-61`：`InvalidDurableEventError` + `decodeSerializedEvent` — 事件反序列化 + durable 校验。
  - `packages/core/src/event.ts:63-80`：`readAggregate` — 从数据库读取聚合事件流（`after` + `limit` + `manifest`）。
  - `packages/core/src/event/sql.ts`：事件 SQL 表定义。
  - `packages/core/src/event.ts:18-19`：`Subscriber` + `Unsubscribe` — 订阅者模式。
  - `packages/core/src/public-event-manifest.ts`：公共事件清单。
  - 事件有 `version` 字段支持版本演进。
  - 事件有 `location` 字段支持 Location-scoped。
  - 事件有 `metadata` 字段支持额外元数据。
- **比 CodePilot 强**：完整事件溯源（durable aggregate + seq + projector + replay + owner claim + 版本演进 + Location-scoped），CodePilot 只有 JSONL append。
- **可借鉴**：durable event manifest、序列号管理、聚合读取、事件版本演进、Location-scoped 事件、订阅者模式。

### B12. Inline autocomplete【次】

- **有此能力**：否。opencode 是 CLI/IDE 集成，不提供 inline autocomplete。
- **不适用**。

### B13. Run modes / 外部触发【主】

- **有此能力**：是。Headless --json + Slack 集成。
- **实现细节**：
  - `packages/core/src/session/input.ts`：会话输入 — 支持 JSON 输入。
  - `packages/slack/src/`：Slack 集成。
  - `packages/server/src/`：HTTP 服务器模式。
  - `packages/cli/src/`：CLI 模式。
  - `packages/core/src/process.ts`：进程管理。
  - `packages/core/src/background-job.ts`：后台任务。
- **比 CodePilot 强**：Slack 集成 + HTTP 服务器模式 + 后台任务，CodePilot 完全没有。
- **可借鉴**：Slack 集成、HTTP 服务器模式、后台任务。

### B14. Apply-patch / References【次】

- **有此能力**：是。
- **实现细节**：
  - `packages/core/src/patch.ts:25-60`：`parse` 函数 — 解析 `*** Begin Patch` / `*** End Patch` 格式。支持 `Add File`（line 35-41）、`Delete File`（line 43-48）、`Update File`（line 50-60）、`Move to`（line 55-58）。
  - `packages/core/src/patch.ts:3-18`：`Hunk` 类型 — `add`（path + contents）、`delete`（path）、`update`（path + movePath? + chunks）。
  - `packages/core/src/patch.ts:13-18`：`UpdateFileChunk` — `oldLines`、`newLines`、`changeContext?`、`endOfFile?`。
  - `packages/core/src/tool/apply-patch.ts`：apply_patch 工具。
  - `packages/core/src/reference.ts:13-25`：`LocalSource`、`GitSource` — 本地和 Git 仓库引用。
  - `packages/core/src/reference.ts:37-41`：`Interface` — `list` 列出所有引用。
  - `packages/core/src/reference/guidance.ts`：引用指导。
  - `packages/core/src/repository-cache.ts`：仓库缓存 — Git 仓库本地缓存。
- **比 CodePilot 强**：apply_patch 工具 + References（远程仓库缓存），CodePilot 完全没有。
- **可借鉴**：apply_patch 格式、References 远程仓库缓存。

### B15. Credential / OAuth / ACP【次】

- **有此能力**：是。OAuth auto/code/refresh + ACP。
- **实现细节**：
  - `packages/core/src/credential.ts:14-22`：`OAuth`、`Key`、`Value` 凭据类型。
  - `packages/core/src/credential.ts:23-28`：`Info` — id + integrationID + label + value。
  - `packages/core/src/credential.ts:30-47`：`Interface` — `all`、`list`、`get`、`create`、`update`、`remove` CRUD 接口。
  - `packages/core/src/credential.ts:49`：`Service` 通过 `@opencode/v2/Credential` Context Key 注入。
  - `packages/core/src/credential/sql.ts`：凭据 SQLite 存储。
  - `packages/core/src/integration.ts:45-55`：`OAuthMethod`、`KeyMethod`、`EnvMethod` 三种认证方法。
  - `packages/core/src/integration.ts:36-43`：`TextPrompt`、`SelectPrompt` — 认证提示。
  - `packages/core/src/integration.ts:24-52`：`ID`、`MethodID`、`AttemptID`、`When` — 集成标识符。
  - `packages/core/src/integration/connection.ts`：`IntegrationConnection` — 集成连接管理。
  - `packages/core/src/oauth/page.ts`：OAuth 页面。
- **比 CodePilot 强**：完整 Credential/OAuth 系统（三种认证方法 + CRUD + SQLite 存储 + 集成连接管理），CodePilot 只有 Fernet+keyring 加密存储。
- **可借鉴**：OAuth 三种方法（auto/code/refresh）、凭据 CRUD、集成连接管理。

### B16. Evals / HTTP recording / Browser【主】

- **有此能力**：是。http-recorder cassette + redaction + 严格顺序。
- **实现细节**：
  - `packages/http-recorder/src/`：HTTP 录制 — `cassette.ts`（磁带管理）、`matching.ts`（请求匹配）、`redaction.ts`（脱敏）、`effect.ts`（Effect-TS 集成 — `cassetteLayer`、`recordingLayer`）、`websocket.ts`（WebSocket 录制）、`schema.ts`（模式定义）。
  - `packages/http-recorder/src/index.ts:10-13`：导出 `CassetteNotFoundError`、`hasCassetteSync`、`UnsafeCassetteError`、`defaultMatcher`、`RequestMatcher`。
  - `packages/http-recorder/src/index.ts:12`：`redactHeaders`、`redactUrl`、`secretFindings`、`SecretFinding` — 脱敏功能。
  - `packages/http-recorder/src/index.ts:13-14`：`cassetteLayer`、`recordingLayer`、`RecordReplayMode`、`RecordReplayOptions` — 录制回放模式。
  - `packages/core/test/`：83 个测试文件。
  - `packages/app/e2e/`：E2E 测试 — performance/、regression/、smoke/、utils/visual-stability/。
  - `packages/app/test-browser/`：浏览器测试。
- **比 CodePilot 强**：完整 HTTP 录制回放 + E2E 测试 + 性能测试 + 视觉稳定性测试，CodePilot 完全没有。
- **可借鉴**：cassette 模式、请求匹配、脱敏、WebSocket 录制、E2E 测试框架。

### B17. Kanban / Scheduled Agents【主】

- **有此能力**：否。opencode 没有 Kanban 或 Scheduled Agents（cline 独有）。
- **不适用**。

---

## 5 条差异化亮点

1. **事件溯源架构**：durable aggregate + seq + projector + replay + owner claim + 版本演进 + Location-scoped，是 5 个项目中最完整的事件溯源实现。(`packages/core/src/event.ts`)
2. **Codemode AST 解释器**：acorn AST 解释器 + 无 ambient authority + 三限制（时间/内存/IO）+ OpenAPI 集成 + 工具运行时钩子，安全的代码执行沙箱。(`packages/codemode/`)
3. **Question Deferred 阻塞**：Effect-TS Deferred 实现的异步阻塞机制，Agent 可以在循环中向用户提问并等待回复。(`packages/core/src/question.ts`)
4. **Snapshot 内容寻址**：Git tree 内容寻址快照 + 选择性恢复 + 结构化 diff + 恢复预览，比简单的 undo/redo 更强大。(`packages/core/src/snapshot.ts`)
5. **Plugin Host transform API**：类型化 HookSpec + PluginHost 暴露 agent/aisdk/catalog/command/credential/integration/reference/skill 等接口 + 32 个 Provider 插件，最完整的插件系统。(`packages/core/src/plugin/host.ts`)

## 1 条反模式

- **Effect-TS 学习曲线**：Effect-TS 的 `Effect` / `Layer` / `Context` / `Schema` / `Stream` / `Deferred` 等概念对普通 TypeScript 开发者来说学习曲线陡峭。虽然提供了类型安全和结构化错误处理，但增加了社区贡献门槛。Python 生态无等价库，移植时需要用 asyncio + Protocol + Pydantic 组合替代。
