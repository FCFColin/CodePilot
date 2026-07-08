# TS+OpenTUI+Electron 迁移完成度深度复检报告

> **change-id**: `audit-migration-v2-deep-inspection`
> **类型**: 检测报告（仅检测不修复）
> **基线**: `execute-ts-opentui-migration`（41 任务 / 152 checkpoint）
> **检测日期**: 2026-07-07
> **检测范围**: 15 维度 / 96 子任务 / ~620 检测点
> **数据源**: `audit-v2-evidence.md`（§A.1-§O.3，约 7700 行）
> **整合任务**: spec P.1（主 agent 整合）

---

## §0 问题分级标准

| 级别 | 名称 | 判定依据 | 示例 |
|------|------|----------|------|
| **P0** | 阻断 | 阻塞核心功能且无 workaround | TUI 无法启动、数据迁移完全不写入、SessionStore 不持久化导致会话丢失 |
| **P1** | 严重 | 核心功能受损但有 workaround | 12 Provider 全 stub、安全三层链缺失一层、CI 不跑 coverage |
| **P2** | 一般 | 非核心功能缺失或降级 | LSP 永远 Degraded、性能基准未与 Python 对比、VCR cassette 未迁移 |
| **P3** | 提示 | 文档/规范不一致 | 文件名不符、README 与代码不同步、ADR Decision 字段空 |

**问题编号规则**: `P[级别]-[维度编号].[子任务编号].[序号]`，如 `P0-R7.1.1` 表示 R7 维度 H.1 子任务的第 1 条 P0 问题。

**证据引用约定**: 每条问题附 `audit-v2-evidence.md §X.Y` 章节引用 + 关键源码文件:行号，确保可追溯到证据文件。

---

## §1 执行摘要

### 1.1 检测范围

- **基线**: `execute-ts-opentui-migration`（41 任务 / 152 checkpoint）
- **维度**: 15 维度（R1-R15），对应 Phase B-O 共 14 个 Phase
- **子任务**: 96 个检测子任务（A: 3 + B: 7 + C: 6 + D: 4 + E: 6 + F: 3 + G: 5 + H: 4 + I: 5 + J: 3 + K: 2 + L: 2 + M: 3 + N: 2 + O: 3 + P: 5）
- **检测点**: ~620 个
- **方法**: 静态源码审计 + 动态构建验证 + 交叉验证，每个子任务产出可复现证据写入 `audit-v2-evidence.md`

### 1.2 总体结论

迁移整体处于"骨架完成、装配未闭环"状态。15 维度中：

- **通过**: R3（Effect-TS 范式，部分 P1）/ R4 核心 6 模块中 4 个（config/providers/agent/context，各有 P0/P1）/ R5 扩展 17 模块中绿色 4 + 红色 3 / R10 会话持久化（K.1 通过）/ R11 安全模型（L.1 三层链完整）/ R15 风险登记册（N.1/N.2 通过）
- **部分通过**: R1 文件粒度对账（mapped 168 / partial 28 / missing 2）/ R2 构建链（bun install/build 失败）/ R6 UI 层（TUI 部分可用，Electron 主进程 crashed）/ R8 测试（coverage 74.5% < 80% 门禁）/ R12 文档一致性（execution-log 0/8 存在）/ R14 正向偏差
- **未通过**: **R7 数据迁移**（H.1-H.4 四个子任务全部 P0，生产 Live 全 throw + 数值虚报 + ADR 对齐失败）/ **R9 发布切换**（deprecation-notice.md 不存在 + 主进程 crashed + sidecar 未集成）

### 1.3 问题分级汇总

| 级别 | 数量 | 说明 |
|------|------|------|
| **P0 阻断** | 8 | 集中于 R7 数据迁移（5 项）+ R8 测试门禁（1 项）+ R11 安全（1 项）+ R12 文档一致性（1 项） |
| **P1 严重** | 25 | 跨 10 维度，核心模式"实现-装配断层"（FailoverProvider/9 高级工具/sidecar/事件总线等） |
| **P2 一般** | 38 | DegradedLive 永远降级 + 性能基准缺失 + 14 项 overstated + 配置偏差 |
| **P3 提示** | 30 | 文档/注释过时 + 数字不一致 + ADR Decision 字段 + tracker 数字偏差 |
| **总计** | 101 | — |

### 1.4 系统性问题核心模式

最关键的系统性问题是 **"实现-装配断层"**（S2/S3/S5/S6/S7 共 5 项）：模块已实现 + 单元测试通过，但生产装配层缺失——DegradedLive 永远降级、生产 Live throw、韧性原语未消费、CLI Layer 未装配、Sidecar 未集成。这是迁移最核心的系统性风险。

### 1.5 修复状态汇总（resolve-audit-v2-findings spec 闭环）

> **更新日期**: 2026-07-07（T12.2 回写）
> **修复 spec**: `.trae/specs/resolve-audit-v2-findings/tasks.md`（Phase 0-12，53 任务全部 `[x]`）
> **验证基线**: T12.1 全量验证通过（`bun test` 2468 pass / 0 fail，coverage Line% 86.68% ≥ 80%，`bun build` 退出码 0，Electron dev 启动成功，数据迁移真实写入确认）

| 状态 | 数量 | 说明 |
|------|------|------|
| **[FIXED]** | 91 | 已修复，附修复任务引用（→ TX.Y 验证结论） |
| **[WONTFIX]** | 5 | 受约束限制无法修改（#59/#60/#70/#84/#85 — 涉及 `execute-ts-opentui-migration/tasks.md` 或 `checklist.md`，约束不允许修改） |
| **[ACCEPTED]** | 5 | 已知限制接受/通过项维持现状（#96/#97/#99/#100/#101 — T11.2 风险接受声明确认） |
| **总计** | 101 | FIXED 91 + WONTFIX 5 + ACCEPTED 5 |

**状态标记约定**:
- `[FIXED → TX.Y]` — 已修复，指向 tasks.md 对应任务验证结论
- `[WONTFIX]` — 约束限制无法修改（附理由）
- `[ACCEPTED]` — 已知限制接受/通过项维持现状

---

## §2 P0 阻断问题清单（8 项）

### [P0] #1 SchemaSyncLive appliedMigrations 数值虚报 [FIXED → T1.2]

- **维度**: R7 数据迁移 / H.2 SchemaSyncLive SQL 执行验证
- **子任务**: H.2
- **严重度**: P0 阻断
- **证据引用**:
  - `packages/core/src/migration/schema-sync.ts:265-269`（生产 Live 返回 `applied: realFiles.length`=12, `skipped: placeholderCount`=25）
  - `packages/core/src/db/init.ts:38-49`（`runMigrations` 仅返回 `{ success, error }`，不返回执行 SQL 数）
  - `audit-v2-evidence.md §H.2`（H.2-P0-02）
- **影响范围**: 数据迁移生产环境，tracker 5.1 overstated；CI/生产运行数据迁移时上报数值与磁盘实际执行数不符
- **修复建议**（不附 patch）:
  - 选项 a: 修正 `runMigrations` 返回真实执行的 SQL 文件数，SchemaSyncLive 上报真实值
  - 选项 b: 修正 tracker 5.1 描述，明确区分生产 Live（applied=12, skipped=25）vs 测试 Live（硬编码 37）
  - 选项 c: 补齐 36 个 migration SQL 文件以对齐 OpenCode 37 个，使清单元数据计数与磁盘事实一致

### [P0] #2 磁盘 migration 文件仅 1 个 vs OpenCode 上游 37 个 [FIXED → T1.3]

- **维度**: R7 数据迁移 / H.2 SchemaSyncLive SQL 执行验证
- **子任务**: H.2
- **严重度**: P0 阻断
- **证据引用**:
  - Glob `packages/core/migrations/*.sql` → 仅 `0000_romantic_maelstrom.sql`（1 个）
  - `packages/core/src/migration/schema-sync.ts:33-49`（`CODEPILOT_MIGRATION_FILES` 清单声明 37，含 12 真实 slug + 25 占位 `migration_13`~`migration_37`）
  - `audit-v2-evidence.md §H.2`（H.2-P0-01）
- **影响范围**: Schema 同步覆盖率仅 2.7%（1/37），生产环境 drizzle migrator 实际仅执行 1 个 SQL，与 OpenCode 上游 37 个差距 -36
- **修复建议**（不附 patch）:
  - 选项 a: 从 OpenCode 上游同步 37 个 migration SQL 文件到 `packages/core/migrations/`
  - 选项 b: 通过 `bun run drizzle:generate` 重新生成完整 migration 集
  - 选项 c: 修正 `CODEPILOT_MIGRATION_FILES` 清单，移除 25 个占位 slug，声明真实覆盖率为 1/37

### [P0] #3 makeTargetDbDrizzleLive 24 处 throw 占位（生产 Live 不可用） [FIXED → T1.1]

