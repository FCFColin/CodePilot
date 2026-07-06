# Spec — TS+OpenTUI+Electron 大迁移完成度与问题检测

> **change-id**: `audit-ts-opentui-migration`
> **类型**: 检测/审计型 spec — 仅产出审计报告，不修改业务代码
> **关联 spec**: `prepare-ts-opentui-migration` / `execute-ts-opentui-migration`
> **关联文档**: `docs/migration/ts-opentui-migration-plan.md` + `docs/migration/execution-log/phase-0..7` + `docs/migration/risk-register.md`

---

## Why

此前已完成了一次大规模迁移（Python+Textual+Rich → TypeScript+OpenTUI+Electron，跟随 OpenCode 架构），覆盖 Phase 0-7 共 8 个阶段。各阶段执行日志均以"✓ 完成"收尾，但 `tasks.md` / `checklist.md` 几乎全部 `[ ]` 未勾选，且日志中暴露大量"骨架 / 占位 / 降级 / 待后续完善 / TODO / 未迁移"项目。

需要一次系统性、深入、全面的检测，回答三个问题：
1. **实际完成了什么**（日志声明 vs 代码现状）
2. **哪些没完成或仅是骨架**（按 Phase / 模块 / ADR 维度）
3. **哪些执行出问题**（测试失败、依赖偏差、循环依赖、降级损失、声明与实际不符）

检测结果将作为后续修复决策的依据。本 spec **仅执行检测**，不修复任何代码或配置问题——即使发现致命问题也只记录到审计报告。

---

## What Changes

- **新增**: 一份按维度组织的**审计报告** `docs/migration/audit-report.md`，记录每个检测项的实际状态、偏差、证据
- **新增**: 一份**未完成/有问题清单** `docs/migration/audit-findings.md`，按严重度分级（P0 阻断 / P1 严重 / P2 一般 / P3 提示）
- **新增**: 一份**进度同步修订建议** `docs/migration/audit-progress-sync.md`，给出 `tasks.md` / `checklist.md` 应勾选项与应改写项的建议（仅建议，不实际修改 tasks/checklist）
- **不修改**: 任何业务代码、配置、迁移文档、ADR、tasks.md、checklist.md
- **可修改**: 仅审计报告自身的三份产出文件

---

## Impact

- **Affected specs**: `execute-ts-opentui-migration`（其 tasks.md/checklist.md 状态将作为检测对象，但不修改）
- **Affected code**: 全仓库只读扫描，包括 `packages/*/src/**`、`src/codepilot/**`、`tests/**`、`legacy/python/**`、`docs/migration/**`、`.github/**`、`scripts/**`、`*.toml` / `*.json` / `*.yml`
- **Affected docs**: `docs/migration/execution-log/phase-0..7`、`docs/migration/ts-opentui-migration-plan.md`、`docs/migration/risk-register.md`、`docs/adr/022..028`
- **运行时影响**: 仅运行只读命令（`bun test` / `bun build` / `tsc --noEmit` / `drizzle-kit generate` / `bun run lint`），不触发发布、不调用真实 LLM、不打包二进制

---

## ADDED Requirements

### Requirement: 审计报告必须基于证据而非日志声明

审计报告中的每一条结论必须附带可复现的证据（文件路径+行号、命令输出、SHA256、目录树片段等），不得仅引用执行日志的"✓ 完成"声明。执行日志声明只能作为"声明状态"对照项，实际状态必须独立验证。

#### Scenario: 检测项结论
- **WHEN** 审计员对某检测项下结论"已完成 / 部分完成 / 未完成 / 出问题"
- **THEN** 必须给出至少一条独立证据（代码扫描结果 / 命令执行输出 / 文件存在性校验）
- **AND** 若与执行日志声明不一致，必须明确标注"声明 vs 实际"偏差

### Requirement: 检测必须覆盖 12 个维度

检测必须按以下 12 个维度组织（A-L），每个维度下的检测项见 `tasks.md`：

| 维度 | 名称 | 核心问题 |
|------|------|---------|
| A | 进度同步 | tasks.md / checklist.md / 执行日志 / 实际代码四者一致性 |
| B | 代码完整性 | 残留 Python / 未迁移包 / 骨架标记 / 导出完整性 |
| C | Phase 1 基础设施 | bun install/build/test、依赖版本偏差、Node/FFI、turbo/CI |
| D | Phase 2 核心模块 | 6 模块 Service 稳定性、DP-08/09/10 落地、Context 降级、Agent 双循环 |
| E | Phase 3 扩展模块 | T3.1/T3.2/T3.3 模块清单 vs 实际、vcr/watch/keyring/doctor 缺失 |
| F | Phase 4 UI 层 | TUI 测试失败、11 骨架 vs 80+ 组件、28 层 Provider、Electron 配置 |
| G | Phase 5 数据迁移 | SchemaSync 骨架、migrate* 仅统计、19 表对齐、配置迁移 |
| H | Phase 6 测试质量 | 927 pass 复现、Python 测试未迁移、1749 用例声明、覆盖率门禁 |
| I | Phase 7 发布切换 | README、release.yml、12 平台、6 渠道、签名公证、Python 弃用矛盾 |
| J | 跨 Phase 集成 | Effect Layer 装配链、循环依赖、CLI/TUI/Desktop 入口可启动性 |
| K | ADR 落地 | ADR-022..028 七条决策实际落地情况 |
| L | 风险与遗留汇总 | 各执行日志"风险与遗留"+"待后续完善"项目汇总 |

