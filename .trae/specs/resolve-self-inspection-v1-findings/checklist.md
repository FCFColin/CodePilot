# Checklist

> **验证说明**: 本 checklist 用于在修复计划执行完成后，验证全部 P0-P3 问题（47 项）已修复且无回归。每条 checkpoint 验证通过后勾选 `[x]`。
> **问题清单源**: `docs/self-inspection/v1/self-inspection-v1-report.md`
> **基线**: commit `6ec8241847685bc0b2aa22d0ee2357a9ca28960d`，2748 pass / 0 fail，build 退出码 0

---

## 一、Phase 1: P0 阻断修复 — 生产稳定性

### S6 生产入口 TestLive 残留（Task 1.1）
- [x] `packages/cli/src/app.ts` 不再 import `SessionStoreTestLive`
- [x] `packages/cli/src/app.ts` 装配 `SessionStoreLive`（来自 `agent/session.ts`）
- [x] 验证测试 `session-persistence.test.ts` 存在且通过（会话写入 + 进程退出 + 重启读取）
- [x] eslint 规则禁止 `*TestLive` 在非 `__tests__/` 目录引用（若配置）

### S1 DB Layer finalizer（Task 1.2）
- [x] `db/drizzle-db-service.ts` DrizzleDbLive 使用 `Layer.scoped` + `acquireRelease`，release 调用 `client.close()`
- [x] `memory/layer.ts` MemoryLive 同上
- [x] `scheduler/layer.ts` SchedulerLive acquireRelease 包裹 libsql client + node-cron handle，release 调用 `handle.stop()` + `client.close()`
- [x] `repomap/layer.ts` RepoMapLive 不再每次新建 client，共享 DrizzleDbService client + acquireRelease
- [x] 验证测试 `finalizer.test.ts` 存在且通过（Layer 卸载后 client.close 被调用）

### S3 可观测性系统性断裂（Task 1.3）
- [x] `cli/src/app.ts` 装配 `TelemetryLive`（或 `TelemetryNoopLive` 降级）
- [x] `desktop/src/main.ts` 装配 Telemetry（或文档标注 Noop）
- [x] `layers/index.ts` AppBaseLive 合并 `TelemetryLive`
- [x] `telemetry/trace-context.ts` 引入 `requestId` FiberRef
- [x] `agent/loop.ts` 每次迭代生成 requestId 并通过 FiberRef 传播
- [x] `audit_log` insert 路径填充 `requestId`/`traceId`（无生产 INSERT 站点，FiberRef 已就绪）
- [x] `agent/loop.ts` LLM 调用后调用 `telemetry.recordLlmCall()`
- [x] `tool/executor.ts` 工具执行后调用 `telemetry.recordToolCall()`
- [x] 验证测试 `telemetry/__tests__/integration.test.ts` 存在且通过（agent loop 后 metric 计数 > 0）

### Phase 1 回归（Task 1.4）
- [x] `bun test packages/cli packages/core packages/desktop packages/llm` pass ≥ 2748 / 0 fail
- [x] `bun --filter "*" build` 退出码 0
- [x] audit-v2 P0 修复无回归（makeTargetDbDrizzleLive / auth_token / PinnedDnsLive / coverage）

---

## 二、Phase 2: P0 阻断修复 — 类型安全系统性重构

### S2 装配入口泛型化（Task 2.1）
- [x] `layers/layer-node.ts` `GlobalNode` 使用泛型 `<ROut, RIn>`，默认值 `unknown`（非 `any`）
- [x] `buildLayer` 保留 `Layer.mergeAll` 但替换 `as any` 为 typed tuple cast + `as unknown as Layer<ROut, never, RIn>`（spec 允许的"最小可接受修复"）
- [x] `layers/index.ts` `buildAppBaseLayer`/`buildAppWithFailoverLayer` 返回 `Layer.Layer<unknown, never, unknown>`（非 `any`）
- [x] 测试代码 `as unknown as` 双重断言已减少 (layer-node.test.ts 10→4，6 处移除，4 处保留加 legit 注释)；checkDependencies ctx 改为 `Context<never>` 消除调用方 cast
- [x] `bun test packages/core` 2481 pass / 1 skip / 0 fail
- [x] `bun run lint` (tsc --noEmit) 退出码 0，无新 TS 错误

