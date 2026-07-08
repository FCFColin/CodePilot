# 永久降级声明（Degradation Notice）

> **类型**: 设计性降级声明（audit-v2 #35 / #36 / #37 / #58 修复产物）
> **关联 ADR**: ADR-022（运行时） / ADR-024（服务端架构 Deferred）
> **关联任务**: Phase 7 T7.1（LSP）/ T7.2（browser）/ T7.3（telemetry）/ Phase 11 T11.1（CompressLLM）
> **关联清单**: `docs/migration/deferred-items-tracker.md` §降级清单（LSP-01 / BRW-01 / TEL-01 / COMP-02）
> **最后更新**: 2026-07-07（T11.1 添加 CompressLLM 章节）
> **状态**: 正式声明 — 永久降级

本文档声明 CodePilot TS 版本中四个模块（LSP / browser / telemetry / CompressLLM）的"永久降级"设计决策。这些模块已建立完整的抽象层（Context.Tag + Backend 接口）与降级 Live（DegradedLive / NoopLive / FallbackLive），其中 LSP / browser / telemetry **不注入真实后端**，默认行为永远是降级；CompressLLM 默认装配 FallbackLive，LLM 不可用时自动降级为 extractive 摘要。这是经过评估后接受的设计性降级，非临时占位。

---

## 一、LSP 模块 — 永远降级（audit-v2 #35）

### 1.1 声明

**LSP 模块（`packages/core/src/lsp/`）默认 `LspDegradedLive` 永远降级，不注入真实 LSP 后端（`vscode-languageclient` / `vscode-languageserver-protocol` / `multilspy`）。**

- **降级 Live**: `LspDegradedLive`（`packages/core/src/lsp/service.ts`）
  - `available()` → 恒返回 `false`
  - `gotoDefinition` / `hover` / `findReferences` / `workspaceSymbols` → 恒返回空结果
  - 诊断管理（`updateDiagnostics` / `getDiagnostics` / `getNewDiagnostics`）仍可用（纯内存 Ref，不依赖后端）
- **抽象层**: `LspBackend` 接口（`packages/core/src/lsp/types.ts`）+ `LspBackendTag` Context.Tag（`service.ts`）保留，便于未来需要时由调用方注入自定义后端
- **真实后端**: **不注入** — `vscode-languageclient` 不在 `packages/core/package.json` dependencies 中

### 1.2 评估结论（T7.1）

经 T7.1 评估，选择"文档标注永久降级"而非"注入真实后端"，理由如下：

| # | 理由 | 证据 |
|---|------|------|
| ① | 无业务调用方注入 LSP 后端 | 全仓 Grep `LspLive` / `LspDegradedLive` / `LspBackendTag` 仅命中 `packages/core/src/lsp/` 自身模块 + 测试 + 文档，**无任何业务模块**（agent / tool / session / commands 等）装配真实 `LspBackendTag` |
| ② | 依赖未声明 | `packages/core/package.json` dependencies 仅含 `effect` / `drizzle-orm` / `@libsql/client` / `simple-git` / `web-tree-sitter` 等核心依赖，**未声明** `vscode-languageclient` / `vscode-languageserver-protocol` / `multilspy` |
| ③ | 产品定位不要求 | CodePilot 为单用户本地 CLI / Electron 桌面应用，LSP 跳转/悬停能力由用户已使用的编辑器（VSCode / JetBrains 等）提供，CLI 内嵌 LSP 非必需；Python 端 `multilspy` 同样非默认启用 |
| ④ | 与 ADR-024 绑定 | ADR-024（服务端架构）当前状态为 Deferred；当 ADR-024 重新激活（服务端多用户场景）时，再评估 LSP 后端注入需求 |
| ⑤ | 注入风险高 | `vscode-languageclient` 设计面向 VSCode 扩展，独立 CLI 场景需自行管理 language server 进程生命周期（typescript-language-server / pyright 等 spawn + initialize + shutdown），实现成本与维护成本均高，收益不明确 |

