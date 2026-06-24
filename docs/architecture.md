# CodePilot CLI 系统架构文档

> 最后更新：2026-06-23 | 版本：0.2.0

---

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
        AUDIT[AuditLogger<br/>合规审计通道]
        RESILIENCE[resilience.py<br/>熔断器 + tenacity 重试]
        TELEMETRY[telemetry.py<br/>OpenTelemetry 可选追踪]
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
| CircuitBreakerWrapper | `resilience.py` | 三态熔断器（CLOSED → OPEN → HALF_OPEN） |
| AuditLogger | `audit.py` | 独立 JSONL 审计通道，SOC2/PCI-DSS 合规 |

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

### 3.2 安全层级说明

| 层级 | 组件 | 防护目标 |
|------|------|----------|
| L1 路径沙箱 | Sandbox.validate_path | 路径遍历、符号链接逃逸、敏感文件写入 |
| L2 命令沙箱 | Sandbox.validate_command + CommandFilter | 危险命令、链式注入、提权、交互式命令 |
| L3 用户审批 | ApprovalManager | 写文件、编辑文件、执行命令需用户确认 |
| L4 审计日志 | AuditLogger | 防意外丢失 + 哈希链防篡改（SOC2/PCI-DSS） |
| L5 熔断器 | CircuitBreakerWrapper | Provider 不可用时快速失败，防止级联故障 |

---

## 4. 关键技术决策（ADR 摘要）

| 编号 | 决策 | 状态 | 核心理由 |
|------|------|------|----------|
| ADR-001 | Pydantic v2 替代 dataclasses | 已采纳 | 运行时校验、SecretStr 密钥保护、BaseSettings 环境变量自动绑定、JSON Schema 生成 |
| ADR-002 | structlog 替代 stdlib logging | 已采纳 | 结构化 JSON 日志、contextvars 自动注入 request_id、开发/生产双渲染器 |
| ADR-003 | Protocol 替代 ABC 做依赖注入 | 已采纳 | 结构子类型（鸭子类型兼容）、无需显式继承、runtime_checkable 支持运行时检查 |
| ADR-004 | tenacity 做异步重试 | 已采纳 | 声明式重试策略、指数退避、可组合的停止/重试条件、原生 async 支持 |
| ADR-005 | OpenTelemetry 做可观测性 | 已采纳 | 行业标准、可选依赖（graceful degradation）、trace_id 与 structlog 联动 |

> 详细内容见 `docs/adr/` 目录下各 ADR 文件。

---

## 5. 已知限制与未来扩展点

### 5.1 已知限制

| 限制 | 影响 | 当前缓解措施 |
|------|------|-------------|
| 单进程架构 | 无法水平扩展，单点故障 | 熔断器快速失败，会话持久化支持断点续跑 |
| 上下文窗口硬上限 | 超长对话压缩后信息丢失 | 四种压缩策略 + 分层压缩，保留关键信息 |
| MCP 同步连接 | 服务器断线需手动重连 | 连接失败时 log warning，不阻塞主流程 |
| 文件操作无原子性 | 写入中断可能产生半写文件 | UndoTracker 支持撤销，Git 自动提交提供版本回退 |
| Token 计数为估算 | tiktoken 对非 OpenAI 模型精度有限 | 估算值用于压缩阈值判断，不影响功能正确性 |
| 审计日志本地存储 | 无远程备份，磁盘满时审计丢失 | append + fsync 原子写入，目录权限 0o700 |
| Windows 路径兼容 | 部分安全规则针对 Unix 设计 | os.path.normcase 统一大小写，realpath 解析符号链接 |

### 5.2 未来扩展点

| 扩展点 | 当前状态 | 扩展方式 |
|--------|---------|---------|
| 新 Provider 接入 | 仅 OpenAI/Anthropic | 继承 BaseProvider，实现 chat/format_tool_result/format_assistant_message |
| 新工具注册 | 10 个内置 + MCP | 继承 BaseTool，实现 get_parameters/execute，注册到 ToolRegistry |
| 新压缩策略 | summary/truncate/hybrid/layered | 在 ContextCompressor 中添加新方法，更新 CompressionStrategy Literal |
| 新 Hook 类型 | LintHook / GitCommitHook | 继承 HookProtocol，注册到 HookRegistry |
| 多用户/多会话 | 单用户单会话 | SessionStorage 支持多会话，App 需添加会话切换逻辑 |
| 远程审计后端 | 本地 JSONL | AuditLogger 添加远程 sink（HTTP/gRPC），保持接口不变 |
| 插件系统 | 无 | 基于 MCP 协议扩展，或引入 Python entry_points 插件机制 |