### S2 核心 cast 消除（Task 2.2）
- [x] `llm/src/failover.ts:61` 移除 `as unknown as Effect<...,never,never>` 类型谎言
- [x] `provider/failover.ts:120,249,346` 移除 3 处 Effect 类型断言
- [x] `agent/loop.ts:529-534` 移除 6 处 `(ev as any)`，改用 `_tag` narrowing
- [x] `migration/target-db.ts:548,588,612` 移除 3 处 `row as any`，定义准确 Row 类型
- [x] `subagent/orchestrator.ts:316,415` 移除 2 处 `} as any`，定义 SubAgentService 接口
- [x] 生产代码 any 文件占比 < 5%（Grep 统计验证）

### Phase 2 回归（Task 2.3）
- [x] `bun test packages/cli packages/core packages/desktop packages/llm` pass ≥ 2748 / 0 fail
- [x] `bun --filter "*" build` 退出码 0
- [x] TypeScript 编译无新错误

---

## 三、Phase 3: P1 严重修复 — 系统性问题

### S7 安全防护消费（Task 3.1）
- [x] `tool/builtin/bash.ts:39` 通过 `Context.getOption(CommandFilter)` 前置校验命令
- [x] `context/providers/impl/web.ts:86` 通过 `Context.getOption(PinnedDnsService)` 消费 SSRF 防护
- [x] `tool/executor.ts` 接入 CommandFilter
- [x] 文件操作（write/edit/glob/grep/read）接入 `SandboxService.resolvePath()`
- [x] 验证测试 `bash.test.ts` 断言黑名单命令被拒
- [x] 验证测试 `web.test.ts` 断言 SSRF URL 被拦截

### S4 文档同步（Task 3.2）
- [x] `ARCHITECTURE.md` 描述 TS+Effect+OpenTUI+Electron 实际架构（非 Python）
- [x] `docs/architecture.md` 同步实际架构（组件职责用 `.ts` 路径）
- [x] `docs/adr/021-tui-evolution.md` Status 改为 `Superseded by ADR-023`
- [x] `ARCHITECTURE.md` ADR 索引包含 ADR-001 至 ADR-028
- [x] 抽查 5 处文档描述与源码对账一致

### S5 clean 基础设施（Task 3.3）
- [x] 10 个子包 `packages/*/package.json` 均含 `clean` 脚本
- [x] `.gitignore` 包含 `out/` 条目
- [x] 根 `package.json` clean 脚本含 coverage 兜底清理
- [x] `bun run clean` 执行无 "script not found" 错误
- [x] `bun run clean` 后 dist/out/coverage 被清理

### Phase 3 回归（Task 3.4）
- [x] `bun test packages/cli packages/core packages/desktop packages/llm` pass / 0 fail
- [x] `bun --filter "*" build` 退出码 0

---

## 四、Phase 4: P1 严重修复 — 个案问题

### D3.1 跨包 Tag 冲突（Task 4.1）
- [x] `"CircuitBreaker"` 跨包冲突已重命名（llm 或 core 侧）
- [x] `"RateLimiter"` 跨包冲突已重命名
- [x] 全项目引用点已更新

### 剩余 finalizer/Fiber（Task 4.2）
- [x] `provider/failover.ts:169-171` backpressureQueue 加 acquireRelease + Queue.shutdown
- [x] `mcp/client.ts:255` McpClientLive 加 addFinalizer + disconnectAll
- [x] `scheduler/layer.ts:300-317` tick fiber 保留引用 + Layer 卸载时 interrupt
- [x] 验证测试通过

### D5.3 Desktop sidecar placeholder RPC（Task 4.3）
- [x] `desktop/src/sidecar-entry.ts` 12 个 placeholder RPC 接入 @codepilot/core（或标注 TODO + tracker）
- [x] sidecar 集成测试验证至少 4 个核心 RPC 可调用

### D10.1/D10.2 关键路径日志（Task 4.4）
- [x] `provider/failover.ts` 故障切换/健康恢复/retry/backpressure 加日志
- [x] `tool/executor.ts` 权限拒绝/执行失败加 `Effect.logError`
- [x] `agent/loop.ts:195-201` 工具失败 catchAllCause 附 `Effect.logError(msg, cause)`
- [x] `migration/tool.ts` 11 个 migrate*Table 函数入口/完成加日志

### Phase 4 回归（Task 4.5）
- [x] `bun test packages/cli packages/core packages/desktop packages/llm` pass / 0 fail
- [x] `bun --filter "*" build` 退出码 0

