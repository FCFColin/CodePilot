# 代码库自检 V1 — 检测报告

> **change-id**: `codebase-self-inspection-v1`
> **检测日期**: 2026-07-08
> **检测范围**: 13 维度（D1-D13）代码库健康度自检
> **基线 commit**: `6ec8241847685bc0b2aa22d0ee2357a9ca28960d`
> **环境**: bun 1.3.14 / node v24.16.0 / Windows
> **检测约束**: 仅检测不修复。不修改业务代码、配置、schema、ADR、既有 spec 文档。
> **配套产物**: [evidence.md](./self-inspection-v1-evidence.md) | [matrix.md](./self-inspection-v1-matrix.md)

---

## 一、执行摘要

### 1.1 检测范围

对 CodePilot CLI 代码库（已从 Python+Textual+Rich 迁移至 TypeScript+OpenTUI+Electron Desktop）进行 13 维度健康度自检，覆盖:
- **代码正确性**（D1 类型安全 / D2 错误处理 / D3 Effect-TS 范式）
- **架构完整性**（D4 模块边界 / D5 生产装配 / D6 数据一致性）
- **运行时质量**（D7 测试有效性 / D8 性能资源 / D9 安全性）
- **工程化**（D10 可观测性 / D11 构建 CI / D12 文档一致性）
- **回归验证**（D13 audit-v2 防回归）

检测方法: 静态源码审计 + 动态构建验证 + 交叉验证。共 73 个子任务检测项。

### 1.2 总体结论

**代码库整体健康度: 中等偏上，存在 5 个 P0 维度需优先治理。**

| 指标 | 值 |
|------|-----|
| 子任务总数 | 73 |
| 通过 | 34 (46.6%) |
| 部分 | 25 (34.2%) |
| 未通过 | 14 (19.2%) |
| 系统性问题 | 7 项（P0×4 / P1×3） |
| 个案问题 | 47 项（P0×13 / P1×11 / P2×14 / P3×9） |
| audit-v2 回归 | 0 项回归（8/8 P0 + 10/10 P1 + 5/5 ACCEPTED 全通过） |

**亮点**:
- ✅ **audit-v2 修复无回归**: 91 项 FIXED 修复全部有效，8/8 P0 + 10/10 P1 抽验 + 5/5 ACCEPTED 全通过
- ✅ **数据持久化完全一致**: D6 全通过（schema ↔ migration ↔ insert 三方对账，auth_token AES-256-GCM 加密无 Base64 回归）
- ✅ **模块边界健康**: D4 仅 1 P2（跨层引用），无反向依赖、无循环依赖
- ✅ **错误处理范式无回归**: loop.ts catchAllCause 结构化降级有效，Promise rejection 100% 覆盖
- ✅ **测试基线健康**: 2748 pass / 0 fail，coverage 80.49% ≥ 80% 门禁
- ✅ **SafeSecret 运行时保护完整**: toString/toJSON/inspect 全返回 [REDACTED]

**核心风险**:
- 🔴 **S1 DB 连接资源泄漏**: 4 个核心 Layer 无 finalizer，长期运行崩溃风险
- 🔴 **S3 可观测性系统性断裂**: TelemetryService 设计完整但零装配零消费，生产故障无法定位
- 🔴 **S6 生产入口 Test Live 残留**: SessionStoreTestLive 在 CLI 生产入口，用户会话无持久化
- 🔴 **S2 类型擦除模式**: 装配入口 `Layer.Layer<any,never,any>` 蔓延至全项目 15.3% 文件

### 1.3 问题分级汇总

| 严重度 | 子任务数 | 个案问题数 | 说明 |
|--------|---------|-----------|------|
| P0（阻断） | 8 | 13 | 生产稳定性阻断，需立即处理 |
| P1（严重） | 11 | 11 | 严重功能/安全/可观测性缺口 |
| P2（一般） | 14 | 14 | 工程治理类问题 |
| P3（提示） | 9 | 9 | 优化建议 |
| -（通过） | 31 | - | 无残留问题 |
| **合计** | **73** | **47** | — |

### 1.4 核心系统性问题

7 项系统性问题（跨维度根因）:
- **S1** DB 连接资源泄漏（P0）— 4 Layer 无 finalizer → D3.3/D8.4
- **S2** 类型擦除模式（P0）— 装配入口 any 泛型 → D1.1/D3.2
- **S3** 可观测性系统性断裂（P0）— Telemetry 零装配 → D10
- **S4** 文档与代码迁移脱节（P1）— Python 架构文档 → D12.2
- **S5** clean 基础设施失效（P1）— 10 子包无 clean → D11.5
- **S6** 生产入口 Test Live 残留（P0）— SessionStoreTestLive → D5.5
- **S7** 安全防护消费不完整（P1）— bash/web SSRF → D9.4/D9.5

