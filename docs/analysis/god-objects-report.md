# CodePilot CLI 上帝对象调查报告

> 调查日期：2026-07-03
> 分析范围：`src/codepilot/`、`packages/codepilot-{foundation,security,tools}/`
> 总代码量：~12,000 行，~140 个源文件

## 方法论

### 指标维度与预警阈值

| 维度 | 指标 | 预警阈值 |
|------|------|----------|
| LOC | 文件逻辑代码行 (SLOC) | > 300 行 |
| CC | 圈复杂度 (radon cc) | 函数/方法 CC > 15 (C级) |
| MI | 可维护性指数 (radon mi) | < 45 (B级以下) |
| IMP | import 语句数 | > 10 |
| MTH | 类方法数 | 总方法 > 10 或 公开方法 > 8 |
| GIT | git 变更频率 (近3月) | 前 20 名 |

**上帝指数 (GI)**：以上维度中超标的项数累计（0-6）。

## 上帝指数排行

### Top Tier (GI ≥ 4) — 必须重构

| # | 文件 | LOC | CC | MI | IMP | MTH | GIT | GI | 类型 |
|---|------|-----|----|----|-----|-----|-----|----|------|
| 1 | `agent/loop.py` | 419 | 18 | 43.7 | 17 | 15 | ✓ | **5** | **函数上帝 (AgentLoop._run_loop)** |
| 2 | `app.py` | 261 | — | 52.1 | **26** | 13 | **#1** | **5** | **对象上帝 (App 组合根)** |
| 3 | `providers/_impl/_sse_parser.py` | 385 | **29(D)** | 42.8 | 10 | — | — | **4** | **函数上帝 (4个流解析器)** |
| 4 | `mcp/client.py` | 385 | — | 37.5 | 11 | **17** | ✓ | **4** | **类上帝 (MCPClientManager)** |
| 5 | `agent/rate_guard.py` | 382 | 15 | 36.8 | 10 | 12 | — | **4** | **类上帝 (ToolExecService)** |
| 6 | `ui/display.py` | 315 | — | 44.2 | 12 | **21** | ✓ | **4** | **类上帝 (DisplayManager)** |
| 7 | `repomap/mapper.py` | 353 | 15 | 43.0 | 13 | **22** | — | **4** | **类上帝 (RepoMapper)** |

### Second Tier (GI = 3) — 建议重构

| # | 文件 | LOC | CC | MI | IMP | MTH | GIT | GI | 类型 |
|---|------|-----|----|----|-----|-----|-----|----|------|
| 8 | `config/_loader.py` | 322 | 13 | **37.8** | 11 | — | — | **3** | **函数上帝 (6个内部函数)** |
| 9 | `app_factory.py` | 205 | — | 54.3 | **21** | — | — | **3** | **模块上帝 (9个工厂函数)** |
| 10 | `audit.py` | 242 | — | 51.4 | 11 | **14** | — | **3** | **类上帝 (AuditLogger)** |
| 11 | `hooks/lint.py` | 287 | — | 47.8 | 10 | — | — | **3** | **类上帝 (LintHook)** |
| 12 | `packages/.../command_filter.py` | 367 | 16 | 47.2 | — | — | — | **3** | **函数上帝 (静态检查函数)** |
| 13 | `packages/.../approval.py` | 337 | — | 47.8 | 10 | — | — | **3** | **类上帝 (ApprovalManager)** |

### Third Tier (GI = 2) — 关注

| # | 文件 | 主要问题 |
|---|------|----------|
| 14 | `session/manager.py` (295 LOC) | SessionManager 夹杂数据脱敏逻辑 |
| 15 | `session/storage.py` (308 LOC) | 文件 I/O + 迁移逻辑混合 |
| 16 | `context/token_counter.py` (312 LOC) | 计数 + LRU 缓存 + 多种格式处理 |
| 17 | `context/_strategies.py` (332 LOC) | 3种压缩策略在同一个文件 |
| 18 | `context/_compression.py` (262 LOC) | 两阶段锁实现参数过多 |
| 19 | `memory/manager.py` (250 LOC) | 14 个方法，JSON 持久化 + 迁移混合 |
| 20 | `ui/_slash.py` (253 LOC) | CC 18，所有 slash 显示集中在同一文件 |
| 21 | `_repl.py` (221 LOC) | CC 19 的 run_repl，信号 + MCP + REPL |
| 22 | `context/layered_compressor.py` (273 LOC) | 4 层压缩 |
| 23 | `tool_wrappers.py` (223 LOC) | 3 种不同 wrapper 在一个文件 |

