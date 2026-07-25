# ToolV2 原生工具接口规范

> **状态**: 活跃（P1-C-1 建立）
> **适用范围**: `@codepilot/core/src/tools/` 下所有工具实现
> **关联 ADR**: [ADR-009 V1/V2 工具收敛](./adr/009-v1-v2-tool-convergence.md)

## 1. 背景与目标

CodePilot 工具系统经历了 V1 -> V2 的演进。V2 引入了 opaque `ToolV2<I, O>` 类型与
`Tool.make` 工厂，但早期迁移阶段所有工具通过 `makeV2FromLegacy` / `toolDefinitionToV2`
包装旧式 `ToolDefinition`，本质上仍是 V1 执行路径（`ToolContext` + 手动 `decodeInput`）。

本文档定义**原生 V2 工具实现模式**：直接实现 `ToolV2` 接口，不经过 `makeV2FromLegacy`，
execute 函数接收已解码输入与 `ToolCallContext`（V2 上下文），返回 `Effect`。

### 何时使用原生 V2

- **新增工具**：必须使用原生 V2（`Tool.make`）
- **简单工具迁移**：无复杂安全依赖的工具优先迁移（参考 `sleep` / `todo` / `glob` pilot）
- **复杂工具迁移**：依赖 `ToolContext` 全字段或 `SandboxService` 的工具，按 P2/P3 周期逐步迁移

### 何时不使用原生 V2

- 工具需要 `ManagedFiles` 集成（大输出写 Managed File）—— 暂时保留 `makeV2FromLegacy`
  包装（`managedFiles: true` 选项），直到 V2 原生 ManagedFiles API 落地
- 工具深度依赖 V1 `ToolContext.permissions` / `ToolContext.metadata` —— 待 V2 上下文扩展后再迁移

## 2. ToolV2 接口字段

`ToolV2<I, O>` 是 **opaque 类型**（unique symbol brand），外部仅暴露 `name`。
内部字段（input/output/execute 等）通过 `Tool.make` 构造、`Tool.settle` / `Tool.info` 消费。

### 2.1 构造配置：`ToolConfig<I, O>`

定义于 `packages/core/src/tool-framework/tool-def.ts`：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | 是 | 工具名，需匹配 `/^[A-Za-z][A-Za-z0-9_-]{0,63}$/` |
| `description` | `string` | 是 | 工具描述（供 LLM 理解用途） |
| `input` | `Schema.Schema<I, I, never>` | 是 | 输入 Schema（`Schema.decodeUnknown` 解码 unknown -> I） |
| `output` | `Schema.Schema<O, O, never>` | 是 | 输出 Schema（`Schema.encode` 验证 execute 返回值） |
| `structured` | `Schema.Schema<unknown, unknown, never>` | 否 | 结构化输出 Schema（预留，用于 `toStructuredOutput`） |
| `execute` | `(input: I, context: ToolCallContext) => Effect.Effect<O, ToolError, unknown>` | 是 | 执行函数（接收**已解码**输入） |
| `toModelOutput` | `(output: O) => unknown` | 否 | 模型输出投影（默认 identity） |
| `toStructuredOutput` | `(output: O) => Effect.Effect<unknown, ToolError>` | 否 | 结构化 payload 投影 |

### 2.2 执行上下文：`ToolCallContext`（V2）

V2 精简上下文，替代 V1 `ToolContext`：

| 字段 | 类型 | 必填 | V1 对应字段 |
|------|------|------|-------------|
| `sessionId` | `string` | 是 | `sessionID` |
| `requestId` | `string` | 是 | `toolCallID` |
| `location` | `string` | 否 | （预留多工作区） |
| `agentID` | `string` | 否 | `agentID`（缺失回退 `"unknown"`） |
| `messageID` | `string` | 否 | `messageID`（缺失回退 `"unknown"`） |
| `workdir` | `string` | 否 | `workdir`（缺失回退 `process.cwd()`） |

### 2.3 权限装饰器：`ToolPermission`