---

## 二、P0 问题清单（阻断级，13 项）

> 每条含: 维度 / 子任务 / 证据引用 / 影响范围 / 修复建议方向（不附 patch，仅选项 a/b/c）。

### P0-D1.1.1 — llm/failover.ts 类型谎言
- **维度**: D1 类型安全 / D1.1
- **证据**: `packages/llm/src/failover.ts:61` — `Effect.fail(...) as unknown as Effect<FailoverProviderService, never, never>`
- **影响范围**: FailoverProvider 错误通道类型被擦除，调用方无法类型安全地处理失败
- **修复建议**: a) 用 `Schema.TaggedError` 定义 FailoverError 替代类型断言；b) 用 `Effect.fail` + 正确的 `Layer.Effect<ROut, RErr, RIn>` 签名

### P0-D1.1.2 — provider/failover.ts Effect 类型断言 ×3
- **维度**: D1 类型安全 / D1.1
- **证据**: `packages/core/src/provider/failover.ts:120,249,346`
- **影响范围**: FailoverProvider 核心路径类型安全被绕过
- **修复建议**: a) 修正 Layer 签名使错误类型自然传播；b) 用 `Effect.catchTag` 替代 `as unknown as`

### P0-D1.1.3 — layers/layer-node.ts GlobalNode<any,any> 类型擦除
- **维度**: D1 类型安全 / D1.1
- **证据**: `packages/core/src/layers/layer-node.ts:31-115` — `GlobalNode<any,any>` + `Layer.Layer<any,never,any>`
- **影响范围**: 装配入口类型擦除蔓延至全项目，测试代码 30+ 处 `as unknown as` 双重断言的根因
- **修复建议**: a) 为 GlobalNode 引入泛型 `<RIn, ROut, RErr>`；b) buildLayer 改用 `Layer.provide` 保留类型

### P0-D1.1.4 — agent/loop.ts AgentEvent cast ×6
- **维度**: D1 类型安全 / D1.1
- **证据**: `packages/core/src/agent/loop.ts:529-534` — 6 处 `(ev as any).text/name/...`
- **影响范围**: Agent 主循环事件处理绕过判别联合 narrowing
- **修复建议**: a) AgentEvent 改用 `Schema.TaggedError` + `_tag` narrowing；b) 用 `switch(ev._tag)` 替代 `as any`

### P0-D1.1.5 — migration/target-db.ts INSERT row as any ×3
- **维度**: D1 类型安全 / D1.1
- **证据**: `packages/core/src/migration/target-db.ts:548,588,612` — `db.insert(...).values(row as any)`
- **影响范围**: 数据迁移 INSERT 类型擦除（D6 已验证字段实际对齐，但类型保护缺失）
- **修复建议**: a) 为 migrate*Table 定义准确的 Row 类型；b) 用 `Schema.decodeUnknownSync` 运行时校验

### P0-D1.1.6 — subagent/orchestrator.ts SubAgent service cast ×2
- **维度**: D1 类型安全 / D1.1
- **证据**: `packages/core/src/subagent/orchestrator.ts:316,415` — `} as any`
- **影响范围**: SubAgent 服务类型擦除
- **修复建议**: a) 定义 SubAgentService 准确接口；b) 用 `Layer.effect` 正确签名

### P0-D3.3.1 — DrizzleDbLive 无 finalizer
- **维度**: D3 Effect 范式 / D3.3
- **证据**: `packages/core/src/db/drizzle-db-service.ts:82-254` — libsql client 无 addFinalizer
- **影响范围**: 核心 DB 连接 Layer，进程退出时不关闭 client
- **修复建议**: a) 用 `Layer.scoped` + `Effect.acquireRelease` 包裹 client 创建；b) release 中 `client.close()`

### P0-D3.3.2 — MemoryLive 无 finalizer
- **维度**: D3 Effect 范式 / D3.3
- **证据**: `packages/core/src/memory/layer.ts:160-494` — libsql client 无 finalizer，client.close() 从未调用
- **影响范围**: 记忆模块 DB 连接泄漏
- **修复建议**: 同 P0-D3.3.1

### P0-D3.3.3 — SchedulerLive 无 finalizer
- **维度**: D3 Effect 范式 / D3.3
- **证据**: `packages/core/src/scheduler/layer.ts:328-616` — libsql client + node-cron 句柄无 finalizer
- **影响范围**: 调度器 DB 连接 + cron 句柄泄漏
- **修复建议**: a) acquireRelease 包裹 client + cron handle；b) release 中 `handle.stop()` + `client.close()`