---

## 6. 流量增长瓶颈分析（100x 场景）

### 6.1 场景假设

当前 CodePilot 为单用户 CLI 工具。假设扩展为**团队级 SaaS 服务**，并发用户数从 1 增长到 100：

- 100 个并发用户同时使用
- 每用户平均 10 次 LLM 调用/分钟
- 每次调用平均 3 个工具执行
- 总计：100 × 10 × 3 = **3000 工具调用/分钟**

### 6.2 瓶颈分析

```mermaid
graph LR
    subgraph B1["🔴 瓶颈 1: Provider API 限流"]
        P1[100 并发 LLM 请求] --> P1R[API Rate Limit<br/>通常 60-100 RPM]
    end

    subgraph B2["🔴 瓶颈 2: 上下文内存"]
        P2[100 个 ContextManager<br/>各 120K tokens] --> P2R[内存占用 ~2.4GB<br/>压缩时额外 LLM 调用]
    end

    subgraph B3["🟡 瓶颈 3: 文件 I/O"]
        P3[3000 工具调用/分钟<br/>含文件读写] --> P3R[磁盘 I/O 竞争<br/>UndoTracker 栈膨胀]
    end

    subgraph B4["🟡 瓶颈 4: 会话存储"]
        P4[100 个 SessionManager<br/>同步 JSONL 写入] --> P4R[文件锁竞争<br/>fsync 阻塞事件循环]
    end

    subgraph B5["🟢 瓶颈 5: 审计日志"]
        P5[安全事件高频写入<br/>append + fsync] --> P5R[单文件写入瓶颈]
    end
```

### 6.3 各瓶颈详细分析与缓解方案

#### 瓶颈 1：Provider API 限流（最严重）

| 维度 | 现状 | 100x 影响 | 缓解方案 |
|------|------|-----------|---------|
| 请求频率 | 单用户 ~10 RPM | 100 用户 ~1000 RPM，超出多数 API 限额 | 1. 请求队列 + 优先级调度<br/>2. 多 API Key 轮转<br/>3. 本地模型 fallback（Ollama）<br/>4. 批量请求合并 |
| 连接数 | 单连接 httpx | 100 并发需连接池 | httpx.AsyncClient 连接池（limits 参数） |
| 熔断器 | 单 provider 熔断 | 一个 provider 故障影响全部用户 | 按 provider 实例化熔断器（已实现 CircuitBreakerRegistry） |

#### 瓶颈 2：上下文内存

| 维度 | 现状 | 100x 影响 | 缓解方案 |
|------|------|-----------|---------|
| 内存 | ~24MB/用户 | 100 用户 ~2.4GB | 1. 上下文分页加载（LRU 缓存活跃会话）<br/>2. 压缩后旧消息卸载到磁盘<br/>3. 共享 system_prompt 去重 |
| 压缩开销 | summary 策略额外 LLM 调用 | 100 用户并发压缩 = 100 额外 LLM 请求 | 1. truncate 策略零开销<br/>2. 压缩请求排队，错峰执行<br/>3. 分层压缩优先使用 L0/L1 零成本层 |

#### 瓶颈 3：文件 I/O

| 维度 | 现状 | 100x 影响 | 缓解方案 |
|------|------|-----------|---------|
| 工具执行 | 同步文件读写 | 磁盘 I/O 竞争 | 1. asyncio.to_thread 包装 I/O 操作<br/>2. 工作区隔离（每用户独立目录）<br/>3. 读写锁优化（读多写少场景） |
| UndoTracker | 内存栈无上限 | 100 用户 × N 轮 = 内存膨胀 | 1. 栈深度上限 + LRU 淘汰<br/>2. 持久化到磁盘（SQLite） |

#### 瓶颈 4：会话存储

| 维度 | 现状 | 100x 影响 | 缓解方案 |
|------|------|-----------|---------|
| 存储格式 | JSON 单文件（每会话一个 .json） | 文件锁竞争，大文件读写慢 | 1. 迁移到 SQLite（WAL 模式支持并发读写）<br/>2. 按会话 ID 分片存储<br/>3. 异步批量写入（BufferedWriter） |
| fsync | 每条消息 fsync | 严重阻塞事件循环 | 1. 定期 fsync 替代逐条 fsync<br/>2. 写入队列 + 后台刷盘线程 |

#### 瓶颈 5：审计日志