通过 `Tool.withPermission(tool, permission)` 附加，不耦合到工具定义本身：

| 字段 | 类型 | 说明 |
|------|------|------|
| `readonly` | `boolean` | 是否只读（不修改文件/状态） |
| `concurrencySafe` | `boolean` | 是否并发安全 |
| `requiresApproval` | `boolean` | 是否需要用户审批 |
| `sandboxLevel` | `'none' \| 'read' \| 'write' \| 'execute'` | 沙箱级别 |

## 3. Effect 集成方式

### 3.1 execute 返回类型

```ts
execute: (input: I, context: ToolCallContext) => Effect.Effect<O, ToolError, unknown>
```

- **成功通道**：`O`（execute 返回值，需符合 `output` Schema）
- **错误通道**：`ToolError`（`Schema.TaggedError` 联合类型，见 `tool-framework/types.ts`）
- **需求通道**：`unknown`（可依赖任意 Service，如 `SandboxService`）

### 3.2 错误处理

V2 工具使用 `ToolError` 工厂方法构造错误（与 V1 一致）：

```ts
import { ToolError } from '../tool-framework';

// 输入校验错误（通常由 Schema.decodeUnknown 自动产生，但业务校验需手动抛出）
yield* Effect.fail(ToolError.validation(name, "action=add requires 'content'"));

// 执行错误（如资源未找到）
yield* Effect.fail(ToolError.execution(name, `Todo not found: ${id}`));

// 权限错误（如沙箱拒绝路径）
yield* Effect.fail(ToolError.permission(name, `Path rejected by sandbox`));
```

### 3.3 Service 依赖

V2 工具可在 execute 内通过 `yield*` 消费 Effect Service（需求通道为 `unknown` 允许任意 Service）：

```ts
import { SandboxService } from '@codepilot/security';

execute: (input, ctx) =>
  Effect.gen(function* () {
    const sandbox = yield* SandboxService;  // 强依赖
    // ...
  }),
```

### 3.4 settle 执行流程

`Tool.settle(tool, { input }, context)` 内部流程：

1. `Schema.decodeUnknown(input)(call.input)` -> `I`（解码失败 -> `ToolValidationError`）
2. `execute(input, context)` -> `O`
3. `Schema.encode(output)(output)` -> 验证输出符合 Schema
4. 可选 `toStructuredOutput(output)`
5. `toModelOutput(output)`（默认 identity）

**关键差异**：V2 工具的 execute 接收**已解码**输入（`I`），无需手动 `decodeInput`。
V1 工具的 execute 接收 `unknown` 原始输入，需调用 `decodeInput(name, schema)(rawInput)`。

## 4. 原生 V2 工具代码示例

### 4.1 最简示例：sleep（无上下文依赖）

`packages/core/src/tools/sleep.ts` —— 已是原生 V2，作为参考模板：

```ts
import { Effect, Schema } from 'effect';
import { Tool, type ToolV2, textResult } from '../tool-framework';
import { SleepInput } from '../schema';

export const SleepToolV2: ToolV2<typeof SleepInput.Type, unknown> = Tool.make({
  name: 'sleep',
  description: 'Sleep for the given milliseconds, up to 60000. ...',
  input: SleepInput,
  output: Schema.Unknown,
  execute: (input) =>
    Effect.gen(function* () {
      yield* Effect.sleep(`${input.ms} millis`);
      return textResult(`Slept for ${input.ms}ms.`, { metadata: { ms: input.ms } });
    }),
});
```

要点：
- `output: Schema.Unknown` —— 通用输出 Schema，避免为每个工具设计独立 output schema
- `execute: (input) => ...` —— 未使用 context 参数（sleep 不需要工作目录），可省略第二参数
- `textResult(...)` —— 复用 V1 的 `ToolResult` 构造辅助函数（`ToolResult` 是 V1/V2 共享的输出类型）

### 4.2 带上下文依赖：glob（使用 workdir + SandboxService）