### P0-D3.3.4 — RepoMapLive 无 finalizer + 每次新建 client（最严重）
- **维度**: D3 Effect 范式 / D3.3
- **证据**: `packages/core/src/repomap/layer.ts:240,275,310` — getSymbolsFromCache/putSymbolsToCache 每次新建 `createClient({url})` 且不关闭
- **影响范围**: 100 文件 → 100 个泄漏连接（最严重）
- **修复建议**: a) 共享 DrizzleDbService client（已存在）；b) acquireRelease 包裹

### P0-D5.2 — CLI 入口 Layer 装配未通过
- **维度**: D5 生产装配 / D5.2
- **证据**: `packages/cli/src/app.ts:368` — `Layer.merge(agentLayer, SessionStoreTestLive)`
- **影响范围**: CLI 入口装配 TestLive 替代 Live
- **修复建议**: a) 改为 `SessionStoreLive`（已存在于 `agent/session.ts:188`）

### P0-D5.5.1 — SessionStoreTestLive 在生产入口
- **维度**: D5 生产装配 / D5.5
- **证据**: `packages/cli/src/app.ts:50,368` — import + 装配 SessionStoreTestLive（内存 Map，无持久化）
- **影响范围**: 所有用户会话无持久化，进程退出后数据丢失
- **修复建议**: a) 改为 SessionStoreLive；b) NODE_ENV 守卫禁止 TestLive；c) eslint 规则

### P0-D8.4 — 文件句柄/DB 连接释放未通过
- **维度**: D8 性能资源 / D8.4
- **证据**: 同 D3.3.1-D3.3.4（4 DB Layer 无 finalizer）
- **影响范围**: 长期运行（CLI 长会话 / Desktop 常驻）连接累积崩溃
- **修复建议**: 见 S1 系统性问题

### P0-D10.4.1 — TelemetryService 完全未装配未消费
- **维度**: D10 可观测性 / D10.4
- **证据**: `cli/src/app.ts:368` / `desktop/src/main.ts` / `layers/index.ts:42` 均不含 Telemetry；业务代码零引用
- **影响范围**: 关键指标（llm.calls/tool.calls/session.count/security.blocks）全部不上报
- **修复建议**: a) 入口装配 TelemetryLive；b) 业务路径 `Context.getOption(TelemetryService)` 消费

### P0-D10.5.1 — 无 trace 上下文传播机制
- **维度**: D10 可观测性 / D10.5
- **证据**: 无 requestId 生成；`audit_log.requestId/traceId` 生产路径无填充；ADR-014 "保留 request_id" 未落地
- **影响范围**: 跨 fiber/Stream 无 trace 关联，生产故障无法定位
- **修复建议**: a) 引入 requestId FiberRef；b) `Effect.withSpan` + `audit_log` insert 填充

---

## 三、P1 问题清单（严重级，11 项，简述）

| 编号 | 维度 | 问题 | 证据 | 修复方向 |
|------|------|------|------|---------|
| P1-D3.1.1 | D3 | `"CircuitBreaker"` Tag 跨包冲突 | `llm/circuit-breaker.ts:38` vs `core/resilience/circuit-breaker.ts:88` | 重命名其一 |
| P1-D3.1.2 | D3 | `"RateLimiter"` Tag 跨包冲突 | `llm/rate-limiter.ts:15` vs `core/resilience/rate-limiter.ts:60` | 重命名其一 |
| P1-D3.3.5 | D3 | backpressureQueue 无 finalizer | `provider/failover.ts:169-171` | acquireRelease |
| P1-D3.3.6 | D3 | McpClientLive 无 disconnectAll finalizer | `mcp/client.ts:255` | addFinalizer |
| P1-D3.4.1 | D3 | backpressureQueue 无 shutdown | 全项目无 `backpressureQueue.shutdown` | 同 P1-D3.3.5 |
| P1-D3.5.1 | D3 | SchedulerLive tick fiber 无 interrupt | `scheduler/layer.ts:300-317` | 保留 fiber 引用 + interrupt |
| P1-D5.3.1 | D5 | Desktop sidecar 12 placeholder RPC | `desktop/src/sidecar-entry.ts:43-123` | 接入 @codepilot/core |
| P1-D9.4.1 | D9 | bash.ts exec 未走 CommandFilter | `tool/builtin/bash.ts:39` | `Context.getOption(CommandFilter)` |
| P1-D9.5.1 | D9 | web.ts fetch 无 SSRF 防护 | `context/providers/impl/web.ts:86` | `Context.getOption(PinnedDnsService)` |
| P1-D10.1.1 | D10 | provider/ 0 处 Effect.log | `provider/failover.ts` 全静默 | 关键路径加 log |
| P1-D10.1.2 | D10 | tool/ 0 处 Effect.log | `tool/executor.ts` 全静默 | 执行失败加 logError |
| P1-D10.2.1 | D10 | loop.ts:195-201 工具失败静默吞噬 | `agent/loop.ts:195-201` catchAllCause 吞 cause | 附 `Effect.logError` |
| P1-D10.2.2 | D10 | migration 11 函数 + DB 操作无日志 | `migration/tool.ts` | migrate*Table 加 log |
| P1-D11.5.1 | D11 | clean 脚本级联至 0/10 子包 | 根 `package.json:13` + 10 子包 | 各包加 clean 脚本 |
| P1-D12.2.1 | D12 | ARCHITECTURE.md 描述 Python 项目 | `ARCHITECTURE.md` L44/L86/L120-129 | 重写 |
| P1-D12.2.2 | D12 | docs/architecture.md 描述 Python 项目 | `docs/architecture.md` L16-24 | 重写 |
| P1-D12.3.1 | D12 | ADR-021 Status 过时 | `docs/adr/021-tui-evolution.md` | 改 Superseded |

