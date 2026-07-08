# Tasks

> **检测约束**: 仅检测不修复。不修改业务代码、配置、schema、ADR、既有 spec 文档。仅产出 `docs/self-inspection/v1/` 下三份检测产物。

---

## Phase 0: 基线建立与工具准备

- [x] **Task 0.1**: 建立检测基线快照
  - [x] 0.1.1: 记录当前 git commit / bun / node 版本
  - [x] 0.1.2: 运行 `bun test` 记录基线 pass/fail 数与 coverage %
  - [x] 0.1.3: 运行 `bun build` 记录基线退出码
  - [x] 0.1.4: 列出 `packages/*` 包结构与各包源码文件数
  - [x] 0.1.5: 在 evidence.md §0 固化基线快照

- [x] **Task 0.2**: 建立检测产物骨架
  - [x] 0.2.1: 创建 `docs/self-inspection/v1/` 目录
  - [x] 0.2.2: 创建 evidence.md 章节骨架（§0 基线 / §D1-§D13 / §S 系统性问题）
  - [x] 0.2.3: 创建 matrix.md 矩阵模板（13 维度 × 子任务行）
  - [x] 0.2.4: 定义问题分级标准（P0 阻断 / P1 严重 / P2 一般 / P3 提示）+ 编号规则 `P[级别]-D[维度].[子任务].[序号]`

---

## Phase 1: 代码正确性检测（D1-D3）

- [x] **Task 1.1**: D1 类型安全检测
  - [x] 1.1.1: Grep `: any` / `as any` / `as unknown as` 全项目统计，按包归类
  - [x] 1.1.2: Grep `@ts-ignore` / `@ts-expect-error` 统计，逐条评估是否可消除
  - [x] 1.1.3: 检查 `packages/*/src/**/*.ts` 中 `any` 返回值函数（影响调用方类型安全）
  - [x] 1.1.4: 检查 Effect Schema 中 `Schema.as` / `Schema.decodeUnknownEither` 使用是否绕过校验
  - [x] 1.1.5: 评估类型覆盖率（非行覆盖，而是 `any` 占比），P0 阈值 > 5% `any` 使用率
  - [x] 1.1.6: 固化证据至 evidence.md §D1

- [x] **Task 1.2**: D2 错误处理范式检测
  - [x] 1.2.1: Grep `catchAllCause` 全项目，逐条评估是否为结构化降级（非 `→ Effect.void`）
  - [x] 1.2.2: Grep `catchAll(()` / `catch(() =>` 评估错误吞噬
  - [x] 1.2.3: Grep `Effect.void` / `Effect.unit` 在 catch 上下文中的使用
  - [x] 1.2.4: 检查 Promise（非 Effect）路径的未处理 rejection（`.catch` 缺失）
  - [x] 1.2.5: 检查 TaggedError 使用一致性（是否仍有三套 API 并存残留）
  - [x] 1.2.6: 检查 `try/catch` 中仅 `console.log` 不 rethrow 的模式
  - [x] 1.2.7: 固化证据至 evidence.md §D2

- [x] **Task 1.3**: D3 Effect-TS 范式正确性检测
  - [x] 1.3.1: 全项目 Grep `Context.Tag` 检查标识符唯一性（防 SkillService 冲突回归）
  - [x] 1.3.2: 构建 Layer 依赖图，检测循环依赖与缺失装配
  - [x] 1.3.3: Grep `addFinalizer` / `Effect.acquireRelease` 评估资源释放完整性
  - [x] 1.3.4: 检查 `Queue.dropping` / `PubSub` / `Stream` 的关闭路径（takeUntilEffect）
  - [x] 1.3.5: 检查 `Effect.fork` / `Fiber` 的 join/interrupt 完整性
  - [x] 1.3.6: 检查 `Layer.provide` 顺序是否正确（依赖在前，提供在后）
  - [x] 1.3.7: 固化证据至 evidence.md §D3