```ts
import path from 'node:path';
import { Effect, Schema } from 'effect';
import { Tool, type ToolV2, textResult, ToolError } from '../../tool-framework';
import { GlobInput } from '../../tool-framework';
import { SandboxService } from '@codepilot/security';
import { globToRegex, readDirSafe } from './_utils';

const DEFAULT_LIMIT = 1000;

const walk = (root: string, regex: RegExp, limit: number) =>
  Effect.gen(function* () {
    // ... 复用纯函数 walk 逻辑（无 context 依赖）
  });

export const GlobToolV2: ToolV2<typeof GlobInput.Type, unknown> = Tool.make({
  name: 'glob',
  description: 'Find files by glob pattern. ...',
  input: GlobInput,
  output: Schema.Unknown,
  execute: (input, ctx) =>
    Effect.gen(function* () {
      const workdir = ctx.workdir ?? process.cwd();
      const rawPath = input.path ?? workdir;
      const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(workdir, rawPath);
      const sandbox = yield* SandboxService;
      const pathCheck = yield* sandbox.validatePath(resolved, 'read').pipe(
        Effect.catchAll((e) => Effect.succeed({ isSafe: false, reason: e.message })),
      );
      if (!pathCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission('glob', `Path rejected by sandbox: ${pathCheck.reason}`),
        );
      }
      const matches = yield* walk(resolved, globToRegex(input.pattern), input.limit ?? DEFAULT_LIMIT);
      return textResult(matches.length === 0 ? 'No files found' : matches.join('\n'), {
        metadata: { root: resolved, pattern: input.pattern, count: matches.length },
      });
    }),
});
```

要点：
- **不导入 `makeV2FromLegacy`** —— 直接 `Tool.make`
- **不调用 `decodeInput`** —— 输入由 `Tool.settle` 自动解码
- **路径解析使用 `ctx.workdir`**（V2 `ToolCallContext`），而非 V1 `ToolContext.workdir`
- **沙箱校验直接调用 `SandboxService`**，不经过 V1 `guardPathWithSandbox`（后者接收 `ToolContext`）

## 5. 测试模式

### 5.1 测试 ToolV2 定义

```ts
import { Tool } from '../../tool-framework';
import { GlobToolV2 } from '../builtin/glob';

it('should be a valid ToolV2', () => {
  expect(GlobToolV2.name).toBe('glob');
  const info = Tool.info(GlobToolV2);
  expect(typeof info.description).toBe('string');
  expect(info.description.length).toBeGreaterThan(0);
  expect(info.inputSchema.type).toBe('object');
});
```

### 5.2 通过 Tool.settle 测试执行

```ts
import { Effect } from 'effect';
import { Tool, type ToolCallContext } from '../../tool-framework';

const ctx: ToolCallContext = {
  sessionId: 's1',
  requestId: 'r1',
  workdir: '/tmp/test-workspace',
};

it('should find files matching pattern', async () => {
  const either = await Effect.runPromise(
    Effect.either(Tool.settle(GlobToolV2, { input: { pattern: '*.ts' } }, ctx)),
  );
  expect(either._tag).toBe('Right');
});
```

### 5.3 提供 SandboxService mock

涉及沙箱的工具需在测试中提供 `SandboxService` Layer：

```ts
import { Layer } from 'effect';
import { SandboxService } from '@codepilot/security';

const SandboxTestLive = Layer.succeed(SandboxService, {
  validatePath: (_path, _op) => Effect.succeed({ isSafe: true, reason: '' }),
  // ... 其他方法 mock
});

const program = Tool.settle(GlobToolV2, { input: { pattern: '*.ts' } }, ctx);
const result = await Effect.runPromise(program.pipe(Effect.provide(SandboxTestLive)));
```

### 5.4 保留 V1 execute 单元测试

迁移期间 V1 `execute` 函数保留导出（向后兼容），其单元测试不变。
新增 V2 工具应补充 `Tool.settle` 路径的集成测试。

