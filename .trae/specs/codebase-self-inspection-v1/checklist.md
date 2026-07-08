# Checklist

> **验证说明**: 本 checklist 用于在检测计划执行完成后，验证三份检测产物（report.md / evidence.md / matrix.md）的完整性与质量。每条 checkpoint 验证通过后勾选 `[x]`。

---

## 一、产物完整性

- [x] `docs/self-inspection/v1/` 目录存在
- [x] `self-inspection-v1-report.md` 存在且非空
- [x] `self-inspection-v1-evidence.md` 存在且非空
- [x] `self-inspection-v1-matrix.md` 存在且非空
- [x] 三份文件均含 change-id `codebase-self-inspection-v1` 标识
- [x] 三份文件均含检测日期与检测范围声明

## 二、检测约束遵守

- [x] 检测过程中未修改任何业务代码（`packages/*/src/**/*.ts` 非测试文件）
- [x] 检测过程中未修改任何配置文件（`package.json` / `tsconfig.json` / `bunfig.toml` 等）
- [x] 检测过程中未修改任何 schema 文件（`packages/core/src/schema/*.ts` / `drizzle/*.sql`）
- [x] 检测过程中未修改任何 ADR 文件（`docs/adr/*.md`）
- [x] 检测过程中未修改既有 spec 文档（`.trae/specs/audit-migration-v2-deep-inspection/*` / `.trae/specs/resolve-audit-v2-findings/*` / `.trae/specs/execute-ts-opentui-migration/*`）
- [x] 检测过程中未修改 `deferred-items-tracker.md` / `risk-register.md` / `execution-log/`
- [x] 仅修改了 `docs/self-inspection/v1/` 下的三份新建文件

## 三、矩阵完整性（matrix.md）

- [x] 13 维度（D1-D13）全覆盖，无缺失维度
- [x] 每维度子任务行全填充，无 TBD / N/A 残留（除非合理 N/A 并附理由）
- [x] 每行含 {结论, 严重度, 证据引用} 三元组
- [x] 证据引用指向 `evidence.md §X.Y` 章节
- [x] 结论取值仅 `通过` / `部分` / `未通过` / `N/A`
- [x] 严重度取值仅 `P0` / `P1` / `P2` / `P3` / `-`
- [x] 矩阵总览（头部汇总表）与 §D1-§D13 明细行数一致
- [x] 矩阵总览合计 = 各维度子任务数之和
- [x] 问题分级分布表合计 = 矩阵中标记 P0/P1/P2/P3 的子任务数之和

## 四、证据可追溯性（evidence.md）

- [x] 每条检测项含源码 `文件:行号` 引用或命令输出
- [x] 源码文件路径为绝对路径或相对仓库根的路径
- [x] 命令输出附执行命令 + 退出码 + 关键输出片段
- [x] §0 基线快照含 git commit / bun / node 版本 + test/build 基线结果
- [x] §D1-§D13 章节齐全，与 matrix.md 维度对应
- [x] §S 系统性问题章节存在（若发现系统性问题）

## 五、报告质量（report.md）

- [x] 含执行摘要（检测范围 / 总体结论 / 问题分级汇总 / 核心系统性问题）
- [x] P0 问题清单每条含：维度 / 子任务 / 严重度 / 证据引用 / 影响范围 / 修复建议方向
- [x] P1/P2/P3 问题清单格式与 P0 一致
- [x] 系统性问题归类含：编号 / 问题描述 / 影响维度 / 根因 / 证据 / 优先级
- [x] 问题编号格式统一为 `P[级别]-D[维度].[子任务].[序号]`
- [x] 修复建议方向不附 patch（仅提供方向选项 a/b/c）

## 六、维度覆盖质量

- [x] D1 类型安全：含 `any` / `as` / `@ts-ignore` 统计数据
- [x] D2 错误处理：含 `catchAllCause` / 错误吞噬清单
- [x] D3 Effect 范式：含 Context.Tag 唯一性 / Layer 装配图 / finalizer 检测
- [x] D4 模块边界：含跨包依赖方向 / 跨层引用检测
- [x] D5 生产装配：含 Live/Test/Degraded 三态表 + CLI/Desktop 入口装配验证
- [x] D6 数据一致性：含 schema ↔ migration ↔ insert 三方对账
- [x] D7 测试有效性：含 coverage 数据 + skip/only 残留 + 断言质量抽样
- [x] D8 性能资源：含 bench 基线可复现性 + 资源释放检测
- [x] D9 安全性：含密钥泄露扫描 + `bun audit` 结果 + 输入校验路径
- [x] D10 可观测性：含静默操作识别 + 日志结构化评估
- [x] D11 构建 CI：含 bun.lock 幂等 + build 退出码 + CI 矩阵覆盖
- [x] D12 文档一致性：含 README/ARCHITECTURE/ADR 抽检结果
- [x] D13 回归验证：含 audit-v2 P0 全验（8 项）+ P1 抽验（10 项）+ ACCEPTED 验证（5 项）

## 七、回归验证专项（D13）

- [x] audit-v2 P0 修复 8 项全部验证（非抽样，全验）
- [x] audit-v2 P1 修复 25 项中至少抽样验证 10 项
- [x] audit-v2 ACCEPTED 5 项状态有效性确认
- [x] 若发现回归，登记为新问题编号（不修改 audit-v2 原记录）
- [x] 回归问题在 report.md 中单列"回归问题"小节

## 八、主次分明与详略得当

- [x] P0 维度（D1/D2/D3/D5/D6/D7/D9/D13）执行全量逐文件检测，证据详尽
- [x] P1 维度（D4/D8/D10/D11）执行抽样 + 关键路径检测，证据适度
- [x] P2 维度（D12）执行文档与代码交叉抽检，证据精简
- [x] 报告中 P0/P1 问题详述（影响范围 + 修复建议），P2/P3 问题简述
- [x] 系统性问题详述（根因 + 优先级矩阵），个案问题简述

## 九、检测方法论一致性

- [x] 问题分级标准与 §0 定义一致（P0 阻断 / P1 严重 / P2 一般 / P3 提示）
- [x] 证据引用约定统一（`evidence §X.Y` + `文件:行号`）
- [x] 修复建议方向不附 patch，仅提供选项 a/b/c
- [x] 矩阵结论判定规则一致（通过 = 无问题 / 部分 = 有 P2+ / 未通过 = 有 P0/P1）

## 十、最终交付物自检

- [x] report.md 可独立阅读（含执行摘要 + 问题清单 + 系统性问题 + 统计汇总）
- [x] evidence.md 可独立追溯（每条问题可定位到源码行号）
- [x] matrix.md 可独立查阅（13 维度全貌 + 修复状态）
- [x] 三份文件交叉引用一致（report 问题编号 ↔ matrix 子任务 ↔ evidence 章节）
- [x] 无 TBD / TODO / 待补充 残留