### 1.3 重新评估触发条件

满足以下任一条件时，应重新评估是否注入真实 LSP 后端：

1. **ADR-024 重新激活**：服务端架构启动，多用户场景需要服务端提供 LSP 能力
2. **业务调用方出现**：CLI / Electron 主进程出现需要 LSP 跳转/悬停的真实业务需求（如内置代码浏览模式）
3. **用户反馈强烈**：用户社区明确要求 CLI 内嵌 LSP 能力，且编辑器集成无法满足

### 1.4 注入路径（未来需要时）

如未来需注入真实 LSP 后端，按以下路径实施：

1. 在 `packages/core/package.json` 添加 `vscode-languageserver-protocol` 依赖（推荐，独立于 VSCode 运行时）
2. 实现 `LspBackend` 接口（`packages/core/src/lsp/`）：spawn language server 进程 + LSP initialize / shutdown 生命周期管理
3. 创建 `LspBackendLive` Layer（替换 `LspDegradedLive` 在 CLI Layer 中的默认装配）
4. 在 CLI Layer（`packages/cli/`）装配 `LspBackendLive` + `LspLive(config)`

### 1.5 关联代码

| 文件 | 说明 |
|------|------|
| `packages/core/src/lsp/types.ts` | `LspBackend` 接口 + `LspError` / `LspUnavailableError` + `LANGUAGE_MAP` + 诊断类型 |
| `packages/core/src/lsp/service.ts` | `LspService` Context.Tag + `LspLive`（需后端）+ `LspDegradedLive`（默认降级）+ `MockLspBackendLive`（测试） |
| `packages/core/src/lsp/index.ts` | 模块入口，导出上述 API |
| `packages/core/src/lsp/__tests__/service.test.ts` | 27 用例（getLanguage 10 + DegradedLive 6 + MockBackend 7 + 诊断管理 4） |

### 1.6 测试覆盖

- **降级路径测试**: `LspDegradedLive` 6 用例（available=false / 4 操作返回空 / shutdown 不抛错）
- **后端注入路径测试**: `LspLive + MockLspBackendLive` 7 用例（available=true / 4 操作返回 mock 数据 / 不支持扩展名 / shutdown）
- **诊断管理测试**: 4 用例（update 后获取 / 全部文件 / 不存在文件 / 增量 diff）
- **基线结果**: `bun test packages/core/src/lsp/` → **27 pass / 0 fail / 32 expect() calls**

> 测试通过 ≠ LSP 功能可用：测试覆盖的是降级路径与抽象层契约，真实 LSP 后端未注入（audit-v2 §F.2 "test-pass-but-stub" 模式）。

---

## 二、browser 模块（T7.2 处理）

> 由 Phase 7 T7.2 任务处理，详见 `docs/migration/deferred-items-tracker.md` §降级清单 BRW-01。

---

## 三、telemetry 模块 — 永远 no-op（audit-v2 #37）

### 3.1 声明

**telemetry 模块（`packages/core/src/telemetry/`）默认 `TelemetryNoopLive` 永远 no-op，不注入真实遥测后端（`@opentelemetry/sdk` / `@honeycomb/opentelemetry-*` / `@sentry/node` / OTLP / Honeycomb / Sentry）。**

- **降级 Live**: `TelemetryNoopLive`（`packages/core/src/telemetry/service.ts:274`）
  - `isEnabled()` → 恒返回 `false`
  - `startSpan()` → 返回 `noopSpan`（setAttribute / recordException / end 均为 `Effect.void`）
  - 其余 9 个 Service 方法（setSpanAttribute / recordException / incrementCounter / recordHistogram / recordLlmCall / recordToolCall / recordSecurityBlock / recordSession / shutdown）→ 静默 `Effect.void`
