# 解决自检 V1 发现问题 Spec

## Why

代码库自检 V1（`codebase-self-inspection-v1`）发现 47 项问题（P0×13 / P1×11 / P2×14 / P3×9），归为 7 项系统性问题（S1-S7）。其中 P0 阻断级问题影响生产稳定性：DB 连接泄漏、生产入口 TestLive 残留、可观测性系统性断裂、类型擦除蔓延。本 spec 制定修复计划，按优先级分阶段解决全部 P0-P3 问题。

> **数据源**: `docs/self-inspection/v1/self-inspection-v1-report.md`（基线 commit `6ec8241847685bc0b2aa22d0ee2357a9ca28960d`，2026-07-08）
> **检测产物**: [report.md](../../docs/self-inspection/v1/self-inspection-v1-report.md) | [evidence.md](../../docs/self-inspection/v1/self-inspection-v1-evidence.md) | [matrix.md](../../docs/self-inspection/v1/self-inspection-v1-matrix.md)

## What Changes

### P0 阻断修复（Phase 1-2，13 项）
- **S6** CLI 生产入口 `SessionStoreTestLive` → `SessionStoreLive`（`packages/cli/src/app.ts:50,368`）
- **S1** 4 个 DB Layer 加 `addFinalizer`/`acquireRelease`（DrizzleDb / Memory / Scheduler / RepoMap）
- **S3** TelemetryService 装配到 CLI/Desktop 入口 + 业务路径消费 + trace 上下文传播（requestId FiberRef）
- **S2** 装配入口泛型化（`GlobalNode<RIn,ROut,RErr>` + `buildLayer` 改 `Layer.provide`）+ 6 处核心 cast 消除（llm/failover、provider/failover、loop、target-db、orchestrator）

### P1 严重修复（Phase 3-4，11 项）
- **S7** bash.ts 接入 CommandFilter + web.ts 接入 PinnedDnsService + validatePath 全文件操作消费
- **S4** 重写 `ARCHITECTURE.md` + `docs/architecture.md` 描述 TS+Effect+OpenTUI+Electron + ADR-021 Status 改 Superseded
- **S5** 10 个子包添加 `clean` 脚本 + `.gitignore` 补 `out/`
- D3.1 跨包 Tag 冲突重命名（CircuitBreaker / RateLimiter）
- D3.3.5/6 + D3.4.1 + D3.5.1 剩余 finalizer/Fiber（backpressureQueue / McpClient / Scheduler tick）
- D5.3 Desktop sidecar 12 placeholder RPC 接入 @codepilot/core
- D10.1/D10.2 关键路径加日志（provider/tool/migration/loop 工具失败）

### P2 一般修复（Phase 5，14 项）
- D2.2/D2.6 错误吞噬 + try/catch rethrow（16 处）
- D4.2.1 session/manager.ts 跨层引用改走 security/index.ts
- D9.3/D9.5.2/D9.6 安全 P2 项
- D10.3 日志结构化（LoggerService 接口升级）
- D11.5.2/3 + D8.2 + D7.6 + D12.5 + D1.2/1.3/1.4 工程治理

### P3 提示优化（Phase 6，9 项，可选）
- D2.5 9 处 plain class TaggedError 迁移到 Schema.TaggedError
- D7/D8 测试与 bench 优化
- D9.1/D9.7/D11.4/D12.4 杂项

### 全量回归（Phase 7）
- bun test + bun build 全量验证
- self-inspection v1 P0 全验 + P1 抽验（防回归）

## Impact

- **Affected specs**: `codebase-self-inspection-v1`（检测产物，本 spec 为其修复计划）
- **Affected code**:
  - `packages/core/src/layers/` — GlobalNode 泛型化、buildLayer 改 provide
  - `packages/core/src/db/drizzle-db-service.ts` / `memory/layer.ts` / `scheduler/layer.ts` / `repomap/layer.ts` — finalizer
  - `packages/cli/src/app.ts` — SessionStoreLive 替换 + Telemetry 装配
  - `packages/core/src/telemetry/` — 装配 + 业务消费
  - `packages/core/src/tool/builtin/bash.ts` / `context/providers/impl/web.ts` — 安全消费
  - `packages/core/src/agent/loop.ts` / `provider/failover.ts` / `migration/tool.ts` — 日志 + cast
  - `packages/llm/src/failover.ts` — 类型修正
  - `ARCHITECTURE.md` / `docs/architecture.md` / `docs/adr/021-*.md` — 文档重写
  - `packages/*/package.json` / `.gitignore` — clean 脚本
  - `packages/desktop/src/sidecar-entry.ts` — RPC 接入