---

## 详细分析与重构方案

### P0-001 `agent/loop.py` — AgentLoop 上帝类 / 上帝函数

**问题描述：**

AgentLoop 承担了 7+ 种职责：
1. **Agent 循环编排** — `_run_loop` 控制全部流程
2. **服务组件组合** — `__init__` 创建并注入 5 个服务对象
3. **循环检测** — 持有 LoopDetector 实例
4. **用户输入消毒** — 4 条 prompt injection 正则
5. **上下文准备** — 速率限制 + context 获取
6. **系统提示构造** — RepoMap 注入逻辑
7. **向后兼容层** — 20+ 个委托方法（`_emit_*`, `_call_*`，13 个已弃用）

`_run_loop` 方法 (L207-293, 87 行, CC 18) 直接管理了所有流程：
- 迭代上限检查 → token 上限检查 → 上下文准备 → provider 调用 → 响应处理 → 工具执行 → 循环

**建议方案：**

将 AgentLoop 的核心流程拆分为 Pipeline 模式：

```
AgentLoop (外观)
├── AgentPipeline (核心流程)
│   ├── prepare_context()
│   ├── execute_llm_call()
│   ├── process_response()
│   └── execute_tools()
├── UserInputSanitizer (从 _sanitize_user_input 提取)
├── SystemPromptBuilder (从 _build_effective_system_prompt 提取)
└── _compat.py (移除所有向后兼容委托，直接删除)
```

**具体拆分：**
1. 新建 `agent/pipeline.py` — 提取 `_run_loop` 为 `AgentPipeline.run()`
2. 新建 `agent/input_sanitizer.py` — 提取 `_sanitize_user_input` + 注入检测模式
3. 新建 `agent/prompt_builder.py` — 提取 `_build_effective_system_prompt`
4. 删除 `agent/_compat.py` 中的 20 个向后兼容委托（已提取到各 Service，不需要类属性绑定）

**影响范围：** `app.py`、`app_factory.py` 引用 `AgentLoop` 的构造签名，需同步更新。

**预估工作量：** 中 (1-2 天)

---

### P0-002 `providers/_impl/_sse_parser.py` — 流解析器上帝函数

**问题描述：**

该文件包含 4 个顶级 async generator 函数，合计 385 行，最高圈复杂度 **29 (D级)**：

| 函数 | 行数 | CC | 职责 |
|------|------|----|------|
| `iter_stream_anthropic` | ~130 | 28 | 解析 Anthropic 流式 SSE 事件 |
| `iter_stream_openai` | ~115 | 29 | 解析 OpenAI 流式 SSE chunk |
| `iter_non_stream_anthropic` | ~35 | 12 | 解析 Anthropic 非流式响应 |
| `iter_non_stream_openai` | ~60 | 13 | 解析 OpenAI 非流式响应 |

4 个函数有大量重复逻辑：
- **JSON 修复** (`repair_json`) 调用在 4 个函数中重复 6 次
- **ToolCall 参数解析 + JSON 解析 + JSON 修复 + 兜底** 模式重复
- **截断消息生成** (`[Response truncated due to max_tokens limit...]`) 重复

**建议方案：**

提取公共逻辑到辅助函数，将 4 个解析器用策略模式组织：

```
providers/_impl/_sse_parser.py
├── _parse_tool_arguments(arguments_str) -> dict  #[提取JSON修复逻辑]
├── _build_truncation_message() -> str            #[提取截断消息]
├── _parse_anthropic_stream()                     #[纯 Anthropic 格式解析]
├── _parse_openai_stream()                        #[纯 OpenAI 格式解析]
└── _parse_tool_calls_from_openai()               #[提取 tool_calls 结束处理]
```

更彻底：拆分为两个文件：
- `providers/_impl/_sse_anthropic.py` — Anthropic 流 + 非流解析
- `providers/_impl/_sse_openai.py` — OpenAI 流 + 非流解析

**影响范围：** `providers/_impl/openai_compat.py` 和 `providers/_impl/anthropic.py` 的 import。

**预估工作量：** 小 (0.5 天)

---

### P0-003 `app.py` — App 组合根上帝对象

**问题描述：**