---

## Phase 2: 架构完整性检测（D4-D6）

- [x] **Task 2.1**: D4 模块边界与依赖方向检测
  - [x] 2.1.1: 分析 `packages/*` 间 package.json dependencies，检测反向依赖
  - [x] 2.1.2: 检查 `packages/core/src/` 内部模块跨层引用（如 tool 直接引用 agent 内部）
  - [x] 2.1.3: 检查 `packages/cli` / `packages/desktop` / `packages/tui` 是否绕过 `@codepilot/core` 公开 API 访问内部
  - [x] 2.1.4: Grep `from "../../"` 跨包深层引用检测
  - [x] 2.1.5: 评估 `legacy/` 目录是否仍被生产代码引用（应仅文档/迁移引用）
  - [x] 2.1.6: 固化证据至 evidence.md §D4

- [x] **Task 2.2**: D5 生产装配完整性检测
  - [x] 2.2.1: 列出所有 `Context.Tag` 定义的 Service，标注每个的 Live/Test/Degraded 实现是否存在
  - [x] 2.2.2: 检查 CLI 入口（`packages/cli/src/`）的 Layer 装配图，确认所有 Service 有真实 Live 注入
  - [x] 2.2.3: 检查 Desktop 入口（`packages/desktop/src/main.ts`）的 sidecar + IPC 装配
  - [x] 2.2.4: 重点验证 audit-v2 修复项：FailoverProvider 装配 / AdvancedToolsLayer 9/9 / makeTargetDbDrizzleLive 真实实现 / AgentEventBus 装配
  - [x] 2.2.5: Grep `DegradedLive` / `NoopLive` / `TestLive` 在生产入口的出现（应为 0）
  - [x] 2.2.6: Grep `throw new Error(".*not yet implemented"` 在生产 Live 的残留
  - [x] 2.2.7: 固化证据至 evidence.md §D5

- [x] **Task 2.3**: D6 数据持久化一致性检测
  - [x] 2.3.1: 列出 `packages/core/src/schema/*.ts` 定义的 sqliteTable，与 `drizzle/0000_*.sql` 逐表对账
  - [x] 2.3.2: 列出 `packages/core/migrations/*.sql` 文件数，与 `schema-sync.ts` CODEPILOT_MIGRATION_FILES 清单对账
  - [x] 2.3.3: 检查 `migration/tool.ts` 11 个 `migrate*Table` 函数的 insert 字段与 schema 字段对齐
  - [x] 2.3.4: 检查 schema 中 `notNull()` 约束与代码 insert 时是否可能写入 null
  - [x] 2.3.5: 检查 uniqueIndex / foreign key 在 schema 与 migration SQL 的一致性
  - [x] 2.3.6: 验证 `auth_token.tokenEncrypted` 是否真实 AES-256-GCM（非 Base64 回归）
  - [x] 2.3.7: 固化证据至 evidence.md §D6

---

## Phase 3: 运行时质量检测（D7-D9）

- [x] **Task 3.1**: D7 测试有效性与覆盖检测
  - [x] 3.1.1: 运行 `bun test --coverage` 记录各包 coverage，标注 < 80% 的文件
  - [x] 3.1.2: Grep `it.skip` / `test.skip` / `it.only` / `test.only` 统计残留
  - [x] 3.1.3: 抽样 20 个测试文件评估断言质量（是否有 `expect(true).toBe(true)` 等空断言）
  - [x] 3.1.4: 统计 mock Live vs real Live 测试比例（评估真实集成覆盖）
  - [x] 3.1.5: 检查 `__tests__/` 目录是否有空测试文件或仅 import 无用例
  - [x] 3.1.6: 评估 flaky 测试隐患（涉及定时器/网络/文件系统的测试是否有确定性保障）
  - [x] 3.1.7: 固化证据至 evidence.md §D7

