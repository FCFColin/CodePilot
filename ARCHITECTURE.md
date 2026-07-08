# CodePilot 架构设计文档

> **文档关系**：本文档是 CodePilot 的**设计规范（What & Why）**，定义核心设计原则与架构决策理由。
> [docs/architecture.md](docs/architecture.md) 是**实现指南（How & Where）**，描述包结构、模块细节与数据流。
> [docs/adr/](docs/adr/) 是**详细决策记录**，每条 ADR 展开一个具体技术决策的上下文、方案对比与后果。
> [docs/capacity-budget.md](docs/capacity-budget.md) 是**容量硬约束**，定义量化指标与降解策略。
> [docs/roadmap.md](docs/roadmap.md) 是**产品边界**，定义"做什么"和"明确不做"。
>
> 当本文档与 `docs/architecture.md` 出现重叠时，以本文档为准。

---

## 技术栈总览

CodePilot 已完成从 Python 到 TypeScript 的全栈迁移，当前技术栈：

| 层 | 技术选型 | 关键 ADR |
|----|---------|---------|
| 语言 | TypeScript 5.6 + ESM | ADR-022 / ADR-028 |
| 运行时 | Bun ≥ 1.3（主） + Node.js ≥ 26（含 Electron 内嵌）双栈 | ADR-022 |
| 函数式核心 | Effect-TS 3.21（Layer / Effect / Context / Schema / FiberRef） | ADR-024 |
| 数据库 | Drizzle ORM + libsql/SQLite（19 表） | ADR-027 |
| TUI 渲染器 | OpenTUI（@opentui/core + @opentui/solid）+ SolidJS 组件 | ADR-023 |
| 桌面外壳 | Electron 42+ | ADR-026 |
| 测试 | bun:test + 自实现 http-recorder（替代 VCR） | ADR-028 |

> **历史说明**：ADR-001 至 ADR-021 大多诞生于 Python 时代（Pydantic / structlog / Rich / prompt_toolkit / tenacity / httpx / tiktoken 等）。项目已完成 TS 迁移，其中 ADR-005 / ADR-011 已被 ADR-014 废弃，ADR-021 被 ADR-023 取代；其余早期 ADR 描述的决策**意图**仍有效（如自研 Agent、安全三层模型、上下文压缩），但**具体技术载体**已替换为 Effect-TS 等价物（见各 ADR 文件顶部"TS 迁移映射"备注，或本文档下方章节）。

---

## 包结构（Monorepo）

CodePilot 采用 Bun workspace monorepo，`packages/*` 下 10 个包：

| 包 | npm 名 | 职责 |
|----|--------|------|
| `packages/core` | `@codepilot/core` | 核心域：Agent Loop、工具、安全、上下文、会话、记忆、调度、Provider、Drizzle DB、遥测、插件 |
| `packages/llm` | `@codepilot/llm` | LLM 适配层：OpenAI 兼容 / Anthropic 原生 + 熔断 / 限流 / 故障切换 / SSE |
| `packages/cli` | `@codepilot/cli` | CLI 入口：`app.ts` 组合根、REPL、参数解析、控制台显示 |
| `packages/tui` | `@codepilot/tui` | TUI 层：SolidJS 组件树（22 个 .tsx）+ OpenTUI 渲染器 + legacy-ui 降级 |
| `packages/desktop` | `@codepilot/desktop` | Electron 桌面外壳：main/preload/renderer + sidecar + 自动更新 |
| `packages/schema` | `@codepilot/schema` | 跨包共享 Effect Schema（IPC / 持久化解码器） |
| `packages/sdk` | `@codepilot/sdk` | 对外 SDK 入口（程序化嵌入） |
| `packages/server` | `@codepilot/server` | 服务端入口（ADR-024 Deferred，骨架已就位） |
| `packages/plugin` | `@codepilot/plugin` | 插件运行时入口（manifest 加载 / sandbox） |
| `packages/codepilot` | `codepilot` | 终端用户发布包（`codepilot` 可执行二进制，单文件 bun build） |

依赖方向：`cli` / `desktop` / `codepilot` → `core` + `llm` + `tui`；`core` → `llm`；`schema` / `sdk` / `server` / `plugin` 为叶节点或薄封装。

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

**详见** [ADR-012: Agent 核心自研 vs 复用开源框架](docs/adr/012-build-vs-reuse.md)

---

## 为什么用 Effect-TS Layer 而非依赖注入框架

CodePilot 采用 **Effect-TS Layer** 模式在 `packages/cli/src/app.ts` 的 `createApp` 中显式装配所有依赖（AgentLoop / ToolRegistry / SessionStore / Telemetry 等），通过 `Layer.merge` / `Layer.provide` / `Layer.provideMerge` 组装运行时 Layer 图。