App 类 (261 LOC) 虽然有 5 个 `_init_*` 分拆方法且已将创建逻辑委托到 `app_factory.py`，但它仍然：
1. **持有 20+ 组件引用** — 几乎所有模块最终都引用 `app` 实例
2. **被所有命令类直接依赖** — `SlashCommandHandler` + 6 个命令类都持 `app: App`
3. **被 `_repl.py` 直接依赖** — `run_repl(self)` 传入整个 App
4. **非 DI friendly** — 创建/测试都需要构建整个 App

实际证据：
- 26 个 import（项目第 1）
- git 变更频率第 1 名（17 次）
- 被 10+ 个模块直接引用

**建议方案：**

不急于拆 App 本身（组合根的职责就是组装），但应切断上下游对 App 的**直接依赖**：

1. **命令类** → 改为接口注入，而非传 `App` 整体：
   - `SlashCommandHandler(app: App)` → `SlashCommandHandler(agent, session, memory, ...)`
   - 或使用 `_Protocol` 定义最小接口

2. **`_repl.py`** → 同理，`run_repl(self)` 只传所需接口，不传整个 App

3. **App 内部** → 用 `dataclass` 聚合组件组接口：
   ```python
   @dataclass
   class AppServices:
       provider: BaseProvider
       sandbox: Sandbox
       approval: ApprovalManager
       agent_loop: AgentLoop
       ...
   ```

**影响范围：** 大。涉及 `app_commands.py`、`commands/*.py`、`_repl.py`、`app_factory.py`。

**预估工作量：** 大 (2-3 天)

---

### P0-004 `mcp/client.py` — MCPClientManager 上帝类

**问题描述：**

MCPClientManager (385 LOC, 17 方法) 承担了 4 种不同的职责：
1. **服务器连接管理** — 连接/重连/断连单个服务器
2. **服务器生命周期** — `connect_all` / `disconnect_all` / `reconnect_all`
3. **工具注册与发现** — `_validate_server_tools` / `get_all_tools`
4. **工具调用** — `call_tool` / `_call_tool_impl` (带熔断器 + 重试 + 超时)

其中 `_call_tool_impl` (68 行, `# noqa: PLR0915`) 自己处理了：
- 名字解析（分割 server/tool 前缀）
- 熔断器获取/创建
- 断路器调用
- 结果解析（text 抽取）
- 3 种错误处理（熔断/超时/其他）

**建议方案：**

```
mcp/client.py  →  拆分为：
├── mcp/client.py (连接管理)
│   ├── MCPClientManager._connect_all / disconnect / reconnect
│   └── MCPClientManager._connect_server / _connect_stdio / _connect_http
├── mcp/_tool_invoker.py (工具调用)
│   ├── MCPToolInvoker
│   └── circuit breaker 逻辑
└── mcp/_server_tools.py (工具列表管理)
    ├── _validate_server_tools
    └── MCPToolRegistry (轻量容器)
```

**影响范围：** `tool_wrappers.py` (MCPToolWrapper) 和 `app_factory.py` (setup_mcp_if_available) 的引用方式。

**预估工作量：** 中 (1 天)

---

### P0-005 `agent/rate_guard.py` — ToolExecService 上帝类

**问题描述：**

ToolExecService (382 LOC, 12 方法, MI 36.8) 虽然职责相对内聚（就是执行工具），但过于厚重：
1. `call_provider` (68 行, CC 15) — 流式处理 + UI 事件 + 错误处理 + 指标记录 + token 追踪
2. `execute_tools` (81 行, CC 15) — 三阶段执行 + 循环检测 + 限速 + lint 重试
3. `_record_tool_outcome` (37 行) — 指标 + UI + session + 循环检测

`call_provider` 和 `execute_tools` 两大分支各占据 ~70 行以上，彼此强耦合。

**建议方案：**

```
agent/rate_guard.py
├── ToolExecService (协调层，保持现有接口)
│   ├── tool_executor: ToolExecutor (现有)
│   └── tool_metrics: ToolMetricsRecorder [新建]
├── ToolMetricsRecorder [新建 → agent/_metrics.py]
│   ├── record_tool_call_metrics()
│   └── record_llm_call_metrics()
└── ToolExecutionPipeline [新建 → agent/_execution.py]
    ├── phase_1_precheck()
    ├── phase_2_execute(readonly parallel, non-readonly sequential)
    └── phase_3_context_injection()
```

从 `_record_tool_outcome` 中提取指标和审计逻辑到 `ToolMetricsRecorder`。

**影响范围：** 主要影响内部的 `loop.py` 和 `_compat.py`。

**预估工作量：** 中 (1 天)

---

