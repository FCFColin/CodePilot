# CodePilot CLI 系统架构文档

> **文档关系**：本文档是 CodePilot 的**实现指南（How & Where）**，描述包结构、模块细节、数据流与组件细节。
> 设计规范（What & Why）、原则与关键决策理由请见 [ARCHITECTURE.md](../ARCHITECTURE.md)。
> 详细决策记录见 [docs/adr/](adr/)。
>
> 最后更新：2026-07-08 | 版本：0.3.0（TS 迁移后）

---

> 定位说明：CodePilot 是一个**单用户本地优先的编码智能体**，支持 CLI / TUI / Electron 桌面三种入口，共享同一 Effect-TS 核心域。产品边界见 [docs/roadmap.md](roadmap.md)。

## 1. 系统架构总览

CodePilot 是 TypeScript + Effect-TS 编码智能体，采用 **Effect Layer 组合根**模式在 `packages/cli/src/app.ts` 的 `createApp` 中组装所有 Service，通过 `Context.Tag` 接口实现依赖注入，支持 12 个 LLM Provider 工厂、Drizzle ORM 持久化、OpenTUI 渲染与 Electron 桌面外壳。

### 1.1 整体架构图

```mermaid
graph TB
    subgraph Entries["入口层"]
        CLI[cli app.ts<br/>createApp 组合根 + REPL]
        DESKTOP[desktop main.ts<br/>Electron 42+ 外壳]
        CODEPILOT[codepilot<br/>单文件二进制发布]
    end

    subgraph TUI["TUI 层 (@codepilot/tui)"]
        SOLID[SolidJS 组件树<br/>22 个 .tsx]
        OTUI[OpenTUI 渲染器<br/>@opentui/core + @opentui/solid]
        FALLBACK[FallbackRenderer<br/>基础 ANSI 降级]
        LEGACY[legacy-ui<br/>Rich-style 降级产物]
        SOLID --> OTUI
        SOLID -.降级.-> FALLBACK
        LEGACY -.兼容.-> FALLBACK
    end

    subgraph Core["@codepilot/core 核心域"]
        LOOP[AgentLoopService<br/>Effect Stream tool-use 循环]
        REGISTRY[ToolRegistryService<br/>7 builtin + 9 advanced = 16 工具]
        SEC[Sandbox + CommandFilter<br/>+ ApprovalManager + PinnedDns]
        CTX[ContextService<br/>对话历史 + 四层压缩]
        SESS[SessionStore<br/>Drizzle SQLite 持久化]
        PROVIDERS[12 Provider 工厂<br/>OpenAI/Anthropic/Google/...]
        FAILOVER[FailoverProvider<br/>健康轮询 + 故障切换]
        MEM[MemoryService<br/>跨会话记忆 + 向量分块]
        SCHED[SchedulerService<br/>node-cron 定时任务]
        MCP[McpClientService<br/>MCP 服务器连接]
        REPOMAP[RepoMapService<br/>web-tree-sitter 仓库图]
        PLUGIN[PluginRegistryService<br/>+ PluginHostService]
        SKILL[SkillService<br/>技能加载]
        SUBAGENT[SubAgentOrchestrator<br/>子代理编排]
        TELM[TelemetryService<br/>Noop 默认 / 可注入]
    end

    subgraph LLM["@codepilot/llm"]
        LLM_BASE[OpenAI 兼容基类<br/>+ Anthropic 原生]
        CB[CircuitBreaker<br/>+ RateLimiter]
        SSE[SSE Stream 解析]
    end

    subgraph DB["持久化层"]
        DRIZZLE[DrizzleDbLive<br/>Layer.scoped + acquireRelease]
        SQLITE[(libsql/SQLite<br/>19 表)]
        DRIZZLE --> SQLITE
    end

    subgraph Layers["Effect Layer 装配"]
        GLOBALNODE[makeGlobalNode<br/>+ buildLayer 依赖图]
        APPBASE[AppBaseLive<br/>Logger+Config+Db+Telemetry]
    end

    %% 入口依赖
    CLI --> Core
    DESKTOP --> Core
    DESKTOP --> TUI
    CODEPILOT --> Core
    CLI --> TUI

    %% Core 内部装配
    LOOP --> REGISTRY & SEC & CTX & SESS & PROVIDERS & TELM
    REGISTRY --> MCP & SKILL & SUBAGENT & MEM & REPOMAP & SCHED
    SESS --> DRIZZLE
    PROVIDERS --> FAILOVER
    FAILOVER --> LLM_BASE & CB

    %% Layer 装配
    APPBASE --> DRIZZLE
    GLOBALNODE --> APPBASE
```