> 注: P1 清单含跨子任务问题，部分子任务含多个 P1 个案。

---

## 四、P2 问题清单（一般级，14 项，简述）

| 编号 | 维度 | 问题简述 |
|------|------|---------|
| P2-D1.2.1 | D1 | `renderer-detector.ts:47` @ts-ignore（Node 26+ ffi，可消除） |
| P2-D1.3.1 | D1 | `layers/index.ts:79,136` buildApp*Layer 返回 `Layer.Layer<any,never,any>` |
| P2-D1.4.1 | D1 | `config/layer.ts:320` Schema 解码后立即 cast |
| P2-D2.2.x | D2 | 11 处 Effect.catchAll 静默吞（mcp/plugin/context/hook/git/event-bus/sidecar/app/updater） |
| P2-D2.6.x | D2 | 5 处 try/catch + console.log 不 rethrow |
| P2-D3.2.1 | D3 | buildLayer 用 mergeAll 而非 provide（与 P0-D1.1.3 同源） |
| P2-D3.6.1 | D3 | 同 P2-D3.2.1 |
| P2-D4.2.1 | D4 | `session/manager.ts:15-16` 绕过 security/index.ts 访问内部符号 |
| P2-D7.6.x | D7 | flaky 测试隐患（ssrf-real.test.ts 真实 DNS） |
| P2-D8.2.1 | D8 | baseline.json 一致性（bench 基线不完整） |
| P2-D9.3.1 | D9 | bun audit dev 依赖漏洞 |
| P2-D9.5.2/3 | D9 | SSRF 弱保护（部分路径未消费 PinnedDns） |
| P2-D9.6.1 | D9 | validatePath 未在所有文件操作消费 |
| P2-D10.3.1 | D10 | 全部日志字符串模板拼接，违反 logging-policy.md |
| P2-D11.5.2 | D11 | `packages/desktop/out/` 未加入 .gitignore |
| P2-D11.5.3 | D11 | coverage/ 无主动 clean 脚本 |
| P2-D12.5.1 | D12 | tracker #4.2 状态过时（SolidJS 已引入但标记"暂不引入"） |

---

## 五、P3 问题清单（提示级，9 项，简述）

| 编号 | 维度 | 问题简述 |
|------|------|---------|
| P3-D2.5.x | D2 | 9 处 plain class TaggedError（带 _tag 未继承 Schema.TaggedError） |
| P3-D7.2.x | D7 | 1 项 skip（AgentLoop stop_reason error 通知，合理） |
| P3-D7.3.x | D7 | 断言质量抽样（部分测试断言偏弱） |
| P3-D8.1.x | D8 | bench 基线骨架级，可复现性不足 |
| P3-D8.6.x | D8 | Provider 流式内存累积（骨架级 bench） |
| P3-D9.1.1 | D9 | cli/llm apiKey 未走 SafeSecret |
| P3-D9.7.1 | D9 | `Function()` 动态 import（plugin） |
| P3-D11.4.1 | D11 | release.yml Node 24 与 engines >=26 不一致 |
| P3-D12.4.1 | D12 | `core/src/tool/index.ts` 1 个无关联任务 TODO |

---

## 六、系统性问题归类（7 项）