### P1-006 `ui/display.py` — DisplayManager 上帝类

**问题描述：**

DisplayManager (315 LOC, 21 个方法) 是整个 UI 层的唯一入口，涵盖了：
1. **流式文本显示** — Live panel 管理（_start_live / _stop_live / _build_assistant_panel）
2. **UICallback 实现** — 7 个 `on_*` 异步回调
3. **Token 用量显示** — `_print_usage_panel`
4. **Slash 命令显示委托** — 5 个 `show_*` 方法委托到 `_slash`
5. **其他事件显示** — 安全拦截、压缩通知

21 个方法远多于通常的 UI 中间层，表明 DisplayManager 自己做了太多事而不是纯粹委托。

**建议方案：**

```
ui/display.py (缩减为约 120 行的协调层)
├── DisplayManager
│   ├── 仅保留: init, _is_tty, 7 个 on_* 回调 (各 2-5 行委托)
│   └── 删除 show_* (调用方直接调用 _slash.*)
├── ui/_live_panel.py [新建]
│   ├── AssistantLivePanel 类 — 管理 Live 生命周期
│   ├── start() / stop() / update()
│   └── _build_assistant_panel()
└── ui/_usage_panel.py [新建]
    ├── build_usage_panel()
    └── TokenUsageDisplay
```

**影响范围：** 测试代码和 `_slash.py` 的调用链。

**预估工作量：** 小 (0.5 天)

---

### P1-007 `repomap/mapper.py` — RepoMapper 上帝类

**问题描述：**

RepoMapper (353 LOC, **22 个方法**) 包含大量职责：
1. **可用性检测** — `is_available()`
2. **构建 API** — `build()` / `build_for_query()`
3. **内部构建** — `_build_impl()` + 增量缓存管理
4. **文件发现** — `_discover_files()`
5. **符号提取 + 缓存** — `_get_symbols()` + SQLite 缓存
6. **文本渲染** — `_render()` + token 预算
7. **向后兼容** — 7 个委托方法（`_rank_files`, `_order_for_query`, `_node_kind`, etc.）

其中 7 个委托方法 (L284-344) 是纯转发，不应存在。

**建议方案：**

```
repomap/mapper.py (缩减为公共 API + 核心协调)
├── RepoMapper
│   ├── build() / build_for_query()
│   ├── is_available()
│   └── close()
├── repomap/_builder.py [新建]
│   ├── _build_impl()
│   ├── _compute_workspace_signature()
│   └── _discover_files()
├── repomap/_symbol_resolver.py [新建]
│   ├── _get_symbols()
│   └── (从 _cache 中提取)
└── repomap/_renderer.py [新建]
    ├── _render()
    └── TokenBudgetTracker
```

**删除** 全部 7 个向后兼容委托——测试应直接 import `_ranking` 和 `_parsers` 模块。

**影响范围：** 测试代码。

**预估工作量：** 小 (0.5 天)

---

### P1-008 `config/_loader.py` — 配置加载函数集群

**问题描述：**

`_loader.py` (322 LOC, MI 37.8) 包含 6 个顶层函数 + 1 个公共的 `load_config()`：
- 配置加载本应是"读文件 → 合并 → 返回"的线性流程
- 内部有 3 半独立路径：YAML 合并、环境变量覆盖、CLI 参数覆盖
- `_load_yaml_config_from_paths` + `_merge_yaml_dict` + `_merge_yaml_into_config` 层层嵌套

**建议方案：**

```python
config/_loader.py → 配置加载更改为 Pipeline:
├── config/_resolver.py [新建]
│   ├── resolve_workspace_root()
│   └── resolve_env_file()
├── config/_yaml_loader.py [新建]
│   ├── load_yaml_from_paths()
│   └── substitute_env_vars()
├── config/_merger.py [新建]
│   ├── merge_yaml_into_config()
│   └── deep_merge_dict()
└── config/_overrides.py [新建]
    ├── apply_env_overrides()
    └── apply_cli_overrides()
```

**影响范围：** 只影响 `cli.py` 中 `load_config()` 的调用。内部重组对外透明。

**预估工作量：** 小 (0.5 天)

---

### P2-009 `session/storage.py` — SessionStorage 数据持久化

**问题描述：**

SessionStorage (308 LOC) 包含了：
1. **序列化/反序列化** — save / load
2. **并发控制** — FileLock + asyncio.to_thread
3. **会话管理** — list_sessions / get_latest
4. **数据保留策略** — cleanup_old_sessions (T21)
5. **Schema 迁移** — 内部调用了 migrations
6. **SessionRecord TypedDict** — 18 个字段

