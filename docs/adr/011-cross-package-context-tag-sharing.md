# ADR-011: 跨包 Context.Tag 重名模式

## 状态

Accepted (Implemented)（2026-07-17）

## 上下文

CodePilot 全栈基于 Effect-TS（见 ADR-004），所有 Service 使用 `Context.Tag("Name")<Self, Interface>()` 模式。`Context.Tag` 的标识符是**字符串字面量**，Effect 运行时以此字符串为 key 在 `Context` 注册表中定位服务实例。

### 问题：依赖方向倒置导致同一服务无法单向定义

包依赖方向为 `core → tool`（`@codepilot/core` 依赖 `@codepilot/tool`，反向不允许，否则循环依赖）。但实际场景中：

- **`@codepilot/tool` 的 `executor.ts`** 在工具执行路径上需要发出遥测/审计事件（`recordToolCall` / `recordSecurityBlock` / 审计 `log`）。
- **`@codepilot/core` 的 `telemetry/`** 才拥有真实实现（`TelemetryLive` + `AuditLogServiceLive`，后者写入 `audit_log` 表）。

`tool` 不能 import `core` 的 `TelemetryService` 类型，否则引入循环依赖。

### 现有方案：跨包重名字符串标识符

`tool` 与 `core` **各自定义同名 Tag**，靠运行时字符串匹配共享同一服务实例：

| Tag 字符串 | tool 侧定义 | core 侧定义 |
|-----------|-------------|-------------|
| `"TelemetryService"` | `packages/tool/src/telemetry.ts:25` — **最小子集接口**（3 方法：`recordToolCall` / `recordSecurityBlock` / `recordLlmCall`） | `packages/core/src/telemetry/service.ts:64` — **完整接口**（11 方法：含 `startSpan` / `incrementCounter` / `shutdown` 等） |
| `"AuditLogService"` | `packages/tool/src/telemetry.ts:50` — 最小 `log(event)` 接口 | `packages/core/src/telemetry/audit-log-service.ts:60` — 同名 `log(event)`，事件结构含更多可选字段 |

消费方（`packages/tool/src/executor.ts`）通过 `Effect.serviceOption(TelemetryService)` / `Effect.serviceOption(AuditLogService)` 读取：

```ts
const opt = yield* Effect.serviceOption(TelemetryService)
if (opt._tag === "Some") {
  yield* opt.value.recordToolCall({ name, durationMs, error })
}
// None 时 no-op，R 通道收敛为 never
```

当 `core` 装配 `TelemetryLive` / `AuditLogServiceLive` 时，`serviceOption` 返回 `Some`（运行时按字符串 `"TelemetryService"` 命中 core 装配的实例）；未装配时返回 `None`，所有遥测/审计调用静默 no-op，且 **`R` 通道为 `never`**——调用方无需在 Effect 依赖链上声明 `TelemetryService`，依赖传播保持干净。

### 脆弱点

1. **字符串拼写敏感**：若任一侧拼成 `"TelemetryService"` vs `"telemetryService"` vs `"TelemetrySvc"`，运行时 `serviceOption` 永远返回 `None`，**所有遥测/审计静默丢失，无任何错误信号**。TypeScript 编译期无法捕获字符串字面量不一致。
2. **接口兼容性需手动维持**：tool 侧接口必须是 core 侧接口的**结构化子集**（方法名一致、参数逆变兼容、返回类型协变兼容）。当前 `AuditLogEvent` 已存在字段差异：
   - tool 侧 `level: "info" | "warn" | "error"`（3 值，必填），`details: Record<...>`（必填）
   - core 侧 `level?: "debug" | "info" | "warn" | "error"`（4 值含 `debug`，可选），`details?: Readonly<Record<...>>`（可选），多 `sessionId?` / `workspaceRoot?`
   - 当前 tool → core 方向兼容（必填→可选、子集 union→超集 union、缺失可选字段）。但若 core 删方法、改方法签名、收窄返回类型，tool 侧运行时会崩而编译期无感知。
3. **重命名牵连**：core 侧重命名 Tag 字符串（如 `"TelemetryService"` → `"Telemetry"`)时，必须同步 tool 侧，否则静默失效。

### 当前事实

