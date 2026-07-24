# CodePilot 架构设计文档

> **文档定位**: CodePilot 设计规范（What & Why）。
> **真相源**: 本文档与 docs/CURRENT-STATE.md 共同维护项目架构真相。当前状态以 docs/CURRENT-STATE.md 为准，本文档描述设计原则与决策理由。
> **ADR 索引**: 实际 ADR 文件见 docs/adr/（001-011，共 11 份）。

---

## 技术栈总览

CodePilot 是纯 TypeScript 项目（已完成从早期 Python 原型的全栈迁移），当前技术栈：

| 层 | 技术选型 | 关键 ADR |
|----|---------|---------|
| 语言 | TypeScript 5.6 + ESM（strict mode，ES2022 target） | ADR-004 |
| 运行时 | Bun ≥ 1.3（主） + Node.js ≥ 26（Electron sidecar）双栈 | ADR-003 / ADR-005 |
| 函数式核心 | Effect-TS 3.21（Layer / Effect / Context / Schema / Stream / Ref / Queue） | ADR-004 |
| 数据库 | Drizzle ORM 0.45 + libsql/SQLite（25 表） | — |
| TUI 渲染器 | OpenTUI 0.4（@opentui/core + @opentui/solid）+ SolidJS 1.9 | ADR-003 |
| 桌面外壳 | Electron 42+（utilityProcess.fork 内嵌 sidecar） | ADR-005 |
| 测试 | bun:test + tsup 构建 | — |
| 可观测性 | 本地结构化日志 + SQLite audit_log；CLI/TUI Noop，desktop/server 可选 OTLP（默认关闭） | ADR-001 |

> CodePilot 遥测采用分层策略（详见 ADR-001）：CLI/TUI 始终 Noop；desktop/server 允许用户 opt-in 启用 OTLP 导出到自建后端；Sentry / Langfuse / GrowthBook 等 SaaS 后端永久禁止。

---

## 包结构（Monorepo）

CodePilot 采用 Bun workspace monorepo，`packages/*` 下 11 个 TypeScript 包 + 1 个独立 Python SDK 叶节点：

| 包 | npm 名 | 职责 | @codepilot 依赖 |
|----|--------|------|----------------|
| `packages/security` | `@codepilot/security` | 安全：sandbox / command filter / approval / SSRF / secret | 0 |
| `packages/llm` | `@codepilot/llm` | LLM 适配层：9+ Provider 适配 (1 config-driven) + retryEffect (指数退避重试) + 统一类型（含 ProviderResponse） | shared |
| `packages/tool` | `@codepilot/tool` | 工具框架：types / registry / executor / service / schema / question / truncate | security |
| `packages/db` | `@codepilot/db` | 数据库层：Drizzle ORM schema（25 表）/ migrations / DrizzleDbService | 0（仅外部：drizzle-orm、libsql） |
| `packages/shared` | `@codepilot/shared` | 跨端共享 UI 工具与类型：ui-types / types / props / utils / stream / diff | 0（仅 peer：solid-js） |
| `packages/core` | `@codepilot/core` | 核心域：AgentLoop / session / provider / config / commands / git / hooks / subagent / context / memory / repomap / skill / plugin / telemetry / **全部工具实现**（builtin + advanced + extended）+ **server 适配层** | tool + llm + security + mcp + db + server |
| `packages/mcp` | `@codepilot/mcp` | MCP 客户端 + MCP 工具实现 | tool + security |
| `packages/cli` | `@codepilot/cli` | CLI 入口：`app.ts` 组合根 + REPL + 参数解析 + 控制台显示 | core + llm + tui + server |
| `packages/tui` | `@codepilot/tui` | TUI 层：SolidJS 组件树 + OpenTUI 渲染器 + fallback 降级渲染器 | shared |
| `packages/desktop` | `@codepilot/desktop` | Electron 桌面外壳：main / preload + sidecar + renderer | core + llm + server + shared + db |
| `packages/server` | `@codepilot/server` | HTTP 服务器框架（纯 HTTP，无业务依赖；通过 `createServer(layer)` 接收 Layer） | 0（Layer 作为参数注入） |
| `packages/sdk-python` | — | Python SDK（独立，不在 TS 构建图内） | 0 |

依赖方向（无循环依赖）：