SessionRecord 应独立成文件，cleanup 逻辑可以拆分。

**建议方案：** `session/storage.py` 拆分为 `_record.py` (SessionRecord + SessionError) 和 `_cleanup.py` (数据保留策略)。SessionStorage 保持核心 save/load/list。

---

### P2-010 `commands/provider.py` — ProviderCommands 瘦身

**问题描述：** 所有命令类 (`BasicCommands`, `SessionCommands`, `ProviderCommands` 等) 都持 `app: App` 引用。这是 App 上帝对象蔓延的主要原因之一。

**建议方案：** 将命令类改为函数式注册表：`commands/provider.py` 中的每个命令 handler 不再通过类方法，而是独立函数接收最小依赖（如 `model` 或 `config`）。

---

## 重构路线图

### 阶段 1：低风险快速清理 (Week 1)

| 任务 | 文件 | 工作内容 | 风险 |
|------|------|----------|------|
| 1.1 | `_sse_parser.py` | 提取 JSON 修复工具函数，去重 | 低 |
| 1.2 | `repomap/mapper.py` | 删除 7 个向后兼容委托 | 低 |
| 1.3 | `ui/display.py` | 提取 LivePanel 到独立文件 | 低 |
| 1.4 | `context/_strategies.py` | 各策略函数可独立成文件 | 低 |

### 阶段 2：核心解耦 (Week 2)

| 任务 | 文件 | 工作内容 | 风险 |
|------|------|----------|------|
| 2.1 | `agent/loop.py` | 拆分 AgentPipeline | 中 (需要仔细对待循环依赖) |
| 2.2 | `agent/rate_guard.py` | 提取 ToolMetricsRecorder | 中 |
| 2.3 | `session/storage.py` | 拆分 SessionRecord / Cleanup | 低 |

### 阶段 3：架构级重构 (Week 3-4)

| 任务 | 文件 | 工作内容 | 风险 |
|------|------|----------|------|
| 3.1 | `app.py` + 命令类 | 切断命令类对 App 的强依赖 | 高 (涉及面广) |
| 3.2 | `mcp/client.py` | 拆分工具调用层 | 中 |
| 3.3 | `config/_loader.py` | 拆分为 Pipeline 模式 | 低-中 |

### 阶段 4：可选的深度重构

| 任务 | 说明 | 投入产出 |
|------|------|----------|
| 4.1 | AuditLogger → 接口 + 实现分离 | 低优先级，当前内聚度可接受 |
| 4.2 | LintHook 多语言 lint 策略化 | 低优先级，扩展时才需要 |
| 4.3 | App → AppServices dataclass | 高收益 but 高风险，建议阶段 3 之后 |

---

## 附录：完整指标数据

### 文件级别概览

| 文件 (排序: 上帝指数) | LOC | CC(max) | MI | IMP | MTH(all/pub) | GIT |
|---|---|---|---|---|---|---|
| `agent/loop.py` | 419 | 18 | 43.7 | 17 | 15/6 | ✓ |
| `app.py` | 261 | — | 52.1 | **26** | 13/4 | **#1(17)** |
| `providers/_impl/_sse_parser.py` | 385 | **29** | 42.8 | 10 | — | — |
| `mcp/client.py` | 385 | — | 37.5 | 11 | **17/10** | ✓ |
| `agent/rate_guard.py` | 382 | 15 | 36.8 | 10 | 12/8 | — |
| `ui/display.py` | 315 | — | 44.2 | 12 | **21/15** | ✓ |
| `repomap/mapper.py` | 353 | 15 | 43.0 | 13 | **22/4** | — |
| `config/_loader.py` | 322 | 13 | **37.8** | 11 | — | — |
| `app_factory.py` | 205 | — | 54.3 | **21** | — | — |
| `audit.py` | 242 | — | 51.4 | 11 | 14/13 | — |
| `hooks/lint.py` | 287 | — | 47.8 | 10 | — | — |
| `command_filter.py` | 367 | 16 | 47.2 | — | — | — |
| `approval.py` | 337 | — | 47.8 | 10 | — | — |
| `context/_strategies.py` | 332 | — | 49.0 | — | — | — |
| `session/storage.py` | 308 | — | 59.6 | 13 | — | ✓ |
| `context/token_counter.py` | 312 | 16 | 53.6 | — | 10/4 | — |
| `session/manager.py` | 295 | — | 58.9 | 11 | 9/7 | ✓ |