- `AGENTS.md` "Code Conventions" 节已规定 `Context.Tag` 标识符必须全项目唯一；本 ADR 记录的是该规则下的**有意例外**——为打破 `tool ↔ core` 循环依赖，对 `TelemetryService` / `AuditLogService` 两个特定 Tag 允许跨包重名共享。
- 该模式在 `codebase-cleanup-v1` 实施过程中被识别为需要固化的设计决策。

## 决策

**跨包 Context.Tag 重名共享是本项目的有意设计模式**，限定用于"被依赖包（如 `tool`）需要消费依赖包（如 `core`）才有的服务实现"且**无法通过正向依赖解决**的场景。

### 适用条件（必须同时满足）

1. 存在包间循环依赖约束，被依赖包无法 import 依赖包的 Service 类型。
2. 被依赖包对服务的消费是**可选的**（用 `Effect.serviceOption`，`None` 时 no-op，不阻断业务）。
3. 被依赖包侧定义的是依赖包侧接口的**结构化子集**（仅消费其中部分方法，且字段兼容）。
4. 两侧行为契约一致（同名方法语义相同，不会因实现差异产生歧义）。

### 当前确认的重名对

| Tag 字符串 | 消费方（最小接口） | 实现方（完整接口） | 消费方式 |
|-----------|-------------------|---------------------|---------|
| `"TelemetryService"` | `@codepilot/tool` (`executor.ts`) | `@codepilot/core` (`TelemetryLive`) | `Effect.serviceOption` + no-op fallback |
| `"AuditLogService"` | `@codepilot/tool` (`executor.ts`) | `@codepilot/core` (`AuditLogServiceLive`) | `Effect.serviceOption` + no-op fallback |

### 标识符命名约定

- Tag 字符串必须与实现方（core 侧）类名严格一致：`"TelemetryService"` ↔ `class TelemetryService`。
- 消费方（tool 侧）类名必须与字符串严格一致，且与实现方类名相同。
- **禁止**用别名/缩写/大小写变体绕过命名一致。

## 后果

### 优点

1. **打破循环依赖**：`tool` 无需 import `core` 即可在运行时共享 core 装配的遥测/审计实例，依赖图保持无环（`AGENTS.md` "Dependency Direction" 节）。
2. **零 Layer 转换成本**：无需在 core/cli 组合根写 `Layer.provide` 桥接两套 Tag，`Context` 注册表按字符串自动命中。
3. **R 通道干净**：消费方用 `Effect.serviceOption` + `None` no-op，Effect 依赖通道收敛为 `never`，不污染上游依赖链。
4. **渐进装配**：测试场景可不装配遥测 Layer，工具执行路径仍正常工作（no-op），降低测试夹具成本。

### 缺点 / 脆弱点

1. **静默失效**：字符串拼写不一致时无任何编译期/运行期错误，遥测/审计数据默默丢失。生产环境难以察觉。
2. **接口漂移风险**：core 侧接口变更（删方法、改签名、收窄返回类型）不会触发 tool 侧编译错误，可能在运行时崩溃或行为退化。
3. **重命名同步成本**：任一侧改 Tag 字符串必须双侧同步，且无编译器辅助。
4. **类型双源**：同一服务接口在两个包各定义一份，存在"哪份是真相源"的歧义（约定：**core 侧是真相源**，tool 侧是最小子集）。
5. **IDE 跳转混淆**：从 `TelemetryService` 跳定义可能跳到 tool 侧而非 core 侧实现，需开发者知晓此模式。

## 替代方案

### 方案 A：显式服务转换 Layer（不采用）

在 `core` 内建一个 `Layer`，把 `core` 的 `TelemetryService` 重新包装成 tool 侧独立的 Tag（如 `"ToolTelemetryService"`），通过 `Layer.provide` 注入。

- **优点**：编译期类型安全，无字符串匹配脆弱性；接口变更有编译器报错。
- **不采用理由**：
  1. 需在 `core` 引入对 tool Tag 的依赖（core 已经依赖 tool，技术上可行，但要在 core 内维护"桥接 Layer"代码）。
  2. 桥接 Layer 只做包装/转发，纯属模板代码，与 `Effect.serviceOption` + 字符串共享相比无功能增益。
  3. `cli/src/app.ts` 组合根需额外 `Layer.mergeAll` 桥接 Layer，增加组合根复杂度。
  4. `Effect.serviceOption` 的 `None` no-op 语义已足够满足"可选消费"需求，转换 Layer 反而强制要求装配。