- **抽象层**: `TelemetryBackend` 接口（`packages/core/src/telemetry/types.ts:137`）+ `TelemetryBackendTag` Context.Tag（`service.ts:57`）保留，便于未来需要时由调用方注入自定义后端
- **生产 Live**: `TelemetryLive()`（`service.ts:133`）依赖 `TelemetryBackendTag`，需调用方提供后端 Layer；默认装配使用 `TelemetryNoopLive` 跳过后端依赖
- **真实后端**: **不注入** — `@opentelemetry/sdk` / `@honeycomb/opentelemetry-*` / `@sentry/node` 均未在 `packages/core/package.json` dependencies 中
- **环境变量探测**: `isTelemetryEnabled()`（`service.ts:44`）通过 `CODEPILOT_TELEMETRY_ENABLED` / `OTEL_EXPORTER_OTLP_ENDPOINT` 探测，默认 `false`（与本地 CLI 默认隐私保护一致）

### 3.2 评估结论（T7.3）

经 T7.3 评估，选择"文档标注永久 no-op"而非"注入真实遥测后端"，理由如下：

| # | 理由 | 证据 |
|---|------|------|
| ① | 无业务调用方注入 telemetry 后端 | 全仓 Grep `TelemetryLive` / `TelemetryNoopLive` / `TelemetryBackendTag` 仅命中 `packages/core/src/telemetry/{types,service,index}.ts` + `__tests__/service.test.ts` 共 4 文件，**无任何业务模块**（agent / tool / session / commands / cli / desktop 等）装配真实 `TelemetryBackendTag` |
| ② | 依赖未声明 | `packages/core/package.json` dependencies 仅含 `effect` / `drizzle-orm` / `@libsql/client` / `simple-git` / `web-tree-sitter` 等核心依赖，**未声明** `@opentelemetry/sdk` / `@opentelemetry/exporter-trace-otlp-http` / `@opentelemetry/exporter-metrics-otlp-http` / `@honeycomb/opentelemetry-*` / `@sentry/node` |
| ③ | 产品定位不要求远程遥测 | CodePilot 为单用户本地 CLI / Electron 桌面应用，错误与性能数据遵循 `docs/logging-policy.md` "CRITICAL / ERROR 记录至本地日志文件，供用户查看"，**不触发 PagerDuty / On-call 远程告警**；远程遥测后端（OTLP / Honeycomb / Sentry）面向服务端多实例运维场景，与本地单用户定位不匹配 |
| ④ | 隐私保护默认 | 编码智能体涉及用户代码内容（prompt / tool 调用参数 / 文件路径等敏感信息），远程遥测存在数据外泄风险；`isTelemetryEnabled()` 默认 `false`（`CODEPILOT_TELEMETRY_ENABLED` 未设置且 `OTEL_EXPORTER_OTLP_ENDPOINT` 未配置时），符合本地 CLI 默认隐私保护策略，避免用户在不知情情况下上报数据 |
| ⑤ | 与 ADR-024 绑定 | ADR-024（服务端架构）当前状态为 Deferred；当 ADR-024 重新激活（服务端多用户场景）时，再评估远程遥测后端注入需求（服务端多实例需要集中式可观测性） |
| ⑥ | Python 端同样非默认启用 | Python 端 `legacy/python/codepilot/telemetry/__init__.py` 通过 `opentelemetry-api` 导出，但 `opentelemetry-sdk` 为可选依赖（`requirements.txt` 中 `opentelemetry-api` 仅声明，未强制安装）；Python 端 `_is_enabled()` 同样默认 `false`，TS 端 `TelemetryNoopLive` 行为语义一致 |

### 3.3 重新评估触发条件

满足以下任一条件时，应重新评估是否注入真实遥测后端：

1. **ADR-024 重新激活**：服务端架构启动，多用户场景需要集中式可观测性（OTLP 上报到中央 Collector）
2. **业务调用方出现**：CLI / Electron 主进程出现需要远程监控的真实业务需求（如企业部署场景下的错误聚合 / 性能监控 / SLA 报表）
3. **用户需求驱动**：用户社区明确要求远程遥测能力（如团队共享性能基线 / 错误追踪），且明确 opt-in 隐私授权
4. **OpenCode 上游变更**：上游 `packages/core` 装配默认 telemetry 后端，CodePilot 跟随同步

