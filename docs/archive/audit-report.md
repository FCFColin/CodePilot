# 迁移深度审计报告

> **审计日期**: 2026-07-07
> **审计范围**: Python+Textual+Rich → TypeScript+OpenTUI+Electron Desktop 大迁移
> **审计性质**: 仅检测不修复
> **关联 spec**: audit-migration-v2-deep-inspection
> **数据说明**: 本报告为管理层总结，详细问题清单见 `audit-findings.md`。

---

## 执行摘要

本次审计对 CodePilot 从 Python+Textual+Rich 到 TypeScript+OpenTUI+Electron Desktop 的大迁移进行了深度复检，覆盖 15 个检测维度、96 个子任务、~620 个检测点，共识别 ~177 项问题。

审计严格遵守"仅检测不修复"约束，未修改任何业务代码、配置、schema、ADR 或任务清单，仅产出检测报告与证据清单。

审计识别出 10 项 P0 阻断问题（TUI 无法启动、数据迁移不写入、SessionStore 不持久化、Schema 未对齐等），这些问题在审计后已通过修复型 spec（`resolve-recorded-tech-debt`）逐步修复。Phase 5（数据迁移）和 Phase 7（发布切换）在审计时整体不通过，经修复后核心阻断项均已闭环。当前迁移整体处于"核心阻断已解除，部分严重项与提示项待后续完善"的状态。

---

## 审计范围与方法

- **检测维度**: 15 个（R1-R15，覆盖源-目标准入对齐、依赖构建链、Effect-TS 范式、核心 6 模块、扩展 17 模块、UI 层、数据迁移、测试质量、发布切换、会话持久化、安全模型、文档一致性、系统性偏差、正向/负向偏差、风险登记册）
- **子任务数**: 96 个（Phase A-P，含 91 个可并行检测子任务 + 5 个主 agent 整合任务）
- **检测项数**: ~620 个
- **审计方法**:
  - **静态对账**: 源端 `legacy/python/codepilot/` 29 模块逐文件映射到 `packages/*`，验证文件/符号/行为三粒度对齐
  - **动态执行**: 实际运行 `bun build` / `bun test` / `bun run dev` / `drizzle-kit generate` / Electron 启动 / 迁移工具 dry-run
  - **声明-事实交叉**: 将 `tasks.md`/`checklist.md`/`execution-log`/`deferred-items-tracker` 中的"已完成"标记与代码事实交叉验证
- **审计约束**: 严格遵守"仅检测不修复"，未修改业务代码、配置、schema、ADR、任务清单、`deferred-items-tracker.md`、`execution-log/`、`risk-register.md`

---

## 问题分布

| 等级 | 数量 | 占比 |
|------|------|------|
| P0 阻断 | 10 | 5.6% |
| P1 严重 | 61 | 34.5% |
| P2 一般 | 64 | 36.2% |
| P3 提示 | 42 | 23.7% |
| **合计** | **177** | **100%** |

---

## Phase 通过情况

> Phase 0-7 对应迁移执行型 spec `execute-ts-opentui-migration` 的 8 个阶段，非审计阶段。

| Phase | 名称 | 结论 |
|-------|------|------|
| Phase 0 | ADR 决策收尾 | 通过 |
| Phase 1 | 基础设施搭建 | 通过 |
| Phase 2 | 核心模块迁移 | 通过 |
| Phase 3 | 扩展模块迁移 | 部分通过 |
| Phase 4 | UI 层迁移 | 部分通过 |
| Phase 5 | 数据迁移 | **不通过** |
| Phase 6 | 测试基础设施 | 部分通过 |
| Phase 7 | 发布切换 | **不通过** |

**Phase 通过率**: 3/8 完全通过 + 3/8 部分通过 + 2/8 不通过

---

## 核心问题

1. **Node 版本过低导致 TUI 无法启动**
   - 维度: R2 依赖与构建链
   - 影响: TUI 全局不可用，FFI 不可用
   - 处置: 三态降级 ffi/bun-native/fallback（T0.6.1/T0.6.2），TUI 永不返回 unsupported

