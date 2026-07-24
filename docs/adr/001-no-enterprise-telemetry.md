# ADR-001: 遥测后端分层策略——本地 Noop + desktop/server 允许 OTLP

## 状态

Accepted (Implemented)（修订于 2026-07-17，原决策一刀切禁止企业级遥测后端；分层策略已落地，TelemetryNoopLive 就位，SaaS 永禁已写入 AGENTS.md 边界；OtlpBackendLive 待实现）

## 背景

CodePilot 起步时定位为单用户本地 CLI，原 ADR-001（「不引入企业级遥测后端」）一刀切禁止
OpenTelemetry / Sentry / Langfuse / GrowthBook，理由是：

- 单进程本地工具无需分布式追踪、指标抓取或 A/B 实验
- 企业级 SDK 增加包体积和维护面，与「精简本地 CLI」定位冲突
- 默认 Noop（`TelemetryNoopLive`）+ 结构化日志（`Effect.log`）+ `request_id` 关联即可满足本地调试
- 审计日志写入本地 SQLite `audit_log` 表，无远程备份

随着 `@codepilot/desktop` 与 `@codepilot/server` 包成型，原一刀切禁令出现两个问题：

1. **架构与文档不一致**：`packages/core/src/telemetry/service.ts` 早已通过
   `TelemetryBackendTag`（Context.Tag）抽象出后端契约，`isTelemetryEnabled()`
   已支持 `OTEL_EXPORTER_OTLP_ENDPOINT` 环境变量探测；
   `packages/desktop/src/main/sidecar.ts` 也已留有 TODO「wire real Telemetry
   when Desktop DB sink / OTLP 后端就绪」。代码已为 OTLP 预留扩展点，但 ADR
   文字仍一刀切禁止，导致后续工作无据可依。
2. **企业自建后端需求被误伤**：原禁令把 OTLP（开放标准）与 Sentry /
   Langfuse / GrowthBook（SaaS 锁定）混为一谈。企业用户希望把 trace / metrics
   导出到自建的 Grafana Tempo / Jaeger / Honeycomb（自部署版）属于开放生态，
   不构成 SaaS 锁定，与原 ADR「精简本地」初衷无冲突。

## 决策

将遥测后端策略改为**分层**模型，按运行入口分别约束：

### 1. CLI / TUI 本地路径——保持 Noop

- `@codepilot/cli`、`@codepilot/tui` 默认装配 `TelemetryNoopLive`
- 不收集、不上报、不读取 `OTEL_EXPORTER_OTLP_ENDPOINT`
- 保留 `Effect.log` 结构化日志 + `request_id` 关联作为本地调试主通道
- 审计日志写入本地 SQLite `audit_log` 表，无远程备份

**理由**：CLI/TUI 用户多为单机交互场景，引入导出管线会显著增加冷启动开销
与包体积，违背「精简本地 CLI」初衷。

### 2. Desktop sidecar / Server 路径——允许 OTLP（opt-in，默认关闭）

- `@codepilot/desktop` sidecar 与 `@codepilot/server` 可装配 `TelemetryLive()`
  + `OtlpBackendLive`（待实现，见下文「OTLP 实现决策」）
- 启用条件：**显式**设置 `CODEPILOT_TELEMETRY_ENABLED=1` 或 `OTEL_EXPORTER_OTLP_ENDPOINT`
- 未配置时仍降级为 `TelemetryNoopLive`（零行为变化）
- 仅支持 OTLP/HTTP（JSON 编码优先，protobuf 编码待评估），端点由用户配置
- 导出的指标范围限定于 `BUILTIN_METRICS`（`llm.calls` / `tool.calls` / `tool.errors` /
  `security.blocks` / `session.count` / `llm.latency` / `tool.latency` /
  `llm.input_tokens` / `llm.output_tokens`），不引入新指标定义

**理由**：desktop/server 用户可能为企业部署，需要把 trace / metrics 接入
自建可观测性栈（Grafana Tempo / Jaeger / 自部署 Honeycomb）。OTLP 是
CNCF 开放标准，不构成 SaaS 锁定。默认关闭保证零侵入，由用户主动选择。

### 3. 永远禁止——第三方 SaaS 遥测后端

以下后端**永久禁止**接入任何路径：

- **Sentry**（错误监控 SaaS）
- **Langfuse**（LLM 可观测性 SaaS）
- **GrowthBook**（A/B 实验 SaaS）
- 任何要求把数据发送到第三方 SaaS 域名的后端

**理由**：

- SaaS 后端意味着数据出境与账号锁定，与 CodePilot「本地优先」定位冲突
- 用户无法审查数据流向，存在合规风险（GDPR / 等保）
- 开放标准（OTLP）已能覆盖企业需求，无技术理由引入 SaaS 锁定

## 理由

| 维度 | 原 ADR-001（一刀切） | 修订后（分层） |
|------|----------------------|----------------|
| CLI/TUI | Noop | Noop（不变） |
| Desktop/Server | 禁止 OTLP | 允许 OTLP（opt-in） |
| SaaS 后端 | 禁止 | 永久禁止（不变） |
| 包体积 | 零依赖 | CLI 路径不变；desktop/server 路径仅在
  `OtlpBackendLive` 装配时增加成本 |
| 数据流向 | 本地 SQLite | desktop/server 可选 OTLP 导出到用户自建后端 |
| 与代码现状 | 矛盾（已留 OTLP 抽象点） | 一致（ADR 承认既有抽象） |

修订后 ADR 与既有代码架构对齐：