| 替代方案 | 排除理由 |
|---------|----------|
| **DI 框架**（如 Inversify / tsyringe） | 引入额外复杂度，对单进程 CLI/桌面项目过度设计；Effect Layer 已内建依赖图、scoped 生命周期、自动 finalizer，能力更强 |
| **全局单例** | 阻止测试替换（无法 mock），且违反"统一入口"原则 |
| **延迟初始化** | 错误延迟到运行时才暴露（如配置缺失应 fail-fast） |

Effect-TS Layer 的核心范式：

- **`Layer.scoped` + `Effect.acquireRelease`** — 资源生命周期管理。`DrizzleDbLive`（`packages/core/src/db/drizzle-db-service.ts:82`）用此模式包裹 `createClient({url})`，scope 关闭时自动 `client.close()`，避免连接泄漏（Task 1.2 P0 修复）。`MemoryLive` / `SchedulerLive` / `RepoMapLive` 同样采用。
- **`Context.Tag`** — Service 标识。每个 Service（如 `SessionStore`、`ToolRegistryService`、`TelemetryService`、`PluginRegistryService`）用 `Context.Tag("Name")<Self, Interface>()` 声明，通过 `Effect.gen` + `yield*` 获取。
- **`makeGlobalNode` + `buildLayer`** — 依赖图自动装配（`packages/core/src/layers/layer-node.ts`，对齐 OpenCode 上游范式）。`AppBaseNode` / `AppWithFailoverNode` 显式声明 deps，`buildLayer(node)` DFS 收集传递依赖并合并。
- **`FiberRef`** — 跨 fiber 传播的上下文。`requestId` FiberRef（`packages/core/src/telemetry/trace-context.ts`）在 Agent Loop 每次迭代生成并传播，供 `audit_log` / 遥测关联。

组合根的好处：
- 所有依赖在启动时一次性组装，配置验证在此之前已完成
- 测试时用 `*TestLive`（如 `SessionStoreTestLive`）替换任意 Service，无需框架支持
- 新增依赖时只需修改一个位置（`createApp`），变更影响范围明确

**装配实例**（`packages/cli/src/app.ts:405-414`，Task 1.1 + 1.3 修复后）：

```
const drizzleDbLayer = makeDrizzleDbLive({ url: resolveCliDbUrl() })
const fullLayer = Layer.merge(
  agentLayer,
  Layer.merge(
    Layer.provide(SessionStoreLive, drizzleDbLayer),  // file-backed SQLite 持久化
    TelemetryNoopLive,                                  // CLI 无 OTLP 后端, no-op 降级
  ),
)
```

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

三层嵌套的设计哲学：
- **Sandbox**（`packages/core/src/security/sandbox.ts`）兜底"能不能做"（技术可行性）
- **CommandFilter**（`packages/core/src/security/filter.ts`）过滤"显然不该做"（比如 `rm -rf /`）
- **ApprovalManager**（`packages/core/src/security/approval.ts`）让用户决定"该不该做"（业务合理性）

三层各自独立，一层失守还有下一层兜底。另加 `PinnedDnsService`（`packages/core/src/security/ssrf.ts`）防 SSRF，`Ruleset`/`Evaluator` 做声明式策略。

