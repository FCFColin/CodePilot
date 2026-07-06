# Checklist — TS+OpenTUI+Electron 大迁移完成度与问题检测

> 本 checklist 用于验证审计型 spec 的实施产出是否满足 spec.md 的全部 Requirement。
> 验证方式: 检查三份审计文档(audit-report.md / audit-findings.md / audit-progress-sync.md)是否完整、有证据、可复现。
> 完成验证后,在 [ ] 中打 [x]。

---

## 一、审计产出文件完整性

- [ ] **CL.1** `docs/migration/audit-report.md` 存在
- [ ] **CL.2** `docs/migration/audit-findings.md` 存在
- [ ] **CL.3** `docs/migration/audit-progress-sync.md` 存在
- [ ] **CL.4** audit-report.md 包含 A-L 12 个维度章节
- [ ] **CL.5** audit-findings.md 包含 P0/P1/P2/P3 四级分类章节
- [ ] **CL.6** audit-progress-sync.md 包含 tasks.md / checklist.md 同步建议章节
- [ ] **CL.7** 三份文档**仅此三份**,未创建其他文档

---

## 二、证据与可复现性

- [ ] **CL.8** 每条检测项结论附带至少一条独立证据(文件路径+行号 / 命令输出 / SHA256 / 目录树)
- [ ] **CL.9** 引用的命令完整记录(工作目录 + 退出码 + 关键输出片段)
- [ ] **CL.10** 未使用破坏性命令(rm -rf / git reset --hard / bun install --force)
- [ ] **CL.11** 命令可在干净环境复现
- [ ] **CL.12** 与执行日志声明不一致处明确标注"声明 vs 实际"偏差

---

## 三、12 维度覆盖完整性

### 维度 A: 进度同步
- [ ] **CL.13** A1: tasks.md 勾选状态 vs 执行日志声明一致性表
- [ ] **CL.14** A2: checklist.md 75+ 项逐项判定
- [ ] **CL.15** A3: 执行日志"待后续完善"项目汇总
- [ ] **CL.16** A4: 执行日志"风险与遗留" + risk-register 42 条对照

### 维度 B: 代码完整性
- [ ] **CL.17** B1: src/codepilot/ 14 个 Python 文件归属分析
- [ ] **CL.18** B2: 3 个 Python 包(foundation/security/tools)未迁移影响
- [ ] **CL.19** B3: 16 个 packages/ 目录 vs 13 核心包差异
- [ ] **CL.20** B4: TODO/骨架/占位标记扫描清单
- [ ] **CL.21** B5: 4 个核心包入口导出完整性

### 维度 C: Phase 1 基础设施
- [ ] **CL.22** C1: bun install 实际执行结果
- [ ] **CL.23** C2: bun build 实际执行结果
- [ ] **CL.24** C3: bun test 实际执行结果
- [ ] **CL.25** C4: 依赖版本偏差清单(effect/drizzle-kit/web-tree-sitter)
- [ ] **CL.26** C5: Node 版本 vs FFI 要求分析
- [ ] **CL.27** C6: turbo.json + CI 矩阵配置检测

### 维度 D: Phase 2 核心模块
- [ ] **CL.28** D1: 6 模块 Effect Service 接口稳定性
- [ ] **CL.29** D2: DP-08 ruleset/evaluator 未迁移影响
- [ ] **CL.30** D3: DP-09 Session V2 与 OpenCode 19 表对齐
- [ ] **CL.31** D4: DP-10 韧性原语等价性
- [ ] **CL.32** D5: Context summary/hybrid/L2 降级影响
- [ ] **CL.33** D6: Context 6 Provider impl 缺失影响
- [ ] **CL.34** D7: Agent 双循环技术债修复验证
- [ ] **CL.35** D8: 7 内置工具 vs Python 17 工具对照

### 维度 E: Phase 3 扩展模块
- [ ] **CL.36** E1: T3.1/T3.2/T3.3 模块清单 vs 实际迁移
- [ ] **CL.37** E2: vcr/watch/keyring/doctor 缺失影响
- [ ] **CL.38** E3: skills/plugin 完整度
- [ ] **CL.39** E4: Scheduler node-cron + 租约机制
- [ ] **CL.40** E5: Session CheckpointService 与 GitService 集成
- [ ] **CL.41** E6: RepoMap PageRank + tree-sitter WASM
- [ ] **CL.42** E7: LegacyDbLive 占位影响
- [ ] **CL.43** E8: legacy-ui 仅类型契约评估

### 维度 F: Phase 4 UI 层
- [ ] **CL.44** F1: TUI 测试失败根因(react/jsx-dev-runtime)
- [ ] **CL.45** F2: 11 骨架 vs 80+ 组件差距量化
- [ ] **CL.46** F3: 28 层 Provider 可装配性
- [ ] **CL.47** F4: FFI 不降级在 Node 24 实际行为
- [ ] **CL.48** F5: Electron devDeps 未安装影响
- [ ] **CL.49** F6: electron-vite 配置缺失影响
- [ ] **CL.50** F7: IPC handler 8 vs 50 差距
- [ ] **CL.51** F8: command vs commands 路径不一致

### 维度 G: Phase 5 数据迁移
- [ ] **CL.52** G1: SchemaSyncLive 骨架状态
- [ ] **CL.53** G2: migrate* 仅统计不写入确认
- [ ] **CL.54** G3: Drizzle schema 与 OpenCode 19 表对齐
- [ ] **CL.55** G4: 11 项数据映射完整性
- [ ] **CL.56** G5: 配置迁移 Windows 路径可行性
- [ ] **CL.57** G6: schema.gen.ts 存在性