- [x] **Task 3.2**: D8 性能与资源检测
  - [x] 3.2.1: 运行 `packages/core/src/benchmarks/*.bench.ts` 记录基线数据可复现性
  - [x] 3.2.2: 检查 `baseline.json` 是否存在且与当前 bench 输出一致
  - [x] 3.2.3: Grep `setInterval` / `setTimeout` 评估是否清理（ clearInterval/clearTimeout）
  - [x] 3.2.4: 检查文件句柄释放（`fs.open` / `Better-sqlite` db close 路径）
  - [x] 3.2.5: 检查 SSE/Stream 的背压处理（Queue.dropping 容量配置）
  - [x] 3.2.6: 检查 Provider 流式响应的内存累积（大响应是否流式处理）
  - [x] 3.2.7: 固化证据至 evidence.md §D8

- [x] **Task 3.3**: D9 安全性检测
  - [x] 3.3.1: Grep `apiKey` / `api_key` / `token` / `secret` 在日志/metric/error message 中的明文泄露
  - [x] 3.3.2: 验证 `SafeSecret` / SecretStr 运行时保护（toString/toJSON 返回 [REDACTED]）
  - [x] 3.3.3: 运行 `bun audit` / `npm audit` 记录依赖安全公告
  - [x] 3.3.4: 检查用户输入校验路径（命令参数 / 文件路径 / URL）是否全部经安全链
  - [x] 3.3.5: 检查 SSRF 防护（PinnedDnsLive）在所有 fetch 路径的消费
  - [x] 3.3.6: 检查路径穿越防护（resolvePath / sandbox）在所有文件操作的消费
  - [x] 3.3.7: 检查 `eval` / `Function(` / `child_process.exec` 的危险使用
  - [x] 3.3.8: 固化证据至 evidence.md §D9

---

## Phase 4: 工程化检测（D10-D12）

- [x] **Task 4.1**: D10 可观测性完整性检测
  - [x] 4.1.1: Grep `Effect.log` / `Effect.logError` / `Effect.logWarn` 覆盖关键路径（agent loop / provider / migration）
  - [x] 4.1.2: 检查静默操作（无日志的关键路径：文件写入 / DB 操作 / 工具执行）
  - [x] 4.1.3: 检查日志结构化程度（是否 JSON / key-value，非纯字符串拼接）
  - [x] 4.1.4: 检查 metric 上报（telemetry service）关键指标覆盖
  - [x] 4.1.5: 检查 trace 上下文传播（如 request_id 跨 fiber 传递）
  - [x] 4.1.6: 固化证据至 evidence.md §D10

- [x] **Task 4.2**: D11 构建与 CI 可复现性检测
  - [x] 4.2.1: 干净 checkout 后 `bun install` 验证 bun.lock 幂等（无 diff）
  - [x] 4.2.2: `bun build` 验证退出码 0，记录产物路径
  - [x] 4.2.3: `cd packages/desktop && bun run build` 验证 Electron 构建退出码 0
  - [x] 4.2.4: 检查 `.github/workflows/ci.yml` 矩阵覆盖（Node 版本 / OS / 三态降级）
  - [x] 4.2.5: 检查 `clean` 脚本是否彻底（`dist/` / `out/` / `coverage/` 清理）
  - [x] 4.2.6: 验证 `bun test` 在干净环境可复现（无隐藏状态依赖）
  - [x] 4.2.7: 固化证据至 evidence.md §D11

- [x] **Task 4.3**: D12 文档与代码一致性检测
  - [x] 4.3.1: README.md 包结构表与 `packages/*` 实际目录对账
  - [x] 4.3.2: ARCHITECTURE.md 描述的模块与代码实际模块对账
  - [x] 4.3.3: 抽查 5 份 ADR 的 Status 字段与代码事实一致性
  - [x] 4.3.4: Grep 代码中 TODO / FIXME / XXX 统计，评估是否过时
  - [x] 4.3.5: 检查 `docs/migration/deferred-items-tracker.md` 状态字段与代码事实一致性（抽样 10 项）
  - [x] 4.3.6: 固化证据至 evidence.md §D12

