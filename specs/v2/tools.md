# Tools V2 Spec

## Why
CodePilot 工具系统存在两套并行定义：legacy `ToolDefinition`（31 工具在用，静态接口含 `execute / isConcurrencySafe / isReadOnly`）与 V2 opaque `ToolV2<I, O>`（`Tool.make` 工厂，Schema 驱动）。需要一个契约明确两者的桥接边界、注册表语义、ManagedFiles 输出管理与 settle 执行流程。

## What Changes
- **已实现**：`@codepilot/tool` 为 framework-only 包 — 导出 `types / schema / service / registry / executor / utils / question / tool-def / truncate`，**所有工具实现**在 `@codepilot/core/src/tools/`。
- **已实现**：`ToolDefinition`（legacy）接口 — `name / description / inputSchema? / execute / validateInput? / isConcurrencySafe? / isReadOnly? / isDestructive? / maxResultSizeChars? / userFacingName? / getActivityDescription?`。
- **已实现**：`ToolRegistryService`（`Context.Tag("ToolRegistryService")`）— `register / unregister / get / list`，`ToolRegistryLive` 用 `Ref<Map<string, ToolDefinition>>` 持有状态，注册同名覆盖。
- **已实现**：V2 opaque `ToolV2<I, O>` — `Tool.make(config)` 工厂（校验 name → 构造 `ToolV2Impl` → brand 隐藏内部字段），`Tool.settle(tool, call, context)` 执行（decode → execute → encode → toModelOutput），`Tool.withPermission` 装饰器。
- **已实现**：`ToolCallContext`（V2 精简为 `sessionId / requestId / location?`）vs legacy `ToolContext`（`sessionID / agentID / messageID / toolCallID / workdir? / permissions? / metadata?`）。
- **已实现**：`makeV2FromLegacy` 桥接工厂 — legacy `execute` 包装为 `ToolV2`，可选 `managedFiles: true` 集成 `ManagedFiles`。
- **已实现**：`ManagedFiles`（`Context.Tag("ManagedFiles")`）— `write / read / delete / list / shouldManage`，flat 目录 `<baseDir>/<nameHint>-<uuid>.txt`，默认阈值 100KB，LLM 仅见 `managed://<id>` URI。
- **已实现**：`ToolError` 5 变体（`ToolNotFoundError / ToolValidationError / ToolExecutionError / ToolPermissionError / ToolRegistrationError`），均 `Schema.TaggedError`。
- **部分实现**：`ToolRequirements`（`SandboxService | PinnedDnsService | McpClientService`）通过 Effect R 通道声明强依赖，但 AgentLoop 主流程仍依赖 legacy `ToolRegistryService`（未切到 `LocationRegistry`）。
- **未实现 / Future**：Location-scoped registry overlay（process app tools vs Location tools 分层）、provider-turn materialization 注册身份捕获、stale rejection、`toModelOutput` pure projection 强制。

## Impact
- 新工具应优先用 `Tool.make`；现有 31 工具逐步通过 `makeV2FromLegacy` 迁移。
- `ManagedFiles` 为可选依赖（`serviceOption`），未装配 Layer 时 no-op。
- 工具名规则：`/^[A-Za-z][A-Za-z0-9_-]{0,63}$/`（字母开头，1-64 字符）。

## ADDED Requirements

### Requirement: Tool.make opaque 封装
`Tool.make(config)` 返回 `ToolV2<I, O>`，外部仅可访问 `name`；`_input / _output / _execute` 通过 unique symbol brand 隐藏，只能经 `Tool.settle` 调用。

#### Scenario: 直接访问私有字段失败
- Given `const t = Tool.make({...})`
- When 外部代码尝试 `t._execute`
- Then TypeScript 编译失败（brand 隐藏私有字段）

### Requirement: settle 流程顺序
`Tool.settle` 必须按 `decode input → execute → encode output → toStructuredOutput? → toModelOutput` 顺序；任一步失败转 `ToolError` 变体。

#### Scenario: 输入解码失败不调用 execute
- Given `Tool.make` 构造的工具，input Schema 为 `Schema.Struct({ path: Schema.String })`
- When `Tool.settle(tool, { input: 123 }, ctx)`
- Then 返回 `ToolValidationError`，`execute` 未被调用

### Requirement: ManagedFiles 阈值写入
`shouldManage(content)` 返回 `true`（字节 > threshold）时，`write` 写入 flat 目录文件，返回 `ManagedFileRef`；`toManagedUri(ref)` 产出 `managed://<uuid>` URI 给 LLM。

#### Scenario: 超阈值输出替换为 managed URI
- Given `ManagedFiles` 已装配，threshold=100KB
- When 工具返回 output=150KB 文本
- Then `maybeManageOutput` 写入文件，LLM 收到 `managed://<uuid>`（不含文件系统路径）

### Requirement: 注册同名覆盖
`ToolRegistryService.register(tool)` 同名注册替换旧工具；`unregister` 不存在时 no-op。

#### Scenario: 重新注册覆盖
- Given registry 已有 `read` 工具
- When 注册新 `read` 工具
- Then `get("read")` 返回新工具实例