### 3.4 注入路径（未来需要时）

如未来需注入真实遥测后端，按以下路径实施：

1. 在 `packages/core/package.json` 添加 `@opentelemetry/sdk-node` + `@opentelemetry/exporter-trace-otlp-http` + `@opentelemetry/exporter-metrics-otlp-http` 依赖（推荐 OTLP 通用协议，后端可对接 Honeycomb / Jaeger / Prometheus / Tempo 等）
2. 实现 `TelemetryBackend` 接口（`packages/core/src/telemetry/`）：
   - `startSpan` → `tracer.startSpan()` + 包装为 `Span` 接口
   - `incrementCounter` → `meter.createCounter(name).add(value, attributes)`
   - `recordHistogram` → `meter.createHistogram(name).record(value, attributes)`
   - `shutdown` → `sdk.shutdown()`（刷新待发送 span / metric）
3. 创建 `OpenTelemetryBackendLive` Layer（基于 `isTelemetryEnabled()` + `OTEL_EXPORTER_OTLP_ENDPOINT` 配置）
4. 在 CLI Layer（`packages/cli/`）装配 `Layer.provideMerge(TelemetryLive(), OpenTelemetryBackendLive)`，替换 `TelemetryNoopLive` 默认装配
5. **隐私合规**：注入后必须保留 `CODEPILOT_TELEMETRY_ENABLED` opt-in 机制，默认 `false`；用户需显式设置环境变量或配置文件启用

### 3.5 关联代码

| 文件 | 说明 |
|------|------|
| `packages/core/src/telemetry/types.ts` | `TelemetryBackend` 接口（L137-159）+ `TelemetryError` + `Span` / `noopSpan` + `MetricName` / `BUILTIN_METRICS`（9 指标）+ `ENV_TELEMETRY_ENABLED` / `ENV_OTLP_ENDPOINT` 常量 |
| `packages/core/src/telemetry/service.ts` | `TelemetryService` Context.Tag（L67）+ `TelemetryLive()`（L133，需后端）+ `TelemetryNoopLive`（L274，默认 no-op）+ `MockTelemetryBackendLive`（L307，测试）+ `isTelemetryEnabled()`（L44）+ `withSpan()`（L333）+ `buildHealthResponse()`（L369） |
| `packages/core/src/telemetry/index.ts` | 模块入口，导出上述 API |
| `packages/core/src/telemetry/__tests__/service.test.ts` | 46 用例（isTelemetryEnabled 11 + BUILTIN_METRICS 5 + TelemetryNoopLive 12 + TelemetryLive+Mock 8 + withSpan 2 + buildHealthResponse 4 + constants 3 + MetricName 1） |
| `packages/core/src/schema/telemetry.ts` | telemetry 模块 Schema 定义（不引用 Service 标识符） |

### 3.6 测试覆盖

- **环境变量探测测试**: `isTelemetryEnabled` 11 用例（CODEPILOT_TELEMETRY_ENABLED 6 + OTEL_EXPORTER_OTLP_ENDPOINT 3 + 组合 2）
- **降级路径测试**: `TelemetryNoopLive` 12 用例（isEnabled=false / startSpan 返回 noopSpan / 9 方法静默 no-op / shutdown 不抛错）
- **后端注入路径测试**: `TelemetryLive + MockTelemetryBackendLive` 8 用例（isEnabled=true / startSpan / setSpanAttribute / recordLlmCall / recordToolCall + error / recordSecurityBlock / shutdown）
- **withSpan 辅助函数测试**: 2 用例（成功路径自动 end / 失败路径仍保证 end）
- **健康检查测试**: `buildHealthResponse` 4 用例（根路径 / /ready=true / /ready=false / 服务名固定）
- **基线结果**: `bun test packages/core/src/telemetry/` → **46 pass / 0 fail / 39 expect() calls**（T7.3 验证时间 2026-07-07）

