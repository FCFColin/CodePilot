# ADR-009: V1/V2 双轨工具收敛与 v2-bridge 占位修复

## 状态

Accepted (Implemented)（阶段 1-5 全部完成：V2 唯一生产路径 + v2-bridge TODO 占位全部删除 + caller 真实值透传完成）

> **更新（2026-07-19，codebase-deep-slim-v3 阶段 1 + 阶段 5 完成）**：本文档下方"现状：V2 路径在生产环境尚未激活"为 ADR 编写时（阶段 1 前）的历史状态。当前事实：V2 已是唯一生产工具调用路径，V1 Layer 全部删除，仅 v2-bridge.ts 适配层保留。ADR-009 阶段 5 已完成：v2-bridge.ts 中 7 处 TODO(v2-migration) 占位全部删除（6 处显式 + 1 处 JSDoc 引用），packages/cli/src/app.ts 透传 workdir: config.workspace 到 AgentLoopConfig.workdir，fallback 保留为防御性 default。阅读下文"现状"段落时请结合本更新注记理解。

## 上下文

CodePilot 工具系统当前并行存在两套定义/执行模型（参见 `specs/v2/tools.md`）：

- **V1（legacy）** — `ToolDefinition` 接口（`packages/tool/src/types.ts`）：静态 `execute(input, ctx: ToolContext)`，由 `ToolRegistryService` 持有，`AgentLoop` 主流程通过 `StreamingToolExecutor` 调用。`ToolContext` 字段齐全：`sessionID / agentID / messageID / toolCallID / workdir? / permissions? / metadata?`。
- **V2（opaque）** — `ToolV2<I, O>` 工厂（`packages/tool/src/tool-def.ts`）：`Tool.make` + `Tool.settle`，由 `LocationRegistry` 持有（支持多 Location 覆盖）。`ToolCallContext` 字段精简为 `sessionId / requestId / location?`。

`packages/core/src/tools/registry/v2-bridge.ts` 通过 `toLegacyToolContext` / `makeV2FromLegacy` / `toolDefinitionToV2` 把 31 个 legacy 工具包装成 `ToolV2` 并注册到 `LocationRegistry`，使两套注册表并行（`packages/cli/src/app.ts` 同时构造 `BuiltinToolsLayer`（V1）与 `BuiltinToolsV2Layer`（V2））。

### 问题：V2 桥接用占位符污染 V1 语义

诊断报告 P1-2 指出，`v2-bridge.ts:toLegacyToolContext` 为了把 V2 三字段填进 V1 七字段，硬编码：

```ts
agentID: "unknown",
messageID: "unknown",
workdir: process.cwd(),
```

这破坏了 V1 的两类不变量：

1. **Permission source** — `agentID` 是 `PermissionEvaluatorService` 区分调用方身份的来源之一，`"unknown"` 使权限审计无法定位 agent。
2. **Location 语义** — `workdir` 是文件系统类工具（read/write/bash/grep/glob/edit）的相对路径基准；`process.cwd()` 在多工作区/子代理/受控 sandbox 场景下并非真实工作区，导致路径校验错位。

### 现状：V2 路径在生产环境尚未激活

代码扫描确认：

- `Tool.settle` 仅在测试（`packages/core/test/tool/tool-settle.test.ts`）与文档示例中调用，**生产 AgentLoop 主流程不走 V2 路径**。
- 生产路径仍是 V1：`StreamingToolExecutor.executeSingleTool` 构造 `ToolContext` 后直接调用 `tool.execute(args, ctx)`。
- `BuiltinToolsV2Layer` 把 7 个 V2 工具注册到 `LocationRegistry`，但目前没有任何调用方通过 `LocationRegistry` 解析并 `settle` 它们——属于"注册但不调用"的过渡状态。

这意味着 P1-2 的修复可以**保守推进**：不删除 V1，仅修复占位并建立透传通道，等 V2 主流程激活后再做第二阶段收敛。

## 决策

### 阶段 1（本 ADR 范围）：占位修复 + 透传通道

**1. `ToolCallContext`（V2）扩展可选透传字段**