- **维度**: R7 数据迁移 / H.1 迁移工具实际写入验证
- **子任务**: H.1
- **严重度**: P0 阻断
- **证据引用**:
  - `packages/core/src/migration/target-db.ts:450-562`（`makeTargetDbDrizzleLive` 24 处 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`）
  - `packages/core/src/migration/target-db.ts:454-456`（TODO 注释：待 Drizzle schema 表对象就绪后重新实现）
  - `audit-v2-evidence.md §H.1`（H.1-P0-01）
- **影响范围**: 生产环境 `DataMigrationLive` 一旦调用任何 `insertXxx` 即抛异常中断，11 个 `migrate*Table` 函数全部退化为 mock-throw；tracker 5.4/5.5 overstated
- **修复建议**（不附 patch）:
  - 选项 a: 实现 `makeTargetDbDrizzleLive` 的 11 个 `insert*` + 11 个 `count*` + `isExistingSession` 方法，使用 `db.insert(schema.table).values(row)` 真实 Drizzle API
  - 选项 b: 临时降级为 `makeInMemoryTargetDbLive`（仅测试可用），并在文档明确标注生产不可用
  - 选项 c: 修正 tracker 5.4/5.5，明确"11 个 migrate*Table 真实写入"仅对 in-memory TestLive 成立

### [P0] #4 ADR-027 11 项数据映射仅 1 项对齐 + ADR #3 目标错 [FIXED → T1.5]

- **维度**: R7 数据迁移 / H.4 11 项数据映射完整性验证
- **子任务**: H.4
- **严重度**: P0 阻断
- **证据引用**:
  - `docs/adr/027-storage-migration.md:220-232`（ADR 声明 11 项核心映射）
  - `packages/core/src/migration/tool.ts:131-811`（代码 11 个 `migrate*Table` 函数）
  - `audit-v2-evidence.md §H.4`（对齐统计：完全对齐 1 / 部分对齐 2 / 目标错 1 / Mock 1 / 完全未实现 6）
  - 关键错配：ADR #3 `audit_logs → event+event_sequence`，代码写 `audit_log` 表（tool.ts:329）；ADR #5 `data_migration → 弃用/重建`，代码用硬编码 mockRows + 无 INSERT（tool.ts:793-797）；ADR #6/#7/#8/#9/#11 fallback 文件迁移完全未实现
- **影响范围**: ADR-027 声明与代码实现严重错配，事件溯源五表完全未用，6 项 fallback 文件迁移缺失；数据迁移语义不完整
- **修复建议**（不附 patch）:
  - 选项 a: 按 ADR-027 重新实现 11 项映射，补齐 6 项 fallback 文件迁移（JSON/JSONL/Markdown）
  - 选项 b: 修正 ADR-027 声明，移除未实现的 6 项，明确代码实际实现的 7 项为新增项（非 ADR 声明）
  - 选项 c: 修正 ADR #3 目标为 `audit_log` 表（放弃事件溯源），修正 ADR #5 为"硬编码 mock + 不写入"

### [P0] #5 auth_token.tokenEncrypted 仅 Base64 编码非加密 [FIXED → T1.4]

- **维度**: R7 数据迁移 / H.4 11 项数据映射完整性验证 + R11 安全模型
- **子任务**: H.4
- **严重度**: P0 阻断（安全）
- **证据引用**:
  - `packages/core/src/migration/tool.ts:522`（`tokenEncrypted=Buffer.from(apiKey).toString("base64")`）
  - `packages/core/src/migration/tool.ts:521`（`tokenHash=simpleHash(apiKey)` 自实现非加密哈希）
  - `audit-v2-evidence.md §H.4`（#6 migrateAuthTokenTable，P0 安全）
- **影响范围**: 迁移后的 `auth_token` 表中 `tokenEncrypted` 字段为 Base64 编码（可逆），任何能读取数据库的人可直接解码获取明文 API Key；违反 ADR-027 安全要求
- **修复建议**（不附 patch）:
  - 选项 a: 使用 AES-256-GCM + 用户密钥（keyring 派生）真实加密 `tokenEncrypted`
  - 选项 b: 使用 PBKDF2/argon2 + salt 真实哈希 `tokenHash`，替代 `simpleHash`
  - 选项 c: 迁移阶段不写入 `tokenEncrypted`，仅写入 `tokenHash`（不可逆），API Key 从 keyring 实时读取

### [P0] #6 数据完整性校验 3 维完全缺失 [FIXED → T1.4]

- **维度**: R7 数据迁移 / H.4 11 项数据映射完整性验证
- **子任务**: H.4
- **严重度**: P0 阻断
- **证据引用**:
  - `packages/core/src/migration/tool.ts:1004-1046`（`verifyResult` 仅做行数对账，无字段非空/顺序/时间戳校验）
  - `docs/adr/027-storage-migration.md:271-281`（ADR §4 声明 5 维完整性校验）
  - `audit-v2-evidence.md §H.4`（完整性校验 5 维：行数对账部分缺陷 + 字段非空率缺失 + 顺序完整性缺失 + 时间戳单调性缺失 + 路径归一化应用未校验）
- **影响范围**: 迁移后数据完整性无法验证，可能存在空字段、seq 不连续、时间戳非单调等数据质量问题；ADR §4 五维校验仅 0.5 维落地
- **修复建议**（不附 patch）:
  - 选项 a: 在 `verifyResult` 中补齐字段非空率（id/session_id/created_at 100%）、顺序完整性（session_message.seq 连续 + uniqueIndex 冲突检测）、时间戳单调性（created_at 随 seq 单调递增）
  - 选项 b: 修正行数对账用 `TargetDbService.countXxx` 真实 DB count，替代 in-memory 计数器；修正 `>=` 为 `==`
  - 选项 c: 修正 ADR §4 声明，降级为"仅行数对账"，明确其他 4 维未实现

### [P0] #7 PinnedDnsLive 真实 DNS 路径零测试覆盖 [FIXED → T2.1]

- **维度**: R11 安全模型 / L.2 SSRF PinnedDNSResolver 真实 DNS 测试验证
- **子任务**: L.2
- **严重度**: P0 阻断
- **证据引用**:
  - `packages/core/src/security/ssrf.ts:123-228`（`PinnedDnsLive` 真实 DNS 解析 + 钉扎缓存 + 私有 IP 拦截）
  - `packages/core/src/security/__tests__/ssrf.test.ts:150-174`（仅 2 个无 DNS 副作用用例：isPrivateIp + clearCache）
  - `audit-v2-evidence.md §L.2`（PinnedDnsLive 真实 DNS 路径用例 0/7）
- **影响范围**: SSRF 防护核心路径（DNS 钉扎 + 私有 IP 拦截 + DNS rebinding 防护）无测试保护，回归风险高；T1.D.5 仍待后续
- **修复建议**（不附 patch）:
  - 选项 a: 补充 `resolveAndPin` 真实 DNS 解析测试（指向已知公网 hostname，如 `example.com`）
  - 选项 b: 补充 `validateUrlAgainstSsrf` 真实 DNS + 私有 IP 拦截测试（如 `http://10.0.0.1`、DNS rebinding 场景）
  - 选项 c: 补充缓存命中测试 + TTL 过期重解析测试

### [P0] #8 coverage 74.5% < 80% 门禁，CI 会失败 [FIXED → T2.2]

- **维度**: R8 测试与质量 / I.2 coverage 门禁启用验证
- **子任务**: I.2
- **严重度**: P0 阻断
- **证据引用**:
  - `.github/workflows/ci.yml:56-84`（`Coverage gate (80% lines, parse lcov.info)` step，`if ($pct -lt 80) { exit 1 }`）
  - `bunfig.toml:13`（`coverageThreshold = { lines = 0.8 }`）
  - `coverage/lcov.info`（Total LF: 18883, LH: 14067, Coverage: 74.5%）
  - `audit-v2-evidence.md §I.2`（实际覆盖率 74.5% < 80% 门禁）
- **影响范围**: 当前若推送 main 将阻塞合并；7 个 tool/builtin 文件（edit/fetch/glob/grep/read/write + executor）行覆盖 0%
- **修复建议**（不附 patch）:
  - 选项 a: 补齐 7 个 tool/builtin 文件的单测，提升覆盖率 ≥80%
  - 选项 b: 临时降低 `coverageThreshold` 至 74%，并在 deferred-items-tracker 登记技术债
  - 选项 c: 排除 `tool/builtin/*` 等低覆盖文件出 coverage 统计（`coveragePathIgnorePatterns`）

---

## §3 P1 严重问题清单（25 项）

### [P1] #9 ADR-024 Status=Deferred（非 Accepted） [FIXED → T0.2]

- **维度**: R12 文档与配置一致性 / M.3 ADR Status 一致性审计
- **子任务**: M.3
- **严重度**: P1 严重
- **证据引用**:
  - `docs/adr/024-*.md`（Status: Deferred，非 Accepted）
  - `audit-v2-evidence.md §M.3`（7 ADR 6 Accepted + 1 Deferred）
- **影响范围**: ADR-024 决策未生效，相关实现可能未落地；与其他 6 条 Accepted ADR 不一致
- **修复建议**（不附 patch）:
  - 选项 a: 完成相关实现并将 ADR-024 Status 改为 Accepted
  - 选项 b: 明确 ADR-024 为永久 Deferred，在 ADR 中补充理由 + 替代方案

### [P1] #10 execution-log 8 phase 日志 0/8 存在 [FIXED → T0.2]

- **维度**: R12 文档与配置一致性 / M.2 execution-log 完整性审计
- **子任务**: M.2
- **严重度**: P1 严重
- **证据引用**:
  - `docs/migration/execution-log/` 8 个 phase 日志文件均不存在
  - `audit-v2-evidence.md §M.2`（8 phase 日志 0/8 存在，21 待后续项 21/21 已跟踪）
- **影响范围**: 迁移过程日志缺失，无法追溯各 phase 执行细节；21 个"待后续完善"项虽被 tracker 跟踪但无日志证据
- **修复建议**（不附 patch）:
  - 选项 a: 补齐 8 个 phase 日志文件，记录执行命令/退出码/产出
  - 选项 b: 在 tracker 中明确标注"日志缺失，以代码事实为唯一证据"

### [P1] #11 bun install 导致 bun.lock 变更 29/35 [FIXED → T9.1]

- **维度**: R2 依赖与构建链 / C.2 bun install 实际执行
- **子任务**: C.2
- **严重度**: P1 严重
- **证据引用**:
  - `bun.lock` 在干净 checkout 上 `bun install` 后变更 29/35 行
  - `audit-v2-evidence.md §C.2`（退出码 0 但 bun.lock 变更 29/35）
- **影响范围**: 锁文件不稳定，CI/队友环境可能产生 diff；依赖版本不可复现
- **修复建议**（不附 patch）:
  - 选项 a: 提交 bun.lock 变更，锁定正确版本
  - 选项 b: 排查 bun 版本差异，统一团队 bun 版本

### [P1] #12 bun build 退出码 1 + codepilot cross-compile 失败 + DTS 全局缺失 [FIXED → T9.1/T9.2]

- **维度**: R2 依赖与构建链 / C.3 bun build 实际执行
- **子任务**: C.3
- **严重度**: P1 严重
- **证据引用**:
  - `bun build` 退出码 1，codepilot cross-compile 失败
  - DTS build 全局缺失（tsup DTS 未启用）
  - `audit-v2-evidence.md §C.3`（退出码 1，codeploit cross-compile 失败 + DTS 全局缺失）
- **影响范围**: 生产构建失败，无法发布；DTS 缺失导致下游包无法获取类型
- **修复建议**（不附 patch）:
  - 选项 a: 修复 codepilot cross-compile 错误，使 `bun build` 退出码 0
  - 选项 b: 启用 tsup DTS build（`dts: true`）
  - 选项 c: 临时降级为 `tsc --emitDeclarationOnly` 单独生成 DTS

### [P1] #13 Node 24<26 ffi 不可达，CI 未覆盖三态降级 [FIXED → T2.4]

- **维度**: R2 依赖与构建链 / C.6 Node 26+ FFI 可用性验证
- **子任务**: C.6
- **严重度**: P1 严重
- **证据引用**:
  - 当前 Node 版本 24 < 26，ffi 模式不可达
  - `packages/tui/src/render.ts` 三态降级逻辑（ffi/bun-native/fallback）
  - `.github/workflows/ci.yml` 未覆盖 ffi/bun-native 模式测试
  - `audit-v2-evidence.md §C.6`（Node 24<26 ffi 不可达，bun-native/fallback 可达，CI 未覆盖）