## 修复原则

1. **主次分明**: P0/P1 详尽修复（附测试），P2 分组修复，P3 批量优化
2. **系统性优先**: 按系统性问题（S1-S7）分组修复，避免逐个案打补丁
3. **测试驱动**: 每个修复附验证测试（adversarial testing from real-world edge cases）
4. **不破坏现有**: 保持 audit-v2 91 项 FIXED 修复有效，不引入新 P0
5. **分阶段验证**: 每个 Phase 完成后运行 `bun test` + `bun build` 确认无回归

## ADDED Requirements

### Requirement: P0 阻断问题全修复
系统 SHALL 修复全部 13 项 P0 问题，使 self-inspection v1 的 P0 子任务从 8 项降至 0 项。

#### Scenario: P0 修复后全量验证
- **WHEN** 运行 `bun test packages/cli packages/core packages/desktop packages/llm`
- **THEN** 退出码 0，pass ≥ 2748，fail = 0
- **AND** 运行 `bun --filter "*" build` 退出码 0
- **AND** self-inspection v1 P0 子任务全部转为"通过"

### Requirement: P1 严重问题全修复
系统 SHALL 修复全部 11 项 P1 问题，使 self-inspection v1 的 P1 子任务从 11 项降至 0 项。

#### Scenario: P1 修复后抽样验证
- **WHEN** 抽样验证 P1 修复项（bash CommandFilter / web SSRF / 文档同步 / clean 脚本）
- **THEN** 每项修复在代码中可验证
- **AND** audit-v2 P1 修复无回归

### Requirement: P2/P3 问题修复
系统 SHALL 修复 P2（14 项）和 P3（9 项）问题，P3 可标记为"可选优化"。

#### Scenario: P2/P3 修复后回归
- **WHEN** 运行全量测试与构建
- **THEN** 无新增失败
- **AND** self-inspection v1 矩阵 P2/P3 子任务结论改善

### Requirement: 回归验证
系统 SHALL 在全部修复后通过 self-inspection v1 回归检测。

#### Scenario: 回归检测通过
- **WHEN** 重新执行 self-inspection v1 D13 回归验证
- **THEN** audit-v2 P0 8/8 通过、P1 10/10 通过、ACCEPTED 5/5 仍有效
- **AND** 0 项新 P0 引入

## MODIFIED Requirements

### Requirement: DB Layer 资源生命周期
4 个 DB Layer（DrizzleDbLive / MemoryLive / SchedulerLive / RepoMapLive）SHALL 使用 `Layer.scoped` + `Effect.acquireRelease` 管理 libsql client 和外部句柄生命周期，Layer 卸载时调用 `client.close()` 和 `handle.stop()`。

### Requirement: 生产入口 Layer 装配
CLI 入口 `packages/cli/src/app.ts` SHALL 装配 `SessionStoreLive`（非 TestLive）+ `TelemetryLive`（或 Noop 降级），禁止生产环境装配 `*TestLive`。

### Requirement: 类型安全装配入口
`packages/core/src/layers/layer-node.ts` 的 `GlobalNode` SHALL 使用泛型参数 `<RIn, ROut, RErr>` 替代 `<any, any>`，`buildLayer` SHALL 使用 `Layer.provide` 替代 `Layer.mergeAll(... as any)` 保留类型信息。

### Requirement: 安全防护强制消费
`tool/builtin/bash.ts` SHALL 通过 `Context.getOption(CommandFilter)` 前置校验命令；`context/providers/impl/web.ts` SHALL 通过 `Context.getOption(PinnedDnsService)` 消费 SSRF 防护；文件操作 SHALL 通过 `SandboxService.resolvePath()` 前置校验。

### Requirement: 可观测性接入
`TelemetryService` SHALL 装配到 CLI/Desktop 入口 Layer；`agent/loop.ts` / `provider/` / `tool/executor.ts` / `migration/tool.ts` SHALL 在关键路径调用 `Effect.logError`/`Effect.logWarning`；`audit_log` 表 SHALL 在生产路径填充 `requestId`/`traceId`。

### Requirement: 文档与代码一致
`ARCHITECTURE.md` 和 `docs/architecture.md` SHALL 描述 TypeScript + Effect + OpenTUI + Electron 实际架构；ADR-021 Status SHALL 改为 `Superseded by ADR-023`；ADR 索引 SHALL 包含 ADR-001 至 ADR-028。

## REMOVED Requirements

（无移除项，全部为修复/增强）