| 维度 | 现状 | 100x 影响 | 缓解方案 |
|------|------|-----------|---------|
| 单文件 | audit.jsonl | 写入竞争 | 1. 按日期/小时分片<br/>2. 远程审计后端（Kafka/HTTP）<br/>3. 内存缓冲 + 批量刷盘 |

### 6.4 100x 扩展架构建议

```
当前架构（单进程）:
  User → CLI → App → AgentLoop → Provider

100x 架构（分布式）:
  User → API Gateway → Session Worker Pool → AgentLoop → Provider Pool
                         ↓
                    Redis (会话缓存)
                    SQLite/PostgreSQL (持久化)
                    Kafka (审计日志)
                    Ollama (本地模型 fallback)
```

关键改造点：
1. **API Gateway**：请求路由、限流、认证
2. **Session Worker Pool**：每个用户会话绑定到独立 Worker 进程
3. **Redis 缓存层**：活跃上下文缓存，减少磁盘 I/O
4. **数据库持久化**：SQLite → PostgreSQL，支持并发读写
5. **消息队列审计**：JSONL → Kafka，解耦审计写入

### 6.5 LLM 成本分析

#### 单次请求成本模型

| 模型 | Input ($/1M tokens) | Output ($/1M tokens) | 典型请求成本 |
|------|---------------------|----------------------|-------------|
| GPT-4o | $2.50 | $10.00 | ~$0.015/请求 |
| Claude 3.5 Sonnet | $3.00 | $15.00 | ~$0.020/请求 |
| DeepSeek V3 | $0.27 | $1.10 | ~$0.002/请求 |
| 本地 Ollama | $0 | $0 | $0（硬件成本另计） |

> 典型请求：~3K input tokens + ~800 output tokens

#### 规模化成本估算

| 规模 | 日活用户 | 请求/用户/天 | 日成本（GPT-4o） | 月成本 |
|------|---------|-------------|-----------------|--------|
| 当前 | 1 | 50 | $0.75 | ~$23 |
| 10x | 10 | 50 | $7.50 | ~$225 |
| 100x | 100 | 50 | $75 | ~$2,250 |
| 1000x | 1,000 | 50 | $750 | ~$22,500 |

#### 成本优化策略

1. **模型路由**：简单任务用小模型（GPT-4o-mini / Haiku），复杂任务用大模型
2. **上下文压缩**：truncate 策略零额外成本，summary 策略需额外 LLM 调用（~$0.005/次）
3. **本地模型 fallback**：Ollama 部署后零边际成本，适合代码补全等高频低复杂度场景
4. **缓存**：相同 prompt 缓存响应，减少重复调用
5. **批处理**：非实时请求走 batch API（OpenAI batch 半价）

### 6.6 可观测性开销分析

#### Metrics 采集开销

| 组件 | 开销来源 | 单次开销 | 100x 影响 |
|------|---------|---------|----------|
| Prometheus Counter | `inc()` 调用 | ~1μs | 可忽略（内存操作） |
| Prometheus Histogram | `observe()` 调用 | ~5μs | 可忽略 |
| HTTP /metrics 端点 | 抓取序列化 | ~1ms/次 | 100 个 label 组合 ~10ms |
| 内存占用 | 指标数据结构 | ~10MB | 100 用户 ~100MB（label 基数爆炸风险） |

#### Trace Span 开销

| 组件 | 开销来源 | 单次开销 | 100x 影响 |
|------|---------|---------|----------|
| OTel Span 创建 | `start_as_current_span` | ~10μs | 100 用户 × 50 span/请求 = 可忽略 |
| Span 导出 | OTLP HTTP 推送 | ~1ms/batch | 网络带宽 ~1MB/min |
| 采样策略 | 无采样（当前） | 100% 保留 | 100 用户需改为 10% 采样 |

#### 日志量估算

| 场景 | 单用户日志量 | 100x 日志量 | 存储/月 |
|------|------------|------------|--------|
| 结构化日志（structlog） | ~5MB/天 | ~500MB/天 | ~15GB |
| 审计日志（audit.jsonl） | ~2MB/天 | ~200MB/天 | ~6GB |
| 会话文件（sessions/） | ~10MB/天 | ~1GB/天 | ~30GB |

#### 可观测性优化建议

1. **指标 label 基数控制**：避免高基数 label（如 session_id），使用固定枚举值
2. **Trace 采样**：100x 场景启用概率采样（10%），错误请求 100% 采样
3. **日志分级**：生产环境默认 INFO 级别，DEBUG 仅按需开启
4. **日志轮转**：按大小/时间自动轮转，保留最近 7 天
5. **远程采集**：OTLP 导出 + Loki/ELK 集中式日志，避免本地磁盘瓶颈