#### Scenario: 维度覆盖完整性
- **WHEN** 审计完成
- **THEN** 12 个维度全部有结论
- **AND** 每个维度的检测项均有"通过 / 部分通过 / 不通过 / 无法判定"四态之一

### Requirement: 审计产出三份文件且仅此三份

审计产出严格限定为三份文件，不得创建其他文件：

1. `docs/migration/audit-report.md` — 主审计报告（按 A-L 维度组织，每项含"声明状态 / 实际状态 / 证据 / 偏差 / 严重度"）
2. `docs/migration/audit-findings.md` — 问题清单（按 P0/P1/P2/P3 严重度分级，每条含"位置 / 现象 / 根因 / 建议修复方向 / 关联检测项"）
3. `docs/migration/audit-progress-sync.md` — 进度同步建议（tasks.md / checklist.md 应勾选/应改写的具体建议清单）

#### Scenario: 产出文件约束
- **WHEN** 审计员发现某问题需要修复
- **THEN** 仅记录到 audit-findings.md 的"建议修复方向"字段
- **AND** 不得直接修改业务代码、配置、tasks.md、checklist.md

### Requirement: 检测命令必须可复现

审计报告中引用的所有命令必须可在干净环境复现，命令需完整记录（含工作目录、环境变量、退出码）。

#### Scenario: 命令复现
- **WHEN** 审计报告引用 `bun test` 结果
- **THEN** 必须记录完整命令（如 `cd packages/tui && bun test`）+ 退出码 + 关键输出片段
- **AND** 不得使用破坏性命令（`rm -rf` / `git reset --hard` / `bun install --force`）

### Requirement: 严重度分级标准

问题清单按以下标准分级：

| 级别 | 定义 | 示例 |
|------|------|------|
| **P0 阻断** | 导致迁移目标无法达成 / 数据丢失 / 安全漏洞 | Effect Layer 无法装配 / Drizzle schema 与 19 表不对齐 / 安全模块降级 |
| **P1 严重** | 核心功能仅为骨架 / 测试大量失败 / 声明与实际严重不符 | 11 骨架 vs 80+ 组件 / TUI 测试失败 / tasks.md 全未勾选但日志声称完成 |
| **P2 一般** | 非核心功能缺失 / 降级但有兜底 / 文档与代码不同步 | vcr/watch/keyring/doctor 未迁移 / Context summary 降级 / README 未更新 |
| **P3 提示** | 风险记录 / 未来改进点 / 命名不一致 | 依赖版本偏差 / turbo 未实际使用 / 命令分发目录 command vs commands |

#### Scenario: 严重度判定
- **WHEN** 审计员对某问题分级
- **THEN** 必须引用上述定义说明归属
- **AND** 同一问题不得跨级别重复登记

---

## MODIFIED Requirements

### Requirement: 检测范围边界

**修改前（推测的隐含边界）**: 仅检测代码是否按 execute spec 完成。

**修改后**: 检测范围扩展为：
1. execute spec 的 tasks.md / checklist.md 完成度
2. prepare spec 的预研产出是否被遵守
3. ADR-022..028 七条决策的落地情况
4. 执行日志中"风险与遗留"+"待后续完善"项目的实际状态
5. Python 源码与测试的实际删除/迁移情况
6. 跨 Phase 集成可运行性

#### Scenario: 边界明确
- **WHEN** 审计员遇到"是否检测 OpenCode 上游同步"的疑问
- **THEN** 仅检测 ADR-025 声明的"OpenCode 协议栈"对齐度，不深入 OpenCode 源码细节
- **AND** 不检测 OpenCode 上游版本升级策略（超出范围）

---

## REMOVED Requirements

### Requirement: 修复发现的问题
**Reason**: 用户明确要求"计划即使执行也只是完成检测"
**Migration**: 修复工作将由后续独立 spec 处理，本 spec 仅产出 audit-findings.md 作为修复输入

### Requirement: 给出 Go/No-Go 迁移建议
**Reason**: 用户已决策迁移，审计仅回答"完成度与问题"，不回答"是否继续"
**Migration**: audit-findings.md 的 P0/P1 清单可供决策参考，但审计员不下结论

---

## Open Questions

无 — 本 spec 的检测范围与产出已明确，无需用户进一步澄清。