- **影响范围**: ffi 高性能渲染模式在 Node<26 环境不可用；CI 不测试三态降级，回归风险高
- **修复建议**（不附 patch）:
  - 选项 a: CI 矩阵添加 Node 26+ 版本，测试 ffi 模式
  - 选项 b: 文档明确要求 Node 26+，CI 添加 engine 警告
  - 选项 c: 补充 bun-native/fallback 模式的 CI 测试

### [P1] #14 SkillService Context.Tag 重复声明 [FIXED → T3.1]

- **维度**: R3 Effect-TS 范式 / D.1 Service/Layer 模式审计
- **子任务**: D.1
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/skills/` SkillService 标识符冲突（Context.Tag 重复声明）
  - `audit-v2-evidence.md §D.1`（layers 4 文件全 pattern-diverged，makeGlobalNode 0 处，SkillService Tag 重复）
- **影响范围**: Effect 运行时可能装配冲突；与 OpenCode 上游 Service/Layer 模式不一致
- **修复建议**（不附 patch）:
  - 选项 a: 合并重复的 Context.Tag 声明，统一为单一标识符
  - 选项 b: 重命名其中一个 Service，消除命名冲突

### [P1] #15 agent/loop.ts 5 处错误吞噬（catchAllCause → Effect.void） [FIXED → T3.2]

- **维度**: R3 Effect-TS 范式 / D.2 错误通道审计 + R4 核心 6 模块 / E.3 agent 模块
- **子任务**: D.2, E.3
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/agent/loop.ts:181/208/253/367/441`（5 处 `Effect.catchAllCause(() => Effect.void)`）
  - `audit-v2-evidence.md §D.2`（80 错误点，显式 26 / 吞噬 50 / 部分 6，loop.ts 5 处 P1）
- **影响范围**: 5 处静默吞没所有错误，生产故障不可观测；AgentLoop 异常时不报错不重试
- **修复建议**（不附 patch）:
  - 选项 a: 将 `catchAllCause(() => Effect.void)` 改为结构化降级（日志 + metric + 可选重试）
  - 选项 b: 缩小 catch 范围到具体 Error 类型，非预期错误向上抛
  - 选项 c: 至少补充 `Effect.logError` 记录被吞噬的错误

### [P1] #16 事件总线缺失 + Stream.takeUntil 缺失 [FIXED → T3.3]

- **维度**: R3 Effect-TS 范式 / D.3 Stream/Queue 范式审计
- **子任务**: D.3
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/agent/` + `packages/core/src/session/` Grep `Queue.dropping` = 0 使用
  - Stream 17 处 / Queue 0 / PubSub 0 / addFinalizer 0
  - `audit-v2-evidence.md §D.3`（事件总线层缺失 P1）
- **影响范围**: AgentLoop 与 Session 间无事件总线，无法解耦；与 OpenCode 上游 AgentLoop/Session V2 范式不一致
- **修复建议**（不附 patch）:
  - 选项 a: 引入 `Queue.dropping`（容量配置）作为事件总线，AgentLoop 生产事件，Session 消费
  - 选项 b: 补充 `Stream.takeUntil` 用于会话终止时优雅关闭事件流

### [P1] #17 TaggedError 三套 API 并存 [FIXED → T3.4]

- **维度**: R3 Effect-TS 范式 / D.4 Schema 范式审计
- **子任务**: D.4
- **严重度**: P1 严重
- **证据引用**:
  - Schema 78 处 / 文件 37 vs OpenCode 99（37.4%）
  - TaggedError 三套 API（`Schema.TaggedErrorClass` / `Data.TaggedError` / `class extends Error`）并存
  - `audit-v2-evidence.md §D.4`（TaggedError 三套 API P1）
- **影响范围**: 错误处理范式不统一，维护成本高；与 OpenCode 上游 Schema.TaggedErrorClass 不一致
- **修复建议**（不附 patch）:
  - 选项 a: 统一为 `Schema.TaggedErrorClass`（与 OpenCode 上游对齐）
  - 选项 b: 迁移 `Data.TaggedError` 和 `class extends Error` 到 `Schema.TaggedErrorClass`

### [P1] #18 SecretStr brand 运行时失效 [FIXED → T2.3]

- **维度**: R4 核心 6 模块 / E.1 config 模块深度审计
- **子任务**: E.1
- **严重度**: P1 严重（安全）
- **证据引用**:
  - `packages/core/src/config/` SecretStr brand 运行时未强制
  - `audit-v2-evidence.md §E.1`（config 整体完整，P0 SecretStr 运行时失效 + P1 配置路径不兼容）
- **影响范围**: API Key 等敏感字段可能在日志/错误信息中泄露明文；Schema.brand 仅编译时校验，运行时无防护
- **修复建议**（不附 patch）:
  - 选项 a: 在 SecretStr 运行时添加 `toString()` 拦截，返回 `[REDACTED]`
  - 选项 b: 使用 `Symbol` 包装敏感值，强制通过 `getSecret()` 方法访问

### [P1] #19 FailoverProvider 未装配 [FIXED → T4.1]

- **维度**: R4 核心 6 模块 / E.2 providers 模块深度审计
- **子任务**: E.2
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/provider` Grep `FailoverProvider` = 0 引用
  - `audit-v2-evidence.md §E.2`（12 Provider real 11/mock 1/stub 0，P1 FailoverProvider 未装配）
- **影响范围**: Provider 故障时无自动切换，单点故障；ADR 声明的 Failover 能力未落地
- **修复建议**（不附 patch）:
  - 选项 a: 在 `core/provider` 装配 `FailoverProvider`，配置健康轮询 60s
  - 选项 b: 在 CLI Layer 中将 `FailoverProvider` 加入依赖图

### [P1] #20 韧性原语已实现但生产未调用 [FIXED → T4.1]

- **维度**: R4 核心 6 模块 / E.2 providers 模块深度审计
- **子任务**: E.2
- **严重度**: P1 严重
- **证据引用**:
  - `packages/llm/src/resilience.ts:87`（`Schedule.exponential` retry + rate-limit 已实现+导出+测试）
  - `packages/llm/src/index.ts:9`（导出）
  - `packages/core/src/provider` Grep resilience = 0 消费
  - `Queue.dropping` 全项目 0 使用
  - `audit-v2-evidence.md §E.2`（DP-10 韧性原语未调用）
- **影响范围**: 重试/限流能力已实现但未装配，Provider 故障时无韧性保护
- **修复建议**（不附 patch）:
  - 选项 a: 在 `core/provider` 装配 `resilience.ts` 的 retry + rate-limit
  - 选项 b: 使用 `Queue.dropping` 实现背压控制

### [P1] #21 9 高级工具未在 CLI Layer 装配 [FIXED → T4.2]

- **维度**: R4 核心 6 模块 / E.4 tools 模块深度审计
- **子任务**: E.4
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/tool/tools/index.ts:88`（`makeAllAdvancedTools` 0 生产调用）
  - `packages/core/src/tool/tools/index.ts:116`（`AdvancedToolsLayer` 仅注册 3/9 自包含工具）
  - `audit-v2-evidence.md §E.4`（7 基础 6 完整 + 9 高级 8 完整，P1 9 高级未在 CLI Layer 装配）
- **影响范围**: 9 个高级工具（如 web_search/code_search/todos 等）虽已实现，但 CLI 运行时不可用
- **修复建议**（不附 patch）:
  - 选项 a: 在 CLI Layer 装配 `makeAllAdvancedTools`，注册全部 9 个高级工具
  - 选项 b: 修正 `AdvancedToolsLayer` 注册 9/9 而非 3/9

### [P1] #22 Electron 主进程 crashed [FIXED → T5.1]

- **维度**: R6 UI 层 / G.3 Electron 实际启动验证
- **子任务**: G.3
- **严重度**: P1 严重
- **证据引用**:
  - `packages/desktop/` `bun run dev` 主进程 crashed
  - `audit-v2-evidence.md §G.3`（主进程 crashed + sidecar 未集成 + HTTP+Basic Auth 未接入，3 项 P1）
- **影响范围**: Electron 桌面应用无法启动，R9 发布切换无法完成
- **修复建议**（不附 patch）:
  - 选项 a: 修复主进程 crash 错误，使 `bun run dev` 启动成功
  - 选项 b: 排查 preload/renderer 进程错误，确保三进程协同

### [P1] #23 sidecar utilityProcess.fork 未集成 [FIXED → T5.2]

- **维度**: R6 UI 层 / G.3 Electron 实际启动验证
- **子任务**: G.3
- **严重度**: P1 严重
- **证据引用**:
  - `packages/desktop/src/main.ts:429`（"backend not yet implemented"）
  - `packages/sidecar/types.ts:72,95`（`utilityProcess.fork` 仅注释，0 实际调用）
  - `audit-v2-evidence.md §G.3`
- **影响范围**: sidecar 后端进程未启动，核心业务逻辑无法在独立进程运行
- **修复建议**（不附 patch）:
  - 选项 a: 在 `main.ts` 集成 `utilityProcess.fork(__dirname + '/sidecar.js')` 启动 sidecar
  - 选项 b: 实现 `main.ts:429` 的 "backend" 占位

### [P1] #24 HTTP + Basic Auth 通信未接入 [FIXED → T5.3]

- **维度**: R6 UI 层 / G.3 Electron 实际启动验证
- **子任务**: G.3
- **严重度**: P1 严重
- **证据引用**:
  - HTTP + Basic Auth 仅常量定义，未实际接入通信
  - `audit-v2-evidence.md §G.3`
- **影响范围**: 主进程与 sidecar 间无认证通信通道
- **修复建议**（不附 patch）:
  - 选项 a: 实现 HTTP server + Basic Auth 中间件，主进程通过该通道调用 sidecar
  - 选项 b: 改用 IPC（ipcMain/ipcRenderer）替代 HTTP，简化通信

### [P1] #25 main.ts 注释过时（38 handler vs 实际 43） [FIXED → T0.2]

- **维度**: R6 UI 层 / G.4 IPC handler 覆盖审计
- **子任务**: G.4
- **严重度**: P1 严重
- **证据引用**:
  - `packages/desktop/main.ts:77`（注释声称 38 handler）
  - 实际 `ipcMain.handle` / `ipcMain.on` 共 43 个
  - `audit-v2-evidence.md §G.4`（43 handler vs 50 缺口 7，channel 对齐 ✓，main.ts 注释过时 P1）
- **影响范围**: 代码注释与实际不符，维护时易误导
- **修复建议**（不附 patch）:
  - 选项 a: 更新 `main.ts:77` 注释为 43 handler
  - 选项 b: 移除过时注释，依赖类型系统自动推断

### [P1] #26 按键绑定 + 键位冲突检测缺失 [FIXED → T5.7]

- **维度**: R6 UI 层 / G.5 命令分发与键位映射审计
- **子任务**: G.5
- **严重度**: P1 严重
- **证据引用**:
  - `audit-v2-evidence.md §G.5`（命令分发达标，P1 按键绑定/冲突检测缺失）
- **影响范围**: 用户无法自定义键位；键位冲突无检测，可能多命令绑定同一键
- **修复建议**（不附 patch）:
  - 选项 a: 实现键位映射配置文件（如 `keybindings.json`）
  - 选项 b: 实现键位冲突检测，启动时扫描并 warn

### [P1] #27 配置目录迁移目标不一致（~/.local/share/codepilot 非 ~/.opencode） [FIXED → T1.8]

- **维度**: R7 数据迁移 / H.3 配置兼容路径映射验证
- **子任务**: H.3
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/migration/config-migrator.ts` 配置目录目标 `~/.local/share/codepilot`
  - spec 声明 `~/.codepilot/` → `~/.opencode/` 路径迁移
  - `audit-v2-evidence.md §H.3`（ENV_VAR 7/7 真实映射，P1 配置目录目标 ~/.local/share/codepilot 非 ~/.opencode）