---

## 五、Phase 5: P2 一般修复

### 错误吞噬修复（Task 5.1）
- [x] 11 处 `Effect.catchAll` 静默吞改为结构化降级（附 logWarning）
- [x] 5 处 try/catch + console.log 改为 rethrow 或 `Effect.logError`

### 模块边界 + 安全 P2（Task 5.2）
- [x] `security/index.ts` re-export 内部符号，`session/manager.ts:15-16` 改走 index.ts
- [x] `bun audit` dev 依赖漏洞已修复
- [x] SSRF 弱保护路径接入 PinnedDnsService

### 日志结构化 + 工程治理（Task 5.3）
- [x] `logger-layer.ts` LoggerService 接口升级为结构化 `(fields, msg) => Effect<void>`
- [x] `renderer-detector.ts:47` 移除 `@ts-ignore`
- [x] `config/layer.ts:320` 移除 Schema 解码后 cast
- [x] `baseline.json` 补全 bench 基线数据
- [x] `ssrf-real.test.ts` 加 `skipIfNoNetwork()` 保护
- [x] `deferred-items-tracker.md` #4.2 状态改为"部分处理"

### Phase 5 回归（Task 5.4）
- [x] `bun test packages/cli packages/core packages/desktop packages/llm` pass / 0 fail
- [x] `bun --filter "*" build` 退出码 0

---

## 六、Phase 6: P3 提示优化（可选）

### TaggedError 迁移 + 测试优化（Task 6.1）
- [x] 9 处 plain class TaggedError 迁移到 `Schema.TaggedError`
- [x] 1 项 skip 评估完成（恢复或加注释保留）
- [x] 抽样 20 测试文件弱断言已强化
- [x] bench 基线数据补全

### 安全 + 构建 + 文档 P3（Task 6.2）
- [x] cli/llm apiKey 改走 SafeSecret
- [x] plugin `Function()` 评估完成（替代或加注释保留）
- [x] `release.yml:246` Node 24 改为 26
- [x] `tool/index.ts:2` TODO 关联 tracker 或移除

### Phase 6 回归（Task 6.3）
- [x] `bun test packages/cli packages/core packages/desktop packages/llm` pass / 0 fail
- [x] `bun --filter "*" build` 退出码 0

---

## 七、Phase 7: 全量回归验证

### 全量测试与构建（Task 7.1）
- [x] `bun test packages/cli packages/core packages/desktop packages/llm` pass ≥ 2748 / 0 fail
- [x] `bun --filter "*" build` 退出码 0
- [x] `bun audit` 无 high/critical 漏洞

### self-inspection v1 回归检测（Task 7.2）
- [x] D13.1 audit-v2 P0 8 项全验 8/8 通过
- [x] D13.2 audit-v2 P1 10 项抽验 10/10 通过
- [x] D13.3 ACCEPTED 5 项 5/5 仍有效
- [x] D13.4 新 P0 检测 0 项

### 修复产物更新（Task 7.3）
- [x] matrix.md 修复状态已更新（若含字段）
- [x] fix-report.md 已创建（可选）

---

## 八、问题覆盖完整性核对

- [x] P0×13 项全部修复（Phase 1: 8 + Phase 2: 6，P0-D8.4 与 S1 同源不重复计）
- [x] P1×11 项全部修复（Phase 3: 6 + Phase 4: 11，部分 P1 跨子任务）
- [x] P2×14 项全部修复（Phase 3: 5 + Phase 5: 14，部分 P2 与 S2/S5 同源）
- [x] P3×9 项全部修复（Phase 6: 9）
- [x] 7 项系统性问题（S1-S7）全部解决
- [x] 47 项个案问题无遗漏（对照 report.md P0-P3 清单）

## 九、主次分明与详略得当

- [x] P0/P1 修复附验证测试（adversarial testing）
- [x] P2 修复分组执行（非逐个案）
- [x] P3 修复批量优化（标记可选）
- [x] 系统性问题（S1-S7）按根因修复（非个案打补丁）
- [x] 每个 Phase 完成后运行回归验证

## 十、不破坏现有约束

- [x] audit-v2 91 项 FIXED 修复保持有效
- [x] audit-v2 5 项 ACCEPTED 状态无风险扩大
- [x] 测试基线 pass ≥ 2748 / 0 fail 保持
- [x] 构建基线退出码 0 保持
- [x] coverage ≥ 80% 门禁保持