> 测试通过 ≠ telemetry 功能可用：测试覆盖的是降级路径与抽象层契约，真实遥测后端未注入（audit-v2 §F.2 "test-pass-but-stub" 模式）。`TelemetryLive + MockTelemetryBackendLive` 验证的是抽象层装配契约，不依赖真实 OpenTelemetry SDK。

---

## 四、CompressLLM 模块 — LLM 不可用时降级 extractive（audit-v2 #58）

### 4.1 声明

**CompressLLM 模块（`packages/core/src/context/compress-llm.ts`）默认装配 `CompressLLMFallbackLive`，LLM 不可用时自动降级为 extractive 摘要（非 truncate）。这是已接受的设计决策。**

- **降级 Live**: `CompressLLMFallbackLive`（`packages/core/src/context/compress-llm.ts:79`）
  - `isAvailable()` → 恒返回 `false`（声明 LLM 不可用）
  - `summarize()` → 恒返回 `ContextError`（"CompressLLM 不可用（依赖 T1.D.1 待完成后接入），请降级为 extractive 摘要"）
- **默认装配**: `ContextLive`（`packages/core/src/context/layer.ts:406-407`）通过 `Layer.provide(ContextLiveInner(options), CompressLLMFallbackLive)` 将 FallbackLive 作为默认 LLM 来源
- **降级触发路径**（`packages/core/src/context/strategies.ts` `compressSummary` 函数 L119-143）:
  1. `compressLLM.isAvailable()` 返回 `false` → 直接调用 `extractiveSummary()`
  2. `compressLLM.summarize()` 抛出 `ContextError` → `Effect.catchAll(() => Effect.succeed(null))` 捕获 → 调用 `extractiveSummary()`
- **extractive 摘要行为**（`strategies.ts:93-111` `extractiveSummary` 函数）:
  - 输出 `[Summary of N earlier messages (M tokens)]` 头部
  - 保留首条消息（截断至 200 字符）
  - 中间消息以 `... N messages omitted ...` 替代
  - 保留末条消息（截断至 200 字符）
- **降级影响范围**: `summary` / `hybrid` / `L2` 三种压缩策略均通过 `compressSummary` 调用 LLM，任一策略在 LLM 不可用时均降级为 extractive（保留首末消息，丢失中间语义）；`truncate` 与 `layered` 策略不依赖 LLM，不受影响
- **抽象层保留**: `CompressLLM` Context.Tag（`compress-llm.ts:52`）+ `SummarizeRequest` / `SummarizeResponse` 接口保留，调用方可通过 `Effect.provide` 注入真实 LLM Layer 覆盖默认 FallbackLive 行为

### 4.2 评估结论（T11.1）

经 T11.1 评估，明确文档标注"LLM 不可用时降级 extractive"为已接受的设计决策，理由如下：

| # | 理由 | 证据 |
|---|------|------|
| ① | 设计决策已接受 | `docs/migration/deferred-items-tracker.md` §降级清单 COMP-02 已标注"已接受（设计性降级）"，理由："T1.D.6 实现：LLM 可用时生成真实 LLM 摘要，不可用时降级 extractive（基于关键词提取，质量略低但保证可用性）" |
| ② | 保证可用性优先 | 编码智能体在 LLM 不可用（API Key 缺失 / 网络中断 / Provider 全部故障）场景下，仍需提供上下文压缩能力以避免 token 溢出；extractive 摘要保留首末消息可维持最低限度的上下文连贯性 |
| ③ | 降级路径明确 | `compressSummary` 函数（`strategies.ts:119-143`）实现两级降级：先 try LLM，失败后 fallback 到 `extractiveSummary`；`extractiveSummary` 为纯函数（无外部依赖），降级路径必然成功 |
| ④ | 与 T1.D.6 修复一致 | T1.D.6 已修复 summary/hybrid/L2 策略"降级为 truncate"的 P1 问题，改为降级为 extractive（保留语义）；truncate 仅作为最后兜底（`forceTruncate` 函数，`layered` 策略第 4 层） |
| ⑤ | 抽象层可扩展 | `CompressLLM` Context.Tag + `CompressLLMFallbackLive` + `makeMockCompressLLMLive`（测试用）三层结构完整，未来 T1.D.1（12 Provider）完成真实接入后，可通过 `Layer.provide` 替换 FallbackLive 为真实 LLM Layer，无需改动 `strategies.ts` 业务代码 |
| ⑥ | 测试覆盖完整 | `packages/core/src/context/__tests__/compression.test.ts` CL.60/CL.61/CL.62 测试组覆盖 summary/hybrid/L2 三策略在 LLM 可用与不可用（extractive 降级）两种路径下的行为；测试验证 "LLM 不可用时降级" 与 "非 extractive 降级" 两种场景 |