- **影响范围**: 用户从 Python 版升级后，配置目录路径不一致，需手动迁移
- **修复建议**（不附 patch）:
  - 选项 a: 统一配置目录为 `~/.local/share/codepilot`，修正 spec 声明
  - 选项 b: 实现路径迁移逻辑，`~/.opencode/` → `~/.local/share/codepilot`

### [P1] #28 deprecation-notice.md 不存在 [FIXED → T0.2]

- **维度**: R9 发布与切换 / J.3 Python 弃用策略完整性审计
- **子任务**: J.3
- **严重度**: P1 严重
- **证据引用**:
  - `docs/deprecation-notice.md` 文件不存在
  - `audit-v2-evidence.md §J.3`（deprecation-notice.md 不存在 P1 overstated + 迁移工具 24 throw P1 + legacy 完整保留 ✓）
- **影响范围**: Python 弃用策略未文档化，用户无 EOL 时间表；tracker 标"已处理"实为 overstated
- **修复建议**（不附 patch）:
  - 选项 a: 创建 `docs/deprecation-notice.md`，包含 EOL 时间表 + 迁移指南
  - 选项 b: 修正 tracker 标记，明确"deprecation-notice 未创建"

### [P1] #29 Session V2 7 概念仅 1/7 实现 + CONTEXT.md 不存在 [FIXED → T10.1/T10.2]

- **维度**: R10 会话与状态持久化 / K.2 DP-09 Session V2 设计落地验证
- **子任务**: K.2
- **严重度**: P1 严重
- **证据引用**:
  - `audit-v2-evidence.md §K.2`（Session V2 7 概念 1/7 实现 + CONTEXT.md 不存在）
  - 7 概念：1 完整 + 1 部分 + 5 缺失
  - CONTEXT.md 200 条规则不存在
- **影响范围**: DP-09 Session V2 设计未落地，会话管理能力不完整；与 OpenCode 上游范式不一致
- **修复建议**（不附 patch）:
  - 选项 a: 补齐 5 个缺失的 Session V2 概念实现
  - 选项 b: 创建 CONTEXT.md 200 条规则文件
  - 选项 c: 修正 DP-09 设计，明确 7 概念中仅 1/7 落地

### [P1] #30 tracker 1.6 turbo overstated [FIXED → T0.1]

- **维度**: R12 文档与配置一致性 / B.3 标记-事实交叉验证
- **子任务**: B.3
- **严重度**: P1 严重
- **证据引用**:
  - `audit-v2-evidence.md §B.3`（19 项 overstated 中 P1 5 项，含 tracker 1.6 turbo overstated）
  - `turbo.json` 存在但 tracker 称"不存在"
- **影响范围**: tracker 1.6 标"待处理"实为已存在，状态不准
- **修复建议**（不附 patch）:
  - 选项 a: 修正 tracker 1.6 状态为"已处理"，引用 `turbo.json` 证据
  - 选项 b: 排查其他 tracker 项的类似 overstated 情况

### [P1] #31 ADR #1 session_input 表未迁移 [FIXED → T1.5]

- **维度**: R7 数据迁移 / H.4 11 项数据映射完整性验证
- **子任务**: H.4
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/migration/tool.ts:131-227`（`migrateSessionTable` 缺 session_input）
  - `docs/adr/027-storage-migration.md:220`（ADR #1 声明 `sessions → session+session_message+session_input`）
  - `audit-v2-evidence.md §H.4`（#1 migrateSessionTable，⚠️ 部分对齐 ADR #1）
- **影响范围**: session_input 表数据未迁移，用户输入历史丢失
- **修复建议**（不附 patch）:
  - 选项 a: 补齐 `migrateSessionTable` 中 session_input 表的写入逻辑
  - 选项 b: 修正 ADR #1，移除 session_input 目标

### [P1] #32 tool_call.messageId 与 session_message.seq 关联错位 [FIXED → T1.6]

- **维度**: R7 数据迁移 / H.4 11 项数据映射完整性验证
- **子任务**: H.4
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/migration/tool.ts:758`（`messageId="${sessionId}-msg-${i}"` 用 toolCalls 数组下标 `i`）
  - `packages/core/src/migration/tool.ts:201`（`session_message.seq=i` 用 messages 数组下标 `i`）
  - 两个 `i` 下标空间不同，关联大概率错位
  - `audit-v2-evidence.md §H.4`（#10 migrateToolCallTable，P1）
- **影响范围**: 迁移后 tool_call 与 session_message 关联错误，无法追溯工具调用的上下文
- **修复建议**（不附 patch）:
  - 选项 a: 统一使用 messages 数组下标作为 seq，tool_call.messageId 关联到正确 session_message
  - 选项 b: 在 tool_call 中存储 toolCalls 数组下标 + messages 数组下标的映射关系

### [P1] #33 25 个占位 migration 元数据 + SchemaSyncTestLive 硬编码 37 [FIXED → T1.3]

- **维度**: R7 数据迁移 / H.2 SchemaSyncLive SQL 执行验证
- **子任务**: H.2
- **严重度**: P1 严重
- **证据引用**:
  - `packages/core/src/migration/schema-sync.ts:59-73`（`generatePlaceholderMigrationFiles(25)` 生成 25 个占位 slug `migration_13`~`migration_37`，id 全用同一日期 `20260414` 前缀）
  - `packages/core/src/migration/schema-sync.ts:336-344`（`SchemaSyncTestLive` 硬编码 `appliedMigrations=37` 不执行任何 SQL）
  - `audit-v2-evidence.md §H.2`（H.2-P1-01, H.2-P1-02）
- **影响范围**: 占位元数据非真实上游 timestamp，可能误导迁移顺序；测试 Live 硬编码 37 被 tracker 用作"Schema 同步已处理"证据
- **修复建议**（不附 patch）:
  - 选项 a: 从上游同步真实 migration slug + timestamp，移除 `generatePlaceholderMigrationFiles`
  - 选项 b: 修正 `SchemaSyncTestLive` 为真实执行 SQL 的测试 Live，或明确标注"仅元数据测试"

---

## §4 P2 一般问题清单（38 项）

### [P2] #34 tracker 3.10/3.11 overstated（标记已处理实际未完成） [FIXED → T0.1]

- **维度**: R12 文档与配置一致性 / B.3 标记-事实交叉验证
- **子任务**: B.3
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §B.3`（19 项 overstated 中 14 项 P2，含 3.10/3.11）
- **影响范围**: tracker 数据迁移链路 overstated 集中，整体可信度 82.9%，但单一子系统偏差率 100%
- **修复建议**: 修正 tracker 3.10/3.11 状态，引用代码事实

### [P2] #35 lsp DegradedLive 永远降级 [FIXED → T7.1]

- **维度**: R5 扩展 17 模块 / F.2 黄色 6+ 模块审计
- **子任务**: F.2
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/lsp/service.ts:241`；`audit-v2-evidence.md §F.2`
- **影响范围**: LSP 功能始终降级，无真实后端注入路径
- **修复建议**: 注入真实 LSP 后端，或明确文档标注"永远降级"

### [P2] #36 browser DegradedLive 永远降级 [FIXED → T7.2]

- **维度**: R5 扩展 17 模块 / F.2
- **子任务**: F.2
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/browser/service.ts:193`；`audit-v2-evidence.md §F.2`
- **影响范围**: browser 工具始终降级
- **修复建议**: 注入真实 browser 后端（如 Playwright）

### [P2] #37 telemetry NoopLive 永远 no-op [FIXED → T7.3]

- **维度**: R5 扩展 17 模块 / F.2
- **子任务**: F.2
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/telemetry/service.ts:274`；`audit-v2-evidence.md §F.2`
- **影响范围**: 遥测数据永远不上报
- **修复建议**: 注入真实 telemetry 后端，或明确文档标注"No-op"

### [P2] #38 启动时间基准完全缺失 [FIXED → T8.1]

- **维度**: R8 测试与质量 / I.4 性能基准 vs Python 对比验证
- **子任务**: I.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/benchmarks/` 无 `startup.bench.ts`；`audit-v2-evidence.md §I.4`
- **影响范围**: 4 项基准之一缺失，无法验证启动时间性能
- **修复建议**: 创建 `startup.bench.ts`，测量冷启动/热启动时间

### [P2] #39 provider.bench 仅本地模拟未测真实首 token [FIXED → T8.1]

- **维度**: R8 测试与质量 / I.4
- **子任务**: I.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/benchmarks/provider.bench.ts:19-21`（注释"完整 Provider 延迟基准需真实 API Key + 网络"）；`audit-v2-evidence.md §I.4`
- **影响范围**: LLM 流式首 token 基准仅测 SSE 解析，未测真实延迟
- **修复建议**: 补充真实 API Key + 网络的首 token 延迟测试（CI 可选）

### [P2] #40 memory.bench heap=0MB 不真实 [FIXED → T8.1]

- **维度**: R8 测试与质量 / I.4
- **子任务**: I.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/benchmarks/memory.bench.ts`；`bun-bench-evaluation.md:L156`；`audit-v2-evidence.md §I.4`
- **影响范围**: 内存基准测试数据在函数内创建后未跨调用累积，heap=0MB 不真实
- **修复建议**: 跨调用累积测试数据，使 heap 数值真实

### [P2] #41 ADR #4 schema_migrations → __drizzle_migrations 未实现 [FIXED → T1.5]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P2 一般
- **证据引用**: `tool.ts` 无对应函数（SchemaSyncService 接管）；`audit-v2-evidence.md §H.4`
- **影响范围**: ADR #4 声明的迁移由 SchemaSyncService 接管，但未在 11 函数中实现
- **修复建议**: 明确 SchemaSyncService 接管，修正 ADR #4 声明

### [P2] #42 telemetry 仅拆 3 列缺 cache_read/cache_write/reasoning [FIXED → T1.6]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/migration/tool.ts:626-628`（仅 input/output/total）；`docs/adr/027-storage-migration.md:259`（声明 5 列）；`audit-v2-evidence.md §H.4`
- **影响范围**: token_usage 拆分不全，cache/reasoning 数据丢失
- **修复建议**: 补齐 cache_read/cache_write/reasoning 3 列拆分