### 维度 H: Phase 6 测试质量
- [ ] **CL.58** H1: 927 pass / 1 fail 复现
- [ ] **CL.59** H2: tests/unit/ ~110 Python 测试对照
- [ ] **CL.60** H3: tests/integration/ 14 Python 测试对照
- [ ] **CL.61** H4: tests/e2e/ 2 Python 测试对照
- [ ] **CL.62** H5: 1749 用例声明 vs 实际差距
- [ ] **CL.63** H6: VCR cassette 迁移状态
- [ ] **CL.64** H7: @opencode-ai/http-recorder 未安装影响
- [ ] **CL.65** H8: effect/testing 不可用影响
- [ ] **CL.66** H9: Bun bench API 不可用影响
- [ ] **CL.67** H10: 性能基准与 Python 对比缺失
- [ ] **CL.68** H11: 覆盖率 80% 门禁达标情况

### 维度 I: Phase 7 发布切换
- [ ] **CL.69** I1: README.md 更新状态
- [ ] **CL.70** I2: release.yml 语法验证
- [ ] **CL.71** I3: 12 平台二进制矩阵可构建性
- [ ] **CL.72** I4: 6 渠道发布配置完整性
- [ ] **CL.73** I5: 签名公证配置可执行性
- [ ] **CL.74** I6: 3 份文档(迁移指南/弃用公告/回退预案)完整性
- [ ] **CL.75** I7: Python 弃用声明 vs src/codepilot/ 残留矛盾

### 维度 J: 跨 Phase 集成
- [ ] **CL.76** J1: Effect Layer 装配链路可运行性
- [ ] **CL.77** J2: 模块间循环依赖清单
- [ ] **CL.78** J3: packages/cli 与 packages/core 集成度
- [ ] **CL.79** J4: CLI/TUI/Desktop 入口可启动性
- [ ] **CL.80** J5: ADR-022 Bun+Node 双栈落地

### 维度 K: ADR 落地
- [ ] **CL.81** K1: ADR-022 Bun+Node 双栈
- [ ] **CL.82** K2: ADR-023 OpenTUI FFI+Zig 全量
- [ ] **CL.83** K3: ADR-024 全盘 Effect-TS
- [ ] **CL.84** K4: ADR-025 OpenCode 协议栈
- [ ] **CL.85** K5: ADR-026 Electron 桌面端
- [ ] **CL.86** K6: ADR-027 全盘 Drizzle
- [ ] **CL.87** K7: ADR-028 测试基础设施 bun:test

### 维度 L: 风险与遗留汇总
- [ ] **CL.88** L1: 风险与遗留汇总(7 类)
- [ ] **CL.89** L2: 待后续完善项目汇总(按 Phase)
- [ ] **CL.90** L3: 已知降级/简化清单(按严重度)
- [ ] **CL.91** L4: 未迁移 Python 代码清单(分类)
- [ ] **CL.92** L5: 审计报告整合与统计

---

## 四、严重度分级合规性

- [ ] **CL.93** audit-findings.md 每条问题明确归属 P0/P1/P2/P3 之一
- [ ] **CL.94** P0 阻断定义: 导致迁移目标无法达成 / 数据丢失 / 安全漏洞
- [ ] **CL.95** P1 严重定义: 核心功能仅为骨架 / 测试大量失败 / 声明与实际严重不符
- [ ] **CL.96** P2 一般定义: 非核心功能缺失 / 降级但有兜底 / 文档与代码不同步
- [ ] **CL.97** P3 提示定义: 风险记录 / 未来改进点 / 命名不一致
- [ ] **CL.98** 同一问题不跨级别重复登记
- [ ] **CL.99** 每条问题含"位置 / 现象 / 根因 / 建议修复方向 / 关联检测项"五字段

---

## 五、Spec 边界遵守

- [ ] **CL.100** 未修改任何业务代码(packages/*/src/**)
- [ ] **CL.101** 未修改任何配置文件(*.toml / *.json / *.yml)
- [ ] **CL.102** 未修改 execute spec 的 tasks.md / checklist.md
- [ ] **CL.103** 未修改 prepare spec 的任何产出
- [ ] **CL.104** 未修改 docs/migration/ 下既有文档(仅新增 3 份审计文档)
- [ ] **CL.105** 未修改 docs/adr/ 下任何 ADR
- [ ] **CL.106** 未给出 Go/No-Go 迁移建议
- [ ] **CL.107** 未给出具体工时/人月估算
- [ ] **CL.108** 未研究 Python+TS 双轨长期共存

---

## 六、审计报告质量

- [ ] **CL.109** audit-report.md 含"环境信息"章节(工具版本)
- [ ] **CL.110** audit-report.md 每个维度有总结结论(通过/部分通过/不通过/无法判定)
- [ ] **CL.111** audit-findings.md 含 P0/P1/P2/P3 各级问题数统计
- [ ] **CL.112** audit-progress-sync.md 含 tasks.md 应勾选清单
- [ ] **CL.113** audit-progress-sync.md 含 checklist.md 应勾选清单
- [ ] **CL.114** audit-progress-sync.md 含 tasks.md / checklist.md 应改写项清单
- [ ] **CL.115** 三份文档统计数字一致(如 P0 数量在三份文档中一致)

---

## 七、最终交付物

- [ ] **CL.116** 三份审计文档完整提交
- [ ] **CL.117** 审计结论基于事实陈述,无主观推测
- [ ] **CL.118** 审计覆盖 82 个子任务 + ~567 个检测项
- [ ] **CL.119** 12 维度全部有结论
- [ ] **CL.120** P0/P1 问题全部有"建议修复方向"