### 方案 B：把 TelemetryService 上移到无依赖包（不采用）

新建 `@codepilot/telemetry` 独立包（0 @codepilot 依赖），tool 与 core 都从中 import。

- **优点**：单一真相源，无重名问题。
- **不采用理由**：
  1. `@codepilot/tool` 当前已是底层包（仅依赖 security），其下再插一层 telemetry 包打破现有包层次（`tool → security` 的叶层定位）。
  2. core 侧 `TelemetryService` 接口含 `TelemetryBackend` / `Span` / `MetricName` 等富类型，强耦合 OpenTelemetry 抽象，不适合塞进无依赖的小包。
  3. 当前只有 2 个 Tag 需要跨包共享，新建包的边界成本超过收益。
  4. `AuditLogService` 还依赖 `DrizzleDbService`（`@codepilot/db`），若上移则要么破坏 db 的零依赖定位，要么在 telemetry 包内重新抽象 db 接口——过度设计。

### 方案 C：移除 tool 侧遥测调用（不采用）

让 `executor.ts` 不发遥测事件，所有遥测由 core 的 `AgentLoop` 在更外层统一采集。

- **不采用理由**：工具执行路径的细粒度指标（每次 `recordToolCall` 的 `durationMs` / `error`）和审计事件（`tool.execute`）只有在 executor 内部才能精确捕获，外层补采会丢失精度且需重新打洞。

## 合规要求

### 接口兼容性测试（强制）

每个跨包重名 Tag 必须有一份**接口兼容性测试**，验证消费方侧接口是实现方侧接口的结构化子集。当前应覆盖：

1. **`TelemetryService` 兼容性**：tool 侧 3 方法（`recordToolCall` / `recordSecurityBlock` / `recordLlmCall`）的签名在 core 侧存在且参数/返回类型兼容。
2. **`AuditLogService` 兼容性**：tool 侧 `log(AuditLogEvent)` 的入参 `AuditLogEvent` 结构能被 core 侧 `log` 接受（字段兼容性：必填→可选、union 子集→超集）。
3. **字符串标识符一致性**：两侧 `Context.Tag("...")` 的字符串字面量严格相同（建议用 `Effect.serviceOption` 端到端测试：装配 core 的 Live，在 tool 的 executor 路径上验证 `Some` 命中）。

### 标识符命名约定（强制）

- 跨包重名 Tag 的字符串必须与双侧类名严格一致（`"TelemetryService"` ↔ `class TelemetryService`）。
- 新增跨包重名 Tag 必须在本 ADR"当前确认的重名对"表格登记，并补对应兼容性测试。
- 修改 core 侧接口（删方法 / 改签名 / 收窄返回类型）前，必须检查 tool 侧消费面是否受影响，并在同一 PR 内同步 tool 侧最小接口或更新兼容性测试。

### 单一真相源约定

- **core 侧是接口真相源**：tool 侧的最小接口必须注释为"core 侧接口的子集，兼容性见 ADR-011"。
- `packages/tool/src/telemetry.ts` 头部注释已声明此约束（"Context.Tag 标识符与 core 的 TelemetryService / AuditLogService 保持一致"），后续新增同类 Tag 须沿用此注释模式。

### 例外范围控制

- 本模式是 `AGENTS.md` "Context.Tag 标识符必须全项目唯一" 规则的**有意例外**，仅限本 ADR 登记的 Tag 对。
- 禁止擅自扩展到其他 Tag。新增跨包重名必须更新本 ADR 并经评审。

## 参考

- ADR-004: Effect-TS 全栈架构（`Context.Tag` 基础约定）
- `AGENTS.md` "Code Conventions" / "Boundaries" 节
- 实现位置：
  - `packages/tool/src/telemetry.ts`（消费方最小接口 + 注释说明）
  - `packages/core/src/telemetry/service.ts`（`TelemetryService` 完整接口 + `TelemetryLive`）
  - `packages/core/src/telemetry/audit-log-service.ts`（`AuditLogService` + `AuditLogServiceLive`）
  - `packages/tool/src/executor.ts`（`Effect.serviceOption` 消费模式）