### [P2] #43 auth_token.provider 硬编码 "anthropic" [FIXED → T1.6]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/migration/tool.ts:526`；`audit-v2-evidence.md §H.4`
- **影响范围**: 所有 auth_token 都标记为 anthropic provider，与实际 provider 无关
- **修复建议**: 从源数据推断 provider，或保留为空

### [P2] #44 TUI 组件 15 vs OpenCode 80+ 缺口 65+ [FIXED → T6.1]

- **维度**: R6 UI 层 / G.1 TUI 组件覆盖率审计
- **子任务**: G.1
- **严重度**: P2 一般
- **证据引用**: `packages/tui/src/` 15 视觉组件；`audit-v2-evidence.md §G.1`（15 vs 80+ 缺口 65+，skeleton-only 5 项）
- **影响范围**: TUI 组件覆盖率低，UI 功能不完整
- **修复建议**: 优先补齐 skeleton-only 5 项，逐步补齐 65+ 缺口

### [P2] #45 electron-vite 产物在 out/ 非 dist/ [FIXED → T0.3]

- **维度**: R2 依赖与构建链 / C.5 electron-vite build 实际执行
- **子任务**: C.5
- **严重度**: P2 一般
- **证据引用**: `packages/desktop/` `bun run build` 产物在 `out/` 非 `dist/`；`audit-v2-evidence.md §C.5`
- **影响范围**: 与 spec 声明的 `dist/main`/`dist/preload`/`dist/renderer` 路径不一致
- **修复建议**: 修正 spec 声明为 `out/`，或调整 electron-vite 配置输出到 `dist/`

### [P2] #46 README 包结构 13 vs 实际 10 [FIXED → T0.2]

- **维度**: R12 文档与配置一致性 / M.1 README.md 与代码事实一致性审计
- **子任务**: M.1
- **严重度**: P2 一般
- **证据引用**: `README.md` 包结构表 13 项 vs 实际 `packages/` 10 包；`audit-v2-evidence.md §M.1`
- **影响范围**: README 包结构表含 packages/codepilot（Python 包保留），与 TS 迁移后实际不符
- **修复建议**: 更新 README 包结构表为 10 包

### [P2] #47 session 表 token 5 字段全硬编码 0 [FIXED → T1.7]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/migration/tool.ts:175-179`；`audit-v2-evidence.md §H.4`（#1 migrateSessionTable）
- **影响范围**: session 表 tokensInput/Output/Reasoning/CacheRead/CacheWrite 全为 0，真实 tokenUsage 在 telemetry 提取未回填
- **修复建议**: 从 telemetry 反查 tokenUsage 回填 session 表

### [P2] #48 路径归一化应用但 verify 未校验残留 [FIXED → T1.7]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/migration/tool.ts:1004-1046`（`verifyResult` 未扫描目标表路径字段）；`audit-v2-evidence.md §H.4`
- **影响范围**: Windows 路径归一化在迁移时应用，但未校验是否有反斜杠残留
- **修复建议**: 在 `verifyResult` 中扫描路径字段，检查反斜杠残留

### [P2] #49 runMigrations 不返回执行的 SQL 文件数 [FIXED → T1.2]

- **维度**: R7 数据迁移 / H.2
- **子任务**: H.2
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/db/init.ts:38-49`（仅返回 `{ success, error }`）；`audit-v2-evidence.md §H.2`（H.2-P2-01）
- **影响范围**: SchemaSyncLive 无法获取真实执行数，只能用清单计数替代
- **修复建议**: 修正 `runMigrations` 返回执行的 SQL 文件数

### [P2] #50 schema-sync.ts:46-48 注释自承认未同步 [FIXED → T1.3]

- **维度**: R7 数据迁移 / H.2
- **子任务**: H.2
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/migration/schema-sync.ts:46-48`（注释"完整清单需从上游同步 / 此处使用占位元数据"）；`audit-v2-evidence.md §H.2`（H.2-P2-02）
- **影响范围**: 代码自承认占位元数据未同步，但实际未同步
- **修复建议**: 从上游同步真实 migration slug

### [P2] #51 migrateDataMigrationTable 无 INSERT 仅内存去重 [FIXED → T1.7]

- **维度**: R7 数据迁移 / H.1
- **子任务**: H.1
- **严重度**: P2 一般（H.1-P1-01 标 P1，此处归 P2 因 ADR #5 声明"弃用/重建"）
- **证据引用**: `packages/core/src/migration/tool.ts:791-811`（无 `targetDb.insert*`，仅 `deduplicateDataMigrationRows` 内存去重）；`audit-v2-evidence.md §H.1`
- **影响范围**: data_migration 表未真实迁移，仅对硬编码 3 行 mock 数据做去重
- **修复建议**: 实现 ADR #5 声明的"弃用/重建"逻辑，或明确标注"不迁移"

### [P2] #52 spec H.1 预期函数名与本仓库不匹配 [FIXED → T0.3/T1.8]

- **维度**: R7 数据迁移 / H.1
- **子任务**: H.1
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §H.1`（H.1-P2-01，spec 预期 11 函数名中仅 `migrateSessionTable` 命中）
- **影响范围**: spec 声明函数名疑似来自 OpenCode 上游另一模块，与本仓库不匹配
- **修复建议**: 修正 spec H.1 预期函数名为本仓库实际函数名

### [P2] #53 goal_mode 无独立 integration 测试 [FIXED → T8.3]

- **维度**: R8 测试与质量 / I.5 集成/e2e 测试缺失验证
- **子任务**: I.5
- **严重度**: P2 一般
- **证据引用**: `packages/core/integration-test/` 无 `goal-mode.test.ts`；`audit-v2-evidence.md §I.5`
- **影响范围**: Python `test_goal_mode.py` 未直接迁移，runGoal 仅在 e2e 层覆盖
- **修复建议**: 创建 `goal-mode.test.ts` integration 测试

### [P2] #54 README 19 项 1 项 overstated [FIXED → T0.2]

- **维度**: R12 文档与配置一致性 / M.1
- **子任务**: M.1
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §M.1`（19 项 18 consistent/1 overstated）
- **影响范围**: README 1 项声明与代码事实不符
- **修复建议**: 修正 README 该项声明

### [P2] #55 tracker 6.2 http-recorder 15 用例 vs 实际 11 [FIXED → T0.1]

- **维度**: R8 测试与质量 / I.3 VCR cassette 迁移验证
- **子任务**: I.3
- **严重度**: P2 一般（I.3 标 P3，此处归 P2 因 tracker 数字偏差）
- **证据引用**: `packages/core/src/testing/__tests__/http-recorder.test.ts`（11 个 it）；tracker 6.2 称"15 用例"；`audit-v2-evidence.md §I.3`
- **影响范围**: tracker 数字过时
- **修复建议**: 修正 tracker 6.2 为 11 用例

### [P2] #56 "19 VCR 用例"表述含糊 [FIXED → T0.4]

- **维度**: R8 测试与质量 / I.3
- **子任务**: I.3
- **严重度**: P2 一般
- **证据引用**: `docs/migration/ts-opentui-migration-plan.md:L130`；`audit-v2-evidence.md §I.3`
- **影响范围**: "19 VCR 用例"在多份文档中表述含糊，易误读为 19 个 cassette 文件（实际为 19 个测试方法）
- **修复建议**: 修正表述为"19 个 VCR 测试方法"

### [P2] #57 replay 未匹配回退真实 fetch（与 vcrpy 语义偏差） [FIXED → T8.3]

- **维度**: R8 测试与质量 / I.3
- **子任务**: I.3
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/testing/http-recorder.ts:266-275`（console.warn + fallback 真实 fetch）；`audit-v2-evidence.md §I.3`
- **影响范围**: replay 模式 cassette 未匹配时回退真实 fetch，与 Python vcrpy "none" 模式应失败语义不一致
- **修复建议**: 提供 strict 模式选项，未匹配时失败而非回退

### [P2] #58 CompressLLM 不可用时降级 extractive [FIXED → T11.1]

- **维度**: R4 核心 6 模块 / E.6 context 模块深度审计
- **子任务**: E.6
- **严重度**: P2 一般（已接受设计决策）
- **证据引用**: `audit-v2-evidence.md §E.6`（CompressLLM 降级 extractive）
- **影响范围**: LLM 不可用时压缩降级为 extractive，可能损失语义
- **修复建议**: 明确文档标注降级行为（已接受设计决策）

### [P2] #59 T1.E.4 plugin 线索过时 [WONTFIX — 约束限制无法修改 execute-ts-opentui-migration/tasks.md]

- **维度**: R5 扩展 17 模块 / F.1 绿色 4 模块审计
- **子任务**: F.1
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §F.1`（T1.E.4 线索过时）
- **影响范围**: tracker T1.E.4 标"仅接口无实现"，实际已实现
- **修复建议**: 修正 tracker T1.E.4 状态

### [P2] #60 T1.E.2 tree-sitter WASM 线索过时 [WONTFIX — 约束限制无法修改 execute-ts-opentui-migration/tasks.md]

- **维度**: R5 扩展 17 模块 / F.3 红色 3 模块审计
- **子任务**: F.3
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §F.3`（T1.E.2 tree-sitter WASM 过时）
- **影响范围**: tracker T1.E.2 标"tree-sitter WASM 缺失"，实际状态需核实
- **修复建议**: 修正 tracker T1.E.2 状态

### [P2] #61 9 skeleton-only IPC handler [FIXED → T5.4]

- **维度**: R6 UI 层 / G.4 IPC handler 覆盖审计
- **子任务**: G.4
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §G.4`（43 handler 中 9 为骨架）
- **影响范围**: 9 个 IPC handler 仅为骨架，功能不完整
- **修复建议**: 补齐 9 个 skeleton-only handler 实现

### [P2] #62 electron-store 持久化空函数占位 [FIXED → T5.5]

- **维度**: R6 UI 层 / G.4 + tracker 4.6
- **子任务**: G.4
- **严重度**: P2 一般
- **证据引用**: tracker 4.6"当前用空函数占位"；`audit-v2-evidence.md §G.4`
- **影响范围**: electron-store 持久化未真实实现
- **修复建议**: 实现 electron-store 真实持久化逻辑

### [P2] #63 28 层 Provider init 返回内存 signal [FIXED → T5.6]