`packages/tool/src/tool-def.ts` 新增三个可选字段（向后兼容，所有现有调用无需改动）：

```ts
export interface ToolCallContext {
  readonly sessionId: string
  readonly requestId: string
  readonly location?: string
  readonly agentID?: string   // 新增
  readonly messageID?: string // 新增
  readonly workdir?: string   // 新增
}
```

调用方在已知时应填充；缺失时由 v2-bridge 回退。

**2. `v2-bridge.ts` 占位策略升级为「透传 → 默认值 → 显式占位 + TODO」**

`toLegacyToolContext` 签名增加 `opts?: LegacyContextDefaults`，按优先级解析：

```
agentID  = ctx.agentID  ?? opts.defaultAgentID  ?? "unknown"      // TODO 注释
messageID = ctx.messageID ?? opts.defaultMessageID ?? "unknown"   // TODO 注释
workdir  = ctx.workdir  ?? opts.defaultWorkdir  ?? process.cwd()  // TODO 注释
```

每个 fallback 保留 `// TODO: caller should provide real ...` 注释，便于后续阶段 grep 定位未填充调用点。`makeV2FromLegacy` / `toolDefinitionToV2` 新增 `legacyDefaults` 配置项透传到 `toLegacyToolContext`，允许工具注册时绑定调用方默认值（如 `config.agentId` / `config.workspace`）。

**3. V1 主流程入口透传真实 `agentID` / `workdir`**

- `AgentLoopConfig` 新增 `workdir?: string`（`packages/core/src/agent/loop.ts`），`agentId` 字段已存在。
- `StreamingToolExecutor.executeSingleTool` 构造 `ToolContext` 时：
  - `agentID: config.agentId ?? "default"`（原硬编码 `"default"`）
  - `workdir: config.workdir`（原未设置，工具层回退 `process.cwd()`）
- `SessionRunnerConfig` 同样新增 `workdir?: string`；`session/runner/llm.ts` 构造 `ToolContext` 时透传 `config.workdir`（`agentID` 已用 `"code"`，`messageID` 已用 `assistantMessageId`）。
- `packages/cli/src/app.ts:buildAgentLayer` 把 `config.workspace ?? process.cwd()` 注入 `AgentLoopConfig.workdir`，与 `SecurityLive.sandbox.workspaceRoot` 同源。

**4. 不删除 V1**

`ToolDefinition` / `BuiltinToolsLayer` / `buildBuiltinToolRegistry` 全部保留。本次只修占位，不动主流程路由。

### 阶段 2（未来，超出本 ADR 范围）

- AgentLoop 主流程切到 `LocationRegistry` + `Tool.settle`（启用 V2 路径）。
- 删除 `StreamingToolExecutor` 对 `ToolDefinition.execute` 的直接调用，改为 `Tool.settle`。
- `BuiltinToolsLayer`（V1）移除，仅保留 `BuiltinToolsV2Layer`。
- 在 `Tool.settle` 调用点统一构造 `ToolCallContext`，从 `SessionRunner` 上下文取真实 `agentID` / `messageID` / `workdir`，删除所有 TODO 占位。
- 评估是否把 `ToolCallContext` 的 `agentID` / `messageID` / `workdir` 提升为必填字段（破坏性变更，需跨包审计）。
### 阶段 5（本 ADR 终态）

V2 已是唯一生产工具调用路径，V1 Layer 全部删除。本阶段完成 v2-bridge.ts 占位收敛：

- packages/core/src/tools/registry/v2-bridge.ts 中 6 处 TODO(v2-migration) 注释（3 处 JSDoc + 3 处代码内）及 1 处 JSDoc 中的 TODO 引用全部删除；fallback 逻辑（ctx.agentID ?? opts?.defaultAgentID ?? "unknown" 等）保留为防御性 default。
- packages/cli/src/app.ts:buildAgentLayer 透传 workdir: config.workspace 到 AgentLoopConfig.workdir（与 SecurityLive.sandbox.workspaceRoot 同源），使 JSDoc 描述的 caller 透传通道实际生效。
- session-loop.ts 构造 ToolContext 时填 agentID: "code" / messageID: assistantMessageId / workdir: config.workdir，真实值通过 AgentLoopConfig.workdir → SessionRunnerConfig.workdir → ToolContext.workdir → ToolCallContext.workdir 链路流入 v2-bridge。
- packages/desktop/src/sidecar-layer.ts 未传 workdir，仍回退 process.cwd()（sidecar 场景下为合理 default workspace，不强制透传）。


