# ADR-004: Effect-TS 全栈架构

## 状态

Accepted (Implemented)

## 决策

CodePilot 核心域使用 Effect-TS 全栈实现：`Effect` / `Layer` / `Context.Tag` / `Schema` / `Stream`。

- 所有 Service 使用 `Context.Tag("Name")<Self, Interface>()` 模式
- 所有 Live 实现使用 `Layer.effect` / `Layer.scoped`
- Service 依赖通过 `Layer.mergeAll` 组装，组合根在 `cli/src/app.ts`
- 所有错误使用 `Schema.TaggedError`

## 理由

- 显式依赖注入：`Effect<A, E, R>` 的 R 参数编译期检查缺失依赖
- 显式错误通道：E 参数强制声明可能的失败类型
- Stream 原语天然适配 LLM 流式响应
- Layer 组合提供声明式依赖图，优于手写 DI 容器