- **维度**: R6 UI 层 / G.1 + tracker 4.13
- **子任务**: G.1
- **严重度**: P2 一般
- **证据引用**: tracker 4.13"init 返回内存 signal"；`audit-v2-evidence.md §G.1`
- **影响范围**: 28 层 Provider 嵌套的 init 仅返回内存 signal，未真实初始化
- **修复建议**: 实现 Provider init 真实初始化逻辑

### [P2] #64 Provider apiKeyRef 未验证存在性 [FIXED → T1.8]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/migration/tool.ts:489`（`apiKeyRef="CODEPILOT_PROVIDER_${NAME}_API_KEY"`）；`audit-v2-evidence.md §H.4`（#5 migrateProviderTable）
- **影响范围**: apiKeyRef 引用环境变量名但未验证存在性，运行时可能因 API Key 缺失失败
- **修复建议**: 迁移时验证 apiKeyRef 对应环境变量存在性

### [P2] #65 migrateKnowledgeBaseTable 无源数据迁移 [FIXED → T1.8]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P2 一般
- **证据引用**: `packages/core/src/migration/tool.ts:554-592`（硬编码默认行 562-574）；`audit-v2-evidence.md §H.4`（#7）
- **影响范围**: 无源数据迁移，仅创建默认行
- **修复建议**: 明确标注"仅创建默认行，不迁移源数据"

### [P2] #66 ProviderConfig.api_key Secret brand 未落地 [FIXED → T2.5]

- **维度**: R3 Effect-TS 范式 / D.4 Schema 范式审计
- **子任务**: D.4
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §D.4`（ProviderConfig.api_key Secret brand 未落地）
- **影响范围**: ProviderConfig.api_key 字段无 Secret brand 保护
- **修复建议**: 为 ProviderConfig.api_key 添加 Schema.brand Secret

### [P2] #67 Python 端 7 用例在 TS 端无对应 [FIXED → T8.2]

- **维度**: R8 测试与质量 / I.4
- **子任务**: I.4
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §I.4`（Python compressor/token_counter/文件工具 7 用例无 TS 对应）
- **影响范围**: Python 端业务逻辑性能基准在 TS 端无对应
- **修复建议**: 补齐 TS 端 compressor/token_counter/文件工具基准

### [P2] #68 无统计离群值剔除（仅 avg/min/max） [FIXED → T8.2]

- **维度**: R8 测试与质量 / I.4
- **子任务**: I.4
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §I.4`（无 median/stddev/p95/p99）
- **影响范围**: 性能基准统计不完整，无法识别离群值
- **修复建议**: 补齐 median/stddev/p95/p99 统计

### [P2] #69 Python 端无保存的基线数据 [FIXED → T8.2]

- **维度**: R8 测试与质量 / I.4
- **子任务**: I.4
- **严重度**: P2 一般
- **证据引用**: `.benchmarks/` 目录不存在；`audit-v2-evidence.md §I.4`
- **影响范围**: 无法回归对比 Python 端基线
- **修复建议**: 建立 TS 端基线数据，定期保存

### [P2] #70 14 项 P2 overstated（文档/状态声明） [WONTFIX — 14 项涉及 execute-ts-opentui-migration/tasks.md 与 checklist.md，约束不允许修改]

- **维度**: R12 文档与配置一致性 / B.3
- **子任务**: B.3
- **严重度**: P2 一般
- **证据引用**: `audit-v2-evidence.md §B.3`（19 项 overstated 中 14 项 P2）
- **影响范围**: 14 项文档/状态声明与代码事实不符
- **修复建议**: 逐项修正 overstated 声明

### [P2] #71 audit-findings.md L136 与实际矛盾（文档层面） [FIXED → T0.2/T8.6]

- **维度**: R8 测试与质量 / I.5 + R12 文档一致性
- **子任务**: I.5
- **严重度**: P2 一般（I.5 标 P0 文档一致性，此处归 P2 因属文档层面）
- **证据引用**: `audit-findings.md:L136`（声称"13 integration + 2 e2e 测试缺失"）；`deferred-items-tracker.md:L334`（实际 16 个测试文件）；`audit-v2-evidence.md §I.5`
- **影响范围**: audit-findings.md 与 tracker 数字矛盾
- **修复建议**: 修正 audit-findings.md L136 为"已迁移 16 个测试文件"

---

## §5 P3 提示问题清单（30 项）

### [P3] #72 ADR #10 RepoMap 缓存未实现 [FIXED → T0.5]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §H.4`（ADR #10 声明"重建可跳过"）
- **影响范围**: RepoMap 缓存未迁移，ADR 声明可跳过
- **修复建议**: 明确文档标注"RepoMap 缓存重建可跳过"

### [P3] #73 migrateConfigTable 非 ADR 声明项 [FIXED → T0.5]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §H.4`（#4 migrateConfigTable 为新增项）
- **影响范围**: 代码新增 config 迁移，非 ADR 声明，但属合理补充
- **修复建议**: 补充 ADR 声明，或在文档标注"新增项"

### [P3] #74 migrateWorkspaceTable 合理补充 [FIXED → T0.5]

- **维度**: R7 数据迁移 / H.4
- **子任务**: H.4
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §H.4`（#9 migrateWorkspaceTable 为新增项）
- **影响范围**: 代码新增 workspace 迁移，非 ADR 声明，但属合理补充
- **修复建议**: 补充 ADR 声明，或在文档标注"新增项"

### [P3] #75 tsconfig.json 无 coverageThreshold（配置定位偏差） [FIXED → T0.4]

- **维度**: R8 测试与质量 / I.2
- **子任务**: I.2
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §I.2`（tsconfig.json 无 coverageThreshold，实际由 bunfig.toml 承载）
- **影响范围**: 任务描述中"验证 tsconfig.json coverageThreshold"为配置定位偏差
- **修复建议**: 明确 coverageThreshold 由 bunfig.toml 承载

### [P3] #76 git_integration 未单独成文件 [FIXED → T8.5]

- **维度**: R8 测试与质量 / I.5
- **子任务**: I.5
- **严重度**: P3 提示
- **证据引用**: `packages/core/integration-test/plugin-skill-integration.test.ts:L510-L512`；`audit-v2-evidence.md §I.5`
- **影响范围**: Git 集成作为 plugin-skill 触发器场景覆盖，未单独成文件
- **修复建议**: 可接受现状，或创建独立 `git-integration.test.ts`

### [P3] #77 sensenova_provider 未单独成文件 [FIXED → T8.5]

- **维度**: R8 测试与质量 / I.5
- **子任务**: I.5
- **严重度**: P3 提示
- **证据引用**: `packages/core/e2e-test/cli-flow.test.ts:L368`；`audit-v2-evidence.md §I.5`
- **影响范围**: 仅 e2e 层 1 个用例覆盖配置切换
- **修复建议**: 可接受现状，或创建独立 `sensenova-provider.test.ts`

### [P3] #78 multi_turn_scenarios 未单独成文件 [FIXED → T8.5]

- **维度**: R8 测试与质量 / I.5
- **子任务**: I.5
- **严重度**: P3 提示
- **证据引用**: `packages/core/integration-test/agent-loop.test.ts:L305-L325`；`audit-v2-evidence.md §I.5`
- **影响范围**: 多轮场景合并到 agent-loop 子测试
- **修复建议**: 可接受现状

### [P3] #79 core-paths.test.ts 4 处 TODO(T1.H.1) [FIXED → T8.4]

- **维度**: R8 测试与质量 / I.5
- **子任务**: I.5
- **严重度**: P3 提示
- **证据引用**: `packages/core/integration-test/core-paths.test.ts:L19/L182/L189/L194`；`audit-v2-evidence.md §I.5`
- **影响范围**: 4 处 TODO 标注 `resolveWorkspacePath`/`sanitizeArguments` 未迁移
- **修复建议**: 补齐未迁移函数，或移除 TODO 注释

### [P3] #80 agent-loop.test.ts 1 处 it.skip [FIXED → T8.4]

- **维度**: R8 测试与质量 / I.5
- **子任务**: I.5
- **严重度**: P3 提示
- **证据引用**: `packages/core/integration-test/agent-loop.test.ts:L261`（`it.skip("stop_reason 以 error 开头时通知 UI")`）；`audit-v2-evidence.md §I.5`
- **影响范围**: 1 个测试用例被 skip
- **修复建议**: 实现该测试用例，或明确 skip 原因

### [P3] #81 文件名/目录名偏差 16 处 [FIXED → T0.2]

- **维度**: R13 跨维度系统性偏差 / B.5 文件名/目录名系统性偏差扫描
- **子任务**: B.5
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §B.5`（16 处偏差：file-renamed 1 / dir-renamed 1 / not-exist 12 / path-diverged 2）
- **影响范围**: spec 声明文件名 vs 实际文件名偏差 16 处
- **修复建议**: 逐项修正 spec 声明，或重命名实际文件

### [P3] #82 PinnedDnsNoResolveLive 不校验端口 [FIXED → T2.5]

- **维度**: R11 安全模型 / L.2
- **子任务**: L.2
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §L.2`（NoResolve 版本校验弱于 Live 版本）
- **影响范围**: 测试环境可接受的校验差异
- **修复建议**: 可接受现状，或统一两版本校验逻辑

### [P3] #83 validateUrlAgainstSsrf 不返回 pinned IP [FIXED → T2.5]

- **维度**: R11 安全模型 / L.2
- **子任务**: L.2
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §L.2`（模块间协作约定，非 ssrf.ts 内部缺陷）
- **影响范围**: 上层 HTTP 客户端需单独调用 `resolveAndPin`，否则 TOCTOU 防护失效
- **修复建议**: 文档明确模块间协作约定

### [P3] #84 14 项正向偏差 tasks-md-understated [WONTFIX — 14 项针对 execute-ts-opentui-migration/tasks.md，约束不允许修改]

- **维度**: R14 正向偏差与遗漏检测 / B.6 正向偏差检测
- **子任务**: B.6
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §B.6`（14 处偏差，tasks-md-understated 14）
- **影响范围**: 代码中已实现但 tasks.md 未跟踪的能力
- **修复建议**: 补齐 tasks.md 跟踪项

### [P3] #85 11 项 tracker-processed-but-tasks-not-updated [WONTFIX — 涉及 execute-ts-opentui-migration/tasks.md，约束不允许修改]

- **维度**: R14 正向偏差与遗漏检测 / B.6
- **子任务**: B.6
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §B.6`（tracker-processed-but-tasks-not-updated 11）
- **影响范围**: tracker 标"已处理"但 tasks.md 未对应更新
- **修复建议**: 同步 tasks.md 状态

### [P3] #86 Schema 37 文件 vs OpenCode 99 [FIXED → T3.5]

- **维度**: R3 Effect-TS 范式 / D.4 Schema 范式审计
- **子任务**: D.4
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §D.4`（Schema 文件 37 vs OpenCode 99，37.4%）
- **影响范围**: Schema 文件覆盖率低
- **修复建议**: 逐步补齐缺失 Schema 文件