```
cli → core + llm + server + tui
desktop → core + llm + server + shared + db
core → tool + llm + security + mcp + db + server
tool → security
mcp → tool + security
llm → shared
db → (external only: drizzle-orm, libsql)
shared → (external only: solid-js peerDependency)
tui → shared
server → (external only: effect)
```

**关键边界**：
- 工具框架在 `@codepilot/tool`，**全部工具实现**在 `@codepilot/core/src/tools/`（builtin/ + advanced + extended）。`BuiltinToolsLayer` 定义在 `@codepilot/core/src/tools/`，**不在** `@codepilot/tool`。
- `ProviderResponse` 单一真相源在 `@codepilot/llm/src/types.ts`。
- 无向后兼容 shim — 直接导入（用 `@codepilot/db`，不是 `core/db`）。

---

## 核心设计原则

详见 [docs/roadmap.md](docs/roadmap.md#设计原则) 的 7 条原则，摘要如下：

1. **安全是第一特性，不是附加模块** — 所有外部操作必须经过完整校验链
2. **统一入口，没有后门** — 所有操作必须经过 AgentLoop 的工具路径
3. **端用户是最终裁判** — 危险操作须审批，YOLO 需显式确认
4. **上下文腐烂是头号敌人** — 压缩优先级高于响应速度
5. **可观测性不是事后追加** — 没有日志的操作等于没有发生
6. **只做本地优先，做到优秀** — 单用户本地 CLI / 桌面，不预埋企业级设施
7. **配置可追溯，不改代码** — CLI 参数 > 环境变量 > YAML > 默认值

---

## 为什么自研 Agent 框架而非复用 LangChain/AutoGPT

**核心原因：差异化能力无法通过框架组合实现。**

CodePilot 的核心竞争力在于：
- **严格的安全沙箱**（路径越界检查 + 命令黑名单 + URL 编码绕过检测 + SSRF 防护）
- **用户审批流程**（Y/N/A/YOLO 四态 + 会话级自动批准）
- **上下文压缩引擎**（summary / truncate / hybrid / layered 四种策略）

LangChain 和 AutoGPT 都假设你可以"插拔"安全组件，但它们的安全层是在框架之上叠加的，不是框架内建的。结果是：任何 Agent 框架的 tool-use 循环都无处安放"执行前先过沙箱→审批→执行→结果回传"这个流程。

---

## 为什么用 Effect-TS Layer 而非依赖注入框架

CodePilot 采用 **Effect-TS Layer** 模式在 `packages/cli/src/app.ts` 的 `createApp` 中显式装配所有依赖（AgentLoop / ToolRegistry / SessionStore / Telemetry 等），通过 `Layer.merge` / `Layer.provide` / `Layer.provideMerge` / `Layer.mergeAll` 组装运行时 Layer 图（详见 ADR-004）。

| 替代方案 | 排除理由 |
|---------|----------|
| **DI 框架**（如 Inversify / tsyringe） | 引入额外复杂度，对单进程 CLI/桌面项目过度设计；Effect Layer 已内建依赖图、scoped 生命周期、自动 finalizer，能力更强 |
| **全局单例** | 阻止测试替换（无法 mock），且违反"统一入口"原则 |
| **延迟初始化** | 错误延迟到运行时才暴露（如配置缺失应 fail-fast） |

Effect-TS Layer 的核心范式：

- **`Layer.scoped` + `Effect.acquireRelease`** — 资源生命周期管理。`makeDrizzleDbLive`（`packages/db/src/drizzle-db-service.ts:149`）用此模式包裹 `createClient({url})`，scope 关闭时自动 `client.close()`，避免连接泄漏。`MemoryLive` / `SchedulerLive` / `RepoMapLive` 同样采用。
- **`Context.Tag`** — Service 标识。每个 Service（如 `SessionStore`、`ToolRegistryService`、`TelemetryService`、`PluginRegistryService`）用 `Context.Tag("Name")<Self, Interface>()` 声明，通过 `Effect.gen` + `yield*` 获取。`Context.Tag` 标识符在全项目内必须唯一。
- **`buildAppBaseLayer`** — 基础 Layer 合并（Logger + Config + Db + Telemetry），定义在 `packages/core/src/layers/index.ts`，通过 `Layer.mergeAll` 一次性组装。`DbLive`（`packages/core/src/layers/db-layer.ts`）依赖 `DrizzleDbService`，组合根在 `cli/src/app.ts`。
- **`FiberRef`** — 跨 fiber 传播的上下文。`requestId` FiberRef（`packages/core/src/telemetry/trace-context.ts`）在 Agent Loop 每次迭代生成并传播，供 `audit_log` / 遥测关联。
- **`Queue.dropping` + `Stream.takeUntilEffect`** — 异步协调与背压。`retryEffect`（`packages/llm/src/retry.ts`，指数退避重试）用此实现 inflight 上限与背压控制。

组合根的好处：
- 所有依赖在启动时一次性组装，配置验证在此之前已完成
- 测试时用 `*TestLive`（如 `SessionStoreTestLive`、`SandboxTestLive`、`SecurityServiceTestLive`）替换任意 Service，无需框架支持
- 新增依赖时只需修改一个位置（`createApp`），变更影响范围明确

**装配实例**（`packages/cli/src/app.ts`，V2 为唯一生产路径）：

```
const drizzleDbLayer = makeDrizzleDbLive({ url: resolveDbUrl("codepilot.db") })
const servicesLayerWithDb = Layer.provide(servicesLayer, drizzleDbLayer)
const advancedRegistration = Layer.provide(makeAdvancedToolsV2Layer(), servicesLayerWithDb)
const fullRegistrationLayer = Layer.provideMerge(
  Layer.mergeAll(BuiltinToolsV2Layer, advancedRegistration, ExtendedToolsV2Layer),
  ToolRegistryLive,
)
```

> V1 `BuiltinToolsLayer` / `AdvancedToolsLayer` / `ExtendedToolsLayer` 已删除（ADR-009 阶段 5 完成），V2 Layer 为唯一注册路径。

---

## 安全性架构：为什么不是纯黑名单

CodePilot 的安全模型是**三层嵌套**，而非单纯的黑/白名单：

```
用户输入 → AgentLoop → Sandbox.validatePath/validateCommand →
CommandFilter（黑/白名单）→ ApprovalManager（用户审批）→ 工具执行
```

纯黑名单的问题：
1. 总有新攻击手法绕开现有黑名单（如 URL 编码绕过）
2. 无法区分"误触敏感路径"和"意图攻击"
3. 用户对危险操作无感知

三层嵌套的设计哲学（实现均在 `@codepilot/security` 包内）：
- **Sandbox**（`packages/security/src/sandbox.ts`）兜底"能不能做"（技术可行性）
- **CommandFilter**（`packages/security/src/filter.ts`）过滤"显然不该做"（比如 `rm -rf /`）
- **ApprovalManager**（`packages/security/src/approval.ts`）让用户决定"该不该做"（业务合理性）

三层各自独立，一层失守还有下一层兜底。另加 `PinnedDnsService`（`packages/security/src/ssrf.ts`）防 SSRF，`Ruleset` / `Evaluator`（`packages/security/src/ruleset.ts` / `evaluator.ts`）做声明式策略。所有 HTTP 请求必须经 SSRF 校验，所有路径必须经 `sandbox.validatePath`。

---

## Provider 接口：为什么用 Effect Stream + typed events

Provider 的 `generate` / `stream` 返回 `Effect.Stream<AgentEvent>`，通过 `Stream.runForEach` 消费（详见 ADR-002）。

选择这个方案的理由：

| 方案 | 排除理由 |
|------|---------|
| **回调函数** `on_text=..., on_tool=...` | 嵌套深、错误传播复杂、无法表达"流结束"语义 |
| **Queue-based** | 单消费者场景过度设计，引入额外任务管理 |
| **直接返回完整响应** | 无法流式显示，用户体验差 |
| **透传 SDK Stream 对象** | 泄露 Provider 实现细节，与 Anthropic 不兼容 |

事件类型为类型化联合体：`text_delta` / `thinking_delta` / `tool_call` / `tool_result` / `usage` / `error` / `turn_end` / `goal_achieved`。

Provider 适配器实现在 `@codepilot/llm`（`packages/llm/src/`）：OpenAI、Anthropic、Azure、OpenRouter、Groq、Mistral、DeepSeek、Ollama、LMStudio、Together、Google AI、Grok、SenseNova、Mock 等 9+ Provider（1 个 config-driven 聚合 10 个 OpenAI 兼容预设），底层由 `openai-compat.ts`（`OPENAI_COMPAT_PRESETS` 配置表）提供 OpenAI 兼容 Provider 基类、`route/protocols/anthropic-messages.ts` 提供 Anthropic 原生协议、`route/protocols/gemini.ts` 提供 Gemini 原生协议。`@codepilot/llm` 的 `retryEffect`（`packages/llm/src/retry.ts`）提供指数退避重试（替代已删除的 CircuitBreaker/RateLimiter）。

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

实现见 `packages/core/src/context/`（`service.ts` / `strategies.ts` / `compress-llm.ts` / `tokenizer.ts`）。`CompressLLM` Service（`compress-llm.ts:48`）通过 `Context.Tag` 声明，LLM 不可用时降级为 `CompressLLMFallbackLive` 触发 extractive 摘要。token 计数由 web-tree-sitter + 估算组合提供。

---

## UI 架构：OpenTUI + SolidJS + Electron

CodePilot 当前 UI 分两路（详见 ADR-003 与 ADR-005）：

- **TUI（终端）**：`@codepilot/tui` 基于 OpenTUI（`@opentui/core` + `@opentui/solid`）+ SolidJS 组件树（27 个 `.tsx`：App / ChatPanel / MessageList / InputBar / StatusBar / DiffViewer / CommandPalette / MarkdownRenderer / ToolCallView / SessionList / ConfirmDialog 等），原生 FFI 调用 Zig 编译的 dylib 实现 60fps 渲染。`packages/tui/src/renderer-detector.ts` 三态自适应：`ffi`（Node ≥ 26，需 `--experimental-ffi`）/ `bun-native`（Bun，内置 `bun:ffi`）/ `fallback`（基础 ANSI 降级，永不阻断启动）。
- **桌面**：`@codepilot/desktop` Electron 42+ 外壳，main 进程通过 `utilityProcess.fork` 内嵌 sidecar（非外部子进程）调用 `@codepilot/core`，renderer 复用 SolidJS 但走 DOM 渲染（非 TUI）。通信路径：renderer ↔ sidecar 走 HTTP fetch（localhost），renderer ↔ main 走 IPC。

`packages/tui/src/renderers/fallback.ts` 提供 fallback 降级渲染器（基础 ANSI），当 ffi/bun-native 不可用时由 `renderer-detector.ts` 选中，永不阻断启动。

---

## 数据持久化：Drizzle ORM + SQLite 25 表

CodePilot 使用 Drizzle ORM + libsql/SQLite 作为本地嵌入式存储。Schema 定义在 `@codepilot/db`（`packages/db/src/schema.ts`），按业务域拆分为 4 个子模块，共 25 张表：

| # | 表 | 模块 | 用途 |
|---|----|------|------|
| 1 | `session` | tables-session | 会话元信息 |
| 2 | `sessionMessage` | tables-session | 会话消息（user/assistant/system/tool） |
| 3 | `sessionFile` | tables-session | 会话文件附件 |
| 4 | `sessionPermission` | tables-session | 会话权限（三层安全审批） |
| 5 | `provider` | tables-provider | LLM Provider 配置 |
| 6 | `providerModel` | tables-provider | Provider 模型配置（token 上限/价格） |
| 7 | `tool` | tables-tool | 工具注册表（builtin + MCP + plugin） |
| 8 | `toolCall` | tables-tool | 工具调用记录（输入/输出/状态） |
| 9 | `authToken` | tables-misc | 认证令牌（API key / OAuth） |
| 10 | `authPermission` | tables-misc | 认证权限（令牌 → 工具/资源授权） |
| 11 | `config` | tables-misc | 配置项（key-value，全局默认） |
| 12 | `configOverride` | tables-misc | 配置覆盖（workspace/project/session 级） |
| 13 | `memory` | tables-misc | 记忆元信息（scope=project/general） |
| 14 | `memoryChunk` | tables-misc | 记忆分块（向量检索用，存 embedding） |
| 15 | `knowledgeBase` | tables-misc | 知识库（文档集合） |
| 16 | `knowledgeDoc` | tables-misc | 知识文档（属于某个知识库） |
| 17 | `auditLog` | tables-misc | 审计日志（三层安全事件 / 工具执行 / LLM 调用） |
| 18 | `telemetry` | tables-misc | 遥测数据（性能指标 / 使用统计） |
| 19 | `workspace` | tables-misc | 工作区（项目根目录 / 名称 / 元数据） |
| 20 | `scheduledTasks` | tables-misc | 定时任务（cron 调度） |
| 21 | `repomapCache` | tables-misc | RepoMap 符号提取缓存 |
| 22 | `contextHistory` | tables-misc | 上下文历史（压缩前快照） |
| 23 | `contextSnapshot` | tables-misc | 上下文快照（压缩后状态） |
| 24 | `event` | tables-misc | 通用事件流 |
| 25 | `savedPermission` | tables-misc | 已保存的审批决策（会话级自动批准） |

`DrizzleDbLive` / `makeDrizzleDbLive`（`packages/db/src/drizzle-db-service.ts:149`）通过 `Layer.scoped` + `Effect.acquireRelease` 管理 libsql client 生命周期；`SessionStoreLive`（`packages/core/src/session/store.ts:224`）依赖 `DrizzleDbService` 提供会话持久化（7 方法 via Drizzle ORM）。CLI 入口用 file-backed `DrizzleDbLive` 替代 in-memory `SessionStoreTestLive`（后者仅用于测试）。

约束：无裸 SQL 字符串 — 一律使用 Drizzle ORM；修改数据库 schema 前需确认。

---

## 插件系统

CodePilot 已具备插件系统（`packages/core/src/plugin/`）：

- `PluginRegistryService` / `PluginHostService` / `PluginService` 三个 `Context.Tag` Service（`service.ts`）
- `manifest.ts` — 插件清单 Schema（name / version / hooks / tools）
- `validation.ts` — 清单校验
- `registry.ts` — 注册表实现

插件可注册工具（`source: "plugin"` 写入 `tool` 表）与 Hook，通过 `PluginService.load(manifest)` + `execute(id, input)` 消费。MCP 工具（`source: "mcp"`）走单独的 `McpClientLive` 路径（`@codepilot/mcp` 包）。

---

## 不做什么（设计边界）

- **多用户 / 认证授权 / RBAC** — CodePilot 是单用户本地 CLI / 桌面
- **远程 / 分布式数据库** — 使用本地嵌入式 SQLite（libsql），不引入 PostgreSQL 等远程数据库
- **Kubernetes / 分布式部署** — 单进程架构（桌面为 Electron 单实例）
- **托管 SaaS 服务** — `@codepilot/server` 是纯 HTTP 框架，业务 Layer 由调用方注入，项目自身不运营托管服务
- **企业级合规审计 / SaaS 遥测后端** — `audit_log` 为本地 SQLite 留痕，无远程链路；Sentry / Langfuse / GrowthBook 等 SaaS 后端永久禁止（详见 ADR-001）；OTLP 仅 desktop/server 路径用户 opt-in 启用，CLI/TUI 永远 Noop

---

## 关键 ADR 索引（ADR-001 ~ ADR-011）

> 完整 ADR 索引见 [`docs/adr/README.md`](docs/adr/README.md)（区分 Active / Archived）。状态以各 ADR 文件"状态/Status"字段为准。

| 编号 | 决策 | 状态 |
|------|------|------|
| ADR-001 | 遥测后端分层：CLI/TUI Noop；desktop/server opt-in OTLP；SaaS 永禁 | Accepted (Implemented) |
| ADR-002 | Provider 流式接口使用 Effect.Stream + typed events | Accepted (Implemented) |
| ADR-003 | TUI 架构——OpenTUI + SolidJS | Accepted (Implemented) |
| ADR-004 | Effect-TS 全栈架构 | Accepted (Implemented) |
| ADR-005 | 桌面端策略——Electron | Accepted (Implemented) |
| ADR-006 | Effect v4 Beta 迁移评估（延后迁移） | Archived |
| ADR-007 | OpenTUI 0.4 终端能力支持评估 | Accepted (Implemented) |
| ADR-008 | 拆分 @codepilot/core 为多个领域子包 | Archived |
| ADR-009 | V1/V2 双轨工具收敛与 v2-bridge 占位修复 | Accepted (Implemented) |
| ADR-010 | TUI 插件体系与 UI kit 抽取评估 | Accepted (Implemented) |
| ADR-011 | 跨包 Context.Tag 重名模式 | Accepted (Implemented) |