### 圈复杂度超标函数/方法 TOP 15

| 文件 | 函数/方法 | CC (等级) |
|------|-----------|-----------|
| `_sse_parser.py:211` | `iter_stream_openai` | **29 (D)** |
| `_sse_parser.py:37` | `iter_stream_anthropic` | **28 (D)** |
| `_repl.py:107` | `run_repl` | 19 (C) |
| `cli.py:88` | `main` | 18 (C) |
| `agent/loop.py:207` | `AgentLoop._run_loop` | 18 (C) |
| `ui/_slash.py:118` | `show_history` | 18 (C) |
| `providers/_impl/openai_compat.py:124` | `_chat_impl` | 18 (C) |
| `config/_loader.py:96` | `_merge_yaml_into_config` | 13 (C) |
| `tool_wrappers.py:72` | `TrackedToolWrapper._execute` | 13 (C) |
| `_sse_parser.py:326` | `iter_non_stream_openai` | 13 (C) |
| `hooks/lint.py:120` | `LintHook._lint_python` | 16 (C) |
| `command_filter.py:135` | `_is_destructive_rm` | 16 (C) |
| `token_counter.py:209` | `TokenCounter._count_block` | 16 (C) |
| `_path_validator.py:73` | `validate_path` | 16 (C) |
| `diagnose.py:157` | `DiagnoseTool._run_linter` | 16 (C) |

### git 变更频率 TOP 10 (近 3 月)

| 名次 | 文件 | 变更次数 |
|------|------|----------|
| 1 | `src/codepilot/app.py` | 17 |
| 2 | `src/codepilot/cli.py` | 12 |
| 3 | `src/codepilot/agent/loop.py` | 12 |
| 4 | `src/codepilot/ui/display.py` | 11 |
| 5 | `src/codepilot/tools/registry.py` | 10 |
| 6 | `src/codepilot/security/approval.py` | 10 |
| 7 | `src/codepilot/session/manager.py` | 9 |
| 8 | `src/codepilot/mcp/client.py` | 9 |
| 9 | `src/codepilot/session/storage.py` | 8 |
| 10 | `src/codepilot/security/approval.py` | 8 |

### 引用链分析 (App 蔓延)

显示直接引用 `App` 或通过 `app : App` 参数访问的模块：

```
app.py: App 类 ──────────────────┐
  ├── app_factory.py (setup_mcp_if_available)
  ├── app_commands.py (SlashCommandHandler.__init__(app))
  │     └─ commands/basic.py (self.app.*)
  │     └─ commands/session.py (self.app.*)
  │     └─ commands/provider.py (self.app.*)
  │     └─ commands/security.py (self.app.*)
  │     └─ commands/mcp.py (self.app.*)
  │     └─ commands/memory.py (self.app.*)
  │     └─ commands/debug.py (self.app.*)
  │     └─ commands/plan.py (self.app.*)
  └── _repl.py (run_repl(app: App))
        └─ agent/dry_run.py (run_deep_dry_run(app))
```

### 重复代码统计 (JSON 解析修复)

`repair_json` 调用在 `_sse_parser.py` 中出现 **6 次**：

| 位置 | 行号 | 用途 |
|------|------|------|
| `iter_stream_anthropic` | 126 | tool_call 参数 JSON 修复 |
| `iter_stream_openai` | 294 | tool_call 参数 JSON 修复 |
| `iter_non_stream_anthropic` | 194 | tool_call 参数 JSON 修复 |
| `iter_non_stream_openai` | 357 | tool_call 参数 JSON 修复 |
| (还有 2 次是外层 try/except 中内层 try/except 的嵌套) |

---

## 结论

**项目总体质量良好**：虽然存在 7 个 GI≥4 的上帝对象，但项目已经做了大量解耦工作（如从 App 拆出 app_factory、从 AgentLoop 拆出多个 Service），架构方向正确。

**最紧迫问题**：
1. `app.py` 的 26 个 import 和最高变更频率 — 接口隔离度不够
2. `_sse_parser.py` 的 4 个函数重复代码 — 最易修复、收益高
3. `agent/loop.py` 的 87 行 `_run_loop` — 核心路径可读性影响整体开发效率

**推荐优先执行阶段 1**（低风险快速清理）+ 阶段 2 的关键任务 (2.1 agent/loop.py)，可以在 3-5 天内显著降低项目的技术债务。