### [P3] #87 layers 4 文件全 pattern-diverged [FIXED → T3.5]

- **维度**: R3 Effect-TS 范式 / D.1 Service/Layer 模式审计
- **子任务**: D.1
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §D.1`（layers 4 文件全 pattern-diverged）
- **影响范围**: 与 OpenCode 上游 Service/Layer 模式不一致
- **修复建议**: 对齐上游模式

### [P3] #88 makeGlobalNode 0 处 [FIXED → T3.5]

- **维度**: R3 Effect-TS 范式 / D.1
- **子任务**: D.1
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §D.1`（makeGlobalNode 0 处）
- **影响范围**: 依赖图完整性未验证
- **修复建议**: 补齐 makeGlobalNode 依赖图

### [P3] #89 12 Provider mock 1 [FIXED → T4.3]

- **维度**: R4 核心 6 模块 / E.2
- **子任务**: E.2
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §E.2`（12 Provider real 11/mock 1）
- **影响范围**: 1 个 Provider 为 mock
- **修复建议**: 实现该 mock Provider 的真实接入

### [P3] #90 7 基础工具 1 不完整 [FIXED → T4.3]

- **维度**: R4 核心 6 模块 / E.4
- **子任务**: E.4
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §E.4`（7 基础 6 完整）
- **影响范围**: 1 个基础工具不完整
- **修复建议**: 补齐该基础工具实现

### [P3] #91 TUI skeleton-only 5 项 [FIXED → T6.1]

- **维度**: R6 UI 层 / G.1
- **子任务**: G.1
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §G.1`（skeleton-only 5 项）
- **影响范围**: 5 个 TUI 组件仅骨架
- **修复建议**: 补齐 5 个 skeleton-only 组件实现

### [P3] #92 IPC handler 43 vs 50 缺口 7 [FIXED → T5.4]

- **维度**: R6 UI 层 / G.4
- **子任务**: G.4
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §G.4`（43 handler vs 50 缺口 7）
- **影响范围**: 7 个 IPC handler 缺失
- **修复建议**: 补齐 7 个缺失 handler

### [P3] #93 6 分发渠道 configured 5/verified 1 [FIXED → T9.3]

- **维度**: R9 发布与切换 / J.2 6 分发渠道就绪度审计
- **子任务**: J.2
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §J.2`（6 渠道 verified 1/configured 5/missing 0）
- **影响范围**: 5 个渠道仅配置未验证
- **修复建议**: 逐渠道验证发布流程

### [P3] #94 4 配置项 verified-locally 2/configured 2 [FIXED → T9.4]

- **维度**: R9 发布与切换 / J.1 发布流水线配置完整性审计
- **子任务**: J.1
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §J.1`（4 配置项 verified-locally 2/configured 2/missing 0）
- **影响范围**: 2 个配置项仅配置未本地验证
- **修复建议**: 补齐本地验证

### [P3] #95 README Drizzle Schema 19 表说明 [FIXED → T0.2]

- **维度**: R12 文档与配置一致性 / M.1
- **子任务**: M.1
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §M.1`（README Drizzle Schema 19 表说明）
- **影响范围**: README 19 表说明需与 schema.ts 对齐
- **修复建议**: 验证 19 表说明与代码一致

### [P3] #96 risk-register 8 条分数=9 风险 [ACCEPTED → T11.2 — 风险接受声明确认，持续监控]

- **维度**: R15 风险登记册与回退准备 / N.1
- **子任务**: N.1
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §N.1`（8 条分数=9 风险一致）
- **影响范围**: 8 条高概率+高严重度风险
- **修复建议**: 持续监控这 8 条风险

### [P3] #97 5 条风险接受声明 [ACCEPTED → T11.2 — 5 条风险接受声明仍有效]

- **维度**: R15 风险登记册与回退准备 / N.1
- **子任务**: N.1
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §N.1`（5 条风险接受声明：BACK-001/T1/A2/O3/B3）
- **影响范围**: 5 条风险被明确接受
- **修复建议**: 确认风险接受声明仍有效

### [P3] #98 28 层 Provider 嵌套偏差 +1 [FIXED → T0.3]

- **维度**: R6 UI 层 / G.2 Provider 嵌套与 SSE flush 审计
- **子任务**: G.2
- **严重度**: P3 提示
- **证据引用**: `audit-v2-evidence.md §G.2`（29 层偏差 +1）
- **影响范围**: 实际 29 层 vs spec 声明 28 层
- **修复建议**: 修正 spec 声明为 29 层

### [P3] #99 12 Provider real 11（通过项） [ACCEPTED → T11.2 — 通过项维持现状]

- **维度**: R4 核心 6 模块 / E.2
- **子任务**: E.2
- **严重度**: P3 提示（通过项记录）
- **证据引用**: `audit-v2-evidence.md §E.2`（12 Provider real 11/mock 1/stub 0）
- **影响范围**: 11 个 Provider 真实接入
- **修复建议**: 维持现状

### [P3] #100 memory.bench heap=0MB 不真实（通过项） [ACCEPTED → T11.2 — 通过项维持现状]

- **维度**: R8 测试与质量 / I.4
- **子任务**: I.4
- **严重度**: P3 提示（通过项记录）
- **证据引用**: `audit-v2-evidence.md §I.4`（memory.bench.ts 完整骨架级）
- **影响范围**: 内存基准已实现（骨架级）
- **修复建议**: 维持现状，逐步优化

### [P3] #101 SessionStore save/load real-write（通过项） [ACCEPTED → T11.2 — 通过项维持现状]

- **维度**: R10 会话与状态持久化 / K.1
- **子任务**: K.1
- **严重度**: P3 提示（通过项记录）
- **证据引用**: `audit-v2-evidence.md §K.1`（save/load real-write ✓，checkpoint/manager 完整 ✓）
- **影响范围**: SessionStore 持久化已落地
- **修复建议**: 维持现状

---

## §6 系统性问题归类（对应 Phase O.3）

### 6.1 系统性问题（10 项）—— 跨维度重复模式

| # | 系统性问题 | 影响维度 | 影响模块/条目 | 根因 | 证据 |
|---|-----------|----------|--------------|------|------|
| **S1** | 骨架标记泛滥 / "已处理"但实际为占位 | §B.3 / §O.2 | tracker 5 overstated（3.10/3.11/5.1/5.4/5.5）+ 1 partial（1.6） | tracker 以接口层/配置层实现为依据标记"已处理"，未核验生产 Live 装配或磁盘事实 | §O.2 五项 overstated；`turbo.json` 存在但 tracker 称"不存在" | [FIXED → T0.1] |
| **S2** | DegradedLive/NoopLive 永远降级模式 | §F.2 / §O.1 | lsp / browser / telemetry 三模块 | 抽象层已建（Context.Tag），默认 Live 始终降级/no-op，真实后端待注入但未注入 | `lsp/service.ts:241` / `browser/service.ts:193` / `telemetry/service.ts:274` | [FIXED → T7.1/T7.2/T7.3] |
| **S3** | 生产 Live throw 占位 | §H.1 / §O.1 / §O.2 | migration（target-db.ts 23 throw） | 生产 Live（makeTargetDbDrizzleLive）全部 insert 方法 throw，接口层有逻辑但生产不可用 | `target-db.ts:450-559` 23 处 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")` | [FIXED → T1.1] |
| **S4** | 错误吞噬（catchAllCause → void） | §E.3 / §O.1 | agent（loop.ts 5 处） | 5 处 `Effect.catchAllCause(() => Effect.void)` 静默吞没所有错误，生产故障不可观测 | `loop.ts:181/208/253/367/441` | [FIXED → T3.2] |
| **S5** | 韧性原语已实现但生产装配缺失 | §E.2 / §O.1 | providers（FailoverProvider + resilience） | llm/resilience.ts（Schedule.exponential retry + rate-limit）已实现+导出+测试，core/provider 0 消费；Queue.dropping 全项目 0 使用 | `llm/src/resilience.ts:87`；`llm/src/index.ts:9` 导出；core/provider grep = 0 | [FIXED → T4.1] |
| **S6** | CLI Layer 装配遗漏 | §E.2 / §E.4 / §O.1 | providers（FailoverProvider）+ tools（6/9 高级工具）+ resilience | 模块级单元测试通过，但 CLI 生产 Layer 未装配——FailoverProvider 0 引用、makeAllAdvancedTools 0 生产调用、AdvancedToolsLayer 仅注册 3/9 | `core/src/provider` grep FailoverProvider = 0；`tool/tools/index.ts:88`；`:116` | [FIXED → T4.1/T4.2] |
| **S7** | Sidecar 完全未集成 | §G.3 / §O.1 | sidecar / desktop main | utilityProcess.fork 仅 types.ts 注释（2 处），0 实际调用；main.ts:429 "backend not yet implemented" | `sidecar/types.ts:72,95`；`desktop/src/main.ts:429` | [FIXED → T5.2] |
| **S8** | 真实环境集成测试缺失 | §E.5 / §I.5 / §L.2 / §O.1 | security（PinnedDnsLive DNS）+ integration/e2e | 单元测试用 mock Live 通过，真实 DNS / 端到端集成测试 0 覆盖；P0 测试缺口 | §L.2：PinnedDnsLive 真实 DNS 测试 0 覆盖；§I.5：16 integration/e2e |
| **S9** | Coverage 不达标 | §I.2 | 全项目 | 74.5% < 80% 门禁阈值；测试通过但覆盖率不足 | §I.2：lines 74.5%，threshold 80% | [FIXED → T2.2] |
| **S10** | 文档/注释过时 + 数字不一致 | §B.7 / §G.1 / §G.4 / §I.1 / §I.5 / §F.1-F.3 | 多处 | 文档/注释未随代码同步更新——.tsx 数量、handler 数量、测试总数、过时线索 | §B.7"13 .tsx/11 视觉"vs §G.1 实际 17/15；main.ts:77"38 handler"vs §G.4 实际 43；"1749"vs §I.1 实际 2072；audit-findings.md L136"13+2"vs §I.5 实际 16 | [FIXED → T0.2] |

### 6.2 个案问题（10 项）—— 单一模块/维度孤立问题