## 6. V1 ToolRegistry 适配层评估（P1-C-3）

### 6.1 现状

`makeToolRegistryFromV2`（`packages/core/src/agent/tool-registry-adapter.ts`）将 V2 `ToolV2[]`
桥接为 V1 `ToolRegistry` 接口（`get` / `list` / `filterByPolicy` / `formatToolsForLLM`），
内部构造 V1 `ToolDefinition` stub，execute 调用 `Tool.settle` 执行 V2 工具。

`ToolRegistry` 类型已是 V2 `SessionRunnerToolRegistry` 的别名（`loop-types.ts:41`），
结构等价，但所有实例仍由 `makeToolRegistryFromV2` 产生。

### 6.2 生产调用点（5 处）

| # | 文件 | 行 | 用途 |
|---|------|----|------|
| 1 | `packages/core/src/runtime.ts` | 206 | `createAppBase` 提取 basicToolRegistry（仅 builtin）供 SubAgentOrchestrator |
| 2 | `packages/cli/src/app.ts` | 181 | 提取完整 ToolRegistry 供 AgentLoop |
| 3 | `packages/cli/src/commands/server.ts` | 156 | 提取 basicToolRegistry（仅 builtin）供 SubAgentOrchestrator |
| 4 | `packages/cli/src/commands/server.ts` | 195 | 提取完整 ToolRegistry 供 AgentLoop |
| 5 | `packages/desktop/src/sidecar-layer.ts` | 69 | 桥接 V2 工具为 V1 ToolRegistry cache |

> 注：`tmp2.md` 记载为 4 处，实际核查为 5 处（`server.ts` 有 2 处调用）。
> 测试文件（`desktop/src/__tests__/*.test.ts`）另有 7 处调用，均为测试 setup，非生产路径。

### 6.3 消费者分析

`makeToolRegistryFromV2` 返回的 `ToolRegistry` 被以下消费者使用：

- **`AgentLoopConfig.toolRegistry`** -> SessionRunner 的 `formatToolsForLLM()` / `get()` 调用
- **`SubAgentOrchestrator`** -> 子代理的 basicToolRegistry（仅 builtin 工具）

两个消费者均通过 `ToolRegistry` 接口（`get` / `list` / `filterByPolicy` / `formatToolsForLLM`）
消费，**不直接访问 V1 `ToolDefinition` 内部字段**。`makeToolRegistryFromV2` 内部构造的
`ToolDefinition` stub 仅作为 `execute` 载体（调用 `Tool.settle`），无外部直接消费者。

### 6.4 结论与建议

**V1 `ToolRegistry` 无非桥接直接消费者**。所有 `ToolRegistry` 实例均由 `makeToolRegistryFromV2`
产生，消费者仅依赖接口方法（`get` / `list` / `filterByPolicy` / `formatToolsForLLM`），
这些方法已与 V2 `SessionRunnerToolRegistry` 结构等价。

**Deprecation timeline（目标: P3）**：

1. **P2**：将 `SessionRunner` 的 `formatToolsForLLM` / `get` 改为直接消费 `LocationRegistry`
   （V2 `ToolV2[]`），移除对 `ToolRegistry` 接口的依赖
2. **P2**：将 `SubAgentOrchestrator` 改为直接接收 `ToolV2[]`（builtin only），移除 basicToolRegistry 桥接
3. **P3**：删除 `makeToolRegistryFromV2` 及 `agent/tool-registry-adapter.ts`，删除 `ToolRegistry` 类型别名
4. **P3**：删除 5 个生产调用点的桥接代码，改为直接 `LocationRegistry.list()` 消费

**风险**：`ToolExecutorServiceLive`（`tool-framework/executor.ts`）通过 V1 `ToolRegistryService`
按 name 查找工具，调用 `def.execute(input, ctx)`。P3 删除前需确认 `ToolExecutorService` 路径
已迁移到 V2 `Tool.settle`，或已被 SessionRunner 的 V2 执行路径完全替代。
