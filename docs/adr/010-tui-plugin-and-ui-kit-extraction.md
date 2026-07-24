# ADR-010: TUI 插件体系与 UI kit 抽取评估

## 状态

Accepted (Implemented)

## 决策

1. **TUI 插件体系**：已实施 5 个核心文件（`api/slots/runtime/adapters/command-shim`）+ 3 个示例插件（home/sidebar/system），42 测试全通过。
2. **UI kit 抽取**：评估结论为**不抽取** `packages/ui/`。理由：tui 渲染到 OpenTUI 终端、desktop 渲染到 DOM，渲染目标根本不同；可复用的纯逻辑已通过 `@codepilot/shared` 抽走；desktop 已有内部 shared 层；抽取成本与风险超过收益。

## 理由

- tui 与 desktop 的 JSX 命名空间不兼容（OpenTUI `BoxProps` vs DOM `HTMLAttributes`）
- 纯逻辑共享已完成（`@codepilot/shared` 的 diff/ui-types/image 等）
- desktop 内部 shared 层已覆盖跨页面复用需求

## 后续演进条件

若 tui 引入 Web 渲染模式或 desktop 引入终端模式，届时再评估 UI kit 抽取。

## 完整版

见 `docs/adr/archive/010-tui-plugin-and-ui-kit-extraction-full.md`