| # | 问题 | 维度 | 模块 | 证据 |
|---|------|------|------|------|
| **C1** | SecretStr 运行时失效（P1） | §E.1 | config | §E.1：SecretStr brand 运行时未强制 | [FIXED → T2.3] |
| **C2** | SkillService 标识符冲突（P1） | §E.4 | skill | §E.4：标识符冲突 | [FIXED → T3.1] |
| **C3** | CompressLLM 降级 extractive（P2） | §E.6 | context | §E.6：LLM 不可用时降级（已接受设计决策） | [FIXED → T11.1] |
| **C4** | T1.E.4 线索过时（P2） | §F.1 | plugin | §F.1：单条过时线索 | [WONTFIX — 约束限制无法修改 execute-ts-opentui-migration/tasks.md] |
| **C5** | T1.E.2 tree-sitter WASM 过时（P2） | §F.3 | repomap | §F.3：单条过时线索 | [WONTFIX — 约束限制无法修改 execute-ts-opentui-migration/tasks.md] |
| **C6** | Session V2 7 概念仅 1/7 完整（P1） | §K.2 | session | §K.2：CONTEXT.md 不存在；7 概念 1 完整 + 1 部分 + 5 缺失 | [FIXED → T10.1/T10.2] |
| **C7** | 9 skeleton-only IPC handler（P2） | §G.4 | desktop IPC | §G.4：43 handler 中 9 为骨架 | [FIXED → T5.4] |
| **C8** | integration/e2e 测试数量矛盾（P2） | §I.5 | 测试 | §I.5：audit-findings.md L136"13+2缺失"与实际 16 矛盾（文档问题，归 S10） | [FIXED → T0.2/T8.6] |
| **C9** | electron-store 持久化空函数占位（P2） | §G.4 / tracker 4.6 | desktop | tracker 4.6："当前用空函数占位" | [FIXED → T5.5] |
| **C10** | 28 层 Provider init 返回内存 signal（P2） | §G.1 / tracker 4.13 | desktop renderer | tracker 4.13："init 返回内存 signal"骨架 | [FIXED → T5.6] |

### 6.3 系统性问题优先级矩阵

| 优先级 | 系统性问题 | 修复策略方向 |
|--------|-----------|-------------|
| **P0 阻断** | S3（生产 Live throw）+ S8（真实 DNS 测试缺失） | 实现 makeTargetDbDrizzleLive 真实 Drizzle insert；补充 PinnedDnsLive 真实 DNS 集成测试 |
| **P1 严重** | S1（骨架标记泛滥）+ S4（错误吞噬）+ S5（韧性未装配）+ S6（CLI Layer 遗漏）+ S7（Sidecar 未集成） | 核验并修正 tracker 状态；loop.ts 错误处理改结构化降级；core/provider 装配 FailoverProvider + resilience；CLI Layer 装配 6/9 高级工具；utilityProcess.fork 集成 |
| **P2 一般** | S2（DegradedLive 永远降级）+ S9（Coverage 不达标）+ S10（文档过时） | 注入真实 LSP/browser/telemetry 后端；提升 coverage ≥80%；同步文档/注释数字 |
| **P3 提示** | — | — |

### 6.4 关键发现

1. **系统性问题集中于"实现-装配断层"**：S2/S3/S5/S6/S7 共 5 项系统性问题的共同模式为"模块已实现+测试通过，但生产装配层缺失"——DegradedLive 永远降级、生产 Live throw、韧性原语未消费、CLI Layer 未装配、Sidecar 未集成。这是迁移最核心的系统性风险。
2. **tracker 准确性与代码现实存在偏差但可控**：S1 显示 5/35（14.3%）overstated 全部集中在数据迁移链路，tracker 整体可信度 82.9%，但单一子系统（数据迁移）偏差率达 100%（Phase 3/5 已处理项全部 overstated）。
3. **文档同步是低优先级但广泛存在**：S10 跨 §B/§G/§I/§F 多个维度，数字/注释过时虽不阻断功能，但影响审计可追溯性。
4. **个案问题无跨模块风险**：C1-C10 均为单一模块孤立问题，定点修复即可，无架构级连带风险。

---

## §7 统计汇总

### 7.1 问题总数与分级分布

| 级别 | 数量 | 占比 |
|------|------|------|
| **P0 阻断** | 8 | 7.9% |
| **P1 严重** | 25 | 24.8% |
| **P2 一般** | 38 | 37.6% |
| **P3 提示** | 30 | 29.7% |
| **总计** | 101 | 100% |

### 7.1.1 修复状态分布（resolve-audit-v2-findings spec 闭环，T12.2 回写 2026-07-07）

| 状态 | 数量 | 占比 | 说明 |
|------|------|------|------|
| **[FIXED]** | 91 | 90.1% | 已修复，附修复任务引用（→ TX.Y 验证结论） |
| **[WONTFIX]** | 5 | 5.0% | 受约束限制无法修改（#59/#60/#70/#84/#85 — 涉及 `execute-ts-opentui-migration/tasks.md` 或 `checklist.md`） |
| **[ACCEPTED]** | 5 | 5.0% | 已知限制接受/通过项维持现状（#96/#97/#99/#100/#101 — T11.2 风险接受声明确认） |
| **总计** | 101 | 100% | FIXED 91 + WONTFIX 5 + ACCEPTED 5 |

### 7.2 维度分布

| 维度 | P0 | P1 | P2 | P3 | 小计 |
|------|----|----|----|----|------|
| R1 源-目标准入对齐 | 0 | 0 | 0 | 0 | 0 |
| R2 依赖与构建链 | 0 | 3 | 1 | 0 | 4 |
| R3 Effect-TS 范式 | 0 | 4 | 1 | 3 | 8 |
| R4 核心 6 模块 | 0 | 5 | 1 | 3 | 9 |
| R5 扩展 17 模块 | 0 | 0 | 5 | 2 | 7 |
| R6 UI 层 | 0 | 5 | 5 | 3 | 13 |
| R7 数据迁移 | 5 | 4 | 9 | 3 | 21 |
| R8 测试与质量 | 1 | 0 | 8 | 5 | 14 |
| R9 发布与切换 | 0 | 1 | 0 | 2 | 3 |
| R10 会话与状态持久化 | 0 | 1 | 0 | 1 | 2 |
| R11 安全模型 | 1 | 0 | 0 | 2 | 3 |
| R12 文档与配置一致性 | 1 | 3 | 4 | 2 | 10 |
| R13 跨维度系统性偏差 | 0 | 0 | 0 | 1 | 1 |
| R14 正向偏差与遗漏检测 | 0 | 0 | 0 | 2 | 2 |
| R15 风险登记册与回退准备 | 0 | 0 | 0 | 2 | 2 |
| 跨维度（多维度） | 0 | 0 | 1 | 1 | 2 |
| **总计** | **8** | **25** | **38** | **30** | **101** |

### 7.3 模块分布（按受影响模块）

| 模块 | 问题数 | 主要严重度 |
|------|--------|-----------|
| migration（数据迁移） | 18 | P0/P1/P2 集中 |
| desktop（Electron） | 8 | P1/P2 |
| agent | 3 | P1 |
| provider | 4 | P1/P2 |
| tool | 3 | P1/P2 |
| security | 3 | P0/P3 |
| config | 2 | P1 |
| testing/benchmarks | 8 | P0/P2/P3 |
| docs/tracker | 12 | P1/P2/P3 |
| 其他 | 40 | P2/P3 |

### 7.4 系统性问题 vs 个案问题

| 类别 | 数量 | 说明 |
|------|------|------|
| **系统性问题** | 10 | S1-S10，跨 ≥3 模块/维度重复，需架构级修复策略 |
| **个案问题** | 10 | C1-C10，单一模块孤立，定点修复 |
| **合计** | 20 | — |

### 7.5 Phase 通过状态

| Phase | 维度 | 状态 | 主要问题 |
|-------|------|------|----------|
| Phase B（静态对账） | R1/R12/R13/R14 | 部分通过 | 14 项 overstated + 16 处文件名偏差 |
| Phase C（构建链） | R2 | 部分通过 | bun.lock 变更 + bun build 退出码 1 + Node ffi 不可达 |
| Phase D（Effect 范式） | R3 | 部分通过 | SkillService 冲突 + 错误吞噬 + 事件总线缺失 + TaggedError 三套 |
| Phase E（核心 6 模块） | R4 | 部分通过 | SecretStr 失效 + FailoverProvider 未装配 + 9 高级工具未装配 |
| Phase F（扩展 17 模块） | R5 | 部分通过 | lsp/browser/telemetry 永远降级 |
| Phase G（UI 层） | R6 | 部分通过 | 主进程 crashed + sidecar 未集成 + HTTP+Basic Auth 未接入 |
| **Phase H（数据迁移）** | **R7** | **未通过** | **5 项 P0：生产 Live throw + 数值虚报 + ADR 对齐失败 + Base64 非加密 + 完整性校验缺失** |
| Phase I（测试与质量） | R8 | 部分通过 | coverage 74.5% < 80% 门禁（P0） |
| **Phase J（发布切换）** | **R9** | **未通过** | **deprecation-notice.md 不存在 + 主进程 crashed + sidecar 未集成** |
| Phase K（会话持久化） | R10 | 部分通过 | Session V2 7 概念仅 1/7 |
| Phase L（安全模型） | R11 | 部分通过 | PinnedDnsLive 真实 DNS 零测试（P0） |
| Phase M（文档一致性） | R12 | 部分通过 | execution-log 0/8 存在 + ADR-024 Deferred |
| Phase N（风险登记册） | R15 | 通过 | 42 风险全有状态 ✓ |
| Phase O（交叉验证） | R13 | 通过 | 系统性 10 + 个案 10 归类完成 |

### 7.6 核心结论

1. **R7 数据迁移**是迁移最严重的阻断点：8 项 P0 中 5 项集中在 R7，生产环境数据迁移完全不可用（makeTargetDbDrizzleLive 24 处 throw + SchemaSyncLive 数值虚报 + ADR-027 11 项映射仅 1 项对齐）。
2. **R9 发布切换**未就绪：Electron 主进程 crashed + sidecar 未集成 + deprecation-notice.md 不存在。
3. **"实现-装配断层"**是核心系统性风险：5 项系统性问题（S2/S3/S5/S6/S7）共同模式为"模块已实现+测试通过，但生产装配层缺失"。
4. **tracker 可信度**整体 82.9%，但数据迁移链路偏差率 100%（5/5 overstated），需重点修正。
5. **coverage 74.5% < 80% 门禁**会阻塞 CI 合并，需补齐 7 个 tool/builtin 文件单测。

---

> **报告整合完成**。本报告整合自 `audit-v2-evidence.md`（§A.1-§O.3，约 7700 行）的所有维度发现，每条问题可追溯到证据文件 §章节 + 源码文件:行号。本报告严格遵守"仅检测不修复"约束，未修改业务代码、配置、schema、ADR、`execute-ts-opentui-migration/*`、`deferred-items-tracker.md`、`execution-log/`、`risk-register.md`、tasks.md、checklist.md，仅修改本文件 `audit-v2-report.md`。