### 4.3 重新评估触发条件

满足以下任一条件时，应重新评估是否注入真实 LLM 摘要后端：

1. **T1.D.1 完成真实接入**: 12 Provider 全部实现真实 LLM 调用后，应在 CLI Layer 装配真实 `CompressLLM` Layer（替换 `CompressLLMFallbackLive`），启用真实 LLM 摘要路径
2. **用户反馈语义损失**: 用户反馈 extractive 摘要（首末+省略）导致上下文丢失影响编码质量，且 LLM 已可用
3. **长会话场景普及**: 长会话（≥50 轮）成为主要使用场景，extractive 摘要的语义损失累积影响显著

### 4.4 注入路径（未来需要时）

如未来需注入真实 LLM 摘要后端，按以下路径实施：

1. 实现 `CompressLLM` 接口（`packages/core/src/context/compress-llm.ts`）：调用 `ProviderService.complete` 生成摘要，按 `SummarizeRequest.style`（brief/detailed/keywords）构造 prompt
2. 创建 `CompressLLMLive` Layer（生产实现，依赖 `LLMProviderRegistry` + `ProviderService`）
3. 在 CLI Layer 装配 `Layer.provide(ContextLiveInner(options), CompressLLMLive)`（替换 `CompressLLMFallbackLive`）
4. **保留降级路径**: `CompressLLMLive.summarize()` 仍可能因 LLM 调用失败返回 `ContextError`，`compressSummary` 函数的 `Effect.catchAll` 已保证降级到 `extractiveSummary`，无需额外改动
5. **测试**: 使用 `ContextTestLiveWithCompressLLM`（`layer.ts:420`）注入真实 CompressLLM Layer 验证 summary/hybrid/L2 真实 LLM 路径

### 4.5 关联代码

| 文件 | 说明 |
|------|------|
| `packages/core/src/context/compress-llm.ts` | `CompressLLM` Context.Tag（L52）+ `CompressLLMFallbackLive`（L79，默认降级 Live）+ `makeMockCompressLLMLive`（L94，测试用）+ `SummarizeRequest`/`SummarizeResponse` 接口 |
| `packages/core/src/context/strategies.ts` | `compressSummary`（L119-143，LLM 不可用降级 extractive）+ `extractiveSummary`（L93-111，extractive 摘要实现）+ `compressHybrid`/`compressL2`（调用 `compressSummary`） |
| `packages/core/src/context/layer.ts` | `ContextLive`（L406-407，默认装配 `CompressLLMFallbackLive`）+ `ContextLiveInner`（L126，声明 `CompressLLM` 依赖）+ `ContextTestLiveWithCompressLLM`（L420，测试用注入点） |
| `packages/core/src/context/__tests__/compression.test.ts` | CL.60/CL.61/CL.62 测试组覆盖 summary/hybrid/L2 三策略在 LLM 可用与 extractive 降级两种路径下的行为 |
| `packages/core/src/context/types.ts` | `ContextError` 类型（CompressLLM 失败错误类型）+ `IMPORTANCE_INDICATORS`（hybrid/L2 策略参数） |

