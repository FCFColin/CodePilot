# CodePilot CLI 系统架构文档

> **文档关系**：本文档是 CodePilot 的**实现指南（How & Where）**，描述模块结构、数据流与组件细节。
> 设计规范（What & Why）、原则与关键决策理由请见 [ARCHITECTURE.md](../ARCHITECTURE.md)。
> 详细决策记录见 [docs/adr/](adr/)。
>
> 最后更新：2026-07-05 | 版本：0.2.0

---

> 定位说明：CodePilot 是一个**单用户、单进程的本地终端编码智能体 CLI**。
> 本文档只描述本地 CLI 的实际架构。产品边界见 [docs/roadmap.md](roadmap.md)。

## 1. 系统架构总览

CodePilot 是一个终端 AI 编码智能体，采用**组合根（Composition Root）**模式在 `App` 类中组装所有组件，通过 Protocol 接口实现依赖注入，支持 OpenAI 兼容和 Anthropic 两种 LLM 后端。

### 1.1 整体架构图

```mermaid
graph TB
    subgraph CLI["CLI 入口层"]
        CLI_MAIN[cli.py<br/>argparse 命令行解析]
        APP[App<br/>组合根 / REPL 主循环]
    end

    subgraph Agent["Agent 核心层"]
        LOOP[AgentLoop<br/>agentic tool-use 循环]
        LOOP_DET[LoopDetector<br/>循环检测器]
    end

    subgraph Provider["Provider 抽象层"]
        BASE[BaseProvider<br/>ABC 抽象基类]
        OPENAI[OpenAICompatProvider<br/>OpenAI 兼容后端]
        ANTHROPIC[AnthropicProvider<br/>Anthropic 原生后端]
        BASE --> OPENAI
        BASE --> ANTHROPIC
    end

    subgraph Tools["工具层"]
        REGISTRY[ToolRegistry<br/>工具注册表]
        BASETOOL[BaseTool ABC]
        READ[read_file]
        WRITE[write_file]
        EDIT[edit_file]
        LIST[list_files]
        SHELL[shell_exec]
        SEARCH[search_code]
        DIAG[diagnose]
        PLAN[plan]
        WEB[web_fetch]
        CTX[get_context]
        BASETOOL --> READ & WRITE & EDIT & LIST & SHELL & SEARCH & DIAG & PLAN & WEB & CTX
        TRACKED[TrackedToolWrapper<br/>撤销追踪 + Git 自动提交]
        MCP_WRAP[MCPToolWrapper<br/>MCP 工具适配]
    end

    subgraph Security["安全层"]
        SANDBOX[Sandbox<br/>路径 + 命令沙箱]
        FILTER[CommandFilter<br/>黑名单/白名单]
        APPROVAL[ApprovalManager<br/>用户审批 / YOLO 模式]
    end

    subgraph Context["上下文管理层"]
        CTX_MGR[ContextManager<br/>对话历史 + 压缩触发]
        COMPRESSOR[ContextCompressor<br/>summary/truncate/hybrid]
        LAYERED[LayeredCompressor<br/>分层压缩]
        COUNTER[TokenCounter<br/>tiktoken 计数]
    end

    subgraph Session["会话持久化"]
        SESS_MGR[SessionManager]
        SESS_STORE[SessionStorage<br/>JSON 单文件持久化]
        SESS_EXPORT[SessionExporter<br/>Markdown/JSON 导出]
    end

    subgraph Infra["基础设施层"]
        CONFIG[Config<br/>Pydantic v2 BaseSettings]
        LOG[logging_config<br/>structlog JSON 日志]
        AUDIT[AuditLogger<br/>轻量本地 JSONL 安全留痕]
        RESILIENCE[resilience.py<br/>aiobreaker 工厂 + tenacity 重试]
        LIMITER[aiolimiter<br/>AsyncLimiter 节流（组合根注入）]
        COST[CostTracker<br/>费用追踪]
    end

    subgraph Extensions["扩展子系统"]
        GIT[GitManager<br/>自动提交 / 撤销]
        HOOKS[HookRegistry<br/>Lint / GitCommit 钩子]
        MCP[MCPClientManager<br/>MCP 服务器连接]
        MEMORY[MemoryManager<br/>跨会话记忆]
        REPOMAP[RepoMapper<br/>tree-sitter 仓库结构]
        UNDO[UndoTracker<br/>文件操作撤销栈]
    end

    subgraph UI["UI 层"]
        DISPLAY[DisplayManager<br/>UICallback 实现]
        BANNER[banner.py]
        DIFF[diff_view.py]
    end

    %% 组装关系
    CLI_MAIN --> APP
    APP --> LOOP & PROVIDER_LAY[Provider 层] & REGISTRY & SANDBOX & APPROVAL & CTX_MGR & DISPLAY & SESS_MGR & GIT & HOOKS & MCP & MEMORY & UNDO & COST
    LOOP --> BASE & CTX_MGR & REGISTRY & SANDBOX & APPROVAL & DISPLAY & SESS_MGR & HOOKS & REPOMAP

    %% 工具包装
    REGISTRY --> TRACKED --> WRITE & EDIT
    REGISTRY --> MCP_WRAP

    %% 安全链
    SANDBOX --> FILTER

    %% 上下文压缩
    CTX_MGR --> COMPRESSOR & LAYERED
    COMPRESSOR --> COUNTER & BASE

    %% 配置驱动
    CONFIG -.-> APP
```