---

## Phase 5: 回归验证与整合（D13 + 报告整合）

- [x] **Task 5.1**: D13 回归验证（audit-v2 防回归）
  - [x] 5.1.1: 抽样验证 audit-v2 P0 修复（8 项全验）：makeTargetDbDrizzleLive / SchemaSyncLive / auth_token 加密 / coverage / PinnedDnsLive 等
  - [x] 5.1.2: 抽样验证 audit-v2 P1 修复（25 项中抽 10 项）：FailoverProvider / AdvancedToolsLayer / AgentEventBus / sidecar / 键位绑定 等
  - [x] 5.1.3: 验证 5 项 ACCEPTED 状态仍有效（风险接受声明 / DegradedLive 接受 / 等）
  - [x] 5.1.4: 检测修复过程中是否引入新 P0（如 T1.1 新增 insert* 实现的字段错配、T3.3 AgentEventBus 内存泄漏）
  - [x] 5.1.5: 固化证据至 evidence.md §D13

- [x] **Task 5.2**: 系统性问题归类
  - [x] 5.2.1: 跨维度扫描重复问题模式（如错误吞噬跨 D2/D3/D5）
  - [x] 5.2.2: 归类系统性问题（S1-Sn）与个案问题（C1-Cn）
  - [x] 5.2.3: 评估系统性问题优先级矩阵
  - [x] 5.2.4: 固化至 evidence.md §S + report.md §系统性问题

- [x] **Task 5.3**: 生成检测报告
  - [x] 5.3.1: 汇总 P0/P1/P2/P3 问题清单至 report.md
  - [x] 5.3.2: 填充 matrix.md 13 维度全部子任务行（结论/严重度/证据/修复状态）
  - [x] 5.3.3: 撰写执行摘要（检测范围 / 总体结论 / 问题分级汇总 / 核心系统性问题）
  - [x] 5.3.4: 完整性自检（矩阵总览与明细一致 / P0 清单与各 §一致 / 证据引用可追溯）

- [x] **Task 5.4**: 矩阵与统计汇总
  - [x] 5.4.1: 生成维度风险热力表
  - [x] 5.4.2: 生成问题分级分布表
  - [x] 5.4.3: 生成模块分布表（按受影响模块）
  - [x] 5.4.4: 矩阵完整性自检（13 维度全填充 / 无 TBD 残留 / 合计一致）

---

# Task Dependencies

- **Phase 0**（Task 0.1/0.2）为所有后续任务的前置：建立基线与产物骨架
- **Phase 1-4**（Task 1.1-4.3）相互独立，可并行执行：
  - D1/D2/D3（代码正确性）可并行
  - D4/D5/D6（架构完整性）可并行
  - D7/D8/D9（运行时质量）可并行
  - D10/D11/D12（工程化）可并行
- **Phase 5**（Task 5.1-5.4）依赖 Phase 1-4 全部完成：
  - Task 5.1（D13 回归）依赖 D5/D6/D7 结果（验证修复项是否回归）
  - Task 5.2（系统性归类）依赖 Phase 1-4 所有问题已登记
  - Task 5.3/5.4（报告与矩阵）依赖 5.1/5.2 完成

# 并行执行建议

建议按以下分组并行调度子 agent：

- **并行组 1**（Phase 0 完成后）：Task 1.1 + 1.2 + 1.3 + 2.1 + 3.3（5 agent，类型/错误/Effect/边界/安全）
- **并行组 2**：Task 2.2 + 2.3 + 3.1 + 3.2（4 agent，装配/数据/测试/性能）
- **并行组 3**：Task 4.1 + 4.2 + 4.3（3 agent，可观测/构建/文档）
- **串行组**：Task 5.1 → 5.2 → 5.3 → 5.4（回归 → 归类 → 报告 → 矩阵）
