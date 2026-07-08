# 代码库自检计划 V1 Spec

> **change-id**: `codebase-self-inspection-v1`
> **类型**: 检测计划（仅检测不修复）
> **基线**: 当前代码库状态（audit-v2 修复后，2026-07-08）
> **定位**: 面向代码库整体健康度的全面自检，区别于迁移审计

---

## Why

audit-v2（迁移完成度检测）已于 2026-07-07 闭环：101 项问题中 91 项 FIXED / 5 项 WONTFIX / 5 项 ACCEPTED。但 audit-v2 的检测维度局限于"Python→TS 迁移是否完成"，未覆盖代码库作为成熟 TS+Effect+Electron 项目的**整体健康度**。

迁移修复过程中可能引入新问题（如 T1.1 新增 11 个 insert* 实现的正确性、T3.3 AgentEventBus 的资源管理、T4.1 FailoverProvider 装配的副作用），且 audit-v2 未检测的维度（类型安全、错误处理范式、可观测性完整性、依赖安全公告、文档代码同步等）需要一次**全新的、面向代码库健康度的自检**来建立基线。

本计划严格遵循"仅检测不修复"约束，产出可复现证据与分级问题清单，为后续修复 spec 提供输入。

---

## What Changes

本 spec 不修改任何业务代码、配置、schema、ADR、文档。仅产出以下检测产物（位于 `docs/self-inspection/v1/`）：

- `self-inspection-v1-report.md` — 分级问题清单 + 系统性问题归类
- `self-inspection-v1-evidence.md` — 每条检测的可复现证据（源码文件:行号 + 命令输出）
- `self-inspection-v1-matrix.md` — 13 维度 × N 子任务矩阵（结论/严重度/证据/修复状态）

**检测约束**:
- 不修改业务代码、配置、schema、ADR、`execute-ts-opentui-migration/*`、`resolve-audit-v2-findings/*`、tasks.md、checklist.md
- 仅修改上述三份新建检测产物文件
- 每条问题附 `evidence §X.Y` 章节引用 + 关键源码 `文件:行号`，确保可追溯

---

## Impact

- **Affected specs**: 无（新建检测 spec，不修改既有 spec）
- **Affected code**: 无（仅检测不修复）
- **Affected docs**: 新增 `docs/self-inspection/v1/` 目录及三份检测产物
- **依赖**: 复用 audit-v2 已建立的检测方法论（P0-P3 分级、证据文件、矩阵模板），但检测维度全新设计

---

## 检测范围与维度设计

### 设计原则

1. **主次分明**: 13 维度按"代码正确性 > 架构完整性 > 运行时质量 > 工程化"优先级排序
2. **详略得当**: 核心维度（D1 类型安全 / D5 生产装配 / D6 数据一致性 / D7 测试有效性）详检，辅助维度（D12 文档一致性）抽检
3. **不重复 audit-v2**: 迁移完成度检测已完成，本计划不重复检测"是否迁移"，仅检测"迁移后的代码是否健康"
4. **回归验证纳入**: D13 专门验证 audit-v2 的 91 项 FIXED 是否仍成立（防回归）

### 13 检测维度

| 维度 | 名称 | 优先级 | 检测焦点 |
|------|------|--------|----------|
| **D1** | 类型安全 | P0 | `any` 滥用、unsafe cast、`as unknown as`、类型覆盖率、`@ts-expect-error`/`@ts-ignore` 滥用 |
| **D2** | 错误处理范式 | P0 | `catchAllCause → void` 残留、错误吞噬、未处理 Promise rejection、Effect 错误通道一致性 |
| **D3** | Effect-TS 范式正确性 | P0 | Layer 装配图完整性、Context.Tag 唯一性、fiber 生命周期、资源 finalizer、Stream/Queue 资源释放 |
| **D4** | 模块边界与依赖方向 | P1 | 循环依赖、跨层引用、`packages/*` 间依赖方向、`src/` 内部模块边界 |
| **D5** | 生产装配完整性 | P0 | Live vs Test vs Degraded 三态装配、CLI Layer 真实 wiring、修复后新增代码的装配正确性 |
| **D6** | 数据持久化一致性 | P0 | Drizzle schema ↔ migration SQL ↔ 代码 insert 三方对齐、字段非空约束、索引完整性 |
| **D7** | 测试有效性与覆盖 | P0 | 覆盖率真实性（非仅 %）、断言质量、mock vs real 比例、flaky 测试、skip/only 残留 |
| **D8** | 性能与资源 | P1 | 基准可复现性、内存泄漏隐患、热路径、SSE/Stream 背压、文件句柄/DB 连接释放 |
| **D9** | 安全性 | P0 | 密钥处理（运行时泄露）、输入校验完整性、依赖安全公告（npm audit）、SSRF/路径穿越残留 |
| **D10** | 可观测性完整性 | P1 | 日志覆盖关键路径、结构化日志、metric 上报、trace 上下文传播、静默操作识别 |
| **D11** | 构建与 CI 可复现性 | P1 | bun.lock 幂等、build 退出码、CI 矩阵覆盖、clean build 可复现、产物路径一致性 |
| **D12** | 文档与代码一致性 | P2 | README/ARCHITECTURE/ADR 与代码事实同步、注释过时、API 文档缺失 |
| **D13** | 回归验证（audit-v2 防回归） | P0 | 验证 audit-v2 91 项 FIXED 仍成立、5 项 ACCEPTED 状态仍有效、无新引入 P0 |

---

## ADDED Requirements

### Requirement: 代码库健康度自检

系统 SHALL 提供一份覆盖 13 维度的代码库健康度自检报告，每条检测项附可复现证据，问题按 P0-P3 分级，并归类系统性问题。

#### Scenario: 检测产物完整

- **WHEN** 自检计划执行完成
- **THEN** `docs/self-inspection/v1/` 目录下存在 report.md / evidence.md / matrix.md 三份文件
- **AND** matrix.md 覆盖 13 维度全部子任务，每行含 {结论, 严重度, 证据引用} 三元组
- **AND** evidence.md 每条检测项含源码 `文件:行号` 或命令输出
- **AND** report.md 含 P0-P3 分级清单 + 系统性问题归类

#### Scenario: 仅检测不修复

- **WHEN** 自检计划执行中
- **THEN** 不修改任何业务代码、配置、schema、ADR、既有 spec 文档
- **AND** 仅修改 `docs/self-inspection/v1/` 下的三份新建检测产物

#### Scenario: 回归验证纳入

- **WHEN** D13 回归验证子任务执行
- **THEN** 抽样验证 audit-v2 91 项 FIXED 中至少 20 项关键修复仍成立
- **AND** 验证 5 项 ACCEPTED 状态仍有效
- **AND** 若发现回归，登记为新问题（不修改 audit-v2 原记录）

#### Scenario: 主次分明详略得当

- **WHEN** 检测维度执行
- **THEN** P0 维度（D1/D2/D3/D5/D6/D7/D9/D13）执行全量逐文件检测
- **AND** P1 维度（D4/D8/D10/D11）执行抽样 + 关键路径检测
- **AND** P2 维度（D12）执行文档与代码交叉抽检

#### Scenario: 问题可追溯

- **WHEN** 检测发现一个问题
- **THEN** 问题编号格式为 `P[级别]-D[维度].[子任务].[序号]`（如 `P0-D5.2.1`）
- **AND** 附 `evidence §X.Y` 章节引用 + 关键源码 `文件:行号`
- **AND** 提供修复建议方向（不附 patch）

---

## MODIFIED Requirements

无（本 spec 为新建检测计划，不修改既有 requirement）。

---

## REMOVED Requirements

无。