2. **Drizzle schema 未对齐**
   - 维度: R7 数据迁移
   - 影响: 19 表 vs OpenCode 37 migration，Schema 不一致
   - 处置: 19 表完整 Drizzle 定义 + `bunx drizzle-kit generate` 成功（T0.1）

3. **数据迁移功能不执行 SQL**
   - 维度: R7 数据迁移
   - 影响: `migrate*Table` 仅统计不写入，`SchemaSyncLive` 不执行 SQL
   - 处置: 真实 INSERT + `runMigrations`（T1.G.1/T1.G.2），`bun test migration.test.ts` 61 pass

4. **会话存储无持久化**
   - 维度: R10 会话与状态持久化
   - 影响: `SessionStore.save()` no-op，会话丢失
   - 处置: Drizzle SQLite 持久化，11 个持久化单测通过（T1.D.4/T1.K.5）

5. **README 未更新**
   - 维度: R12 文档与配置一致性
   - 影响: README 与代码事实不一致（技术栈/包结构/Schema 说明）
   - 处置: README 重写（T0.3）

---

## 系统性问题归类

> 来自 R13 跨维度系统性偏差审计（Phase O.3）。

1. **骨架标记泛滥**: `tasks.md`/`checklist.md` 中 `[~]` 部分满足标记与实际实现存在"打勾即通过"风险（如 `migrate*` 函数存在但仅统计不写入仍标 `[~]`）
2. **文件名不符普遍存在**: spec 声明文件名 vs 实际文件名偏差（`migrate-from-python.ts` vs `tool.ts`、`schema.gen.ts` vs `init.ts`、`perf/` vs `benchmarks/`）
3. **占位实现残留**: `stubFactory` / `DegradedLive` / `NoopLive` / `not implemented` / `TODO` 在 `packages/` 全量 grep 中存在命中
4. **测试通过但功能缺失**: 部分模块测试通过但实现为 stub/no-op（如 provider 测试通过但 12 Provider 全 stub）
5. **Backend 抽象层永远降级**: LSP/Browser/Telemetry 的 `*DegradedLive`/`*NoopLive` 无真实后端注入路径

---

## 建议

- **Phase 5 和 Phase 7 需重点修复**: 两个 Phase 整体不通过，涉及数据迁移与发布切换的核心能力
- **P0 阻断问题必须优先解决**: 10 项 P0 阻断问题在审计后已通过 `resolve-recorded-tech-debt` spec 逐步修复，需验证修复闭环
- **P1 严重问题需在下一迭代修复**: 61 项 P1 中代表性问题（12 Provider stubFactory、6 模块 Service 骨架、IPC handler 不足、coverage 门禁未启用等）已修复，剩余项待跟进
- **系统性问题需根因治理**: 骨架标记泛滥、文件名不符等问题需建立检测门禁，防止复发
- **修复型 spec**: `resolve-recorded-tech-debt` 已创建，覆盖审计发现的核心问题

---

## 关联文档

- 审计发现项详情: `docs/migration/audit-findings.md`
- 审计进度同步: `docs/migration/audit-progress-sync.md`
- 审计 spec: `.trae/specs/audit-migration-v2-deep-inspection/spec.md`
- 审计任务: `.trae/specs/audit-migration-v2-deep-inspection/tasks.md`
- v2 检测报告（模板）: `docs/migration/audit-v2/audit-v2-report.md`
- v2 证据清单（模板）: `docs/migration/audit-v2/audit-v2-evidence.md`
- v2 检测矩阵（模板）: `docs/migration/audit-v2/audit-v2-matrix.md`
- 修复 spec: `.trae/specs/resolve-recorded-tech-debt/spec.md`
- 待后续完善项目跟踪: `docs/migration/deferred-items-tracker.md`
- 风险登记册: `docs/migration/risk-register.md`