### 4.6 测试覆盖

- **LLM 可用路径测试**: `ContextTestLiveWithCompressLLM` 注入 mock CompressLLM，验证 summary/hybrid/L2 策略生成真实 LLM 摘要（`source: "llm"`）
- **LLM 不可用降级测试**: `ContextLive` 默认装配 `CompressLLMFallbackLive`，验证 summary 策略降级为 extractive（`source: "extractive-fallback"`，摘要含 "Summary of" 而非 "truncated"）
- **降级路径完整性测试**: 验证 `compressSummary` 在 `isAvailable=false` 与 `summarize` 失败两种场景下均降级为 `extractiveSummary`
- **基线结果**: `bun test packages/core/src/context/` → 全部通过（含 CL.60/CL.61/CL.62 三测试组，T1.D.6/T2.D.5 已闭环）

> 测试通过 ≠ LLM 摘要功能可用：默认装配 `CompressLLMFallbackLive` 时测试覆盖的是 extractive 降级路径；真实 LLM 摘要路径需通过 `ContextTestLiveWithCompressLLM` 注入 mock CompressLLM 验证（audit-v2 §F.2 "test-pass-but-stub" 模式，与 LSP/browser/telemetry 一致）。

### 4.7 与 LSP/browser/telemetry 的差异

CompressLLM 与其他三个降级模块的关键差异：

| 维度 | LSP / browser / telemetry | CompressLLM |
|------|---------------------------|-------------|
| 降级 Live 行为 | 恒返回空结果 / no-op | 抛出 `ContextError`，由调用方捕获后降级为 extractive |
| 真实后端注入计划 | 无明确计划（与 ADR-024 绑定，长期 Deferred） | T1.D.1 完成后即可注入（短期可激活） |
| 降级后功能可用性 | 完全不可用（功能丧失） | 部分可用（extractive 摘要保留首末消息，质量降低但可用） |
| 降级触发条件 | 装配时即降级（无运行时判断） | 运行时 `isAvailable()` + `summarize()` 失败双重判断 |
| 设计决策性质 | 永久降级（设计性接受） | 条件降级（LLM 可用时启用真实摘要，不可用时降级） |

> CompressLLM 的降级是"运行时条件降级"而非"装配时永久降级"：默认装配 FallbackLive 时降级，但调用方可通过 `Effect.provide` 注入真实 LLM Layer 启用完整功能。这与 LSP/browser/telemetry 的"装配时永久降级"语义不同，但同样属于"已接受的设计决策"——默认行为（FallbackLive）是设计性降级，非临时占位。

---

## 五、总结

| 模块 | 默认 Live | 真实后端 | 状态 | audit-v2 编号 | 任务 |
|------|-----------|----------|------|---------------|------|
| LSP | `LspDegradedLive` | 不注入（`vscode-languageclient` 未声明） | ✅ 永久降级（T7.1 声明） | #35 | T7.1 |
| browser | `BrowserDegradedLive` | 不注入（`playwright-core` 未声明） | ✅ 永久降级（T7.2 声明） | #36 | T7.2 |
| telemetry | `TelemetryNoopLive` | 不注入（OTLP/Honeycomb/Sentry 未声明） | ✅ 永久 no-op（T7.3 声明） | #37 | T7.3 |
| CompressLLM | `CompressLLMFallbackLive` | 默认不注入（T1.D.1 完成后可激活） | ✅ LLM 不可用降级 extractive（T11.1 声明） | #58 | T11.1 |

**设计原则**：抽象层（Context.Tag + Backend 接口）完整建立，降级 Live 行为明确（空结果 / no-op / extractive 降级），测试覆盖降级路径与抽象层契约。这是"可扩展的降级"——未来需要时只需注入真实 Backend Layer，无需改动业务代码。CompressLLM 是特殊的"条件降级"：默认 FallbackLive 触发 extractive 降级，但调用方可注入真实 LLM Layer 启用完整摘要能力。
