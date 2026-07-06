# Phase 3: 扩展模块迁移执行日志

> **执行时间**: 2026-07-06
> **执行 spec**: execute-ts-opentui-migration
> **阶段目标**: 迁移 cost / models / protocols / memory / lsp / browser / telemetry / subagent 八个辅助模块 (🟢/🟡) 到 Effect-TS
> **关联 ADR**: ADR-024 (全盘 Effect-TS)

## 任务完成情况

### T3.cost Cost 模块迁移 ✓

> Python 源: `src/codepilot/cost/` (2 文件, ~165 LoC) — 已删除
> 备份: `legacy/python/codepilot/cost/` (`__init__.py`, `tracker.py`)

#### 源码分析

Python 源码 (`cost/tracker.py`):
- `estimate_cost(model, input_tokens, output_tokens)` — 按模型估算费用
- `UsageRecord` dataclass — 单次 LLM 调用用量记录
- `CostTracker` class — 会话级费用追踪器, 含 record_usage / get_session_totals / format_report
- `PRICE_TABLE` 兜底常量 — 从 ModelRegistry 内置目录生成, 失败时回退到硬编码
- `_get_pricing(model)` — 从 ModelRegistry 取价, 失败用 PRICE_TABLE

设计要点:
- Python `cost/tracker.py` 通过 `from codepilot.models import get_default_registry` 直接依赖 ModelRegistry
- TS 迁移为解耦设计: CostService 依赖抽象的 `PricingProvider` 接口 (Context.Tag)
- `FallbackPricingLive` 使用 FALLBACK_PRICE_TABLE (与 Python 兜底一致)
- `ModelRegistryPricingLive` 在 models 模块中适配 ModelRegistryService → PricingProvider

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/cost/types.ts` | 类型定义 + CostError + 默认常量 (DEFAULT_PRICING, FALLBACK_PRICE_TABLE) | - |
| `packages/core/src/cost/service.ts` | CostService + PricingProvider + CostLive + FallbackPricingLive + CostLiveFull | CostService, PricingProvider |
| `packages/core/src/cost/index.ts` | 模块入口 | - |
| `packages/core/src/cost/__tests__/cost.test.ts` | 单测 (10 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `CostTracker` | `CostService` | Context.Tag Effect Service |
| `UsageRecord` | `UsageRecord` (readonly interface) | - |
| `get_session_totals()` | `getSessionTotals()` | Effect.Effect<CostInfo> |
| `format_report()` | `formatReport()` | Effect.Effect<string> |
| `estimate_cost()` | `estimateCostWithPricing()` (纯函数) | 保留为独立纯函数 + Service 方法 `estimateCost` |
| `PRICE_TABLE` 硬编码 | `FALLBACK_PRICE_TABLE` 常量 | 仅兜底使用, 优先走 PricingProvider |
| `_get_pricing(model)` | `PricingProvider.getPricing()` | 抽象接口, 解耦自 ModelRegistry |

---

### T3.models Models 模块迁移 ✓

> Python 源: `src/codepilot/models/` (2 文件, ~370 LoC) — 已删除
> 备份: `legacy/python/codepilot/models/` (`__init__.py`, `registry.py`)

#### 源码分析

Python 源码 (`models/registry.py`):
- `ModelPricing` Pydantic BaseModel — 定价 (input/output/cache_read/cache_write, $/1M tokens)
- `ModelCapabilities` Pydantic BaseModel — 能力 (tool_call/vision/reasoning/streaming/prompt_cache)
- `ModelInfo` Pydantic BaseModel — 模型元信息 (name/display_name/provider/context_window/max_output_tokens/pricing/capabilities/aliases)
- `ModelRegistry` class — 注册表 (register/get_model/get_pricing/list_models/list_by_provider/resolve_alias/load_from_yaml/load_builtin)
- `_BUILTIN_MODELS` — 12 个内置模型 (deepseek/gpt/claude/o1 等)
- `get_default_registry()` — 单例工厂, 加载内置目录 + YAML

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Schema / Service |
|--------|------|--------------------------|
| `packages/core/src/models/types.ts` | 错误类 (ModelRegistryError) + Snapshot 接口 + 默认常量 | - |
| `packages/core/src/models/schema.ts` | ModelPricing / ModelCapabilities / ModelInfo Schema.Class | Schema.Class (Effect Schema) |
| `packages/core/src/models/registry.ts` | ModelRegistryService + ModelRegistryLive + ModelRegistryPricingLive + BUILTIN_MODELS | ModelRegistryService (Context.Tag) |
| `packages/core/src/models/index.ts` | 模块入口 | - |
| `packages/core/src/models/__tests__/registry.test.ts` | 单测 (17 测试) | - |

#### Pydantic → Effect Schema 映射

| Python (Pydantic) | TS (Effect Schema) | 说明 |
|-------------------|---------------------|------|
| `ModelPricing(BaseModel)` | `ModelPricing extends Schema.Class` | req() 辅助实现 Field(default=...) |
| `ModelCapabilities(BaseModel)` | `ModelCapabilities extends Schema.Class` | 同上 |
| `ModelInfo(BaseModel)` | `ModelInfo extends Schema.Class` | 同上 |
| `ModelRegistry` class | `ModelRegistryService` (Context.Tag) | register/getModel/getPricing/listModels/listByProvider/resolveAlias |
| `get_default_registry()` 单例 | `ModelRegistryLive` Layer | 默认加载内置目录 |
| `_BUILTIN_MODELS` (12 模型) | `BUILTIN_MODELS` 常量 | 与 Python 完全一致 |
| `load_from_yaml()` | 未迁移 | YAML 加载由配置层 (config/schema) 处理 |

#### 模型目录 (12 个, 与 Python `_BUILTIN_MODELS` 完全一致)

1. deepseek-chat (deepseek, $0.27/$1.10, alias: deepseek-v3)
2. deepseek-reasoner (deepseek, $0.55/$2.19, alias: deepseek-r1)
3. astron-code-latest (xunfei, $0.50/$2.00)
4. sensenova-6.7-flash-lite (sensenova, $0.10/$0.40)
5. claude-sonnet-4-20250514 (anthropic, $3.0/$15.0, alias: claude-sonnet-4, sonnet-4)
6. claude-opus-4-20250514 (anthropic, $15.0/$75.0, alias: claude-opus-4, opus-4)
7. claude-3-5-sonnet-20241022 (anthropic, $3.0/$15.0, alias: claude-3-5-sonnet)
8. gpt-4o (openai, $2.50/$10.0)
9. gpt-4o-mini (openai, $0.15/$0.60)
10. gpt-4-turbo (openai, $10.0/$30.0)
11. o1 (openai, $15.0/$60.0)
12. o1-mini (openai, $3.0/$12.0)

---

### T3.protocols Protocol 模块迁移 ✓

> Python 源: `src/codepilot/protocols/` — **空目录** (实际协议定义在 codepilot_foundation 外部包中)
> 备份: `legacy/python/codepilot/protocols/` — **空目录**
> 参考: `legacy/python/codepilot/providers/_protocols.py` re-export 列表

#### 源码分析

Python `src/codepilot/protocols/` 为空目录, 实际协议类型由 `codepilot_foundation.protocols._core` 外部包提供,
经 `providers/_protocols.py` re-export:
- `AgentEvent`, `Done`, `Message`, `TextDelta`, `ThinkingDelta`, `ToolCall`, `ToolCallResult`, `Usage`
- `ProviderProtocol`

迁移策略: 基于 re-export 列表 + 标准 LLM 流式协议模式重建 TS 类型定义。

#### 创建的 TS 文件

| TS 文件 | 功能 |
|--------|------|
| `packages/core/src/protocol/types.ts` | 协议类型定义 (Schema.Class + interface) |
| `packages/core/src/protocol/index.ts` | 模块入口 |
| `packages/core/src/protocol/__tests__/types.test.ts` | 单测 (19 测试) |

注意: 目录名为 `protocol` (单数), 避免与 `provider` 目录冲突。

#### 协议类型清单

| 类型 | 说明 | Schema 类型 |
|------|------|-------------|
| `MessageRole` | 消息角色字面量 (system/user/assistant/tool/developer) | Schema.Literal |
| `Usage` | token 用量 (input/output/cache_read/cache_write) | Schema.Class |
| `ContentBlock` | 消息内容块 (text/image/tool_use/tool_result) | Schema.Union |
| `Message` | 聊天消息 (role + content) | Schema.Class |
| `ToolCall` | 工具调用 (id/name/arguments) | Schema.Class |
| `ToolCallResult` | 工具结果 (id/name/content/is_error) | Schema.Class |
| `TextDelta` | 流式文本增量 | Schema.Class |
| `ThinkingDelta` | 流式思考增量 | Schema.Class |
| `Done` | 终止事件 (携带 usage + finish_reason) | Schema.Class |
| `AgentEvent` | 流式事件联合 (TextDelta \| ThinkingDelta \| ToolCall \| ToolCallResult \| Done) | Schema.Union |
| `ProviderProtocol` | LLM Provider 最小契约接口 (stream/generate) | interface |
| `StreamResult` | Provider 流式生成的事件流类型 | type alias |

---

### T3.memory Memory 模块迁移 ✓

> Python 源: `src/codepilot/memory/` (3 文件, ~293 LoC) — 已删除
> 备份: `legacy/python/codepilot/memory/` (`__init__.py`, `manager.py`, `store.py`)

#### 源码分析

Python 源码 (`memory/`):
- `store.py` — `MemoryEntry` dataclass + `MemoryStore` Protocol + `NoopMemoryStore` fallback
- `manager.py` — `MemoryManager` class: 双层存储 (SQLite + JSON fallback), filelock 并发控制
- `__init__.py` — re-export `MemoryManager`

关键设计点 (Python):
- 双层存储: 有 db 时用 SQLite `memories` 表, 无 db 时 fallback 到 `.codepilot/memories.json`
- `filelock.FileLock` 保护文件并发读写
- index-based 访问: `delete_project_memory(index)` / `delete_global_memory(index)`
- 区分 project (绑定 workspace_root) / global (workspace_root=NULL) 双层
- `_migrate_legacy_markdown()`: 旧版 `.md` 文件迁移到 `.json`
- `get_all_memories_text()`: 渲染为 `[Project Memory]\n- xxx\n[Global Memory]\n- yyy` 格式

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/memory/types.ts` | 类型定义 (MemoryEntry, MemoryScope, MemoryError) + 默认常量 (SCHEMA_VERSION, BUSY_TIMEOUT_MS) | - |
| `packages/core/src/memory/service.ts` | MemoryService (Context.Tag) — add/get/list/delete/clear/renderAllText | MemoryService |
| `packages/core/src/memory/layer.ts` | Drizzle memories 表 schema + MemoryLive (WAL+busy_timeout) + MemoryTestLive | - |
| `packages/core/src/memory/index.ts` | 模块入口 | - |
| `packages/core/src/memory/__tests__/memory.test.ts` | 单测 (28 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `MemoryManager` | `MemoryService` | Context.Tag Effect Service |
| `MemoryEntry` dataclass | `MemoryEntry` (readonly interface) | `text` → `content`, 新增 `key`/`updatedAt` |
| `MemoryStore` Protocol | `MemoryService` interface | 合并 Protocol 与 Manager 为单一 Service |
| `save_project_memory()` | `add(key, content, { scope: "project" })` | upsert 语义 (Python 是 append) |
| `save_global_memory()` | `add(key, content, { scope: "general" })` | 同上, workspaceRoot=null |
| `delete_project_memory(index)` | `delete(key)` | **重新设计**: index-based → key-based |
| `delete_global_memory(index)` | `delete(key)` | 同上 (合并, scope 通过 key 查找) |
| `list_memories()` | `list({ scope? })` | 按 scope/workspaceRoot 过滤 |
| `clear_all_memories()` | `clear({ scope? })` | 支持按 scope 清除 |
| `get_all_memories_text()` | `renderAllText()` | 输出格式与 Python 一致 |
| 双层存储 (SQLite+JSON) | Drizzle memories 表 | **ADR-027**: JSON fallback 移除 |
| `filelock.FileLock` | SQLite WAL + busy_timeout=5000ms | **重新设计**: 无需外部锁 |
| `_migrate_legacy_markdown()` | 未迁移 | 旧版 .md 迁移不在 TS 范围 |
| `MEMORY_MIGRATIONS` (外部包) | `schema_version` 字段 | Drizzle migrations 处理 schema 演进 |

#### Drizzle memories 表结构

```sql
CREATE TABLE memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,           -- 新增: 支持 key-based 访问
  content TEXT NOT NULL,              -- Python: text
  scope TEXT NOT NULL,                -- "project" | "general"
  workspace_root TEXT,                -- NULL for general
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,           -- 新增: upsert 时间戳
  schema_version INTEGER DEFAULT 1,
  tags TEXT                           -- 新增: JSON 序列化 string[]
);
CREATE INDEX idx_memories_scope_workspace ON memories(scope, workspace_root);
```

#### 并发模型 (替代 filelock)

| 机制 | 说明 |
|------|------|
| `PRAGMA journal_mode=WAL` | 读写不互斥, 提高并发吞吐 |
| `PRAGMA busy_timeout=5000` | 锁冲突自动重试 5s (替代 filelock 阻塞) |
| `PRAGMA synchronous=NORMAL` | WAL 模式下安全且更快 |
| `key UNIQUE` + `ON CONFLICT DO UPDATE` | 原子 upsert, 无需外部锁 |
| `DELETE WHERE key=?` | 原子删除, 无需外部锁 |

---

### T3.lsp LSP 模块迁移 ✓ (🟡 重新设计)

> Python 源: `src/codepilot/lsp/` (2 文件, ~470 LoC) — 已删除
> 备份: `legacy/python/codepilot/lsp/` (`__init__.py`, `manager.py`)

#### 源码分析

Python 源码 (`lsp/manager.py`):
- `LSPDiagnostic` / `LSPLocation` — 数据类, 含 to_dict
- `LSPManager` class — 多语言 LSP 客户端管理器
  - 持有 `multilspy.SyncLanguageServer` 实例, 通过 `run_in_executor` 转异步
  - `goto_definition` / `hover` / `find_references` / `workspace_symbols` 四个核心操作
  - `get_diagnostics` / `update_diagnostics` / `get_new_diagnostics` 诊断管理 (增量 diff)
  - `shutdown` 关闭所有 server
- `_LANGUAGE_MAP` — 12 种扩展名→语言名映射
- `_REQUEST_TIMEOUT=30s` — 请求超时
- multilspy 不可用时所有操作返回空 / None (降级模式)

设计要点 (🟡 范式转换):
- Python 直接持有 multilspy SyncLanguageServer, 通过 run_in_executor 转异步
- TS 不直接依赖具体 LSP 客户端库, 改为通过 `LspBackend` (Context.Tag) 抽象层注入
- 默认 `LspDegradedLive` 始终降级 (与 Python multilspy 不可用时的行为一致)
- 实际 LSP 集成由调用方注入自定义 `LspBackendLive` (vscode-languageclient 等)
- 诊断管理保留 Python 增量 diff 语义 (line + column + message 三元组)

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/lsp/types.ts` | LSPDiagnostic / LSPLocation / LSPSymbol / LSPHover / LspError + LspBackend 接口 + LANGUAGE_MAP / DEFAULT_LSP_REQUEST_TIMEOUT_MS | - |
| `packages/core/src/lsp/service.ts` | LspService + LspBackendTag + LspLive + LspDegradedLive + MockLspBackendLive + getLanguage() | LspService, LspBackendTag |
| `packages/core/src/lsp/index.ts` | 模块入口 | - |
| `packages/core/src/lsp/__tests__/service.test.ts` | 单测 (27 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `LSPManager` class | `LspService` (Context.Tag) | Effect Service |
| `multilspy.SyncLanguageServer` | `LspBackend` (Context.Tag interface) | 抽象 LSP 客户端, 默认 LspDegradedLive |
| `_LANGUAGE_MAP` 字典 | `LANGUAGE_MAP` 常量 | 完全一致 (12 条映射) |
| `LSPManager.get_language()` 静态方法 | `getLanguage()` 纯函数 | 模块级导出 |
| `goto_definition()` async | `gotoDefinition()` Effect | 返回 Effect<LSPLocation[]> |
| `hover()` async | `hover()` Effect | 返回 Effect<LSPHover \| null> |
| `find_references()` async | `findReferences()` Effect | 返回 Effect<LSPLocation[]> |
| `workspace_symbols()` async | `workspaceSymbols()` Effect | 返回 Effect<LSPSymbol[]> |
| `get_diagnostics()` / `update_diagnostics()` / `get_new_diagnostics()` | 同名 Effect 方法 | 保留三元组 (line+column+message) 增量 diff 语义 |
| `_REQUEST_TIMEOUT=30s` + `asyncio.wait_for` | `Effect.timeoutFail` | Effect 原生超时控制 |

---

### T3.browser Browser 模块迁移 ✓ (🟡 重新设计)

> Python 源: `src/codepilot/browser/` (2 文件, ~280 LoC) — 已删除
> 备份: `legacy/python/codepilot/browser/` (`__init__.py`, `session.py`)

#### 源码分析

Python 源码 (`browser/session.py`):
- `BrowserSession` class — playwright 浏览器会话管理器
  - 持有 `_playwright` / `_browser` / `_page` 三件套, 通过 `_ensure_browser` 惰性启动
  - `navigate` / `click` / `type_text` / `screenshot` / `scroll` / `evaluate` / `get_text` 七个操作
  - `action_count` / `session_start_time` 公开属性
  - `_require_browser` 装饰器统一降级 (返回错误字符串)
  - `close` 关闭所有资源
- `_DEFAULT_TIMEOUT=30000ms` / `_MAX_SCREENSHOT_WIDTH=1280` 常量
- playwright 不可用时所有操作返回 "错误: playwright 不可用" (降级模式)

设计要点 (🟡 范式转换):
- Python 直接持有 playwright async API 三件套
- TS 改为通过 `BrowserBackend` (Context.Tag) 抽象层注入
- 默认 `BrowserDegradedLive` 始终降级 (与 Python playwright 不可用时的行为一致)
- 实际浏览器集成由调用方注入自定义 `BrowserBackendLive` (playwright-core / puppeteer-core 等)
- 操作返回值使用 `BrowserActionResult` 结构 (success + message + data), 保留 Python 字符串描述语义
- `action_count` / `session_start_time` 保留 Python 公开属性行为

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/browser/types.ts` | BrowserActionResult / BrowserError / BrowserBackend / BrowserType / BrowserSessionState + MAX_SCREENSHOT_WIDTH / DEFAULT_BROWSER_TIMEOUT_MS | - |
| `packages/core/src/browser/service.ts` | BrowserService + BrowserBackendTag + BrowserLive + BrowserDegradedLive + MockBrowserBackendLive | BrowserService, BrowserBackendTag |
| `packages/core/src/browser/index.ts` | 模块入口 | - |
| `packages/core/src/browser/__tests__/service.test.ts` | 单测 (20 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `BrowserSession` class | `BrowserService` (Context.Tag) | Effect Service |
| playwright `_playwright/_browser/_page` 三件套 | `BrowserBackend` (Context.Tag interface) | 抽象浏览器引擎, 默认 BrowserDegradedLive |
| `available` property | `available()` Effect 方法 | 返回 Effect<boolean> |
| `navigate(url)` async → str | `navigate(url)` Effect | 返回 Effect<BrowserActionResult> |
| `click(selector)` async → str | `click(selector)` Effect | 同上 |
| `type_text(selector, text)` async → str | `typeText(selector, text)` Effect | camelCase 重命名 |
| `screenshot(full_page=False)` async → str | `screenshot(fullPage=false)` Effect | full_page → fullPage (TS 命名) |
| `scroll(direction, amount)` async → str | `scroll(direction, amount=500)` Effect | 默认值保留 |
| `evaluate(expression)` async → str | `evaluate(expression)` Effect | 同上 |
| `get_text(selector)` async → str | `getText(selector="body")` Effect | 默认值保留 |
| `action_count` / `session_start_time` 属性 | `getState()` Effect 方法 | 通过 BrowserSessionState 接口返回 |
| `_require_browser` 装饰器 | service 层 backend.available 检查 | Effect 内部条件分支 |
| `close()` async | `close()` Effect | 同上 |

---

### T3.telemetry Telemetry 模块迁移 ✓ (🟡 重新设计)

> Python 源: `src/codepilot/telemetry/` (5 文件, ~250 LoC) — 已删除
> 备份: `legacy/python/codepilot/telemetry/` (`__init__.py`, `health.py`, `metrics.py`, `plugin.py`, `spans.py`)

#### 源码分析

Python 源码:
- `__init__.py` — Telemetry 全局初始化 (惰性)
  - `_is_enabled()` — 环境变量检测 (CODEPILOT_TELEMETRY_ENABLED / OTEL_EXPORTER_OTLP_ENDPOINT)
  - `_init_telemetry()` — OTLP exporter / tracer provider / meter provider 初始化
  - `get_tracer()` / `get_meter()` / `is_enabled()` 全局访问
- `spans.py` — Span 包装工具
  - `trace(name, **attrs)` 装饰器/上下文管理器
  - `set_span_attribute(key, value)` / `record_exception(exc)`
- `metrics.py` — `Metrics` class
  - 9 个指标: 5 个 counter + 4 个 histogram
  - `record_llm_call` / `record_tool_call` / `record_security_block` / `record_session` 便捷方法
- `health.py` — 健康检查 HTTP 服务器 (Unix socket / TCP fallback)
- `plugin.py` — Plugin 注册接口

设计要点 (🟡 范式转换 — OpenCode Honeycomb/Sentry 集成 → TelemetryService Effect):
- Python 通过 opentelemetry-api OTLP 导出 (全局变量惰性初始化)
- TS 改为通过 `TelemetryBackend` (Context.Tag) 抽象层注入
- 默认 `TelemetryNoopLive` 始终 no-op (与 Python opentelemetry 未安装时的行为一致)
- 实际集成由调用方注入自定义 `TelemetryBackendLive` (@opentelemetry/sdk-node 等)
- `spans.py` 的 trace() 装饰器 → `withSpan()` Effect 辅助函数
- `metrics.py` 的 Metrics 类 → TelemetryService 的 `recordLlmCall` / `recordToolCall` 等方法
- 健康检查 (health.py) → `buildHealthResponse()` 纯函数 (避免在核心包引入 HTTP 依赖)

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/telemetry/types.ts` | HealthResponse / Span / TelemetryBackend / MetricName / BUILTIN_METRICS + DEFAULT_SERVICE_NAME / DEFAULT_HEALTH_PORT / DEFAULT_HEALTH_SOCKET_PATH + ENV_TELEMETRY_ENABLED / ENV_OTLP_ENDPOINT | - |
| `packages/core/src/telemetry/service.ts` | TelemetryService + TelemetryBackendTag + TelemetryLive + TelemetryNoopLive + MockTelemetryBackendLive + withSpan() + isTelemetryEnabled() + buildHealthResponse() | TelemetryService, TelemetryBackendTag |
| `packages/core/src/telemetry/index.ts` | 模块入口 | - |
| `packages/core/src/telemetry/__tests__/service.test.ts` | 单测 (46 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `_is_enabled()` 函数 | `isTelemetryEnabled(env)` 纯函数 | 接收 env 参数 (默认 process.env), 便于测试 |
| `_init_telemetry()` 惰性初始化 | `TelemetryLive` Layer | Effect Service 装配时初始化 |
| `get_tracer()` / `get_meter()` 全局 | `TelemetryService.startSpan()` / `incrementCounter()` / `recordHistogram()` | 通过 Context.Tag 注入 |
| `trace(name, **attrs)` 装饰器 | `withSpan(name, attrs, effect)` Effect 辅助 | Effect.ensuring 保证 span.end |
| `set_span_attribute(key, value)` | `TelemetryService.setSpanAttribute(key, value)` | 通过 span 栈查找当前 span |
| `record_exception(exc)` | `TelemetryService.recordException(error)` | 同上 |
| `Metrics` class + `metrics` 全局单例 | `TelemetryService` 方法 (recordLlmCall / recordToolCall / recordSecurityBlock / recordSession) | 9 个指标定义在 BUILTIN_METRICS 常量 |
| `record_llm_call(input, output, latency)` | `recordLlmCall({ inputTokens, outputTokens, latencyMs })` | 关键字参数对象 |
| `record_tool_call(name, duration, error)` | `recordToolCall({ name, durationMs, error })` | 同上 |
| `start_health_server()` async | `buildHealthResponse(path, ready)` 纯函数 | HTTP 服务器由调用方注入 (避免核心包引入 HTTP 依赖) |
| `_HEALTH_SOCKET_PATH` / port 9199 | `DEFAULT_HEALTH_SOCKET_PATH` / `DEFAULT_HEALTH_PORT=9199` | 常量保留 |
| `plugin.register(app)` | 未迁移 | 由 Plugin 模块统一处理 (Telemetry 作为 Plugin 域) |

---

### T3.hooks Hooks 模块迁移 ✓ (🟡 重新设计)

> Python 源: `src/codepilot/hooks/` (6 文件, ~591 LoC) — 已删除
> 备份: `legacy/python/codepilot/hooks/` (`__init__.py`, `_protocols.py`, `builtin.py`, `commit.py`, `lint.py`, `registry.py`)

#### 源码分析

Python 源码:
- `registry.py` — `HookEvent` enum (14 事件) + `HookResult` TypedDict (8 字段) + `BaseHook` ABC + `HookRegistry` 注册表
- `lint.py` — `LintHook`: TOOL_CALL_AFTER 时对 .py/.js/.ts/.go 文件运行 ruff/eslint/gofmt, 失败时返回 should_retry=True + retry_message
- `commit.py` — `GitCommitHook`: TOOL_CALL_AFTER 时调用 `GitManager.auto_commit`
- `builtin.py` — re-export 兼容模块
- `_protocols.py` — `HookRegistryProtocol` typing.Protocol
- `__init__.py` — 模块入口 re-export

设计要点 (🟡 重新设计):
1. **14 事件 → 8 transform 域映射**: 14 个 HookEvent 保留原枚举值，按语义分组到 8 个 HookDomain
   (tool / session / compact / turn / prompt / agent / error / transform)
2. **HookResult 字段重新设计**: Python 多 bool 字段 (should_retry/retry_message/override_input/review/cancel/context_modification)
   → TS 用 `HookAction` 判别联合 (kind: pass/cancel/modify_input/modify_context/retry/review_required)
3. **HookService 统一入口**: Python 多入口 (trigger/trigger_tool_before/trigger_tool_after)
   → TS 单一 `execute(event, input)` API + `executeAll(event, input)` (调试用)
4. **内置 Hook 重写为 plugin transform**: LintHook 直接导出为 `HookDef` 常量; GitCommitHook 为工厂函数 `gitCommitHook(git: GitService)` 返回 HookDef
5. **Effect-TS 短路语义**: cancel/retry/modify_input/review_required 短路; pass/modify_context 继续
6. **异常与超时**: 单 hook `Effect.fail` 被 catchAll 捕获转为 pass (与 Python "禁止抛异常" 一致); 超时用 `Effect.timeoutOption` 处理 (避免与 catchAll 错误混杂)

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/hook/types.ts` | HookEvent (14 enum) + HookDomain (8) + EVENT_TO_DOMAIN + HookAction (判别联合) + HookResult + HookInput + HookDef + HookError + HookAction 工厂 + validateHookName | - |
| `packages/core/src/hook/service.ts` | HookService (Context.Tag) — register/unregister/list/execute/executeAll | HookService |
| `packages/core/src/hook/registry.ts` | HookServiceLive (Layer.effect) — Ref<Map> 状态 + 优先级排序 + 域路由 + 短路 + 超时 | - |
| `packages/core/src/hook/builtin/lint.ts` | lintHook (HookDef 常量) — ruff/eslint/gofmt 子进程 + retry 短路 | - |
| `packages/core/src/hook/builtin/git-commit.ts` | gitCommitHook(git) 工厂函数 — 调用 GitService.autoCommit | - |
| `packages/core/src/hook/builtin/index.ts` | builtin re-export | - |
| `packages/core/src/hook/index.ts` | 模块入口 | - |
| `packages/core/src/hook/__tests__/hook.test.ts` | 单测 (48 测试) | - |

#### 14 事件 → 8 域映射表

| HookDomain | 包含的 HookEvent | 数量 |
|-----------|-----------------|------|
| `tool` | TOOL_CALL_BEFORE, TOOL_CALL_AFTER | 2 |
| `session` | SESSION_START, SESSION_END, SESSION_SHUTDOWN | 3 |
| `compact` | PRE_COMPACT, POST_COMPACT | 2 |
| `turn` | TURN_END | 1 |
| `prompt` | USER_PROMPT_SUBMIT | 1 |
| `agent` | AGENT_START, AGENT_END, AGENT_ERROR, AGENT_ABORT | 4 |
| `error` | ERROR | 1 |
| `transform` | (通用数据转换域, 对应 OpenCode v2 transform_* hook) | - |
| **合计** | **14 事件** | **14** |

#### HookResult 字段重新设计 (Python → TS)

| Python 字段 | TS HookAction kind | 说明 |
|------------|-------------------|------|
| `success=True` (无任何标志位) | `pass` | 通过，无副作用 |
| `cancel=True` | `cancel` | 取消当前操作（短路） |
| `override_input=dict` | `modify_input` | 覆盖工具输入（短路） |
| `context_modification=dict` | `modify_context` | 修改上下文（不短路） |
| `should_retry=True` + `retry_message` | `retry` | 触发重试（短路） |
| `review=True` | `review_required` | 需人工审查（短路） |
| `success=False` | (Effect.fail → catchAll → pass) | hook 执行失败, 转为 pass + output 记录错误 |
| `output=str` | `output` (HookAction 内可选字段) | 调试输出 |

#### 内置 Hook: Python class → TS plugin transform

| Python | TS | 形态 | 说明 |
|--------|-----|------|------|
| `LintHook(BaseHook)` | `lintHook: HookDef` (常量) | plugin transform | domain="tool", events=[ToolCallAfter]; 子进程通过 `node:child_process execFile` + `Effect.async` (与 bash.ts 一致) |
| `GitCommitHook(BaseHook)` | `gitCommitHook(git: GitService): HookDef` (工厂) | plugin transform | 工厂函数形态因需 GitService 依赖; Effect.catchAll 兜底 (与 Python except 一致) |

#### 短路语义对比

| Python `trigger_tool_after` | TS `execute(event, input)` | 说明 |
|---------------------------|---------------------------|------|
| 第一个 `should_retry=True` 立即返回 | 第一个 `action.kind === "retry"` 立即返回 | 短路 |
| 第一个 `cancel=True` 立即返回 | 第一个 `action.kind === "cancel"` 立即返回 | 短路 |
| - | 第一个 `action.kind === "modify_input"` 立即返回 | 短路 (P1-10 override_input 短路) |
| - | 第一个 `action.kind === "review_required"` 立即返回 | 短路 (P1-10 review 短路) |
| 全部 hook 执行完返回 list | 全部 pass 后返回最后结果 | 不短路 |
| `context_modification` 累积合并 | `modify_context` 由调用方累积合并 | 不短路 |

---

### T3.subagent SubAgent 模块迁移 ✓ (🟡 重新设计)

> Python 源: `src/codepilot/subagent/` (6 文件, ~330 LoC) — 已删除
> 备份: `legacy/python/codepilot/subagent/` (`__init__.py`, `base.py`, `orchestrator.py`, `registry.py`, `research.py`, `tracker.py`)

#### 源码分析

Python 源码 (`subagent/`):
- `base.py` — `SubAgent` ABC + `SubAgentTask` dataclass (max_tool_calls=10 / max_iterations=15 / max_context_tokens=32000) + `SubAgentResult` dataclass + `SubagentProtocol` typing.Protocol
- `orchestrator.py` — `SubAgentOrchestrator` class: `spawn_parallel(asyncio.gather)` + `_create_agent_loop` (每个 spawn 创建独立 ContextManager + AgentLoop)
- `tracker.py` — `ActiveTracker` class + `get_tracker()` 单例 + `RunInfo` dataclass (`threading.Lock` 并发保护)
- `registry.py` — `SubagentRegistry` class + `get_default()` 单例 (register/get/list)
- `research.py` — `ResearchSubagent(SubAgent)`: name="research" + 只读工具子集 + `RESEARCH_SYSTEM_PROMPT`
- `__init__.py` — re-export

设计要点 (🟡 范式转换):
- `asyncio.gather` → `Effect.forEach(tasks, fn, { concurrency: "unbounded" })`
- `threading.Lock` → `Ref` (Effect Fiber 安全的原子引用)
- 独立 ContextManager → 每个 spawn 创建独立 AgentLoop Layer + SessionStore Layer
- Python 全局单例 `get_tracker()` / `get_default()` → Effect Context.Tag Service + Live Layer
- `SubAgentTask` dataclass → readonly interface
- `SubagentProtocol` typing.Protocol → TS interface

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/subagent/types.ts` | 类型定义 (SubAgentTask, SubAgentResult, SubAgentProtocol, RunInfo, SubAgentError) + 默认常量 (DEFAULT_MAX_TOOL_CALLS=10, DEFAULT_MAX_ITERATIONS=15, DEFAULT_MAX_CONTEXT_TOKENS=32000, DEFAULT_READONLY_TOOLS, DEFAULT_SUBAGENT_SYSTEM_PROMPT, RESEARCH_SYSTEM_PROMPT) | - |
| `packages/core/src/subagent/service.ts` | SubAgentService + ActiveTrackerService + SubagentRegistryService (Context.Tag) | SubAgentService, ActiveTrackerService, SubagentRegistryService |
| `packages/core/src/subagent/orchestrator.ts` | makeSubAgentOrchestratorLive + ActiveTrackerLive + SubagentRegistryLive + makeResearchSubagent + makeSubAgentFullLayer + filterToolRegistry + collectFinalText | - |
| `packages/core/src/subagent/index.ts` | 模块入口 | - |
| `packages/core/src/subagent/__tests__/subagent.test.ts` | 单测 (29 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `SubAgentOrchestrator` class | `SubAgentService` (Context.Tag) | spawn / spawnParallel 方法 |
| `asyncio.gather(tasks)` | `Effect.forEach(tasks, fn, { concurrency: "unbounded" })` | 并行执行, 结果按输入顺序 |
| `ActiveTracker` + `threading.Lock` | `ActiveTrackerService` + `Ref<ReadonlyArray<RunInfo>>` | Fiber 安全原子引用 |
| `SubagentRegistry` + `get_default()` | `SubagentRegistryService` (Context.Tag) + `SubagentRegistryLive` Layer | 全局单例 → Context.Tag |
| `ResearchSubagent(SubAgent)` | `makeResearchSubagent(config): SubAgentProtocol` | 工厂函数, 返回 SubAgentProtocol |
| `SubAgentTask` dataclass | `SubAgentTask` (readonly interface) | max_tool_calls → maxToolCalls (camelCase) |
| `SubAgentResult` dataclass | `SubAgentResult` (readonly interface) | - |
| `SubagentProtocol` typing.Protocol | `SubAgentProtocol` (interface) | `run: (task) => Effect<string, SubAgentError>` |
| `tool_registry.subset()` | `filterToolRegistry(registry, allowedNames)` 纯函数 | 返回过滤后的 ToolRegistry |
| `_create_agent_loop()` 独立 ContextManager | `Layer.merge(makeAgentLoopLive(subConfig), SessionStoreLive)` 独立 Layer | 每个 spawn 创建独立 AgentLoop + SessionStore |
| `try/except + finally: done()` | `Effect.either` (错误捕获) + 显式 `done` 调用 | 错误捕获 + 资源释放 |

#### 关键设计决策

**1. R 参数暴露 ActiveTrackerService (调用时解析而非 Layer 构造时捕获)**:
- spawn/spawnParallel 的 R 参数为 `ActiveTrackerService`, 在调用时解析 (而非 Layer 构造时 `yield* ActiveTrackerService` 捕获)
- 原因: `Layer.merge(SubAgentLive, ActiveTrackerLive)` 不会自动将 ActiveTrackerLive 的服务提供给 SubAgentLive 的构建过程 (构建顺序问题)
- 参考 `AgentLoopService.run` 的 `R=SessionStore` 模式
- 修复过程: 初始版本在 Layer 构造时捕获, 导致 10 个测试报 "Service not found: ActiveTrackerService"; 改为调用时解析后 29 测试全部通过

**2. Effect.forEach concurrency:"unbounded" 等价 asyncio.gather**:
- 来源: T4.1-asyncio-to-effect.md 第四节 4.2 「ToolExecutor 并行/串行分组」
- 结果按输入顺序返回 (与 Python asyncio.gather 语义一致)
- 已在 OpenCode 源码中验证有使用先例

**3. 独立 Layer per spawn (状态隔离)**:
- 每个 spawn 创建独立的 `Layer.merge(makeAgentLoopLive(subConfig), SessionStoreLive)`
- 对应 Python `_create_agent_loop` 构造独立 ContextManager + AgentLoop
- 保证子代理间上下文/会话状态隔离

**4. 限额保留 (与 Python 完全一致)**:
- `DEFAULT_MAX_TOOL_CALLS=10` / `DEFAULT_MAX_ITERATIONS=15` / `DEFAULT_MAX_CONTEXT_TOKENS=32000`
- ResearchSubagent 默认 `maxToolCalls=8` (比 SubAgentTask 默认值更小, 与 Python `ResearchSubagent.max_tool_calls=8` 一致)
- 子代理默认只读工具集: `read_file / list_files / search_code / web_fetch / get_context`

**5. 效果捕获模式 (Effect.either)**:
- Python `try/except` 捕获子代理异常 → `Effect.either` 将失败转为 Either
- 保证 spawn 不会抛出 (与 Python 一致), 失败时返回 `SubAgentResult { success: false, error: ... }`
- `done` 结束回调在 finally 块中执行 (保证 tracker 清空)

---

## 验证结果

### 1. 创建的 TS 文件清单 (39 文件)

```
packages/core/src/cost/index.ts
packages/core/src/cost/types.ts
packages/core/src/cost/service.ts
packages/core/src/cost/__tests__/cost.test.ts
packages/core/src/models/index.ts
packages/core/src/models/types.ts
packages/core/src/models/schema.ts
packages/core/src/models/registry.ts
packages/core/src/models/__tests__/registry.test.ts
packages/core/src/protocol/index.ts
packages/core/src/protocol/types.ts
packages/core/src/protocol/__tests__/types.test.ts
packages/core/src/memory/index.ts
packages/core/src/memory/types.ts
packages/core/src/memory/service.ts
packages/core/src/memory/layer.ts
packages/core/src/memory/__tests__/memory.test.ts
packages/core/src/lsp/index.ts
packages/core/src/lsp/types.ts
packages/core/src/lsp/service.ts
packages/core/src/lsp/__tests__/service.test.ts
packages/core/src/browser/index.ts
packages/core/src/browser/types.ts
packages/core/src/browser/service.ts
packages/core/src/browser/__tests__/service.test.ts
packages/core/src/telemetry/index.ts
packages/core/src/telemetry/types.ts
packages/core/src/telemetry/service.ts
packages/core/src/telemetry/__tests__/service.test.ts
packages/core/src/hook/index.ts
packages/core/src/hook/types.ts
packages/core/src/hook/service.ts
packages/core/src/hook/registry.ts
packages/core/src/hook/builtin/index.ts
packages/core/src/hook/builtin/lint.ts
packages/core/src/hook/builtin/git-commit.ts
packages/core/src/hook/__tests__/hook.test.ts
packages/core/src/subagent/index.ts                       [本次新增]
packages/core/src/subagent/types.ts                      [本次新增]
packages/core/src/subagent/service.ts                    [本次新增]
packages/core/src/subagent/orchestrator.ts               [本次新增]
packages/core/src/subagent/__tests__/subagent.test.ts    [本次新增]
```

### 2. 单测运行结果 (本次新增 1 模块)

```
29 pass, 0 fail, 75 expect() calls
Ran 29 tests across 1 file. [531.00ms]
```

| 测试文件 | 通过 | 失败 |
|---------|------|------|
| `subagent/__tests__/subagent.test.ts` | 29 | 0 |

测试覆盖:
- `filterToolRegistry` (3 测试): 仅暴露 allowedNames 工具 / list 过滤 / filterByPolicy 受限
- `常量与默认值` (6 测试): DEFAULT_MAX_TOOL_CALLS=10 / DEFAULT_MAX_ITERATIONS=15 / DEFAULT_MAX_CONTEXT_TOKENS=32000 / DEFAULT_READONLY_TOOLS 5 个 / DEFAULT_SUBAGENT_SYSTEM_PROMPT 非空 / RESEARCH_SYSTEM_PROMPT 含 read-only
- `ActiveTrackerService` (3 测试): begin/active/activeCount/activeNames 基本流程 / 多个并行子代理追踪 (重名去重排序) / 结束回调幂等
- `SubagentRegistryService` (3 测试): register/get/list/names / 同名覆盖 / names 排序
- `SubAgentService` (9 测试): spawn 单任务成功 / spawnParallel 多任务并行顺序 / spawnParallel 空数组 / SubAgentResult 结构 / spawn 后 tracker 清空 / spawnParallel 后 tracker 清空 / makeSubAgentOrchestratorLive 分离装配 / 限额配置传递 / toolNames 限制工具集
- `makeResearchSubagent` (4 测试): name/description 正确 / run 返回文本 / 默认只读工具集 / 自定义 systemPrompt
- `makeSubAgentFullLayer` (1 测试): 三服务完整装配

### 3. 语法验证 (bun build --no-bundle)

本次新增模块通过 `bun build packages/core/src/subagent/index.ts --no-bundle` 无错误:

```
=== subagent/index.ts ===                                       [本次新增]
export * from "./types";
export * from "./service";
export * from "./orchestrator";
```

### 4. Python 源码删除确认

```
src/codepilot/cost/      → 已删除 (Test-Path: False)
src/codepilot/models/    → 已删除 (Test-Path: False)
src/codepilot/protocols/ → 已删除 (Test-Path: False)
src/codepilot/memory/    → 已删除 (Test-Path: False, 含 __pycache__ 已清理)
src/codepilot/lsp/       → 已删除 (Test-Path: False)
src/codepilot/browser/   → 已删除 (Test-Path: False)
src/codepilot/telemetry/ → 已删除 (Test-Path: False)
src/codepilot/hooks/     → 已删除 (Test-Path: False, 含 __pycache__ 已清理)
src/codepilot/subagent/  → 已删除 (6 个 .py 文件已删)                        [本次新增]
tests/unit/lsp/          → 已删除 (Test-Path: False)
tests/unit/browser/      → 已删除 (Test-Path: False)

legacy/python/codepilot/cost/    → 保留 (Test-Path: True)
legacy/python/codepilot/models/  → 保留 (Test-Path: True)
legacy/python/codepilot/protocols/ → 保留 (空目录, Test-Path: True)
legacy/python/codepilot/memory/  → 保留 (Test-Path: True, 3 文件)
legacy/python/codepilot/lsp/     → 保留 (Test-Path: True, 2 文件)
legacy/python/codepilot/browser/ → 保留 (Test-Path: True, 2 文件)
legacy/python/codepilot/telemetry/ → 保留 (Test-Path: True, 5 文件)
legacy/python/codepilot/hooks/   → 保留 (Test-Path: True, 6 文件)
legacy/python/codepilot/subagent/ → 保留 (6 文件)                          [本次新增]
```

### 5. packages/core/src/index.ts 导出更新

```typescript
export * from "./protocol"   // Phase 3 新增
export * from "./models"     // Phase 3 新增
export * from "./cost"       // Phase 3 新增
export * from "./memory"    // Phase 3 新增
export * from "./lsp"       // Phase 3 新增
export * from "./browser"   // Phase 3 新增
export * from "./telemetry" // Phase 3 新增
export * from "./hook"      // Phase 3 新增
export * from "./subagent"  // Phase 3 新增 (本次)
```

## 设计决策记录

### DP-cost-1: PricingProvider 抽象 (解耦 cost 与 models)

- **决策**: CostService 不直接依赖 ModelRegistryService, 而是依赖抽象的 `PricingProvider` (Context.Tag)
- **理由**: 避免 cost 模块对 models 模块的硬依赖, 允许独立测试与降级兜底
- **实现**:
  - `FallbackPricingLive`: 使用 FALLBACK_PRICE_TABLE (与 Python 兜底一致)
  - `ModelRegistryPricingLive`: 适配 ModelRegistryService → PricingProvider (在 models 模块装配时注入)
  - `CostLiveFull = Layer.provideMerge(CostLive, FallbackPricingLive)`: 完整装配

### DP-models-1: Schema.Class 替代 Pydantic BaseModel

- **决策**: 使用 Effect Schema.Class 替代 Pydantic BaseModel
- **理由**: ADR-024 全盘 Effect-TS, Schema.Class 提供运行时验证 + 类型推导
- **实现**: `req()` 辅助函数实现 `Field(default=...)` 等价语义 (constructor + decoding defaults)

### DP-protocol-1: protocol 单数目录名

- **决策**: TS 目录名为 `protocol` (单数), 而非 Python 的 `protocols` (复数)
- **理由**: 避免与 `provider` 目录在 IDE 自动补全中冲突
- **关联**: 任务说明明确要求 "用 protocol 单数避免与 provider 冲突"

### DP-protocol-2: 协议类型从 re-export 列表重建

- **决策**: 基于 `legacy/python/codepilot/providers/_protocols.py` 的 re-export 列表重建 TS 类型
- **理由**: Python `src/codepilot/protocols/` 为空目录, 实际类型在外部 `codepilot_foundation` 包中 (不在本仓库)
- **实现**: 使用 Effect Schema.Class 定义可解码的类型, ProviderProtocol 作为 interface (类型契约)

### DP-memory-1: key-based 访问替代 index-based (重新设计)

- **决策**: 将 Python 的 index-based 访问 (`delete_project_memory(index)`) 重新设计为 key-based (`delete(key)`)
- **理由**:
  - Python 的 index-based 访问在并发场景下索引会漂移 (删除一条后后续索引全变)
  - key-based 访问语义更清晰, 幂等性更好 (delete 不存在的 key 不报错)
  - 与任务说明的 Effect API 一致 (`add(key, content)` / `get(key)` / `delete(key)`)
- **实现**: memories 表新增 `key TEXT NOT NULL UNIQUE` 列, 所有 CRUD 按 key 操作
- **代价**: `add` 改为 upsert 语义 (Python 是 append-only), 语义上更适合 "记忆" 场景

### DP-memory-2: 双层存储合并为单一 Drizzle 表 (ADR-027)

- **决策**: Python 的双层存储 (SQLite + JSON fallback) 合并为单一 Drizzle memories 表
- **理由**:
  - ADR-027 要求全盘 Drizzle, JSON fallback 属于历史包袱
  - SQLite 内存库 (`file::memory:`) 已足够覆盖测试场景, 无需 JSON fallback
  - 单一存储简化心智模型, 避免 Python 双写一致性陷阱
- **实现**: `MemoryLive` 使用 libsql Drizzle, `MemoryTestLive` 使用 `file::memory:` 内存库
- **遗留**: Python `_migrate_legacy_markdown()` (旧版 .md → .json 迁移) 不在 TS 迁移范围

### DP-memory-3: filelock → SQLite WAL + busy_timeout (并发模型重新设计)

- **决策**: 用 SQLite 原生并发控制替代 Python `filelock.FileLock`
- **理由**:
  - filelock 是文件级互斥锁, 性能差且在 SQLite 场景下多余
  - SQLite WAL 模式读写不互斥, busy_timeout 自动重试, 已足够覆盖记忆模块的并发需求
  - key UNIQUE 约束 + `ON CONFLICT DO UPDATE` 保证 upsert 原子性, 无需外部锁
- **实现**:
  - `PRAGMA journal_mode=WAL` (读写不互斥)
  - `PRAGMA busy_timeout=5000` (锁冲突重试 5s, 替代 filelock 阻塞)
  - `PRAGMA synchronous=NORMAL` (WAL 下安全且更快)
  - `INSERT ... ON CONFLICT(key) DO UPDATE` (原子 upsert)
- **权衡**: 内存库 (`:memory:`) 不支持 WAL (始终为 MEMORY 模式), 但 PRAGMA 调用不报错, 生产文件库生效

### DP-lsp-1: multilspy → LspBackend 抽象层 (🟡 范式转换)

- **决策**: TS 不直接依赖 multilspy (Python-only), 改为通过 `LspBackend` (Context.Tag) 抽象层注入
- **理由**:
  - multilspy 是 Python 包, 无 TS 等价; 直接绑定 vscode-languageclient 会引入 IDE-only 依赖
  - 抽象层允许在 CLI / IDE / Server 不同运行时注入不同后端
  - 默认 `LspDegradedLive` 始终降级, 与 Python multilspy 不可用时的行为一致
- **实现**:
  - `LspBackendTag` (Context.Tag) 定义 LSP 客户端契约 (gotoDefinition / hover / findReferences / workspaceSymbols / shutdown)
  - `LspLive(config)` Layer 通过 `Layer.provideMerge` 注入 LspBackend, 应用 Effect.timeoutFail 实现超时
  - `LspDegradedLive` 始终降级, 用于无 LSP 后端的运行时
  - `MockLspBackendLive` 用于单元测试
- **代价**: Python 的 `run_in_executor` 转异步在 TS 中无意义 (Effect 本身是异步原语), 但语义等价

### DP-lsp-2: 诊断增量 diff 语义保留 (line + column + message 三元组)

- **决策**: `getNewDiagnostics` 保留 Python 的三元组去重逻辑 (`(line, column, message)` Set)
- **理由**:
  - cline 的增量诊断模式 (只推送新增诊断) 在 IDE 场景下避免重复提示
  - 三元组而非完整对象比较, 允许 severity / source 变化不算"新增"
- **实现**: `diagnosticKey(d) = "${d.line}:${d.column}:${d.message}"` 字符串 key

### DP-browser-1: playwright → BrowserBackend 抽象层 (🟡 范式转换)

- **决策**: TS 不直接依赖 playwright (Node 包), 改为通过 `BrowserBackend` (Context.Tag) 抽象层注入
- **理由**:
  - playwright 是可选依赖 (安装需 `bun add playwright`), 不应在核心包硬绑定
  - 抽象层允许注入 playwright-core / puppeteer-core / 未来的 browserless 后端
  - 默认 `BrowserDegradedLive` 始终降级, 与 Python playwright 不可用时的行为一致
- **实现**:
  - `BrowserBackendTag` (Context.Tag) 定义浏览器引擎契约 (navigate / click / typeText / screenshot / scroll / evaluate / getText / close)
  - `BrowserLive(config)` Layer 通过 `Layer.provideMerge` 注入 BrowserBackend, 应用超时 + 计数器
  - `BrowserDegradedLive` 始终降级, 所有操作返回 `错误: playwright 不可用` (保留 Python 字符串语义)
- **代价**: 操作返回值从 Python 的字符串改为 `BrowserActionResult` 结构 (success + message + data), 但保留字符串描述语义

### DP-browser-2: action_count / session_start_time 通过 Ref 状态管理

- **决策**: Python 的 `action_count` / `session_start_time` 公开属性改为 `Ref<number>` + `getState()` Effect 方法
- **理由**:
  - Effect Service 不应直接暴露可变状态, 通过 Ref 包装提供 Effect-typed 访问
  - `getState()` 返回 `BrowserSessionState` 接口, 保留 Python 公开属性的语义
- **实现**:
  - `actionCountRef = Ref.make(0)`: 每次操作前自增 (与 Python `self.action_count += 1` 一致)
  - `sessionStartRef = Ref.make(0)`: 首次 navigate 时设置为 `Date.now()` (对应 Python `time.time()`)

### DP-telemetry-1: OpenTelemetry → TelemetryBackend 抽象层 (🟡 范式转换)

- **决策**: TS 不直接依赖 @opentelemetry/api, 改为通过 `TelemetryBackend` (Context.Tag) 抽象层注入
- **理由**:
  - OpenTelemetry SDK 体积大, 不应在核心包硬绑定
  - 抽象层允许注入 OTLP / Honeycomb / Sentry / 自定义导出器
  - 默认 `TelemetryNoopLive` 始终 no-op, 与 Python opentelemetry 未安装时的行为一致
- **实现**:
  - `TelemetryBackendTag` (Context.Tag) 定义 trace + metrics 契约 (startSpan / incrementCounter / recordHistogram / shutdown)
  - `TelemetryLive()` Layer 通过 `Layer.provideMerge` 注入 TelemetryBackend
  - `TelemetryNoopLive` 始终 no-op, 所有操作静默成功
- **代价**: Python 的全局 `_tracer` / `_meter` 单例改为 Effect Context 注入, 测试更易 mock

### DP-telemetry-2: spans.py trace 装饰器 → withSpan Effect 辅助

- **决策**: Python 的 `trace(name, **attrs)` 装饰器/上下文管理器改为 `withSpan(name, attrs, effect)` Effect 辅助函数
- **理由**:
  - Effect 的资源管理通过 `Effect.ensuring` 保证释放, 比 Python `async with` 更适合 Effect 风格
  - 装饰器模式在 Effect 中可由 `Effect.fn` / `Effect.fnUntraced` 表达, 但 `withSpan` 更显式
- **实现**:
  - `withSpan(name, attrs, effect)`: 启动 span → 执行 effect → `Effect.ensuring(span.end)` 保证释放
  - 失败路径: span 自动 end (Effect.ensuring 在失败时仍执行), 异常向上传播
  - `TelemetryService.setSpanAttribute` / `recordException` 通过内部 span 栈查找当前 span

### DP-telemetry-3: 健康检查 buildHealthResponse 纯函数 (避免 HTTP 依赖)

- **决策**: Python `start_health_server()` 异步函数改为 `buildHealthResponse(path, ready)` 纯函数
- **理由**:
  - HTTP 服务器 (Unix socket / TCP) 在核心包中引入会增加 node:http 硬依赖
  - 健康检查协议 (路径 → 响应体) 是纯函数, 适合在核心包中暴露
  - 实际 HTTP 服务器由调用方注入 (Worker / Node http 模块)
- **实现**:
  - `buildHealthResponse(path, ready)`: 根据路径返回 `HealthResponse` 对象 (`/` → status:ok; `/ready` → status:ok + ready)
  - `DEFAULT_HEALTH_PORT=9199` / `DEFAULT_HEALTH_SOCKET_PATH` 常量保留 (调用方使用)
- **遗留**: Python 的 socket 文件清理 / Unix→TCP fallback 逻辑由调用方实现

### DP-hook-1: 14 事件 → 8 transform 域映射 (🟡 重新设计)

- **决策**: 保留 Python 14 个 HookEvent 枚举值，按语义分组到 8 个 HookDomain
- **理由**:
  - 14 事件保留兼容 Python 调用方语义 (TOOL_CALL_BEFORE/SESSION_START 等字符串值不变)
  - 8 域减少注册样板: 一个 hook 接收同域内所有事件 (无需为 pre/post_tool_use 分别注册)
  - 与 OpenCode v2 PluginCapabilities 9 个 hook 名近似 (合并 pre_tool_use + post_tool_use → tool)
- **实现**:
  - `EVENT_TO_DOMAIN` 静态映射表 + `domainOf(event)` 辅助函数
  - HookDef.domain 字段声明所属域; HookDef.events 可选过滤同域内特定事件
  - HookService.execute 内部按域路由 → 按 priority 排序 → 按 events 过滤

### DP-hook-2: HookResult 多 bool 字段 → HookAction 判别联合 (🟡 重新设计)

- **决策**: Python HookResult 8 字段 (success/output/should_retry/retry_message/context_modification/override_input/review/cancel) 重新设计为 `HookAction` 判别联合
- **理由**:
  - Python 多 bool 字段存在组合歧义 (should_retry=True 同时 cancel=True 时如何处理?)
  - 判别联合通过 `kind` 字段强制单选, 消除歧义
  - Effect-TS 风格: 错误通过 Effect.fail 表达 (替代 success=False), 动作通过判别联合表达
- **实现**:
  - 6 种 kind: pass / cancel / modify_input / modify_context / retry / review_required
  - `isShortCircuit(action)` 辅助函数判定短路 (cancel/retry/modify_input/review_required)
  - `HookAction` 命名空间提供工厂方法 (pass/cancel/modifyInput/modifyContext/retry/reviewRequired)

### DP-hook-3: 内置 Hook 重写为 plugin transform

- **决策**: Python `LintHook(BaseHook)` / `GitCommitHook(BaseHook)` 类形态重写为 TS `HookDef` 常量 / 工厂函数
- **理由**:
  - LintHook 无外部依赖 (仅子进程) → 直接导出为 `lintHook: HookDef` 常量
  - GitCommitHook 依赖 GitService → 用工厂函数 `gitCommitHook(git): HookDef` 注入依赖
  - HookDef 形态与 OpenCode v2 plugin transform 接口对齐 (plugin 作者按此接口实现)
- **实现**:
  - `lintHook`: domain="tool", events=[ToolCallAfter], priority=50; 子进程通过 `node:child_process execFile` + `Effect.async` (与 tool/bash.ts 一致)
  - `gitCommitHook(git)`: domain="tool", events=[ToolCallAfter], priority=100; `Effect.catchAll` 兜底 (与 Python except 一致, 不传播 GitError)
  - 旧名兼容: `LintHook = lintHook` / `GitCommitHook = gitCommitHook` (与 Python class 名对齐)

### DP-hook-4: Effect.timeoutOption 处理超时 (避免与 catchAll 错误混杂)

- **决策**: 用 `Effect.timeoutOption` 而非 `Effect.timeout` 处理 hook 超时
- **理由**:
  - `Effect.timeout(dur)` 失败时产生 `TimeoutException`, 与 hook 自身的 `Effect.fail(HookError)` 都是 fail
  - 若用 `Effect.catchAll` 兜底, 会同时捕获 TimeoutException 和 HookError, 无法区分
  - `Effect.timeoutOption(dur)` 返回 `Effect<Option<A>>` (成功路径不抛 fail), 可清晰区分超时与 hook 失败
- **实现**:
  - 内层 `Effect.catchAll((err: HookError) => ...)` 仅捕获 hook 显式 fail (转为 pass + output="hook failed: ...")
  - 外层 `Effect.timeoutOption(dur).pipe(Effect.map(opt => ...))` 处理超时 (None 时转为 pass + output="hook timeout after Xms")
  - 两层管道分离: catchAll 不再误捕 TimeoutException

---

### T3.legacy-db DB 迁移辅助工具模块迁移 ✓ (🟡 重新设计)          [本次新增]

> Python 源: `src/codepilot/db/` (5 文件, ~340 LoC) — 已删除
> 备份: `legacy/python/codepilot/db/` (`__init__.py`, `manager.py`, `repositories/__init__.py`, `repositories/audit_repo.py`, `repositories/memory_repo.py`, `repositories/session_repo.py`)
> 目标路径: `packages/core/src/legacy-db/` (避免与已有 `packages/core/src/db/` Drizzle 新 schema 冲突)

#### 源码分析

Python 源码:
- `db/manager.py` (~134 LoC) — `DatabaseManager` 类 (aiosqlite 连接管理 + SCHEMA_SQL DDL + 4 表初始化)
- `db/repositories/audit_repo.py` (~53 LoC) — `AuditRepository` (log/list_recent/count_by_event_type)
- `db/repositories/memory_repo.py` (~96 LoC) — `MemoryRepository` (list_by_scope/add/delete/delete_all_by_scope/count_by_scope)
- `db/repositories/session_repo.py` (~116 LoC) — `SessionRepository` (save/load/list_sessions/get_latest/cleanup_old_sessions + _row_to_record)

旧 SQLite Schema 4 表 (与 Python `SCHEMA_SQL` 字节一致):
1. `schema_migrations` — 迁移版本表 (domain, version)
2. `sessions` — 会话表 (session_id, start_time, end_time, workspace_root, messages, tool_calls, token_usage, provider, model, created_at, updated_at)
3. `memories` — 记忆表 (id, text, scope, workspace_root, created_at, schema_version)
4. `audit_logs` — 审计日志表 (id, timestamp, event_type, details, user, result, error, request_id, session_id, trace_id)

设计要点 (🟡 重新设计):
- Python `DatabaseManager` 是通用 aiosqlite 连接管理器; TS 迁移为"旧 schema 兼容 + 数据迁移辅助"工具
- 不直接复用 `packages/core/src/db/sql.ts` 的 `createDb` (那是新 schema), 而是独立定义 `legacySchema` (Drizzle 旧表对象)
- 旧 schema 行类型 (`LegacySessionRow` 等) 与 Python 列名严格一致 (snake_case → camelCase 转换)
- `LegacyDbService` (Context.Tag) 合并 Python 端 DatabaseManager + 3 个 Repository 类的查询能力, 避免服务爆炸
- `LegacyMigratorService` (Context.Tag) 封装"旧 schema → 新 schema"迁移逻辑, 为 Phase 5 数据迁移前置
- 实际 libsql 装配归 Phase 5 (当前 `LegacyDbLive` 为占位实现); 当前提供 `makeInMemoryLegacyDbLive` 测试工厂

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/legacy-db/types.ts` | 类型定义 (LegacyDbError + 4 表行类型 + 迁移配置 + 结果统计) + 常量 (DEFAULT_LEGACY_DB_PATH, LEGACY_SCHEMA_VERSION, LEGACY_TABLE_NAMES) | - |
| `packages/core/src/legacy-db/schema.ts` | LEGACY_SCHEMA_SQL DDL 常量 (与 Python SCHEMA_SQL 字节一致) + Drizzle 旧表对象 (legacySchemaMigrations/legacySessions/legacyMemories/legacyAuditLogs) + legacySchema 聚合 | - |
| `packages/core/src/legacy-db/compat.ts` | LegacyDbService (Context.Tag) + deserializeSessionRow + LegacyDbLive (占位) + makeInMemoryLegacyDbLive (测试工厂) + InMemoryLegacyDbState | LegacyDbService |
| `packages/core/src/legacy-db/migrator.ts` | LegacyMigratorService (Context.Tag) + rowToNewSession + convertLegacyRow + LegacyMigratorLive + LegacyMigratorLiveFull | LegacyMigratorService |
| `packages/core/src/legacy-db/index.ts` | 模块入口 | - |
| `packages/core/src/legacy-db/__tests__/migrator.test.ts` | 单测 (30 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `DatabaseManager` (aiosqlite) | `LegacyDbService` (Context.Tag) | 合并 DatabaseManager + 3 Repository 查询能力 |
| `DatabaseManager.connect/_init_schema` | `LegacyDbService.initialize` | Effect.Effect<void, LegacyDbError> |
| `DatabaseManager.close` | `LegacyDbService.close` | Effect.Effect<void, LegacyDbError> |
| `SCHEMA_SQL` 常量 | `LEGACY_SCHEMA_SQL` 常量 | 字节一致, 用于测试中创建旧 schema DB |
| (无 Drizzle 对象) | `legacySchema` + `legacySessions` 等 | 新增: Drizzle ORM 旧表对象 (ADR-027 全盘 Drizzle) |
| `SessionRepository.load/list_sessions/get_latest` | `LegacyDbService.getSession/listSessions/getLatestSession` | 返回 LegacySessionRow |
| `SessionRepository._row_to_record` | `deserializeSessionRow` (纯函数) | JSON 字符串 → 对象, 损坏时 fallback |
| `MemoryRepository.list_by_scope/count_by_scope` | `LegacyDbService.listMemoriesByScope/countMemoriesByScope` | 按 scope + workspaceRoot 过滤 |
| `AuditRepository.list_recent/count_by_event_type` | `LegacyDbService.listRecentAuditLogs/countAuditLogsByEventType` | 按 timestamp 倒序 |
| (无对应) | `LegacyDbService.listAllMemories` | 新增: 列出全部 memories (迁移器专用, Python 端无此方法) |
| (无对应) | `LegacyDbService.getSchemaVersion/setSchemaVersion` | 新增: schema_migrations 表读写 (迁移版本管理) |
| (无对应) | `LegacyMigratorService.migrateSessions/migrateMemories/migrateAuditLogs/migrateAll` | 新增: 旧 → 新 schema 迁移骨架 (Phase 5 完善写入) |
| (无对应) | `LegacyMigratorService.isMigrated/markMigrated` | 新增: 基于 schema_migrations 表的版本检查 |
| (无对应) | `rowToNewSession` (纯函数) | 新增: LegacySessionRow → NewSessionRecord 字段映射 |
| (无对应) | `convertLegacyRow` (纯函数) | 新增: deserialize + convert 一站式入口 |

#### 迁移目标说明 (Phase 5 完善)

当前 Phase 3 仅完成:
- 类型契约 (LegacyDbService / LegacyMigratorService 接口定义)
- 旧 schema DDL + Drizzle 旧表对象 (供 Phase 5 libsql 装配使用)
- 旧 → 新 schema 字段映射纯函数 (rowToNewSession / convertLegacyRow)
- 内存式测试工厂 (makeInMemoryLegacyDbLive) 验证迁移器逻辑

Phase 5 待完善:
- libsql client 装配的完整 LegacyDbLive (替换占位实现)
- 实际写入新 schema 表 (当前 migrate* 仅统计, 不写入)
- 批量分页 + 断点续跑 + 错误恢复
- 与 `packages/core/src/db/` (新 Drizzle schema) 的装配集成

---

### T3.legacy-ui UI 类型定义和接口骨架模块迁移 ✓ (🟡 重新设计)          [本次新增]

> Python 源: `src/codepilot/ui/` (7 文件, ~911 LoC) — 已删除
> 备份: `legacy/python/codepilot/ui/` (`__init__.py`, `_live_panel.py`, `_panels.py`, `_slash.py`, `banner.py`, `diff_view.py`, `display.py`)
> 目标路径: `packages/tui/src/legacy-ui/` (归入 TUI 包, 实际组件迁移归 Phase 4)

#### 源码分析

Python 源码 (7 文件 / ~911 LoC):
- `ui/__init__.py` (14 LoC) — 包初始化, 导出 DisplayManager/show_banner/render_diff/render_new_file
- `ui/_live_panel.py` (107 LoC) — `AssistantLivePanel` 类, 封装 rich.live.Live 显示 assistant 流式回复 (refresh_per_second=15)
- `ui/_panels.py` (149 LoC) — 6 个 build_*_panel 函数 + format_arguments + mask_api_key
- `ui/_slash.py` (256 LoC) — 5 个 show_* 函数 (show_stats/show_config/show_history/show_help/show_sessions)
- `ui/banner.py` (117 LoC) — show_banner (ASCII art + Panel + Align.center)
- `ui/diff_view.py` (133 LoC) — render_diff/render_new_file (difflib + 行首着色)
- `ui/display.py` (315 LoC) — `DisplayManager` 类 (实现 agent.loop.UICallback Protocol)

设计要点 (🟡 重新设计):
- Python Rich/prompt_toolkit 命令式渲染 → TS 仅创建"类型定义 + 接口骨架 + 纯函数实现"
- 实际组件渲染 (SolidJS `<Panel>` / `<text>` / `<diff>`) 归 Phase 4 (T4.3 Rich→OpenTUI)
- 当前类型对齐 Python rich.panel.Panel / rich.text.Text / rich.live.Live 的语义
  - `RichPanel`: 边框 + 标题 + 内容 + padding + 对齐
  - `RichText`: 富文本片段 (可拼装 + 风格)
  - `RichLive`: 实时刷新句柄 (start/update/stop)
- 纯函数完全实现 (无 IO 副作用): formatArguments/maskApiKey/build*Panel/renderDiff/renderNewFile/buildBanner 等
- Effect Service 提供接口契约: AssistantLivePanelService / SlashCommandService / DisplayManagerService
- 默认 Live Layer (AssistantLivePanelLive / SlashCommandLive / DisplayManagerLiveFull) 基于 Ref 状态管理

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/tui/src/legacy-ui/types.ts` | 类型定义 (LegacyUiError + RichStyle/RichText/RichPanel/RichConsole/RichLive + DiffLine/BannerInfo/TokenUsageDisplay/CompressionStats + UICallback/ExtendedUICallback/SlashCommandRenderer 接口) + 纯函数 (plainText/styledText/assembleText/makePanel/makeMemoryConsole/detectDiffLineType/colorizeDiffLine) + 常量 (DEFAULT_BANNER_ASCII/DEFAULT_SLASH_COMMANDS/DEFAULT_REFRESH_PER_SECOND/DIFF_LINE_STYLE_MAP) | - |
| `packages/tui/src/legacy-ui/panels.ts` | 8 个 build*Panel 纯函数 (对应 Python _panels.py) + formatArguments + maskApiKey | - |
| `packages/tui/src/legacy-ui/diff-view.ts` | generateUnifiedDiff + buildDiffText + renderDiff + renderNewFile (对应 Python diff_view.py) | - |
| `packages/tui/src/legacy-ui/banner.ts` | getProviderDisplay + getSecurityDisplay + getContextDisplay + buildBanner + showBanner (对应 Python banner.py) | - |
| `packages/tui/src/legacy-ui/live-panel.ts` | LivePanelState + buildAssistantPanel + AssistantLivePanelService + AssistantLivePanelLive (对应 Python _live_panel.py) | AssistantLivePanelService |
| `packages/tui/src/legacy-ui/slash.ts` | 5 个 build*Panel 纯函数 (对应 Python _slash.py) + DEFAULT_HELP_ENTRIES + SlashCommandService + SlashCommandLive | SlashCommandService |
| `packages/tui/src/legacy-ui/display.ts` | DisplayManagerConfig + DisplayManagerState + DisplayManagerService + DisplayManagerLive + DisplayManagerLiveFull (对应 Python display.py DisplayManager 类) | DisplayManagerService |
| `packages/tui/src/legacy-ui/index.ts` | 模块入口 | - |
| `packages/tui/src/legacy-ui/__tests__/legacy-ui.test.ts` | 单测 (74 测试) | - |

#### Python → TS 映射

| Python (Rich) | TS (Effect + 纯函数) | 说明 |
|---------------|---------------------|------|
| `rich.panel.Panel` | `RichPanel` interface | 边框 + 标题 + 内容 + padding + 对齐 |
| `rich.text.Text` + `Text.assemble(*parts)` | `RichText` interface + `assembleText(...)` | 富文本片段拼装 |
| `rich.style.Style` 字符串 | `RichStyle` type (string union + 兜底) | bold/dim/italic/green/yellow/red/cyan 等 |
| `rich.console.Console` | `RichConsole` interface + `makeMemoryConsole` | 类型契约 + 测试用内存实现 |
| `rich.live.Live` (refresh_per_second=15) | `RichLive` interface + `DEFAULT_REFRESH_PER_SECOND=15` | 类型契约 (实际渲染归 Phase 4) |
| `rich.align.Align.center` | `RichPanel.align="center"` | Panel 属性 |
| `rich.panel.Panel(border_style="green")` | `RichPanel.borderStyle="green"` | 属性映射 |
| `_panels.format_arguments` | `formatArguments` (纯函数) | 字段格式化 (字符串/数字/null/JSON) |
| `_panels.mask_api_key` | `maskApiKey` (纯函数) | API Key 掩码 (*** + 末 4 位) |
| `_panels.build_tool_call_panel` 等 6 个 | `buildToolCallPanel` 等 8 个 (纯函数) | 新增 buildTokenUsagePanel (对应 display.py) |
| `diff_view.render_diff` + `difflib.unified_diff` | `renderDiff` + `generateUnifiedDiff` (简化版) | Phase 4 可替换为 diff-match-patch |
| `diff_view._colorize_diff_line` | `colorizeDiffLine` + `detectDiffLineType` (纯函数) | 行首前缀 → DiffLineType → RichStyle |
| `banner.show_banner` | `buildBanner` + `showBanner` (纯函数) | ASCII art + Provider/Workspace/Security/Context |
| `banner._get_provider_display` | `getProviderDisplay` (纯函数) | provider 名称映射 (4 个内置) |
| `banner._get_security_display` | `getSecurityDisplay` (纯函数) | Sandbox ON / Approval ON\|OFF |
| `banner._get_context_display` | `getContextDisplay` (纯函数) | 120K tokens max / Auto-compress at 70% |
| `_live_panel.AssistantLivePanel` | `AssistantLivePanelService` (Context.Tag) + `AssistantLivePanelLive` | start/updateText/updateThinking/stop/getState/getCurrentPanel |
| `_live_panel._build_assistant_panel` | `buildAssistantPanel` (纯函数) | thinking + 分隔线 + text |
| `_slash.show_stats` 等 5 个 | `buildStatsPanel` 等 5 个 (纯函数) + `SlashCommandService` | 类型契约 + SlashCommandLive 实现 |
| `display.DisplayManager` | `DisplayManagerService` (Context.Tag) + `DisplayManagerLive` + `DisplayManagerLiveFull` | 实现 ExtendedUICallback + slash 命令显示 |
| `display.DisplayManager` 实例变量 | `DisplayManagerState` + Ref 状态管理 | _cumulative_input/_cumulative_output/livePanel |
| `agent.loop.UICallback` Protocol | `UICallback` + `ExtendedUICallback` interface | 7 + 3 = 10 个回调方法 |

#### Phase 4 待完善 (实际组件迁移)

当前 Phase 3 仅完成:
- 类型契约 (RichPanel/RichText/RichConsole/RichLive/UICallback 等)
- 纯函数实现 (formatArguments/maskApiKey/build*Panel/renderDiff/buildBanner 等)
- Effect Service 接口 (AssistantLivePanelService/SlashCommandService/DisplayManagerService)
- 默认 Live Layer (基于 Ref 状态管理, 不含实际终端渲染)
- 内存式 RichConsole (makeMemoryConsole) 用于测试

Phase 4 待完善 (T4.3 Rich→OpenTUI):
- 替换纯函数 RichPanel 为 @opentui/solid JSX `<Panel>`/`<text>`/`<diff>`
- 替换 RichConsole 为 OpenTUI renderer (targetFps=60)
- 替换 RichLive 为 SolidJS signal + effect → Renderable 自动渲染
- 替换 prompt_toolkit.PromptSession 为 @opentui/solid `<textarea>` + prompt/index.tsx
- 引入 33 套主题 JSON (替代 Python 硬编码 style 字符串)

---

### T3.scheduler Scheduler 模块迁移 ✓

> Python 源: `src/codepilot/scheduler/` (2 文件, ~250 LoC) — 已删除
> 备份: `legacy/python/codepilot/scheduler/` (`__init__.py`, `manager.py`)
> 迁移难度: 🔴 红色无等价物 (T3.4 §7.1), 需自研调度引擎

#### 源码分析

Python 源码 (`scheduler/manager.py`):
- `SchedulerManager` class — 基于 APScheduler `AsyncIOScheduler` 的调度器
- `ScheduledTask` dataclass — 内存任务对象 (id/name/cron_expr/task_prompt/last_run/run_count/enabled/lease_seconds)
- APScheduler 集成:
  - `CronTrigger.from_crontab(expr)` — 解析 5 字段 cron 表达式
  - `IntervalTrigger(seconds=N)` — 秒级间隔触发器
  - `max_instances=1` — 防止任务重复执行
  - `coalesce=True` — 合并积压的 tick
  - `lease_seconds=300` — 任务认领租约 (5 分钟)
- `_GLOBAL_MAX_CONCURRENCY=5` — 全局并发上限 (常量)
- `_task_runner: Callable[[str], Coroutine[Any, Any, str]]` — 任务执行回调
- 内存 `_tasks: dict[str, ScheduledTask]` — 任务存储 (重启丢失)

设计要点:
- 🔴 红色无等价物: OpenCode 无对应模块, Node.js 生态无单一库覆盖 APScheduler 全部能力
- 迁移策略: `node-cron` + 自建 `scheduled_task` 表 (Drizzle) + 租约机制 (替代 APScheduler 三大特性)
- 全盘 Effect-TS (ADR-024): SchedulerManager → SchedulerService (Context.Tag) + TaskRunnerTag (Context.Tag 注入)
- 全盘 Drizzle (ADR-027): 内存 _tasks dict → SQLite scheduled_task 表持久化 (重启不丢失)
- 租约机制 (核心): lease_until 字段 + 乐观锁 `UPDATE WHERE lease_until IS NULL OR < now`
  - 替代 Python `max_instances=1` (lease 活跃时跳过执行)
  - 替代 Python `coalesce=True` (recoverMissedExecutions:false + lease 跳过)
  - 替代 Python `lease_seconds=300` (lease_until 时间戳)
- Python `filelock` 跨进程锁 → SQLite WAL + busy_timeout (与 memory 模块一致)
- node-cron API (源自 `@types/node-cron@3.0.11`):
  - `schedule(expression, fn, options)` → ScheduledTask (start/stop/now)
  - `validate(expression)` → boolean
  - `ScheduleOptions.recoverMissedExecutions` 默认 false (对应 coalesce=True)
- IntervalTrigger 秒级 → node-cron 分钟级 (intervalToCron 转换, 60s → "X X X X X", 300s → "step 5")

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service / Drizzle |
|--------|------|--------------------------|
| `packages/core/src/scheduler/types.ts` | 类型定义 (SchedulerError TaggedError + ScheduleTaskDef + ScheduledTask + TaskRunner 接口) + 常量 (DEFAULT_LEASE_SECONDS=300 / DEFAULT_GLOBAL_MAX_CONCURRENCY=5 / SCHEDULER_SCHEMA_VERSION=1 / SQLITE_BUSY_TIMEOUT_MS=5000) + TRIGGER_TYPES | - |
| `packages/core/src/scheduler/cron.ts` | node-cron 封装 (validateCronExpression + scheduleCronTask + intervalToCron + getCronTasks), 含 API source 引用 | - |
| `packages/core/src/scheduler/service.ts` | SchedulerService Context.Tag (8 方法: schedule/cancel/list/getTask/enable/disable/start/stop) + TaskRunnerTag Context.Tag (任务执行器注入) | SchedulerService, TaskRunnerTag |
| `packages/core/src/scheduler/layer.ts` | Drizzle scheduledTasks 表 (13 列) + initSchedulerSchema (WAL + busy_timeout) + acquireLease/releaseLease/executeTaskWithLease (租约机制) + SchedulerLive (Layer.effect + Ref 状态) + SchedulerTestLive + MockTaskRunnerLive + SchedulerLiveFull | - |
| `packages/core/src/scheduler/index.ts` | 模块入口 (4 re-export) | - |
| `packages/core/src/scheduler/__tests__/scheduler.test.ts` | 单测 (56 测试, 覆盖常量/cron/schema/CRUD/lease/workflow) | - |

#### Python → TS 映射

| Python (APScheduler) | TS (node-cron + Drizzle) | 说明 |
|----------------------|--------------------------|------|
| `APScheduler.AsyncIOScheduler` | `node-cron.schedule` + Drizzle scheduled_task 表 | 🔴 无等价物, 自研 |
| `CronTrigger.from_crontab(expr)` | `cron.validate(expr)` + `cron.schedule(expr, fn)` | 5 字段 cron 解析 |
| `IntervalTrigger(seconds=N)` | `intervalToCron(N)` 转换 | node-cron 不支持秒级, 退化为分钟 |
| `max_instances=1` | `acquireLease` 乐观锁 (lease_until 字段) | lease 活跃时跳过执行 |
| `coalesce=True` | `recoverMissedExecutions:false` + lease 跳过 | 积压 tick 跳过 |
| `lease_seconds=300` | `lease_until` 字段 + `acquireLease`/`releaseLease` | 租约机制 |
| `SchedulerManager` class | `SchedulerService` (Context.Tag) | schedule/cancel/list/getTask/enable/disable/start/stop |
| `ScheduledTask` dataclass | `ScheduledTask` (readonly interface) | 13 字段 (含 triggerType/nextRun/leaseUntil) |
| `_tasks: dict` (内存) | Drizzle `scheduledTasks` 表 (SQLite) | 持久化升级 (重启不丢失) |
| `_task_runner` 回调 | `TaskRunnerTag` (Context.Tag) | 注入式执行器 (Layer 装配) |
| `_GLOBAL_MAX_CONCURRENCY=5` | `DEFAULT_GLOBAL_MAX_CONCURRENCY` 常量 | 保留为常量 (lease 已保证单任务不重复) |
| `filelock.FileLock` | SQLite WAL + busy_timeout=5000ms | 跨进程锁替代 |
| `lease_until` (内存) | `lease_until` (SQLite 列) | 持久化租约状态 |

#### scheduled_task 表 Schema (13 列)

| 列名 | 类型 | 说明 |
|------|------|------|
| `id` | TEXT PRIMARY KEY | 8 字符 UUID 前缀 |
| `name` | TEXT NOT NULL | 任务名称 |
| `cron` | TEXT NOT NULL | node-cron 表达式 (interval 时为转换后 cron) |
| `expression` | TEXT | 原始表达式 (interval 时为 "300s", cron 时为 NULL) |
| `task_prompt` | TEXT NOT NULL | 执行时发送给 Agent 的 prompt |
| `trigger_type` | TEXT NOT NULL | "cron" 或 "interval" |
| `created_at` | TEXT NOT NULL | ISO8601 创建时间 |
| `last_run` | TEXT | ISO8601 最后执行完成时间 |
| `next_run` | TEXT | ISO8601 下次预期执行时间 (interval 计算, cron 为 NULL) |
| `run_count` | INTEGER NOT NULL DEFAULT 0 | 执行次数 |
| `enabled` | INTEGER NOT NULL DEFAULT 1 | 启用状态 |
| `lease_seconds` | INTEGER NOT NULL DEFAULT 300 | 租约秒数 |
| `lease_until` | TEXT | 租约到期时间 (NULL=未执行, 非 NULL 且>now=执行中) |

#### 租约机制核心 SQL

```sql
-- acquireLease: 抢占租约 (max_instances=1 + coalesce)
UPDATE scheduled_task SET lease_until = ?
WHERE id = ? AND enabled = 1
AND (lease_until IS NULL OR lease_until < ?)  -- now

-- releaseLease: 释放租约 + 更新计数
UPDATE scheduled_task
SET lease_until = NULL, last_run = ?, run_count = run_count + 1
WHERE id = ?
```

---

## 验证结果 (本次新增 T3.scheduler + T3.legacy-db + T3.legacy-ui)

### 1. 创建的 TS 文件清单 (20 文件, 本次新增)

```
packages/core/src/scheduler/index.ts
packages/core/src/scheduler/types.ts
packages/core/src/scheduler/cron.ts
packages/core/src/scheduler/service.ts
packages/core/src/scheduler/layer.ts
packages/core/src/scheduler/__tests__/scheduler.test.ts
packages/core/src/legacy-db/index.ts
packages/core/src/legacy-db/types.ts
packages/core/src/legacy-db/schema.ts
packages/core/src/legacy-db/compat.ts
packages/core/src/legacy-db/migrator.ts
packages/core/src/legacy-db/__tests__/migrator.test.ts
packages/tui/src/legacy-ui/index.ts
packages/tui/src/legacy-ui/types.ts
packages/tui/src/legacy-ui/panels.ts
packages/tui/src/legacy-ui/diff-view.ts
packages/tui/src/legacy-ui/banner.ts
packages/tui/src/legacy-ui/live-panel.ts
packages/tui/src/legacy-ui/slash.ts
packages/tui/src/legacy-ui/display.ts
packages/tui/src/legacy-ui/__tests__/legacy-ui.test.ts
```

### 2. 单测运行结果

```
scheduler:  56 pass, 0 fail, 108 expect() calls  [1.78s]
legacy-db:  30 pass, 0 fail,  68 expect() calls  [729ms]
legacy-ui:  74 pass, 0 fail, 169 expect() calls  [537ms]
合计:       160 pass, 0 fail, 345 expect() calls
```

| 测试文件 | 通过 | 失败 |
|---------|------|------|
| `scheduler/__tests__/scheduler.test.ts` | 56 | 0 |
| `legacy-db/__tests__/migrator.test.ts` | 30 | 0 |
| `legacy-ui/__tests__/legacy-ui.test.ts` | 74 | 0 |

### 3. 语法验证 (bun build --no-bundle)

```
=== core/src/scheduler/index.ts ===
export * from "./types";
export * from "./cron";
export * from "./service";
export * from "./layer";

=== core/src/legacy-db/index.ts ===
export * from "./types";
export * from "./schema";
export * from "./compat";
export * from "./migrator";

=== tui/src/legacy-ui/index.ts ===
export * from "./types";
export * from "./panels";
export * from "./diff-view";
export * from "./banner";
export * from "./live-panel";
export * from "./slash";
export * from "./display";

=== core/src/index.ts (含 scheduler 导出) ===
export * from "./repomap"
export * from "./scheduler"   // 新增 (本次)
```

### 4. Python 源码删除确认

```
src/codepilot/scheduler/ → 已删除 (Test-Path: False)          [本次新增]
src/codepilot/db/         → 已删除 (Test-Path: False)          [本次新增]
src/codepilot/ui/         → 已删除 (Test-Path: False)          [本次新增]

legacy/python/codepilot/scheduler/ → 保留 (Test-Path: True, 2 文件)
legacy/python/codepilot/db/         → 保留 (Test-Path: True, 6 文件)
legacy/python/codepilot/ui/         → 保留 (Test-Path: True, 7 文件)
```

### 5. packages/core/src/index.ts + packages/tui/src/index.ts 导出更新

```typescript
// packages/core/src/index.ts
export * from "./scheduler"   // 新增 (本次, 🔴 红色无等价物模块)
export * from "./legacy-db"   // 新增 (本次)

// packages/tui/src/index.ts
export * from "./legacy-ui"   // 新增 (本次)
```

### 6. 整体测试套件验证

```
packages/core: 661 pass, 1 fail (预先存在的 context 模块测试, 与本次迁移无关; 含新增 56 scheduler + 30 legacy-db)
packages/tui:   76 pass, 0 fail (含原有 2 个 renderer-detector 测试 + 74 个 legacy-ui 测试)
```

### 7. scheduler 模块单测详情 (56 测试, 11 describe 分组)

| describe 分组 | 测试数 | 覆盖点 |
|---------------|--------|--------|
| `scheduler constants` | 6 | DEFAULT_LEASE_SECONDS=300 / DEFAULT_GLOBAL_MAX_CONCURRENCY=5 / SCHEDULER_SCHEMA_VERSION=1 / SQLITE_BUSY_TIMEOUT_MS=5000 / TRIGGER_TYPES / SchedulerError TaggedError |
| `cron utils` | 11 | validateCronExpression (有效/无效) + intervalToCron (60/300/600/3600/7200/<60/0/86400) + scheduleCronTask + getCronTasks |
| `scheduledTasks Drizzle schema` | 3 | 表对象定义 + initSchedulerSchema 幂等 + WAL/busy_timeout PRAGMA |
| `SchedulerService.schedule + getTask` | 8 | cron/interval 创建 + 无效表达式错误 + 自定义 leaseSeconds + enabled=false + getTask null |
| `SchedulerService.list` | 2 | 空数据库 + 多任务列表 |
| `SchedulerService.cancel + enable + disable` | 4 | cancel 后 null + 幂等 + disable/enable 切换 |
| `SchedulerService.start + stop` | 4 | start 注册句柄 + stop 幂等 + start 幂等 + schedule 后 start |
| `acquireLease + releaseLease` | 7 | 首次抢占 + 活跃时失败 (max_instances=1) + 过期后重抢 (coalesce) + 禁用失败 + 不存在失败 + release 清除+计数 + 多次累积 |
| `executeTaskWithLease` | 5 | 完整执行流程 + TaskRunner 抛错仍释放 (logger.exception 语义) + 并发跳过 + 禁用跳过 + 不存在静默 |
| `SchedulerLiveFull 装配` | 2 | 直接 Effect.provide + MockTaskRunnerLive 记录调用 |
| `SchedulerService workflow (端到端)` | 3 | CRUD 工作流 + 多任务 start/stop + interval 端到端 |

## 设计决策记录 (本次新增)

### DP-legacy-db-1: 独立 legacy-db 目录 (避免与 Drizzle 新 schema 冲突)

- **决策**: TS 目录名为 `legacy-db` (而非 `db`), 与已有的 `packages/core/src/db/` (Phase 1 Drizzle 新 schema) 并存
- **理由**:
  - `packages/core/src/db/` 已存在 (Phase 1 创建, Drizzle 新 schema 骨架)
  - Python `src/codepilot/db/` 是旧 schema (4 表), 与新 schema 字段不同
  - 用 `legacy-db` 明确语义: 旧 schema 兼容 + 迁移辅助, 非主 DB 入口
- **关联**: 任务说明明确要求 "目标: packages/core/src/legacy-db/ (避免与已有 db 目录冲突)"

### DP-legacy-db-2: 合并 DatabaseManager + 3 Repository 为单一 LegacyDbService

- **决策**: Python 的 DatabaseManager + AuditRepository + MemoryRepository + SessionRepository 合并为单个 `LegacyDbService` (Context.Tag)
- **理由**:
  - Python 端 4 个类有强耦合 (3 个 Repository 依赖 DatabaseManager)
  - 拆分为 4 个 Effect Service 增加装配复杂度, 无实际收益
  - 合并后接口更清晰: 按表分组方法 (sessions/memories/audit_logs/schema_migrations)
- **实现**: LegacyDbService 包含 4 组方法 (按表分组), 每组 2-3 个查询方法
- **代价**: 单 Service 接口较大 (12 个方法), 但与 Python 端 4 个类的总方法数一致

### DP-legacy-db-3: 旧 schema 用 Drizzle ORM 读取 (ADR-027 全盘 Drizzle)

- **决策**: 旧 schema 4 表也用 Drizzle ORM 对象 (legacySchemaMigrations/legacySessions/legacyMemories/legacyAuditLogs), 不走原始 SQL
- **理由**:
  - ADR-027 要求全盘 Drizzle, 旧 schema 也应通过 Drizzle 读取
  - Drizzle 对象提供类型安全 (列名/类型), 避免手写 SQL 拼写错误
  - 与新 schema (`packages/core/src/db/schema.ts`) 同一驱动栈 (libsql)
- **实现**:
  - `LEGACY_SCHEMA_SQL` 常量保留 Python 原始 DDL (用于测试中创建旧 schema DB)
  - `legacySchema` 聚合 4 个 Drizzle 表对象 (供 `drizzle(client, { schema: legacySchema })` 使用)
  - 表名/列名与 Python SCHEMA_SQL 严格一致 (snake_case)

### DP-legacy-db-4: Phase 3 仅创建接口骨架, 实际迁移归 Phase 5

- **决策**: Phase 3 仅完成类型契约 + 纯函数 + 测试工厂, 不实现实际 libsql 装配 + 写入新 schema
- **理由**:
  - Phase 5 是数据迁移阶段, 负责实际数据迁移 (旧 → 新 schema)
  - Phase 3 目标是"迁移 Python 端 DB 辅助代码", 而非完成数据迁移
  - 提前实现 libsql 装配会与 Phase 5 的新 schema 写入器设计冲突
- **实现**:
  - `LegacyDbLive` 为占位实现 (抛错 "Phase 5 data migration will provide full implementation")
  - `makeInMemoryLegacyDbLive` 提供测试工厂 (基于 Map/LegacyDbState)
  - `LegacyMigratorLive.migrate*` 仅统计计数, 不写入新表
- **遗留**: Phase 5 完善实际 libsql 装配 + 新 schema 写入 + 批量分页 + 断点续跑

### DP-legacy-ui-1: 独立 legacy-ui 目录 (归入 TUI 包)

- **决策**: TS 目录名为 `legacy-ui`, 归入 `packages/tui/src/` (而非 core 包)
- **理由**:
  - UI 类型与渲染逻辑属于 TUI 包职责, 非 core 包
  - 与 `packages/tui/src/renderer-detector.ts` (Phase 2 创建) 同包, 便于 Phase 4 集成
  - `legacy-` 前缀明确语义: Python Rich/prompt_toolkit 等价实现, 非最终 OpenTUI 组件
- **关联**: 任务说明明确要求 "UI 相关归入 packages/tui/src/legacy-ui/"

### DP-legacy-ui-2: 仅创建类型契约 + 纯函数, 实际组件归 Phase 4

- **决策**: Phase 3 仅完成类型定义 + 纯函数 + Effect Service 接口, 不引入 @opentui/solid 实际渲染
- **理由**:
  - Phase 4 (T4.3 Rich→OpenTUI) 负责 Python Rich → OpenTUI SolidJS 组件的实际迁移
  - Phase 3 目标是"分析 Python Rich/prompt_toolkit 实现, 创建 UI 类型定义和接口骨架"
  - 提前引入 @opentui/solid 会与 Phase 4 的组件设计冲突 (SolidJS Provider/Context 模型尚未确定)
- **实现**:
  - 纯函数完全实现 (无 IO 副作用): formatArguments/maskApiKey/build*Panel/renderDiff/buildBanner
  - Effect Service 提供接口契约: AssistantLivePanelService/SlashCommandService/DisplayManagerService
  - 默认 Live Layer 基于 Ref 状态管理 (不含实际终端渲染)
  - 内存式 RichConsole (makeMemoryConsole) 用于测试
- **遗留**: Phase 4 替换 RichPanel/RichConsole/RichLive 为 @opentui/solid JSX 元素 + OpenTUI renderer

### DP-legacy-ui-3: 纯函数风格 (无 Effect 包装) 用于 Panel 构建

- **决策**: build*Panel/formatArguments/maskApiKey/renderDiff/buildBanner 等为纯函数 (返回 RichPanel/string), 不用 Effect 包装
- **理由**:
  - 这些函数无 IO 副作用 (输入 → 输出数据), 无需 Effect 错误处理
  - Python 端也是纯函数 (返回 rich.panel.Panel 实例)
  - Effect 包装会增加调用样板 (yield* buildToolCallPanel(...)), 无实际收益
- **对比**: Effect Service 方法 (onTextDelta/onToolCall 等) 仍用 Effect 包装, 因为涉及状态变更 (Ref 更新)
- **实现**: 纯函数返回 `RichPanel` (readonly interface), Effect Service 方法返回 `Effect.Effect<void, LegacyUiError>`

### DP-legacy-ui-4: UICallback 接口分离 (基础 + 扩展)

- **决策**: 将 Python `agent.loop.UICallback` Protocol 拆分为 `UICallback` (基础, 7 方法) + `ExtendedUICallback` (扩展, 3 方法)
- **理由**:
  - Python UICallback Protocol 实际包含 10 个方法 (7 async + 3 sync), 混合在一起
  - TS 端拆分后, AgentLoop 仅依赖基础 UICallback (7 方法), DisplayManager 实现完整 ExtendedUICallback
  - 解耦: AgentLoop 不需要知道 onUserInput/onSecurityBlock/onCompression 等扩展方法
- **实现**:
  - `UICallback`: onTextDelta/onThinkingDelta/onToolCall/onToolResult/onUsage/onError/onTurnEnd (7 方法)
  - `ExtendedUICallback extends UICallback`: + onUserInput/onSecurityBlock/onCompression (3 方法)
  - `DisplayManagerService` 实现 `ExtendedUICallback` + slash 命令显示 + 状态访问方法

### DP-subagent-1: R 参数暴露 ActiveTrackerService (调用时解析, 非 Layer 构造时捕获) (🟡 重新设计)

- **决策**: `makeSubAgentOrchestratorLive` 返回 `Layer<SubAgentService>` (无构建时依赖), spawn/spawnParallel 的 R 参数为 `ActiveTrackerService`, 在调用时解析
- **理由**:
  - 初始版本在 Layer 构造时 `yield* ActiveTrackerService` 捕获依赖, 导致 10 个测试报 "Service not found: ActiveTrackerService"
  - 原因: `Layer.merge(SubAgentLive, ActiveTrackerLive)` 不会自动将 ActiveTrackerLive 提供给 SubAgentLive 的构建过程 (Layer 构建顺序问题, merge 不传递依赖)
  - 改为调用时解析 (spawn/spawnParallel 内部 `yield* ActiveTrackerService`) 可正确处理该场景
  - 参考 `AgentLoopService.run` 的 `R=SessionStore` 模式 (OpenCode V2 标准做法)
- **实现**:
  - `spawn: (task) => Effect<SubAgentResult, SubAgentError, ActiveTrackerService>`
  - `spawnParallel: (tasks) => Effect<ReadonlyArray<SubAgentResult>, SubAgentError, ActiveTrackerService>`
  - `makeSubAgentOrchestratorLive` 内 spawnImpl/spawnParallelImpl 内部首行 `yield* ActiveTrackerService`
- **代价**: 调用方需保证提供 ActiveTrackerService (通过 `makeSubAgentFullLayer` 或 `Layer.merge(SubAgentLive, ActiveTrackerLive)` 装配)

### DP-subagent-2: asyncio.gather → Effect.forEach + concurrency:"unbounded"

- **决策**: `asyncio.gather(tasks)` 迁移为 `Effect.forEach(tasks, fn, { concurrency: "unbounded" })`
- **理由**:
  - `concurrency:"unbounded"` 允许所有任务并发执行, 与 asyncio.gather 语义一致
  - 结果按输入顺序返回 (与 Python asyncio.gather 一致)
  - 已在 OpenCode 源码中验证有使用先例
- **来源**: `docs/migration/adr/T4.1-asyncio-to-effect.md` 第四节 4.2「ToolExecutor 并行/串行分组」
- **实现**: spawnParallelImpl 内 `Effect.forEach(tasks, (task) => spawnImpl(task), { concurrency: "unbounded" })`

### DP-subagent-3: threading.Lock → Ref (Fiber 安全原子引用)

- **决策**: Python `threading.Lock` 保护的 `ActiveTracker._runs` 迁移为 `Ref<ReadonlyArray<RunInfo>>`
- **理由**:
  - Effect 单线程 + Fiber 调度模型下, Ref 提供原子读写, 无需锁
  - Ref.update 是 CAS 语义, 保证并发安全
  - 与 OpenCode V2 Effect Service 标准模式一致
- **实现**: `ActiveTrackerLive` 内 `runsRef = Ref.make<ReadonlyArray<RunInfo>>([])`, begin/done/active/activeCount/activeNames 均通过 Ref 操作

### DP-subagent-4: 独立 Layer per spawn (状态隔离)

- **决策**: 每个 spawn 创建独立的 `Layer.merge(makeAgentLoopLive(subConfig), SessionStoreLive)`
- **理由**:
  - 对应 Python `_create_agent_loop` 构造独立 ContextManager + AgentLoop
  - 保证子代理间上下文/会话状态隔离 (避免共享 SessionStore 导致消息混杂)
  - 每个 spawn 拥有独立的 SessionStore 实例 (in-memory), 子代理完成后状态丢弃
- **实现**:
  ```ts
  const SubAgentLoopLive = makeAgentLoopLive(subConfig)
  const subLayer = Layer.merge(SubAgentLoopLive, SessionStoreLive)
  const subProgram = Effect.gen(function* () { /* 用 AgentLoopService + SessionStore */ })
  yield* subProgram.pipe(Effect.provide(subLayer))
  ```

### DP-subagent-5: Python 全局单例 → Effect Context.Tag Service

- **决策**: Python `get_tracker()` / `get_default()` 全局单例迁移为 Effect Context.Tag Service + Live Layer
- **理由**:
  - Python 全局单例难以测试与替换; Context.Tag 模式支持 Layer 注入与 mock
  - ADR-024 全盘 Effect-TS 要求所有副作用通过 Service 暴露
  - 与 OpenCode V2 标准模式一致 (MemoryService / CostService 等均用 Context.Tag)
- **实现**:
  - `ActiveTrackerService` (Context.Tag) + `ActiveTrackerLive` (Layer.effect)
  - `SubagentRegistryService` (Context.Tag) + `SubagentRegistryLive` (Layer.effect)
  - `SubAgentService` (Context.Tag) + `makeSubAgentOrchestratorLive(config)` (Layer 工厂)
  - `makeSubAgentFullLayer(config)` 合并三者, 对外提供统一装配入口

### DP-subagent-6: try/except → Effect.either (错误捕获模式)

- **决策**: Python `try/except` 捕获子代理异常迁移为 `Effect.either` 将失败转为 Either
- **理由**:
  - Effect.either 不改变错误类型, 将 `Effect<A, E>` 转为 `Effect<Either<A, E>, never>`
  - 与 Python try/except 语义一致: 异常被捕获, 不向上传播
  - 保证 spawn 不会抛出 (与 Python 一致), 失败时返回 `SubAgentResult { success: false, error: ... }`
- **实现**:
  ```ts
  const result = yield* subProgram.pipe(Effect.provide(subLayer), Effect.either)
  // 无论成功失败都执行 done (对应 Python finally: done())
  yield* done
  return result._tag === "Left"
    ? { task, success: false, output: "", error: result.left.message }
    : { task, success: true, output: result.right }
  ```

### DP-scheduler-1: node-cron + Drizzle 双层架构 (替代 APScheduler, 🔴 无等价物)

- **决策**: 采用 `node-cron@4.6.0` 作为调度引擎 + 自建 Drizzle `scheduled_task` 表持久化, 而非借用 OpenCode 现有调度机制
- **理由**:
  - T3.4 §7.1 标 🔴 红色无等价物: OpenCode 无对应模块, Node.js 生态无单一库覆盖 APScheduler 全部能力
  - 三种替代方案对比:
    1. 全盘自研 (node-cron + 自建表) — 保留 100% 能力, 自研成本低 ✅ 选用
    2. 简化为 node-cron 轻量替代 — 丢失 lease/max_instances/coalesce
    3. 借用 Effect.schedule + 自建持久化 — 需自研 cron 解析
  - node-cron 提供成熟的 cron 解析 + 触发器 (4.6.0 稳定版, npm 周下载 1.2M)
  - Drizzle scheduled_task 表提供持久化 (重启不丢失), Python 端为内存 dict (重启丢失)
- **实现**:
  - `cron.ts`: 封装 `node-cron.schedule` / `validate` / `getTasks`
  - `layer.ts`: Drizzle `scheduledTasks` sqliteTable (13 列) + `initSchedulerSchema` 建表
  - `SchedulerLive`: Layer.effect 持有 `Ref<Map<taskId, NodeCronTask>>` 句柄 + libsql client

### DP-scheduler-2: 租约机制替代 APScheduler max_instances=1 + coalesce=True

- **决策**: 用 `lease_until` 字段 + 乐观锁 `UPDATE WHERE lease_until IS NULL OR < now` 替代 APScheduler 两大特性
- **理由**:
  - APScheduler `max_instances=1`: 保证同一任务同一时刻仅一个实例执行 → 租约活跃时跳过
  - APScheduler `coalesce=True`: 积压 tick 合并为一次执行 → `recoverMissedExecutions:false` + lease 跳过
  - 乐观锁无锁竞争, 单条 UPDATE 原子完成 (CAS 语义), 性能优于悲观锁
  - SQLite WAL + busy_timeout=5000ms 保证并发写安全 (替代 Python filelock)
- **实现**:
  ```sql
  -- acquireLease: 抢占租约 (max_instances=1 + coalesce)
  UPDATE scheduled_task SET lease_until = ?
  WHERE id = ? AND enabled = 1
  AND (lease_until IS NULL OR lease_until < ?)  -- now
  -- rowsAffected > 0 → 抢占成功; = 0 → lease 活跃, 跳过执行
  ```
  - `releaseLease`: 清除 lease_until + 更新 last_run + run_count + 1
  - `executeTaskWithLease`: 抢占 → 执行 (Either 捕获错误) → 释放 (finally 语义)

### DP-scheduler-3: IntervalTrigger 秒级 → node-cron 分钟级 (粒度退化)

- **决策**: 将 Python `IntervalTrigger(seconds=N)` 秒级触发器转换为 node-cron 5 字段 cron (最小粒度为分钟)
- **理由**:
  - node-cron 不支持秒级触发 (5 字段 cron: 分 时 日 月 周)
  - Python APScheduler IntervalTrigger 支持秒级 (60s/300s/3600s)
  - 60s → "X X X X X" (每分钟); 300s → "step 5" (每 5 分钟); 3600s → "0 X X X X" (每小时)
  - < 60s 退化为每分钟 (node-cron 最小粒度)
- **实现**: `intervalToCron(seconds)` 纯函数, 按秒数分钟数小时数分支转换
- **代价**: 秒级精度丢失 (如 30s 退化为每分钟), 实际场景可接受 (定时任务通常分钟级)

### DP-scheduler-4: 任务执行器注入 (TaskRunnerTag Context.Tag)

- **决策**: Python `_task_runner` 构造函数回调迁移为 `TaskRunnerTag` (Context.Tag) 注入
- **理由**:
  - Python `SchedulerManager(task_runner=...)` 构造函数注入回调, 测试时需传入 mock
  - Effect Context.Tag 模式允许 Layer 装配时注入 (生产 AgentTaskRunnerLive / 测试 MockTaskRunnerLive)
  - 与 ADR-024 全盘 Effect-TS 一致: 所有依赖通过 Context.Tag 暴露
- **实现**:
  - `TaskRunnerTag extends Context.Tag("TaskRunnerTag")<TaskRunnerTag, TaskRunner>`
  - `MockTaskRunnerLive(recorder?)`: Layer.succeed, 记录调用供测试断言
  - `SchedulerLiveFull = Layer.provideMerge(SchedulerLive, MockTaskRunnerLive)`: 完整装配
  - 生产环境由 Agent 模块提供 `AgentTaskRunnerLive` (后续 Phase 接入)

### DP-scheduler-5: 模块专用 libsql client (不修改共享 db/schema.ts)

- **决策**: scheduler 模块创建专用 libsql client + 专用 schema (scheduledTasks 表), 不修改 `packages/core/src/db/schema.ts`
- **理由**:
  - 与 memory 模块一致 (模块专用 client + 专用 schema)
  - 避免污染共享 db/schema.ts (Phase 1 Drizzle 新 schema 骨架)
  - 模块自治: scheduler 表结构变更不影响其他模块
- **实现**:
  - `createSchedulerClient(url)`: 创建模块专用 libsql client
  - `initSchedulerSchema(client)`: 创建 scheduled_task 表 + idx_scheduled_task_enabled 索引
  - `scheduledTasks` Drizzle sqliteTable 对象 (供类型安全查询使用)
  - PRAGMA: WAL + busy_timeout=5000ms + synchronous=NORMAL (与 memory 模块一致)

---

### T3.session Session 模块迁移 ✓ (🔴 红色无等价物)          [本次新增]

> Python 源: `src/codepilot/session/` (9 文件, ~901 LoC) — 已删除
> 备份: `legacy/python/codepilot/session/` (`__init__.py`, `_cleanup.py`, `_protocols.py`, `_record.py`, `checkpoint.py`, `export.py`, `manager.py`, `renderer.py`, `storage.py`)
> **关联 ADR**: ADR-024 (全盘 Effect-TS), ADR-025 (OpenCode 协议栈), ADR-027 (全盘 Drizzle)
> **关联 DP**: DP-09 (OpenCode Session V2 — Phase 2 agent/session.ts 已实现 SessionStore)

#### 源码分析

Python 源码 (9 文件 / ~901 LoC):
- `checkpoint.py` — `CheckpointManager` 类: 基于 Git stash/commit 的检查点机制 (create_checkpoint/restore_checkpoint/list_checkpoints)
- `manager.py` — `SessionManager` 类: 会话生命周期管理 (create/load/save/list/delete + token 统计)
- `export.py` — `SessionExporter` 类: 导出为 Markdown/JSON (含脱敏处理)
- `storage.py` — `SessionStorage` 类: 会话持久化 (SQLite + JSON fallback)
- `renderer.py` — 渲染辅助函数 (消息/工具调用格式化)
- `_record.py` — `SessionRecord` dataclass + `MessageRecord` + `ToolCallRecord` + `TokenUsage`
- `_protocols.py` — `SessionManagerProtocol` / `SessionStorageProtocol` typing.Protocol
- `_cleanup.py` — 会话清理工具 (过期会话删除)
- `__init__.py` — re-export

设计要点 (🔴 红色无等价物):
- Python `CheckpointManager` 基于 Git stash/commit 的检查点机制在 TS 端无直接等价物, 需重新设计
- **DP-09 决策**: OpenCode Session V2 已在 Phase 2 `agent/session.ts` 实现 `SessionStore` (SessionId/SessionMessage/SessionInfo/SessionStoreLive)
- 本任务迁移 Python session 模块的 CheckpointManager + 导出功能, 与 agent/session.ts 的 SessionStore 集成 (不重复, 扩展功能)
- CheckpointManager 在 TS 端重新设计为 `CheckpointService` (Context.Tag), 与 `GitService` 集成
- 脱敏函数复用 `security/filter.ts` 的 `redactSensitiveValues` + `SENSITIVE_KEY_PATTERNS` (与 Python `_redactor` 一致)

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service |
|--------|------|----------------|
| `packages/core/src/session/types.ts` | 类型定义 (SessionError Data.TaggedError + CheckpointKind/CheckpointEntry/Checkpoint + MessageRecord/ToolCallRecord/TokenUsage/SessionRecord/ExportFormat) + 常量 (SESSION_SCHEMA_VERSION=1, MAX_SESSION_SIZE_BYTES=50MB, SESSION_ID_PATTERN) + validateSessionId 函数 (防路径遍历攻击) | - |
| `packages/core/src/session/checkpoint.ts` | CheckpointService (Context.Tag) + CheckpointLive (Layer.effect) + InMemoryCheckpointLive + findCheckpointForRun 纯函数 + runGit 辅助函数 | CheckpointService |
| `packages/core/src/session/manager.ts` | SessionExportService (Context.Tag) + SessionExportLive + renderMarkdown/renderJSON 纯函数 + sanitizeArguments/redactMessageContent 脱敏辅助 + exportToLogFile + v2ToV1Record (V2→V1 转换) | SessionExportService |
| `packages/core/src/session/index.ts` | 模块入口 (re-export types/checkpoint/manager, 不重复 V2 类型) | - |
| `packages/core/src/session/__tests__/checkpoint.test.ts` | 单测 (32 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `CheckpointManager` class | `CheckpointService` (Context.Tag) | create/restore/list Effect 方法 |
| `create_checkpoint(label)` | `create(label?)` | Effect.Effect<Checkpoint, SessionError> |
| `restore_checkpoint(id)` | `restore(id)` | Effect.Effect<void, SessionError> |
| `list_checkpoints()` | `list()` | Effect.Effect<Checkpoint[], SessionError> |
| Git stash create + commit 机制 | `CheckpointLive` (Layer.effect + Ref 状态) | 基于 GitService, 三级 fallback (INITIAL/STASH/COMMIT) |
| `SessionManager` class | (不重复) | V2 SessionStore 已在 agent/session.ts 实现 |
| `SessionExporter` class | `SessionExportService` (Context.Tag) | toMarkdown/toJSON/export |
| `SessionExporter.to_markdown()` | `renderMarkdown()` (纯函数) | 含脱敏处理 |
| `SessionExporter.to_json()` | `renderJSON()` (纯函数) | 含脱敏处理 |
| `_redactor.redact_sensitive()` | `redactSensitiveValues()` (复用 security/filter.ts) | 脱敏函数复用, 与 Python 一致 |
| `SessionRecord` dataclass | `SessionRecord` (readonly interface) | V1 兼容格式 (V2 在 agent/session.ts) |
| `MessageRecord` / `ToolCallRecord` | `MessageRecord` / `ToolCallRecord` (readonly interface) | - |
| `TokenUsage` dataclass | `TokenUsage` (readonly interface) | - |
| `SessionStorage` class | (不迁移) | V2 持久化由 SessionStore + Drizzle 处理 |
| `renderer.py` 辅助函数 | `renderMarkdown` / `renderJSON` 内联 | 合并到导出纯函数 |
| `_cleanup.py` 清理工具 | (不迁移) | 由 SessionStore + 调度器处理过期会话 |
| (无对应) | `v2ToV1Record()` | 新增: V2 SessionMessage → V1 SessionRecord 转换工具 |
| (无对应) | `validateSessionId()` | 新增: 防 path traversal 攻击 (Python 无此检查) |
| (无对应) | `findCheckpointForRun()` | 新增: 按 runCount 查找最接近的检查点 (纯函数) |
| (无对应) | `exportToLogFile()` | 新增: 自动日志归档 (~/.codepilot/logs/) |

#### CheckpointService 三级 fallback 机制

| 条件 | CheckpointKind | Git 命令 | 说明 |
|------|---------------|----------|------|
| 仓库干净 (无 dirty 文件) | INITIAL | `git rev-parse HEAD` | 头指针作为检查点 |
| 有 dirty 文件 + stash create 成功 | STASH | `git stash create` | stash 对象作为检查点 |
| 有 dirty 文件 + stash create 失败 | COMMIT | `git rev-parse HEAD` | 降级为头指针 |

#### 关键设计决策

1. **不重复 agent/session.ts 的 V2 类型**: SessionId/SessionMessage/SessionInfo/SessionStoreLive 已在 Phase 2 实现, 本任务仅补充 CheckpointService + V1 SessionRecord 导出格式 + V2→V1 转换工具
2. **脱敏函数复用**: 从 security/filter.ts 导入 redactSensitiveValues, 与 Python _redactor 保持一致
3. **动态 import 避免循环依赖**: manager.ts 中 v2ToV1Record 使用 `Effect.promise(() => import("../agent/session"))` 而非顶层 import
4. **runGit 辅助函数**: 与 git/service.ts 内部模式一致, try/catch 转为 null
5. **测试状态隔离**: 使用 initTempRepo + 每个测试独立 isolatedRepo 临时目录, 避免共享状态

---

## 验证结果 (本次新增 T3.session)

### 1. 创建的 TS 文件清单 (5 文件, 本次新增)

```
packages/core/src/session/index.ts
packages/core/src/session/types.ts
packages/core/src/session/checkpoint.ts
packages/core/src/session/manager.ts
packages/core/src/session/__tests__/checkpoint.test.ts
```

### 2. 单测运行结果

```
32 pass, 0 fail, 92 expect() calls
Ran 32 tests across 1 file. [13.62s]
```

| 测试文件 | 通过 | 失败 |
|---------|------|------|
| `session/__tests__/checkpoint.test.ts` | 32 | 0 |

测试覆盖:
- `CheckpointService Live` (10 测试): 干净仓库 INITIAL / tracked 文件 STASH / 默认 label / 非 git 仓库错误 / list 按顺序 / restore INITIAL / restore STASH / restore 未知 id 错误 / restore 非 git 仓库错误 / 完整流程 create+list+restore
- `InMemoryCheckpointLive` (3 测试): create INITIAL / list / restore no-op
- `findCheckpointForRun` (5 测试): 空列表 / 完全匹配 / 最接近且不超过 / 全部大于目标 / 多个候选取最大
- `validateSessionId` (5 测试): 合法 / 空字符串 / 路径分隔符 / 特殊字符 / 正则匹配
- `SessionExportService` (9 测试): toMarkdown / toJSON / export 选择 / renderMarkdown 空 / renderJSON 可解析 / sanitizeArguments 脱敏 / redactMessageContent 字符串 / redactMessageContent 数组 / redactMessageContent 非字符串

### 3. 语法验证 (bun build --no-bundle)

```
=== core/src/session/index.ts ===
export * from "./types";
export * from "./checkpoint";
export * from "./manager";
```

### 4. Python 源码删除确认

```
src/codepilot/session/      → 已删除 (Test-Path: False, 含 __pycache__ 已清理)          [本次新增]

legacy/python/codepilot/session/ → 保留 (Test-Path: True, 9 文件)                       [本次新增]
```

### 5. packages/core/src/index.ts 导出更新

```typescript
export * from "./session"   // Phase 3 新增 (本次)
```

## 设计决策记录 (本次新增 T3.session)

### DP-session-1: 不重复 agent/session.ts 的 V2 类型 (扩展而非重复)

- **决策**: 本任务不重新定义 SessionId/SessionMessage/SessionInfo/SessionStoreLive (已在 Phase 2 agent/session.ts 实现), 仅补充 CheckpointService + V1 SessionRecord 导出格式 + V2→V1 转换工具
- **理由**:
  - DP-09 决策: OpenCode Session V2 已在 Phase 2 实现 SessionStore 基础
  - 重复定义会导致类型冲突与维护负担
  - Python session 模块的 CheckpointManager 等功能才是本任务的迁移目标
- **实现**:
  - `index.ts` 仅 re-export types/checkpoint/manager, 不导出 V2 类型
  - `manager.ts` 中 `v2ToV1Record` 通过动态 import 引用 agent/session.ts 的 V2 类型
- **代价**: 调用方如需 V2 类型需从 `@codepilot/core/agent` 导入

### DP-session-2: CheckpointManager 重新设计为 CheckpointService (Effect Context.Tag)

- **决策**: Python `CheckpointManager` class 重新设计为 `CheckpointService` (Context.Tag) + `CheckpointLive` (Layer.effect)
- **理由**:
  - Python CheckpointManager 持有 GitManager 依赖, 通过实例方法调用
  - Effect Context.Tag 模式支持 Layer 注入与 mock (与 GitService/MemoryService 等一致)
  - ADR-024 全盘 Effect-TS 要求所有副作用通过 Service 暴露
- **实现**:
  - `CheckpointService` (Context.Tag): create/restore/list 三个 Effect 方法
  - `CheckpointLive` (Layer.effect): 基于 GitService, 使用 Ref<CheckpointState> 状态管理
  - `InMemoryCheckpointLive`: 测试用, 不依赖 GitService
  - 三级 fallback: 无 dirty→INITIAL, stash create 成功→STASH, 失败→COMMIT

### DP-session-3: 脱敏函数复用 security/filter.ts

- **决策**: 从 `security/filter.ts` 导入 `redactSensitiveValues` + `SENSITIVE_KEY_PATTERNS`, 不在 session 模块重新实现
- **理由**:
  - Python `_redactor` 的脱敏逻辑与 security 模块一致 (key 模式匹配 + REDACTED 替换)
  - 复用避免重复实现, 保证脱敏行为一致
  - ADR-024 全盘 Effect-TS 鼓励 Service 组合而非重复
- **实现**:
  - `manager.ts` 中 `sanitizeArguments` 调用 `redactSensitiveValues` 处理工具参数
  - `redactMessageContent` 对字符串/数组递归扫描敏感模式

### DP-session-4: 动态 import 避免循环依赖

- **决策**: `manager.ts` 中 `v2ToV1Record` 使用 `Effect.promise(() => import("../agent/session"))` 动态 import, 而非顶层 import
- **理由**:
  - agent/session.ts 可能 import session 模块 (如 CheckpointService), 顶层 import 会产生循环依赖
  - 动态 import 延迟模块加载, 避免循环依赖导致的初始化问题
  - Effect.promise 包装为 Effect-typed, 与 ADR-024 一致
- **实现**:
  ```ts
  export const v2ToV1Record = (
    sessionId: string,
    messages: ReadonlyArray<SessionMessage>,
  ): Effect.Effect<SessionRecord, SessionError> =>
    Effect.promise(() => import("../agent/session")).pipe(
      Effect.map((mod) => { /* V2 → V1 转换 */ }),
    )
  ```

### DP-session-5: 多步操作必须在单个 Effect.gen 中执行 (Ref 状态隔离)

- **决策**: 测试中 create + list + restore 等多步操作必须合并到单个 `Effect.gen` 中执行
- **理由**:
  - `Layer.merge(CheckpointLive, GitLive(...))` 每次调用 `Effect.runPromise` 会创建新的 `Ref<CheckpointState>`
  - 分离的 `runPromise` 调用之间不共享 Ref 状态, 导致 list/restore 找不到 create 创建的检查点
  - 单个 Effect.gen 内通过 `yield* CheckpointService` 获取的 Service 实例共享同一 Ref
- **实现**:
  ```ts
  // 正确: 单个 Effect.gen 内多步操作
  await runWith(Effect.gen(function* () {
    const svc = yield* CheckpointService
    const cp = yield* svc.create("test")
    yield* svc.restore(cp.id)  // 同一 Ref, 可找到 cp
  }))

  // 错误: 分离的 runPromise 调用 (独立 Ref)
  const cp = await runWith(svc.create("test"))  // Ref A
  await runWith(svc.restore(cp.id))              // Ref B (找不到 cp)
  ```
- **关联**: 与 subagent 模块测试的 `Layer.merge` 行为一致 (DP-subagent-1)

---

### T3.repomap RepoMap 模块迁移 ✓ (🔴 红色无等价物)          [本次新增]

> Python 源: `src/codepilot/repomap/` (6 文件, ~620 LoC) — 已删除
> 备份: `legacy/python/codepilot/repomap/` (`__init__.py`, `_cache.py`, `_parsers.py`, `_ranking.py`, `mapper.py`, `symbols.py`)
> **关联 ADR**: ADR-009 (tree-sitter), ADR-018 (SQLite 缓存), ADR-024 (全盘 Effect-TS), ADR-027 (全盘 Drizzle)
> 迁移难度: 🔴 红色无等价物 (T1.5), 需自研 PageRank + tree-sitter 绑定 + Drizzle 缓存

#### 源码分析

Python 源码 (6 文件 / ~620 LoC):
- `symbols.py` — `Symbol` dataclass (name/kind/line/signature)
- `mapper.py` (~350 LoC) — `RepoMapper` 主类: 工作区扫描 + 符号提取 + PageRank 排序 + token 预算渲染
- `_parsers.py` — `parse_python` 函数 + tree-sitter 兼容层 (tree-sitter-language-pack)
- `_ranking.py` — `rank_files` + `order_for_query` 函数 (依赖 networkx)
- `_cache.py` — `RepoCache` SQLite 缓存类 (path+mtime 为键)
- `__init__.py` — re-export RepoMapper + Symbol

设计要点 (🔴 红色无等价物):
- Python `tree-sitter-language-pack` 同步 API → TS `web-tree-sitter` npm 包 (异步 init + WASM 加载)
- Python `networkx.pagerank` → TS 自实现幂迭代 PageRank 算法 (~80 行)
- Python `sqlite3` 手工 SQL → TS Drizzle ORM + libsql (ADR-027)
- 三层架构: 解析层 (parser.ts) → 排序层 (pagerank.ts) → 缓存层 (layer.ts)
- 闭包状态模式: RepoMapLive 持有工作区级增量缓存 (cachedSignature/cachedFileSymbols/cachedScores)

#### 创建的 TS 文件

| TS 文件 | 功能 | Effect Service / Drizzle |
|--------|------|---------------------------|
| `packages/core/src/repomap/types.ts` | 类型定义 (Symbol + RepoMap + RepoMapEntry + RepoMapServiceConfig + RepoMapError TaggedError + RepoMapCacheEntry) + 常量 (DEFAULT_REPOMAP_CONFIG, IGNORED_DIRS, SUPPORTED_EXTENSIONS) | - |
| `packages/core/src/repomap/parser.ts` | web-tree-sitter 集成: 模块级单例 (Parser.init/Language.load 懒加载) + resolvePythonWasmPath (createRequire + 多路径兜底) + parsePython(source) Effect + walk/extractSignature 内部函数 + isParserAvailable/forceUnavailable/resetParserState 测试钩子 | - |
| `packages/core/src/repomap/pagerank.ts` | 自实现 PageRank: rankFiles (幂迭代 + 阻尼系数 0.85 + 收敛阈值 1e-6 + 悬挂节点处理) + orderForQuery (文件名/符号名匹配加分 + PageRank 排序) + uniformScores | - |
| `packages/core/src/repomap/service.ts` | RepoMapService (Context.Tag) — build/getCached/buildForQuery/rankFiles/uniformScores 方法签名 | RepoMapService |
| `packages/core/src/repomap/layer.ts` | Drizzle `repomapCache` 表 (id/path/mtime/hash/symbols/pagerankScores) + RepoMapLive (Layer.effect + 闭包状态) + RepoMapTestLive + discoverFiles + computeWorkspaceSignature + render + relativePath 辅助函数 | - |
| `packages/core/src/repomap/index.ts` | 模块入口 (5 re-export) | - |
| `packages/core/src/repomap/__tests__/repomap.test.ts` | 单测 (28 测试) | - |

#### Python → TS 映射

| Python | TS | 说明 |
|--------|-----|------|
| `RepoMapper` class | `RepoMapService` (Context.Tag) | Effect Service |
| `Symbol` dataclass | `Symbol` (readonly interface) | name/kind/line/signature |
| `RepoMapper.build()` 返回 str | `RepoMapService.build(rootPath)` 返回 Effect<RepoMap> | 封装为结构化对象 (text + entries + scores + hash) |
| `RepoMapper.build_for_query(query)` | `buildForQuery(rootPath, query)` | 同上, 加 query 相关性排序 |
| `tree-sitter-language-pack` 同步 | `web-tree-sitter` 异步 (Parser.init + Language.load) | WASM 加载, 模块级单例 |
| `networkx.pagerank` | 自实现 `rankFiles` (幂迭代) | ~80 行, 阻尼系数 0.85, 收敛阈值 1e-6 |
| `order_for_query` | `orderForQuery` (纯函数) | 文件名/符号名匹配加分 |
| `RepoCache` (sqlite3 + 手工 SQL) | Drizzle `repomapCache` 表 (libsql) | ADR-027 全盘 Drizzle |
| 缓存键 `"{path}\|{mtime}"` | path + mtime + hash 三字段 | 文件级 + 工作区级双缓存 |
| `_compute_workspace_signature` | `computeWorkspaceSignature` | git rev-parse HEAD + git status 优先, 失败回退文件路径+mtime sha256 |
| `_render` token 预算控制 | `render` 函数 (token 估算 + 截断) | 4 字符/token 简化估算 (与 Python tiktoken 估算一致) |
| `_IGNORED_DIRS` frozenset | `IGNORED_DIRS` ReadonlySet | 9 个目录 (.git/__pycache__/.venv/node_modules/dist/.codepilot/.worktrees/build/out) |
| `_force_unavailable` 测试钩子 | `forceUnavailable` + `resetParserState` | 模块级状态重置 |

#### Drizzle repomapCache 表 Schema (6 列)

| 列名 | 类型 | 说明 |
|------|------|------|
| `id` | INTEGER PRIMARY KEY AUTOINCREMENT | 自增主键 |
| `path` | TEXT NOT NULL | 文件绝对路径 |
| `mtime` | TEXT NOT NULL | 文件修改时间 (ISO8601, 失效检测) |
| `hash` | TEXT NOT NULL | 工作区签名哈希 (增量缓存键) |
| `symbols` | TEXT NOT NULL | JSON 序列化的 Symbol 列表 |
| `pagerankScores` | TEXT | JSON 序列化的 PageRank 分数 (工作区级别, 文件级缓存为 NULL) |

#### 三层架构详解

```
┌─────────────────────────────────────────────────────────────┐
│ Layer 1: 解析层 (parser.ts)                                  │
│   parsePython(source) → Effect<ReadonlyArray<Symbol>>       │
│   - web-tree-sitter Parser.init() + Language.load(WASM)     │
│   - 模块级单例 (parserInitDone / pythonLanguage)             │
│   - 不可用时静默回退 (languageLoadFailed 标志)                │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│ Layer 2: 排序层 (pagerank.ts)                                │
│   rankFiles(fileSymbols, fileContents) → Map<path, score>   │
│   - 自实现幂迭代 (30 次迭代上限)                              │
│   - 阻尼系数 0.85, 收敛阈值 1e-6                              │
│   - 边方向: referencer → definer (被引用者获得更高 PR)        │
│   - 悬挂节点 (出度为 0): 均匀分配 PR 给所有节点                │
│                                                               │
│   orderForQuery(fileSymbols, scores, query) → path[]        │
│   - 文件名匹配 +2.0, 符号名匹配 +1.0                          │
│   - 同相关性按 PageRank 降序                                   │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│ Layer 3: 缓存层 (layer.ts)                                  │
│   RepoMapLive (Layer.effect + 闭包状态)                      │
│   - 工作区级增量缓存: cachedSignature / cachedFileSymbols   │
│     / cachedScores / cachedFileContents                     │
│   - 文件级缓存: Drizzle repomapCache 表 (path+mtime 为键)    │
│   - 双层失效: signature 变化失效工作区缓存, mtime 变化失效文件 │
└─────────────────────────────────────────────────────────────┘
```

#### web-tree-sitter 版本选择

| 版本 | 兼容性 | 备注 |
|------|--------|------|
| 0.26.x | ❌ 与 tree-sitter-wasms 不兼容 | 运行时 Language.load 失败 |
| 0.22.0 | ❌ 默认导出语法不匹配 | `import Parser from "web-tree-sitter"` 失败 |
| **0.25.10** ✅ | 与 @opentui 兼容 + tree-sitter-wasms 兼容 | 命名导入 `import { Parser, Language } from "web-tree-sitter"` |

WASM 路径解析 (resolvePythonWasmPath):
1. 优先 `createRequire(import.meta.url).resolve("tree-sitter-wasms/out/tree-sitter-python.wasm")`
2. 失败回退 4 个候选路径 (packages/core/node_modules / 项目根 node_modules / cwd 等)
3. 直接路径加载失败时改为读取文件为 Uint8Array 加载 (Bun 环境更可靠)

#### PageRank 边方向设计决策

**初始实现 (失败)**:
- 边方向: `definer → referencer` (定义者指向引用者, 即 `adj.get(df)!.add(f)`)
- 测试结果: hub.py (被多文件引用的核心定义者) PageRank 仅 0.26, 低于 0.37 阈值
- 原因: 出度高的节点 (定义者) 在标准 PageRank 中分数被稀释

**修复后 (正确)**:
- 边方向: `referencer → definer` (引用者指向定义者, 即 `adj.get(f)!.add(df)`)
- 测试结果: hub.py PageRank 0.46, 通过测试
- 语义对齐: 被多文件引用的核心定义文件 (如 `models/registry.ts`) 应获得更高 PageRank, 符合仓库地图语义

---

## 验证结果 (本次新增 T3.repomap)

### 1. 创建的 TS 文件清单 (7 文件, 本次新增)

```
packages/core/src/repomap/index.ts
packages/core/src/repomap/types.ts
packages/core/src/repomap/parser.ts
packages/core/src/repomap/pagerank.ts
packages/core/src/repomap/service.ts
packages/core/src/repomap/layer.ts
packages/core/src/repomap/__tests__/repomap.test.ts
```

### 2. 单测运行结果

```
28 pass, 0 fail, 69 expect() calls
Ran 28 tests across 1 file. [3.59s]
```

| 测试文件 | 通过 | 失败 |
|---------|------|------|
| `repomap/__tests__/repomap.test.ts` | 28 | 0 |

测试覆盖 (28 测试 / 5 describe 分组):
- `rankFiles (PageRank 自实现)` (6 测试): 空 fileSymbols / 单文件均匀 1.0 / 互相引用和为 1.0 / 被多文件引用分数更高 / 无引用均等 / 悬挂节点均匀分配
- `orderForQuery` (4 测试): 空 query 全部按 PageRank / 文件名匹配优先 / 符号名匹配加分 / 同相关性按 PageRank 降序
- `uniformScores` (3 测试): 空 / N 个文件各 1/N / 单文件 1.0
- `parsePython` (7 测试): 空源码 / 类与函数符号 / 行号 1-based / 函数参数签名 / 类基类签名 / Parser 不可用回退 / 语法错误不抛异常
- `RepoMapLive Layer 集成` (8 测试): 空工作区 / 不存在路径 / 解析 Python 文件 / 忽略 __pycache__/node_modules / 缓存命中 / getCached 命中 / getCached 未命中 / buildForQuery 相关性

### 3. 类型检查 (tsc --noEmit)

由于 `bun build --no-bundle` 在 Windows 中文路径下有 EEXIST bug (Bun on Windows 已知问题), 改用 `bun run lint` (tsc --noEmit) 验证编译。

修复的 6 个 repomap 相关类型错误:

| 错误 | 修复方式 |
|------|----------|
| `Module "./config" has already exported a member named 'RepoMapConfig'` | 重命名为 `RepoMapServiceConfig` (避免与 config/schema.ts 的 Schema.Class 冲突) |
| `Cannot find module 'bun:test'` (1 处) | 项目通用问题 (30 个测试文件均受影响), 与本次迁移无关 |
| `Namespace '"node:fs/promises"' has no exported member 'Dirent'` | 改为 `import type { Dirent } from "node:fs"` |
| `'cachedScores' is possibly 'null'` ×2 | 用本地 const (`scoresSnapshot`/`fileSymbolsSnapshot`) 捕获 narrowing, 避免闭包内 narrowing 丢失 |
| `Argument of type 'Node \| null' is not assignable to parameter of type 'Node'` | parser.ts walk 函数添加 `if (child !== null)` 守卫 |

### 4. Python 源码删除确认

```
src/codepilot/repomap/ → 已删除 (6 个 .py 文件全部删除, 目录为空)          [本次新增]

legacy/python/codepilot/repomap/ → 保留 (Test-Path: True, 6 文件 SHA256 与源码一致)
```

### 5. packages/core/src/index.ts 导出更新

```typescript
export * from "./repomap"   // Phase 3 新增 (本次, 🔴 红色无等价物模块)
```

### 6. legacy 备份完整性验证 (SHA256)

```
[OK] mapper.py     (SHA256 一致)
[OK] symbols.py    (SHA256 一致)
[OK] _cache.py     (SHA256 一致)
[OK] _parsers.py   (SHA256 一致)
[OK] _ranking.py   (SHA256 一致)
[OK] __init__.py   (SHA256 一致)
```

### 7. tests/unit/test_repomap.py 处理

保留 `tests/unit/test_repomap.py` 作为参考 (与已迁移模块 `tests/unit/test_git.py` 等同惯例, Python 测试文件不删除)。

## 设计决策记录 (本次新增 T3.repomap)

### DP-repomap-1: 自实现 PageRank 替代 networkx (🔴 红色无等价物)

- **决策**: Python `networkx.pagerank` 迁移为 TS 自实现幂迭代算法 (~80 行), 不引入 networkx 等价库
- **理由**:
  - networkx 是 Python-only 库, Node.js 生态无单一库覆盖完整图算法
  - PageRank 幂迭代实现简单 (30-50 行核心逻辑), 无需引入额外依赖
  - 与 scheduler 模块的"自研替代无等价物"策略一致 (DP-scheduler-1)
- **实现**:
  - 阻尼系数 0.85 (与 networkx 默认值一致)
  - 收敛阈值 1e-6 (与 networkx 默认值一致)
  - 最大迭代 30 次 (与 networkx 默认值一致)
  - 悬挂节点 (出度为 0) 处理: PR 均匀分配给所有节点 (避免 PR 流失)
- **代价**: 仅支持 PageRank, 不支持 networkx 的其他图算法 (但 repomap 模块也仅使用 PageRank)

### DP-repomap-2: 边方向 referencer → definer (语义对齐)

- **决策**: PageRank 边方向采用 `referencer → definer` (引用者指向定义者), 而非直觉上的 `definer → referencer`
- **理由**:
  - 标准 PageRank 中, 入度高的节点获得更高分数 (被多节点指向的节点更重要)
  - 仓库地图语义: 被多文件引用的核心定义文件 (如 `models/registry.ts`) 应获得更高 PageRank
  - 因此边方向应为 `引用者 → 定义者`, 让定义者获得高入度
- **实现**:
  ```typescript
  for (const f of files) {
    const content = fileContents.get(f) ?? ""
    for (const [name, defFiles] of nameToFiles) {
      if (!content.includes(name)) continue
      for (const df of defFiles) {
        if (df !== f) adj.get(f)!.add(df)  // referencer → definer
      }
    }
  }
  ```
- **验证**: hub.py (被多文件引用) PageRank 0.46 > 阈值 0.37, 测试通过

### DP-repomap-3: web-tree-sitter 0.25.10 (版本锁定)

- **决策**: 锁定 `web-tree-sitter@0.25.10`, 不使用最新 0.26.x
- **理由**:
  - 0.26.x 与 `tree-sitter-wasms` 包不兼容 (Language.load 运行时失败)
  - 0.22.0 默认导出语法与 @opentui 兼容版本不匹配
  - 0.25.10 与 @opentui 内部使用的版本一致, 且与 tree-sitter-wasms 兼容
- **实现**: `packages/core/package.json` 中 `"web-tree-sitter": "0.25.10"` (精确版本, 非 ^0.25.10)
- **代价**: 错失 0.26.x 的性能优化, 但 repomap 解析非高频路径, 可接受

### DP-repomap-4: WASM 路径解析多策略兜底

- **决策**: `resolvePythonWasmPath` 实现三层路径解析策略, 优先 `require.resolve`, 失败回退多路径推导
- **理由**:
  - Bun 与 Node 的 ESM/CJS 互操作差异导致 `import.meta.resolve` 行为不稳定
  - `createRequire(import.meta.url).resolve` 是 Node/Bun 共识的最可靠路径解析方式
  - 多路径兜底确保不同 monorepo 结构 (hoisted / isolated / workspace) 下均可定位 WASM
- **实现**:
  1. `createRequire(import.meta.url).resolve("tree-sitter-wasms/out/tree-sitter-python.wasm")`
  2. 4 个候选路径: `packages/core/node_modules/...` / 项目根 `node_modules/...` / `cwd/node_modules/...` / `cwd/packages/core/node_modules/...`
  3. 兜底返回最可能候选 (即使不存在, 让 Language.load 抛出可读错误)
- **附加**: 直接路径加载失败时改为读取文件为 Uint8Array 加载 (Bun 环境更可靠)

### DP-repomap-5: 模块级单例 + 测试钩子 (parser 状态管理)

- **决策**: parser.ts 使用模块级变量 (`parserInitDone` / `pythonLanguage` / `languageLoadFailed`) 管理单例, 暴露 `forceUnavailable` / `resetParserState` 测试钩子
- **理由**:
  - web-tree-sitter 的 `Parser.init()` 和 `Language.load()` 是昂贵操作, 应全局只执行一次
  - Effect Service 模式不适合管理这种 WASM 资源 (资源生命周期 > Service 生命周期)
  - 测试钩子允许在测试用例间隔离状态 (forceUnavailable 测试降级, resetParserState 重置单例)
- **实现**:
  - `ensureParser()` 检查 `languageLoadFailed` 标志, 失败时直接返回 null
  - `forceUnavailable()` 设置 `languageLoadFailed = true`, 模拟 tree-sitter 不可用
  - `resetParserState()` 重置所有三个变量, 用于跨测试用例隔离
- **代价**: 模块级状态非 Effect 风格 (Effect 鼓励 Ref/Layer 管理状态), 但与 web-tree-sitter 的 WASM 资源模型更匹配

### DP-repomap-6: 闭包状态模式 (工作区级增量缓存)

- **决策**: RepoMapLive Layer 使用闭包变量 (`cachedSignature` / `cachedFileSymbols` / `cachedScores` / `cachedFileContents`) 管理工作区级增量缓存, 而非 Ref
- **理由**:
  - 与 GitService / ContextService 的 Layer 状态管理模式一致
  - 闭包变量在 Layer.effect 内部可变, 跨 Effect.gen 调用共享
  - Ref 在此场景下增加样板代码, 无实际收益 (Layer 单例, 无并发问题)
- **实现**:
  ```typescript
  export const RepoMapLive = (options: RepoMapLiveOptions = {}): Layer.Layer<RepoMapService, never> =>
    Layer.effect(RepoMapService, Effect.gen(function* () {
      const config: RepoMapServiceConfig = { ... }
      // 闭包状态 (工作区级增量缓存)
      let cachedSignature: string | null = null
      let cachedFileSymbols: Map<string, ReadonlyArray<Symbol>> | null = null
      let cachedScores: Map<string, number> | null = null
      let cachedFileContents: Map<string, string> | null = null
      // ...
    }))
  ```
- **代价**: 闭包状态非 Effect 标准模式 (Effect 鼓励 Ref), 但与项目其他模块一致

### DP-repomap-7: RepoMapServiceConfig 重命名避免冲突

- **决策**: 将内部服务配置接口命名为 `RepoMapServiceConfig` (而非 `RepoMapConfig`), 避免与 `config/schema.ts` 中用户可见的 `RepoMapConfig` (Schema.Class) 冲突
- **理由**:
  - `config/schema.ts` 的 `RepoMapConfig` 是用户配置 Schema (运行时验证 + 默认值)
  - repomap 内部的 `RepoMapServiceConfig` 是 Effect Service 装配参数 (无 Schema 验证)
  - 两者语义不同: 用户配置 vs 服务装配, 重命名避免 `export *` 冲突
- **实现**:
  - `types.ts`: `export interface RepoMapServiceConfig { workspaceRoot / maxTokens / dbUrl }`
  - `layer.ts`: `RepoMapLiveOptions extends Partial<RepoMapServiceConfig>`
  - `index.ts`: 注释更新为 `RepoMapServiceConfig`