> **为什么用组合根模式？** 所有依赖在 `App.__init__` 中一次性显式组装，配置验证在此之前完成。测试时用 `MagicMock` 替换任意组件无需框架支持。详见 [ARCHITECTURE.md](../ARCHITECTURE.md#为什么用组合根模式而非依赖注入框架) 和 [ADR-012](adr/012-build-vs-reuse.md)。

### 1.2 组件职责速查

| 组件 | 源码路径 | 核心职责 |
|------|----------|----------|
| App | `app.py` | 组合根，组装所有组件，REPL 主循环，slash 命令分发 |
| AgentLoop | `agent/loop.py` | agentic tool-use 循环：LLM 调用 → 工具执行 → 结果回传 |
| BaseProvider | `providers/base.py` | LLM 后端抽象，定义 AgentEvent 流式接口 |
| ToolRegistry | `tools/registry.py` | 工具注册、查找、格式转换（OpenAI/Anthropic） |
| Sandbox | `security/sandbox.py` | 路径越界检查 + 命令黑/白名单校验 |
| ApprovalManager | `security/approval.py` | 用户审批交互（Y/N/A/YOLO 四选一） |
| ContextManager | `context/manager.py` | 对话历史维护，压缩阈值触发，token 计数 |
| ContextCompressor | `context/compressor.py` | 三种压缩策略：summary / truncate / hybrid |
| Config | `config.py` | Pydantic v2 BaseSettings，三级覆盖：CLI > ENV > YAML |
| SessionManager | `session/manager.py` | 会话生命周期管理，消息与工具调用持久化 |
| MCPClientManager | `mcp/client.py` | MCP 服务器连接管理（stdio / HTTP 传输） |
| make_circuit_breaker | `resilience.py` | `aiobreaker.CircuitBreaker` 工厂，provider 自持熔断 |
| AuditLogger | `audit.py` | 轻量本地 JSONL 安全留痕（单用户本地，无合规链） |

---

## 2. Agent 循环数据流

### 2.1 核心循环流程图

```mermaid
sequenceDiagram
    participant User as 用户
    participant App as App (REPL)
    participant Loop as AgentLoop
    participant Ctx as ContextManager
    participant Prov as Provider
    participant Tool as ToolRegistry
    participant Sec as Sandbox + Approval
    participant Hook as HookRegistry
    participant Sess as SessionManager

    User->>App: 输入 prompt
    App->>Loop: run(user_input)
    Loop->>Ctx: add_message("user", input)
    Loop->>Ctx: get_context() [触发 maybe_compress]
    Ctx-->>Loop: context messages

    loop Agentic Tool-Use 循环
        Loop->>Prov: chat(context, tools, stream=True)
        Prov-->>Loop: AgentEvent 流 (TextDelta/ThinkingDelta/ToolCall/Usage/Done)

        alt 无 ToolCall
            Loop-->>App: 返回最终文本
        else 有 ToolCall
            Loop->>Sec: sandbox.validate_path / validate_command
            Loop->>Sec: approval.request_approval
            Sec-->>Loop: 审批结果

            alt 审批通过
                Loop->>Tool: execute(arguments, sandbox, approval)
                Tool-->>Loop: ToolResult
                Loop->>Hook: trigger_tool_after (LintHook 等)
                Hook-->>Loop: should_retry? retry_message

                alt Hook 触发重试
                    Loop->>Prov: chat (修复 lint 错误)
                    Prov-->>Loop: 修复后的 ToolCall
                    Loop->>Tool: execute (修复后的工具)
                end

                Loop->>Ctx: add_message(tool_result)
                Loop->>Sess: record_tool_call
            else 审批拒绝
                Loop->>Ctx: add_message(拒绝结果)
            end
        end
    end

    Loop->>Sess: save()
    Loop-->>App: 返回最终文本
    App->>User: 显示结果
```

> **为什么用 async generator + typed events（AgentEvent）而非回调？** 回调模式的嵌套深、错误传播复杂、无法表达"流结束"语义。async generator 天然支持背压——消费者未调用 `__anext__` 时生产者不继续推送。详见 [ARCHITECTURE.md](../ARCHITECTURE.md#provider-接口为什么用-async-generator--typed-events) 和 [ADR-016](adr/016-event-based-provider-streaming.md)。

### 2.2 关键数据结构

**AgentEvent 联合类型**（`providers/base.py`）：

```
AgentEvent = TextDelta | ThinkingDelta | ToolCall | Usage | Done
```

| 事件 | 字段 | 用途 |
|------|------|------|
| TextDelta | text | 流式文本片段 |
| ThinkingDelta | text | 思考过程片段（DeepSeek/Anthropic） |
| ToolCall | id, name, arguments | 工具调用请求 |
| Usage | input_tokens, output_tokens | token 用量统计 |
| Done | stop_reason | 生成结束信号 |

**ToolResult**（`tools/registry.py`）：

| 字段 | 类型 | 用途 |
|------|------|------|
| success | bool | 操作是否成功 |
| data | str | 成功时的结果文本 |
| error | str \| None | 失败时的错误信息 |
| metadata | dict \| None | 可选元数据 |

---

## 3. 安全校验流程

### 3.1 安全校验流程图

```mermaid
flowchart TD
    A[工具调用请求] --> B{操作类型判断}

    B -->|文件操作| C[Sandbox.validate_path]
    B -->|Shell 命令| D[Sandbox.validate_command]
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

    PASS1 --> F{需要审批?}
    PASS2 --> F
    E --> F

    F -->|在 require_approval_for 中| G[ApprovalManager.request_approval]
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
| L1 路径沙箱 | Sandbox.validate_path | 路径遍历、符号链接逃逸、敏感文件写入 |
| L2 命令沙箱 | Sandbox.validate_command + CommandFilter | 危险命令、链式注入、提权、交互式命令 |
| L3 用户审批 | ApprovalManager | 写文件、编辑文件、执行命令需用户确认 |
| L4 安全留痕 | AuditLogger | 本地 JSONL 记录敏感操作（单用户本地，无合规防篡改链） |
| L5 熔断器 | aiobreaker.CircuitBreaker | Provider 不可用时快速失败，防止级联故障 |

---

## 4. 关键技术决策（ADR 摘要）

| 编号 | 决策 | 状态 | 核心理由 |
|------|------|------|----------|
| ADR-001 | Pydantic v2 替代 dataclasses | 已采纳 | 运行时校验、SecretStr 密钥保护、BaseSettings 环境变量自动绑定、JSON Schema 生成 |
| ADR-002 | structlog 替代 stdlib logging | 已采纳 | 结构化 JSON 日志、contextvars 自动注入 request_id、开发/生产双渲染器 |
| ADR-003 | Protocol 替代 ABC 做依赖注入 | 已采纳 | 结构子类型（鸭子类型兼容）、无需显式继承、runtime_checkable 支持运行时检查 |
| ADR-004 | tenacity 做异步重试 | 已采纳 | 声明式重试策略、指数退避、可组合的停止/重试条件、原生 async 支持 |
| ADR-005 | OpenTelemetry 做可观测性 | 已废弃 | 被 ADR-014 取代：精简本地 CLI 不需要分布式追踪 |
| ADR-011 | prometheus_client 指标采集 | 已废弃 | 被 ADR-014 取代：本地单进程不需要常驻指标端口 |
| ADR-012 | Agent 核心自研 vs 复用开源框架 | 已采纳 | 差异化能力（沙箱/审批/压缩）自研，弹性原语已替换为 aiobreaker/aiolimiter |
| ADR-013 | AgentLoop 迁移评估 | 调研结论 | 暂不迁移，保持自研；优先内部模块化拆分 |
| ADR-014 | 精简为本地 CLI，移除企业级设施 | 已采纳 | 移除 Prometheus/OTel/合规审计，自研熔断/限流替换为 aiobreaker/aiolimiter |

> 详细内容见 `docs/adr/` 目录下各 ADR 文件（001-014）。

---

## 5. 已知限制与未来扩展点

### 5.1 已知限制

| 限制 | 影响 | 当前缓解措施 |
|------|------|-------------|
| 单进程架构 | 无法水平扩展，单点故障 | 熔断器快速失败，会话持久化支持断点续跑 |
| 上下文窗口硬上限 | 超长对话压缩后信息丢失 | 四种压缩策略（含 layered），由 ContextCompressor 统一分派 |
| MCP 同步连接 | 服务器断线需手动重连 | 连接失败时 log warning，不阻塞主流程 |
| 文件操作无原子性 | 写入中断可能产生半写文件 | UndoTracker 支持撤销，Git 自动提交提供版本回退 |
| Token 计数为估算 | tiktoken 对非 OpenAI 模型精度有限 | 估算值用于压缩阈值判断，不影响功能正确性 |
| 审计日志本地存储 | 无远程备份，无防篡改链 | 单用户本地安全留痕，append JSONL，目录权限 0o700 |
| Windows 路径兼容 | 部分安全规则针对 Unix 设计 | os.path.normcase 统一大小写，realpath 解析符号链接 |

### 5.2 未来扩展点

| 扩展点 | 当前状态 | 扩展方式 |
|--------|---------|---------|
| 新 Provider 接入 | 仅 OpenAI/Anthropic | 继承 BaseProvider，实现 chat/native_tools/tool_result_role 等抽象 |
| 新工具注册 | 10 个内置 + MCP | 继承 BaseTool，实现 get_parameters/execute，注册到 ToolRegistry |
| 新压缩策略 | summary/truncate/hybrid/layered | 在 ContextCompressor 中添加新方法，更新 CompressionStrategy Literal |
| 新 Hook 类型 | LintHook / GitCommitHook | 继承 HookProtocol，注册到 HookRegistry |
| 多用户/多会话 | 单用户单会话 | SessionStorage 支持多会话，App 需添加会话切换逻辑 |
| 远程审计后端 | 本地 JSONL | AuditLogger 添加远程 sink（HTTP/gRPC），保持接口不变 |
| 插件系统 | 无 | 基于 MCP 协议扩展，或引入 Python entry_points 插件机制 |

---

## 6. 相关文档

- [错误处理策略](error-handling-policy.md)
- [日志策略](logging-policy.md)
- [架构决策记录 (ADR)](adr/)
- [产品路线图](roadmap.md)