> **为什么用 Effect Layer 组合根？** 所有 Service 在 `createApp` 中通过 `Layer.merge` / `Layer.provide` 一次性显式组装，配置验证在此之前完成。测试时用 `*TestLive`（如 `SessionStoreTestLive`）替换任意 Service 无需框架支持。详见 [ARCHITECTURE.md](../ARCHITECTURE.md#为什么用-effect-ts-layer-而非依赖注入框架) 和 [ADR-012](adr/012-build-vs-reuse.md)。

### 1.2 组件职责速查

| 组件 | 源码路径 | 核心职责 |
|------|----------|----------|
| createApp（组合根） | `packages/cli/src/app.ts` | Effect Layer 组装所有 Service，REPL 入口，slash 命令分发 |
| AgentLoopService | `packages/core/src/agent/loop.ts` | agentic tool-use 循环：LLM 调用 → 工具执行 → 结果回传，返回 `Effect<Stream<AgentEvent>>` |
| Provider 工厂集 | `packages/core/src/provider/providers/index.ts` | 12 个 Provider 工厂（OpenAI/Anthropic/Google/Groq/Mistral/Azure/OpenRouter/Together/DeepSeek/Ollama/LMStudio/Mock） |
| FailoverProvider | `packages/core/src/provider/failover.ts` | 健康轮询 60s + 顺序故障切换 + retry + rateLimit + Queue.dropping 背压 |
| LLM 适配层 | `packages/llm/src/openai-compat.ts` / `anthropic.ts` | OpenAI 兼容基类 + Anthropic 原生实现 |
| ToolRegistryService | `packages/core/src/tool/registry.ts` / `service.ts` | 工具注册、查找、执行（7 builtin + 9 advanced = 16 工具） |
| ToolExecutor | `packages/core/src/tool/executor.ts` | 工具执行统一路径，接 CommandFilter + Sandbox 校验 |
| Sandbox | `packages/core/src/security/sandbox.ts` | 路径越界检查 + 命令黑/白名单校验 |
| CommandFilter | `packages/core/src/security/filter.ts` | 命令过滤（黑名单/白名单/交互式/提权） |
| ApprovalManager | `packages/core/src/security/approval.ts` | 用户审批交互（Y/N/A/YOLO 四选一） |
| PinnedDnsService | `packages/core/src/security/ssrf.ts` | SSRF 防护（DNS 钉扎） |
| ContextService | `packages/core/src/context/service.ts` | 对话历史维护，压缩阈值触发，token 计数 |
| 压缩策略 | `packages/core/src/context/strategies.ts` / `compress-llm.ts` | 四种压缩策略：summary / truncate / hybrid / layered |
| Tokenizer | `packages/core/src/context/tokenizer.ts` | web-tree-sitter + 估算 token 计数 |
| SessionStore | `packages/core/src/agent/session.ts` | 会话生命周期管理，Drizzle SQLite 持久化（`SessionStoreLive`） |
| DrizzleDbLive | `packages/core/src/db/drizzle-db-service.ts` | libsql client 生命周期（`Layer.scoped` + `acquireRelease`），19 表 schema |
| Schema（19 表） | `packages/core/src/db/schema.ts` | Drizzle SQLite 19 表定义（session/message/provider/tool/audit_log/...） |
| McpClientService | `packages/core/src/mcp/client.ts` | MCP 服务器连接管理（stdio / HTTP 传输） |
| MemoryService | `packages/core/src/memory/service.ts` | 跨会话记忆 + `memory_chunk` 向量分块 |
| SchedulerService | `packages/core/src/scheduler/layer.ts` | node-cron 定时任务（`SchedulerLiveFull`） |
| RepoMapService | `packages/core/src/repomap/service.ts` | web-tree-sitter 仓库结构图 + PageRank 排序 |
| PluginRegistryService | `packages/core/src/plugin/service.ts` | 插件清单注册 + 加载 + Hook 执行 |
| SkillService | `packages/core/src/skill/service.ts` | 技能加载（YAML frontmatter + 文件读取） |
| SubAgentOrchestrator | `packages/core/src/subagent/orchestrator.ts` | 子代理编排（递归 AgentLoop，限定 builtin 工具） |
| TelemetryService | `packages/core/src/telemetry/service.ts` | 遥测指标（`TelemetryNoopLive` 默认 no-op，可注入真实后端） |
| trace-context | `packages/core/src/telemetry/trace-context.ts` | `requestId` FiberRef 跨 fiber 传播 |
| Layer 装配 | `packages/core/src/layers/index.ts` / `layer-node.ts` | `makeGlobalNode` + `buildLayer` 依赖图自动装配 |
| TUI 渲染器 | `packages/tui/src/renderer-detector.ts` | 三态自适应：`ffi` / `bun-native` / `fallback` |
| SolidJS 组件 | `packages/tui/src/components/*.tsx` | 22 个 .tsx 组件（App/ChatPanel/MessageList/InputBar/StatusBar/DiffViewer/...） |
| Desktop main | `packages/desktop/src/main.ts` | Electron 主进程 + sidecar RPC 调用 core |
| sidecar-entry | `packages/desktop/src/sidecar-entry.ts` | Desktop sidecar 12 RPC handler（接入 core Service） |

---

## 2. Agent 循环数据流

### 2.1 核心循环流程图

```mermaid
sequenceDiagram
    participant User as 用户
    participant App as createApp (REPL)
    participant Loop as AgentLoopService
    participant Ctx as ContextService
    participant Prov as Provider/Failover
    participant Tool as ToolRegistryService
    participant Sec as Sandbox + Approval
    participant Hook as HookRegistry
    participant Sess as SessionStore
    participant Telm as TelemetryService

    User->>App: 输入 prompt
    App->>Loop: run(user_input) → Stream<AgentEvent>
    Loop->>Ctx: addMessage("user", input)
    Loop->>Ctx: getContext() [触发 maybeCompress]
    Ctx-->>Loop: context messages

    loop Agentic Tool-Use 循环 (Effect Stream)
        Loop->>Telm: setRequestId (FiberRef)
        Loop->>Prov: stream(context, tools)
        Prov-->>Loop: Stream<AgentEvent> (TextDelta/ThinkingDelta/ToolCall/Usage/Done)

        alt 无 ToolCall
            Loop-->>App: Stream 结束 (Done)
        else 有 ToolCall
            Loop->>Sec: sandbox.validatePath / validateCommand
            Loop->>Sec: approval.requestApproval
            Sec-->>Loop: 审批结果

            alt 审批通过
                Loop->>Tool: execute(name, input, ctx)
                Tool-->>Loop: ToolResult
                Loop->>Telm: recordToolCall()
                Loop->>Hook: triggerToolAfter (LintHook 等)
                Hook-->>Loop: shouldRetry? retryMessage

                alt Hook 触发重试
                    Loop->>Prov: stream (修复 lint 错误)
                    Prov-->>Loop: 修复后的 ToolCall
                    Loop->>Tool: execute (修复后的工具)
                end

                Loop->>Ctx: addMessage(tool_result)
                Loop->>Sess: persistMessage
            else 审批拒绝
                Loop->>Ctx: addMessage(拒绝结果)
            end
        end
    end

    Loop->>Telm: recordLlmCall()
    Loop->>Sess: save()
    Loop-->>App: Stream 结束
    App->>User: 显示结果
```

> **为什么用 Effect Stream + typed events（AgentEvent）而非回调？** 回调模式的嵌套深、错误传播复杂、无法表达"流结束"语义。Effect Stream 天然支持背压——消费者未拉取时生产者不继续推送，且与 Effect 的并发/中断/finalizer 语义无缝集成。详见 [ARCHITECTURE.md](../ARCHITECTURE.md#provider-接口为什么用-effect-stream--typed-events) 和 [ADR-016](adr/016-event-based-provider-streaming.md)。

### 2.2 关键数据结构

**AgentEvent 联合类型**（`packages/core/src/agent/types.ts`）：

```
AgentEvent = TextDelta | ThinkingDelta | ToolCall | ToolResult | Usage | Done | Error
```

| 事件 | 字段 | 用途 |
|------|------|------|
| TextDelta | text | 流式文本片段 |
| ThinkingDelta | text | 思考过程片段（DeepSeek/Anthropic） |
| ToolCall | id, name, arguments | 工具调用请求 |
| ToolResult | toolCallId, name, content, success | 工具执行结果 |
| Usage | inputTokens, outputTokens | token 用量统计 |
| Done | stopReason | 生成结束信号 |
| Error | message, cause | 错误事件（不中断流） |

**ToolResult**（`packages/core/src/tool/types.ts`）：

| 字段 | 类型 | 用途 |
|------|------|------|
| output | string | 成功时的结果文本 |
| isError | boolean | 是否为错误（不抛异常，由调用方判断） |
| metadata | Record \| undefined | 可选元数据 |

---

## 3. 安全校验流程

### 3.1 安全校验流程图

```mermaid
flowchart TD
    A[工具调用请求] --> B{操作类型判断}

    B -->|文件操作| C[Sandbox.validatePath]
    B -->|Shell 命令| D[Sandbox.validateCommand]
    B -->|网络请求| W[PinnedDnsService.pinnedFetch]
    B -->|其他| E[跳过沙箱校验]

    C --> C1{Null byte 检查}
    C1 -->|含 \\x00| REJECT1[拒绝: null byte]
    C1 -->|通过| C2{URL 编码绕过检查}
    C2 -->|双重解码不一致| C3[使用解码后路径]
    C2 -->|一致| C4[继续]
    C3 --> C4
    C4 --> C5{blocked_paths 检查}
    C5 -->|命中| REJECT2[拒绝: path is blocked]
    C5 -->|通过| C6{workspace 边界检查}
    C6 -->|逃逸| REJECT3[拒绝: path escapes workspace]
    C6 -->|通过| C7{write 操作敏感文件检查}
    C7 -->|敏感路径| REJECT4[拒绝: sensitive path]
    C7 -->|通过| PASS1[路径校验通过]

    D --> D1{重定向到 workspace 外?}
    D1 -->|是| REJECT5[拒绝: redirect outside workspace]
    D1 -->|否| D2[拆解链式命令]
    D2 --> D3{CommandFilter 逐段检查}
    D3 -->|黑名单命中| REJECT6[拒绝: blacklisted]
    D3 -->|白名单模式未命中| REJECT7[拒绝: not in whitelist]
    D3 -->|交互式命令| REJECT8[拒绝: interactive command]
    D3 -->|提权命令| REJECT9[拒绝: privilege escalation]
    D3 -->|通过| PASS2[命令校验通过]

    W --> W1{DNS 钉扎 + 私网检查}
    W1 -->|私网/保留段| REJECT11[拒绝: SSRF blocked]
    W1 -->|通过| PASS3[网络校验通过]

    PASS1 --> F{需要审批?}
    PASS2 --> F
    PASS3 --> F
    E --> F

    F -->|在 requireApprovalFor 中| G[ApprovalManager.requestApproval]
    F -->|不在| H[直接执行]

    G --> G1{YOLO 模式?}
    G1 -->|是| G2[自动批准]
    G1 -->|否| G3{会话级自动批准?}
    G3 -->|是| G2
    G3 -->|否| G4[显示审批面板<br/>Y/N/A/!]

    G4 -->|Y| G5[本次批准]
    G4 -->|N| REJECT10[用户拒绝]
    G4 -->|A| G6[会话级自动批准]
    G4 -->|!| G7[确认 YOLO 模式]

    G2 --> H
    G5 --> H
    G6 --> H
    G7 --> H

    H --> I[执行工具]
```

> **为什么三层嵌套而非纯黑名单？** 纯黑名单永远有新手法绕过（如 URL 编码）。Sandbox 兜底"技术上能不能做"，CommandFilter 过滤"显然不该做"，ApprovalManager 让用户决定"业务上该不该做"。三层各自独立，一层失守还有下一层。详见 [ARCHITECTURE.md](../ARCHITECTURE.md#安全性架构为什么不是纯黑名单)。

### 3.2 安全层级说明

| 层级 | 组件 | 防护目标 |
|------|------|----------|
| L1 路径沙箱 | `security/sandbox.ts` Sandbox.validatePath | 路径遍历、符号链接逃逸、敏感文件写入 |
| L2 命令沙箱 | `security/sandbox.ts` + `security/filter.ts` CommandFilter | 危险命令、链式注入、提权、交互式命令 |
| L3 用户审批 | `security/approval.ts` ApprovalManager | 写文件、编辑文件、执行命令需用户确认 |
| L4 SSRF 防护 | `security/ssrf.ts` PinnedDnsService | 私网/保留段 IP 钉扎，防内网探测 |
| L5 安全留痕 | `audit_log` 表（Drizzle） | 本地 SQLite 记录敏感操作（单用户本地，无合规防篡改链） |
| L6 熔断器 | `@codepilot/llm` CircuitBreaker + `provider/failover.ts` | Provider 不可用时快速失败 + 故障切换，防止级联故障 |

---

## 4. 工具与上下文系统

### 4.1 工具注册

工具分三源（写入 `tool` 表 `source` 字段）：

| 源 | 数量 | 装配路径 | 示例 |
|----|------|---------|------|
| `builtin` | 7 | `BuiltinToolsLayer` → `ToolRegistryLive`（`packages/core/src/tool/builtin/`） | read / write / edit / glob / grep / bash / fetch |
| `advanced` | 9 | `AdvancedToolsLayer` + 6 Service Live（`packages/core/src/tool/tools/`） | memory / repomap / mcp / skill / subagent / task / todo / web_fetch / web_search |
| `mcp` | 动态 | `McpClientLive` 连接 MCP 服务器后注册 | 由 MCP 服务器提供 |
| `plugin` | 动态 | `PluginRegistryService.load(manifest)` 注册 | 由插件清单声明 |

CLI 装配最终注册 **7 builtin + 9 advanced = 16 工具**（`packages/cli/src/app.ts` T4.2 修复后）。

### 4.2 上下文压缩策略

`ContextService`（`packages/core/src/context/service.ts`）在 `getContext()` 时检查 token 阈值，超过则触发 `maybeCompress`，由 `strategies.ts` 分派到四种策略：

| 策略 | 实现 | 适用场景 |
|------|------|---------|
| `truncate` | `strategies.ts` | 快速丢弃最早消息，信息损失大 |
| `summary` | `compress-llm.ts`（LLM 摘要） | 默认策略，保留变量名/路径/错误/设计决策 |
| `hybrid` | `strategies.ts` | 工具输出截断 + 对话摘要 |
| `layered` | `strategies.ts` | 四层渐进压缩（40%/60%/75%/88% 阈值） |

token 计数由 `tokenizer.ts`（web-tree-sitter + 估算）提供，详见 [ARCHITECTURE.md 上下文压缩章节](../ARCHITECTURE.md#上下文压缩为什么摘要优先于截断)。

### 4.3 插件系统

**有**。插件系统位于 `packages/core/src/plugin/`：

- `PluginRegistryService` / `PluginHostService` / `PluginService` 三个 `Context.Tag` Service（`service.ts`）
- `manifest.ts` 定义插件清单 Schema（name / version / hooks / tools）
- `validation.ts` 校验清单合法性
- `registry.ts` 维护已注册插件
- `packages/plugin/` 提供运行时入口（manifest 加载 / sandbox 隔离）

插件可注册工具（`source: "plugin"`）与 Hook，通过 `PluginService.load(manifest)` + `execute(id, input)` 消费。详见 [ARCHITECTURE.md 插件系统章节](../ARCHITECTURE.md#插件系统)。

---

## 5. 关键技术决策（ADR 摘要）

> 完整 ADR 索引（ADR-001 ~ ADR-028）见 [ARCHITECTURE.md](../ARCHITECTURE.md#关键-adr-索引adr-001--adr-028)。本节聚焦 ADR-015 ~ ADR-028（Python 末期至 TS 迁移定型期）。

| 编号 | 决策 | 状态 | 核心理由 |
|------|------|------|----------|
| ADR-015 | subprocess 调用 git 而非 GitPython | Accepted | TS 等价物为 simple-git，避免 GitPython 依赖膨胀 |
| ADR-016 | Provider 流式接口采用 async generator + typed events | Accepted | TS 迁移后等价物为 Effect Stream + AgentEvent 联合类型 |
| ADR-017 | 双格式记忆存储（JSON + SQLite） | Accepted | 兼容旧 JSON 记忆文件，新数据写入 `memory`/`memory_chunk` 表 |
| ADR-018 | RepoMap 使用 SQLite 缓存符号提取结果 | Accepted | web-tree-sitter 解析结果缓存到 SQLite，避免重复解析 |
| ADR-019 | filelock 跨进程文件锁同步 | Accepted | 多进程（CLI + Desktop sidecar）安全并发 |
| ADR-020 | 工具系统保留 ABC 尽管项目优先选择 Protocol | Accepted | TS 等价物为 `ToolDefinition` interface + `ToolRegistryService` |
| ADR-021 | TUI 演进方向——渐进增强而非引入 textual | Superseded by ADR-023 | Rich+PT 渐进增强路线被 OpenTUI/SolidJS 原生渲染取代 |
| ADR-022 | 运行时选型（Bun vs Node.js vs 双栈） | Accepted | Bun+Node 双栈：Bun 主进程 + Node 26 子进程承载 FFI |
| ADR-023 | OpenTUI 原生渲染器依赖策略 | Accepted | OpenTUI（@opentui/core + @opentui/solid）+ SolidJS，60fps 原生渲染，三态降级 |
| ADR-024 | 服务端架构选型（Effect-TS 全栈 vs 精简 TS） | Deferred | 服务端暂不实现，`@codepilot/server` 仅保留骨架 |
| ADR-025 | 客户端协议选型 | Accepted | Desktop sidecar RPC 协议定型 |
| ADR-026 | 桌面端策略选型（Electron vs Tauri vs 仅 TUI） | Accepted | 选 Electron 42+，复用 TS 全栈，无 Rust 依赖 |
| ADR-027 | 存储迁移策略（文件存储 → Drizzle SQLite 19 表） | Accepted | 19 表 Drizzle schema（session/message/provider/tool/audit_log/...），`DrizzleDbLive` scoped 生命周期 |
| ADR-028 | 测试基础设施迁移策略（pytest → bun:test，VCR 迁移） | Accepted | bun:test + 自实现 http-recorder（record/replay/passthrough 三态） |

> 早期 ADR（001-014）摘要见各 ADR 文件，多数为 Python 时代决策，TS 迁移后决策意图保留、技术载体已替换（详见 [ARCHITECTURE.md ADR 索引](../ARCHITECTURE.md#关键-adr-索引adr-001--adr-028)）。

---

## 6. 已知限制与未来扩展点

### 6.1 已知限制

| 限制 | 影响 | 当前缓解措施 |
|------|------|-------------|
| 单进程架构 | 无法水平扩展，单点故障 | FailoverProvider 故障切换，会话 Drizzle 持久化支持断点续跑 |
| 上下文窗口硬上限 | 超长对话压缩后信息丢失 | 四种压缩策略（含 layered），由 ContextService 统一分派 |
| MCP 同步连接 | 服务器断线需手动重连 | 连接失败时 log warning，不阻塞主流程 |
| 文件操作无原子性 | 写入中断可能产生半写文件 | UndoTracker 支持撤销，Git 自动提交提供版本回退 |
| Token 计数为估算 | web-tree-sitter 对非 OpenAI 模型精度有限 | 估算值用于压缩阈值判断，不影响功能正确性 |
| 审计日志本地存储 | 无远程备份，无防篡改链 | 单用户本地 SQLite 留痕，`audit_log` 表 |
| Windows 路径兼容 | 部分安全规则针对 Unix 设计 | path normalize 统一大小写，realpath 解析符号链接 |
| OpenTUI FFI 依赖 | Node < 26 无法用 native 渲染 | 三态降级（ffi/bun-native/fallback），fallback 永不阻断启动 |

### 6.2 未来扩展点

| 扩展点 | 当前状态 | 扩展方式 |
|--------|---------|---------|
| 新 Provider 接入 | 12 工厂（OpenAI/Anthropic/Google/Groq/Mistral/Azure/OpenRouter/Together/DeepSeek/Ollama/LMStudio/Mock） | 在 `packages/core/src/provider/providers/` 添加工厂，复用 `makeOpenAICompatProvider` / `makeAnthropicProvider` 基类 |
| 新工具注册 | 7 builtin + 9 advanced + MCP + plugin | 实现 `ToolDefinition` interface，注册到 `ToolRegistryService`（builtin/advanced）或经 plugin manifest |
| 新压缩策略 | summary/truncate/hybrid/layered | 在 `strategies.ts` 添加新策略，更新 `CompressionStrategy` 类型 |
| 新 Hook 类型 | LintHook / GitCommitHook | 实现 Hook 接口，注册到 `HookRegistry` |
| 多会话 | 单用户多会话（已支持） | `SessionStore` 支持多会话，`workspace` 表隔离工作区 |
| 远程审计后端 | 本地 SQLite `audit_log` | 添加远程 sink（HTTP/gRPC），保持 Service 接口不变 |
| 插件系统 | 有 | `PluginRegistryService` 已就位，扩展 manifest Schema 与 Hook 类型 |
| 服务端 | Deferred（ADR-024） | `@codepilot/server` 骨架已就位，待业务需求驱动实现 |

---

## 7. 相关文档

- [架构设计规范（ARCHITECTURE.md）](../ARCHITECTURE.md)
- [架构决策记录 (ADR)](adr/)
- [错误处理策略](error-handling-policy.md)
- [日志策略](logging-policy.md)
- [产品路线图](roadmap.md)
- [容量预算](capacity-budget.md)