## 理由

- **保守推进**：V2 路径未激活，强行删除 V1 会触发 31 个工具 × 多个调用点的连锁改造，风险远高于收益。
- **占位 + TODO 比静默错误更安全**：保留显式 `"unknown"` / `process.cwd()` 字面量并加 TODO 注释，使任何 grep 都能立刻定位未填充点；若改为抛错会破坏当前可用的 V1 主流程。
- **透传通道优先**：先把字段和签名准备好（V2 `ToolCallContext` 扩展 + V1 `AgentLoopConfig.workdir`），调用方填充真实值是廉价改动；等阶段 2 主流程切换时，通道已就绪。
- **`workdir` 与 `SecurityLive.sandbox.workspaceRoot` 同源**：`app.ts` 已用 `config.workspace ?? process.cwd()` 构造 sandbox，复用同一表达式注入 `AgentLoopConfig.workdir` 保证工具路径基准与沙箱校验基准一致。

## 影响

### 改动文件

| 文件 | 变更 |
|------|------|
| `packages/tool/src/tool-def.ts` | `ToolCallContext` 新增 `agentID?` / `messageID?` / `workdir?` 三个可选字段 |
| `packages/core/src/tools/registry/v2-bridge.ts` | `toLegacyToolContext` 增加 `LegacyContextDefaults` opts；`makeV2FromLegacy` / `toolDefinitionToV2` 增加 `legacyDefaults` 透传；占位回退保留 TODO 注释 |
| `packages/core/src/agent/loop.ts` | `AgentLoopConfig` 新增 `workdir?: string`；`runnerConfig` 透传 `workdir` |
| `packages/core/src/agent/streaming-tool-executor.ts` | `ToolContext` 构造从 `config.agentId` / `config.workdir` 透传 |
| `packages/core/src/session/runner/llm.ts` | `SessionRunnerConfig` 新增 `workdir?`；`ToolContext` 构造透传 `config.workdir` |
| `packages/cli/src/app.ts` | `buildAgentLayer` 把 `config.workspace ?? process.cwd()` 注入 `AgentLoopConfig.workdir` |

### 向后兼容性

- 所有新增字段均为可选，现有调用点无需修改即可编译通过。
- 行为差异仅限于：原本被占位符遮蔽的真实 `agentID` / `workdir` 现在能流到工具层。这对依赖 `"unknown"` / `process.cwd()` 的工具行为构成"修复"而非"破坏"——任何依赖占位值的工具都是在依赖 bug。
- Desktop sidecar（`packages/desktop/src/sidecar-layer.ts`）未传 `workdir`，仍回退 `process.cwd()`（保留 TODO）；属于已知收敛缺口，阶段 2 处理。

### 风险

- **V2 路径未激活意味着阶段 1 的 V2 侧改动无法通过生产流量验证**：仅靠单元测试覆盖（`packages/core/test/tool/tool-settle.test.ts` 等仍用三字段 `ToolCallContext` 调用 `Tool.settle`，不会触发新字段的透传逻辑）。后续阶段 2 激活时需补集成测试。
- **`workdir` 与 sandbox `workspaceRoot` 同源但分两条路径注入**：若调用方只设其一，会出现工具 `workdir` 与 sandbox 基准不一致。阶段 1 通过 `app.ts` 用同一表达式规避；其他调用方（sidecar、test live）仍需手动对齐。

## 验证

- `bun run lint`：无新增 TypeScript 错误。
- `bun test packages/core/src/tools`：现有工具测试通过（V2 包装仍正常）。
- 抽样 `packages/core/src/tools/registry/v2-bridge.ts`：确认 `agentID: "unknown"` 已降级为 `ctx.agentID ?? opts?.defaultAgentID ?? "unknown"`，并带 TODO 注释。