> 跨维度根因性问题，覆盖 37 个个案问题。详见 [evidence.md §S](./self-inspection-v1-evidence.md)。

| 编号 | 系统性问题 | 影响维度 | 优先级 | 个案数 | 根因 |
|------|-----------|---------|--------|--------|------|
| **S1** | DB 连接资源泄漏模式 | D3.3 / D8.4 | **P0** | 5 | Layer finalizer 系统性缺失 |
| **S2** | 类型擦除模式 | D1.1 / D1.3 / D3.2 / D3.6 | **P0** | 9 | 装配入口 any 泛型蔓延 |
| **S3** | 可观测性系统性断裂 | D10.1-D10.5 | **P0** | 11 | Telemetry 设计完成但零接入 |
| **S4** | 文档与代码迁移脱节 | D12.2 / D12.3 | P1 | 3 | Python 架构文档未同步 |
| **S5** | clean 基础设施失效 | D11.5 | P1 | 4 | 级联脚本目标缺失 |
| **S6** | 生产入口 Test Live 残留 | D5.5 | **P0** | 1 | 测试/生产 Live 未分离 |
| **S7** | 安全防护消费不完整 | D9.4 / D9.5 / D9.6 | P1 | 4 | 安全 Layer 未强制消费 |

**优先级矩阵**:
- **最高优先级（生产稳定性）**: S1（资源泄漏）+ S3（可观测性）+ S6（Test Live 残留）
- **高优先级（开发效率）**: S2（类型擦除）
- **中优先级（工程治理）**: S4（文档）+ S5（clean）+ S7（安全消费）

---

## 七、回归验证结论（D13）

**audit-v2 91 项 FIXED 修复无回归，5 项 ACCEPTED 仍有效，0 项新 P0 引入。**

| 验证项 | 结果 |
|--------|------|
| P0 修复全验（8 项） | 8/8 通过 ✅ |
| P1 修复抽验（10 项） | 10/10 通过 ✅ |
| ACCEPTED 有效性（5 项） | 5/5 仍有效 ✅ |
| 新 P0 引入检测 | 0 项 ✅ |

**关键修复验证**:
- T1.1 makeTargetDbDrizzleLive: 11 insert* + 11 count* 真实 Drizzle ORM API（0 throw）
- T1.4 auth_token: AES-256-GCM + PBKDF2-SHA256 100000 轮（无 Base64 回归）
- T2.1 PinnedDnsLive: 22 用例真实 DNS 测试 + CLI/SecurityLive 双装配
- T2.2 coverage: 80.49% ≥ 80% 门禁
- T3.2 loop.ts: 7 处 catchAllCause 结构化降级（无 Effect.void 回归）
- T3.3 AgentEventBus: Queue.dropping + Stream.takeUntil + addFinalizer 三层范式

> 详见 [evidence.md §D13](./self-inspection-v1-evidence.md)。

---

## 八、修复优先级建议

### 第一优先级（P0 阻断，立即处理）
1. **S6** SessionStoreTestLive → SessionStoreLive（`app.ts:368` 一行改动，影响最大）
2. **S1** 4 DB Layer 加 finalizer（DrizzleDb/Memory/Scheduler/RepoMap）
3. **S3** TelemetryService 装配 + 关键路径消费

### 第二优先级（P1 严重，近期处理）
4. **S7** bash.ts CommandFilter + web.ts SSRF 消费
5. **S4** ARCHITECTURE.md + docs/architecture.md 重写
6. **S5** 各包 clean 脚本 + .gitignore out/

### 第三优先级（P1-P2，迭代处理）
7. **S2** 装配入口泛型化（影响面大，需系统性重构）
8. D3.1 跨包 Tag 冲突重命名
9. D10.1/D10.2 关键路径加日志

---

## 九、检测方法论说明

- **检测约束**: 仅检测不修复，未修改任何业务代码/配置/schema/ADR/既有 spec
- **分级标准**: P0 阻断 / P1 严重 / P2 一般 / P3 提示
- **编号规则**: `P[级别]-D[维度].[子任务].[序号]`
- **主次分明**: P0 维度（D1/D2/D3/D5/D6/D7/D9/D13）全量逐文件检测；P1 维度（D4/D8/D10/D11）抽样+关键路径；P2 维度（D12）交叉抽检
- **证据约定**: `evidence.md §X.Y` + `文件:行号`
- **修复建议**: 不附 patch，仅提供方向选项 a/b/c

---

> **本报告与 [evidence.md](./self-inspection-v1-evidence.md) + [matrix.md](./self-inspection-v1-matrix.md) 交叉引用一致。**