**详见** [docs/architecture.md 第 3 节](docs/architecture.md#3-安全校验流程)

---

## Provider 接口：为什么用 Effect Stream + typed events

Provider 的 `generate` / `stream` 返回 `Effect.Stream<AgentEvent>`，通过 `Stream.runForEach` 消费。

选择这个方案的理由：

| 方案 | 排除理由 |
|------|---------|
| **回调函数** `on_text=..., on_tool=...` | 嵌套深、错误传播复杂、无法表达"流结束"语义 |
| **Queue-based** | 单消费者场景过度设计，引入额外任务管理 |
| **直接返回完整响应** | 无法流式显示，用户体验差 |
| **透传 SDK Stream 对象** | 泄露 Provider 实现细节，与 Anthropic 不兼容 |

12 个 Provider 工厂（`packages/core/src/provider/providers/index.ts`）：OpenAI、Anthropic、Google、Groq、Mistral、Azure、OpenRouter、Together、DeepSeek、Ollama、LMStudio、Mock。底层由 `@codepilot/llm`（`packages/llm/src`）提供 OpenAI 兼容基类与 Anthropic 原生实现，配 `FailoverProvider`（健康轮询 60s + 顺序故障切换 + retry + rateLimit + Queue.dropping 背压）。

**详见** [ADR-016: Provider 流式接口采用 async generator + typed events](docs/adr/016-event-based-provider-streaming.md)（TS 迁移后等价物为 Effect Stream）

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

实现见 `packages/core/src/context/`（`service.ts` / `strategies.ts` / `compress-llm.ts` / `tokenizer.ts`），token 计数由 web-tree-sitter + 估算组合提供（替代 Python 时代的 tiktoken，见 ADR-007）。

**详见** [docs/architecture.md 第 4 节](docs/architecture.md#4-工具与上下文系统) 和 `packages/core/src/context/strategies.ts`

---

## UI 架构：OpenTUI + SolidJS + Electron

CodePilot 当前 UI 分两路：

- **TUI（终端）**：`@codepilot/tui` 基于 OpenTUI（`@opentui/core` + `@opentui/solid`）+ SolidJS 组件树（22 个 `.tsx`：App / ChatPanel / MessageList / InputBar / StatusBar / DiffViewer / CommandPalette / MarkdownRenderer / ToolCallView 等），原生 FFI 调用 Zig 编译的 dylib 实现 60fps 渲染。`packages/tui/src/renderer-detector.ts` 三态自适应：`ffi`（Node ≥ 26）/ `bun-native`（Bun）/ `fallback`（基础 ANSI 降级，永不阻断启动）。
- **桌面**：`@codepilot/desktop` Electron 42+ 外壳，main 进程通过 sidecar RPC 调用 `@codepilot/core`，renderer 复用 TUI SolidJS 组件或独立 Web 渲染。

历史路径：Python 时代用 Rich + prompt_toolkit（ADR-008），后评估"渐进增强式 TUI"（ADR-021），最终在 TS 迁移中转向 OpenTUI/SolidJS（ADR-023 取代 ADR-021）。`packages/tui/src/legacy-ui/` 保留 Rich-style 降级渲染产物（`display.ts` / `panels.ts` / `live-panel.ts`）供 fallback 模式使用。

**详见** [ADR-023: OpenTUI 原生渲染器依赖策略](docs/adr/023-opentui-native-renderer.md) 和 [ADR-026: 桌面端策略选型](docs/adr/026-desktop-strategy.md)

---

## 数据持久化：Drizzle ORM + SQLite 19 表

CodePilot 已从 Python 时代的 JSONL 文件存储迁移到 Drizzle ORM + libsql/SQLite（ADR-027）。`packages/core/src/db/schema.ts` 定义 19 张表：

| # | 表 | 用途 |
|---|----|------|
| 1 | `session` | 会话元信息 |
| 2 | `session_message` | 会话消息（user/assistant/system/tool） |
| 3 | `session_file` | 会话文件附件 |
| 4 | `session_permission` | 会话权限（三层安全审批） |
| 5 | `provider` | LLM Provider 配置 |
| 6 | `provider_model` | Provider 模型配置（token 上限/价格） |
| 7 | `tool` | 工具注册表（builtin + MCP + plugin） |
| 8 | `tool_call` | 工具调用记录（输入/输出/状态） |
| 9 | `auth_token` | 认证令牌（API key / OAuth） |
| 10 | `auth_permission` | 认证权限（令牌 → 工具/资源授权） |
| 11 | `config` | 配置项（key-value，全局默认） |
| 12 | `config_override` | 配置覆盖（workspace/project/session 级） |
| 13 | `memory` | 记忆元信息（scope=project/general） |
| 14 | `memory_chunk` | 记忆分块（向量检索用，存 embedding） |
| 15 | `knowledge_base` | 知识库（文档集合） |
| 16 | `knowledge_doc` | 知识文档（属于某个知识库） |
| 17 | `audit_log` | 审计日志（三层安全事件 / 工具执行 / LLM 调用） |
| 18 | `telemetry` | 遥测数据（性能指标 / 使用统计） |
| 19 | `workspace` | 工作区（项目根目录 / 名称 / 元数据） |

`DrizzleDbLive`（`packages/core/src/db/drizzle-db-service.ts`）通过 `Layer.scoped` + `Effect.acquireRelease` 管理 libsql client 生命周期；`SessionStoreLive`（`packages/core/src/agent/session.ts:188`）依赖 `DrizzleDbService` 提供会话持久化（Task 1.1 修复后 CLI 入口已用 file-backed `DrizzleDbLive` 替代 in-memory `SessionStoreTestLive`）。

**详见** [ADR-027: 存储迁移策略](docs/adr/027-storage-migration.md)

---

## 插件系统

CodePilot 已具备插件系统（`packages/core/src/plugin/`）：

- `PluginRegistryService` / `PluginHostService` / `PluginService` 三个 `Context.Tag` Service（`service.ts`）
- `manifest.ts` — 插件清单 Schema（name / version / hooks / tools）
- `validation.ts` — 清单校验
- `registry.ts` — 注册表实现
- `packages/plugin/` — 插件运行时入口（manifest 加载 / sandbox）

插件可注册工具（`source: "plugin"` 写入 `tool` 表）与 Hook，通过 `PluginService.load(manifest)` + `execute(id, input)` 消费。MCP 工具（`source: "mcp"`）走单独的 `McpClientLive` 路径。

---

## 不做什么（设计边界）

- **多用户 / 认证授权 / RBAC** — CodePilot 是单用户本地 CLI / 桌面
- **远程 / 分布式数据库** — 使用本地嵌入式 SQLite（libsql），不引入 PostgreSQL 等远程数据库
- **Kubernetes / 分布式部署** — 单进程架构（桌面为 Electron 单实例）
- **托管 SaaS 服务** — 服务端（`@codepilot/server`）当前 Deferred（ADR-024），仅保留骨架
- **企业级合规审计** — `audit_log` 为本地 SQLite 留痕，无远程链路（详见 ADR-014）

---

## 关键 ADR 索引（ADR-001 ~ ADR-028）

> 状态以各 ADR 文件"状态/Status"字段为准。ADR-001~014 多为 Python 时代决策，TS 迁移后决策意图保留、技术载体已替换；ADR-015~021 为 Python 末期至 TS 迁移过渡期；ADR-022~028 为 TS+Effect+OpenTUI 架构定型期。

| 编号 | 决策 | 状态 |
|------|------|------|
| ADR-001 | Pydantic v2 替代 dataclasses | 已采纳（TS 等价：Effect Schema） |
| ADR-002 | structlog 替代 stdlib logging | 已采纳（TS 等价：Effect Logger） |
| ADR-003 | Protocol 替代 ABC 做依赖注入 | 已采纳（TS 等价：Context.Tag Interface） |
| ADR-004 | tenacity 做异步重试 | 已采纳（TS 等价：Effect Schedule） |
| ADR-005 | OpenTelemetry 做可观测性 | Superseded by ADR-014 |
| ADR-006 | httpx 作为 HTTP 客户端 | 已采纳（TS 等价：@effect/platform HttpClient） |
| ADR-007 | tiktoken 进行 Token 计数 | 已采纳（TS 等价：web-tree-sitter + 估算） |
| ADR-008 | Rich + Prompt Toolkit 构建 CLI 界面 | 已采纳（Python 时代历史决策） |
| ADR-009 | Tree-sitter 进行代码解析 | 已采纳（TS 等价：web-tree-sitter） |
| ADR-010 | JSONL 格式存储审计日志 | 已采纳（TS 迁移：audit_log 表，ADR-027） |
| ADR-011 | prometheus_client 进行指标采集 | Superseded by ADR-014 |
| ADR-012 | Agent 核心自研 vs 复用成熟开源框架 | 已采纳 |
| ADR-013 | AgentLoop 迁移到成熟框架的可行性评估 | Accepted（决策：暂不迁移，保持自研） |
| ADR-014 | 精简为本地 CLI，移除企业级设施 | 已采纳 |
| ADR-015 | 通过 subprocess 调用 git 命令而非 GitPython | Accepted（TS 等价：simple-git） |
| ADR-016 | Provider 流式接口采用 async generator + typed events | Accepted（TS 等价：Effect Stream） |
| ADR-017 | 双格式记忆存储（JSON + SQLite） | Accepted |
| ADR-018 | RepoMap 使用 SQLite 缓存符号提取结果 | Accepted |
| ADR-019 | filelock 跨进程文件锁同步 | Accepted |
| ADR-020 | 工具系统保留 ABC 尽管项目优先选择 Protocol | Accepted（TS 等价：ToolDefinition interface） |
| ADR-021 | TUI 演进方向——渐进增强而非引入 textual | Superseded by ADR-023 |
| ADR-022 | 运行时选型（Bun vs Node.js vs 双栈） | Accepted |
| ADR-023 | OpenTUI 原生渲染器依赖策略 | Accepted |
| ADR-024 | 服务端架构选型（Effect-TS 全栈 vs 精简 TS） | Deferred（推迟实现） |
| ADR-025 | 客户端协议选型 | Accepted |
| ADR-026 | 桌面端策略选型（Electron vs Tauri vs 仅 TUI） | Accepted |
| ADR-027 | 存储迁移策略（文件存储 → Drizzle SQLite 19 表） | Accepted |
| ADR-028 | 测试基础设施迁移策略（pytest → bun:test，VCR 迁移） | Accepted |

完整清单见 [docs/adr/](docs/adr/)。