- `TelemetryBackendTag`（`packages/core/src/telemetry/service.ts`）已是 Context.Tag 抽象，
  `OtlpBackendLive` 只需 `Layer.succeed(TelemetryBackendTag, …)` 即可注入
- `MockTelemetryBackendLive` 模式已通过单元测试验证
- `TelemetryLive()` 工厂已支持 `Layer.provide(TelemetryLive(), OtlpBackendLive)` 组合

## 替代方案

### A. 维持原一刀切禁止

- 优点：规则简单
- 缺点：与代码抽象不一致；企业用户无法接入自建可观测性栈；desktop/server
  排障只能靠本地日志，难以分布式追踪
- 拒绝原因：desktop/server 上线后会出现真实排障需求，禁止 OTLP 会让运维
  团队被迫 fork 改造

### B. 完全开放（允许任何后端，包括 SaaS）

- 优点：用户最大自由
- 缺点：SaaS 锁定 + 数据出境合规风险 + 包体积膨胀（每个 SaaS SDK 都要打包）
- 拒绝原因：违背「本地优先」定位；SaaS SDK 通常较大（Sentry browser SDK
  ~30KB+，Langfuse SDK 类似），与「精简」目标冲突

### C. 自研私有协议（非 OTLP）

- 优点：完全可控
- 缺点：用户无法接入既有可观测性栈；维护成本高
- 拒绝原因：OTLP 是 CNCF 开放标准，已成为事实标准；自研无任何收益

## 后果

### 正面

- desktop/server 用户可接入自建 Grafana Tempo / Jaeger / Honeycomb（自部署）
- 与既有 `TelemetryBackendTag` 抽象对齐，未来实现 `OtlpBackendLive` 仅需
  提供 Context.Tag 注入点
- AGENTS.md 边界更清晰：CLI/TUI 一律 Noop；desktop/server opt-in OTLP；
  SaaS 永禁

### 负面 / 风险

- `OtlpBackendLive` 实现需要决定 OTLP/HTTP JSON vs protobuf（见下文）
- 若引入 `@opentelemetry/sdk-node`，包体积增加（~MB 级），需要评估
- 端点配置错误可能导致脱敏不彻底的数据泄露——`OtlpBackendLive` 实现时
  必须通过 `@codepilot/security` 的 SSRF 校验端点，且指标属性不允许包含
  用户输入原文（仅限 `tool_name` / `block_type` 等枚举字段）

### 后续工作

- **OTLP 实现决策**：本 ADR 修订时**未实现** `OtlpBackendLive`，仅描述契约
  （见下节）。实现推迟到独立任务，需先评估 OTLP/HTTP JSON 编码可行性
  与 `@opentelemetry/sdk-node` 包体积影响
- **`sidecar.ts` TODO 落地**：`packages/desktop/src/main/sidecar.ts:129` 的
  TODO 在 `OtlpBackendLive` 实现完成后可关闭
- **`AGENTS.md` 边界更新**：已同步更新 `Boundaries` 段中的 ADR-001 引用

## OTLP 实现决策（本 ADR 修订时未实现）

**结论**：本 ADR 修订**不实现** `OtlpBackendLive`，仅在 ADR 中描述契约。

### 契约描述

```typescript
// 拟新增（未实现）：packages/core/src/telemetry/otlp-backend-live.ts

export interface OtlpBackendConfig {
  readonly endpoint: string           // e.g. "http://localhost:4318/v1/traces"
  readonly serviceName: string        // 默认 "codepilot-cli"
  readonly exportIntervalMs?: number  // 默认 5000
  readonly headers?: Record<string, string>
}

export const OtlpBackendLive = (
  cfg: OtlpBackendConfig,
): Layer.Layer<TelemetryBackendTag, TelemetryError>
```

### 实现路径选项（待评估）

| 选项 | 体积影响 | 实现复杂度 | 风险 |
|------|----------|------------|------|
| OTLP/HTTP + JSON 编码（手写 fetch） | 零新依赖 | 中（需处理 batch / flush / 重试） | 低 |
| OTLP/HTTP + protobuf（手写） | 零新依赖 | 高（需手写 protobuf schema） | 中（编码错误） |
| `@opentelemetry/sdk-node` | ~MB 级 | 低（SDK 完整） | 高（包体积） |
| `@opentelemetry exporter-trace-otlp-http` | ~100KB | 低 | 中（仍需 SDK 核心） |

### 不实现的理由

1. **任务范围**：本任务（Task P3-5）以文档修订为主，实现 OTLP 属独立工程
2. **依赖未决**：四个选项各有 trade-off，需先做 bundle size benchmark
   （AGENTS.md: 「Never add dependencies without checking bundle size」）
3. **SSRF 集成**：端点必须经过 `@codepilot/security` 的 SSRF 校验，需要
   设计 `OtlpBackendLive` 与 security layer 的依赖关系
4. **抽象已就位**：`TelemetryBackendTag` 已是 Context.Tag，未来实现不会
   破坏现有调用方；当前所有路径仍装配 `TelemetryNoopLive`，零行为变化
5. **sidecar.ts TODO 已记录**：未来实现时只需在 sidecar 装配处改为
   `Layer.provide(TelemetryLive(), OtlpBackendLive(cfg))` 即可

### 启用门槛

未来 `OtlpBackendLive` 实现后，启用条件仍为：

- 显式 `CODEPILOT_TELEMETRY_ENABLED=1` 或 `OTEL_EXPORTER_OTLP_ENDPOINT` 已配置
- 端点通过 SSRF 校验（禁止内网穿透 / 元数据服务泄露）
- 仅 desktop/server 装配，CLI/TUI 永远装配 `TelemetryNoopLive`
