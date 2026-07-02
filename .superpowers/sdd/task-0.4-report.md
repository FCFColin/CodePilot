# Task 0.4 Report: 添加 import-linter 分层规则

## Status: ✅ Complete

## 修改文件
- **创建** `.import-linter.cfg` — 定义了 4 组分层约束（13 个 forbiddance contracts）
- **修改** `pyproject.toml` — dev 依赖中添加 `import-linter>=1.11`
- **修改** `Makefile` — 添加 `lint-imports` 目标

## 与 Brief 的差异
1. **Section 命名**：brief 使用 `[contract:foundation-layer]`，但 import-linter INI 解析器要求 `[importlinter:foundation-layer]` 前缀，已修正。
2. **Contract 类型**：brief 使用 `type = forbid_route`，但该类型不存在。改用内置 `type = forbidden`，并将 `source`/`routes` 格式转为 `source_modules`/`forbidden_modules` 格式。
3. **合约重组**：brief 中每个 layer 是一个 forbid_route 合约，拆分后为多个 forbidden 合约（每个唯一 source 一个合约），共 13 个。
4. **Makefile 命令**：`uv run importlinter lint` 改为 `uv run lint-imports --config .import-linter.cfg`（Windows 上 entry point 为 `lint-imports.exe`）。

## 验证结果
- 共发现 2 项违规（基线）：
  - **codepilot.config → codepilot.tools**：违反 foundation-layer 约束
  - **codepilot.security 模块不存在**：该模块尚未实现
- 其余 11 个合约全部通过（KEPT）

## 提交
- Commit: `92f2579` — "chore: add import-linter configuration for layer boundaries"

## Concern
- `codepilot.security` 模块尚未创建，导致 import-linter 无法查找其 import 关系。需在 security 模块实现后更新基线。
- `codepilot.config` 导入 `codepilot.tools` 的违规是 real violation，未来需要重构。

## Report 路径
- `D:\Project\编码智能体CLI\.superpowers\sdd\task-0.4-report.md`