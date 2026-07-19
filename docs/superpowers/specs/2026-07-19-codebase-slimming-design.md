# CodePilot CLI 代码库瘦身设计文档

> **日期**: 2026-07-19
> **目标**: 解决所有预存错误/警告/失败，系统性瘦身代码库，同时完善 Plugin 和 Question 功能
> **基线**: tsc --noEmit 零错误、4,578 测试中 4,546 通过（6 失败均为已知基础设施问题）

---

## 1. 现状诊断

### 1.1 代码量分布

| 包 | 产品代码行 | 测试行 | 总行数 | 占比 |
|----|----------|--------|--------|------|
| `@codepilot/core` | 36,441 | 25,013 | 61,454 | **46%** |
| `@codepilot/desktop` | 13,843 | 5,860 | 19,703 | 15% |
| `@codepilot/tui` | 11,197 | 5,499 | 16,696 | 13% |
| `@codepilot/llm` | 6,287 | 2,847 | 9,134 | 7% |
| `@codepilot/cli` | 6,618 | 2,411 | 9,029 | 7% |
| 其余 6 个包 | 12,472 | 4,247 | 16,719 | 12% |
| **总计** | **86,858** | **45,877** | **132,735** | 100% |

### 1.2 核心问题

`@codepilot/core` 是一个 61,454 行的巨型单体，包含：
- 全部 tool 实现（46 个文件，9,646 行）
- agent loop + session runner（V1/V2 双轨）
- 18 个 Schema 模块（899 行）
- subagent 协调（2,802 行，含 902 行死代码）
- context/memory/repomap 子系统（5,718 行）
- hook/plugin/scheduler/skill（4,127 行）
- provider failover（与 llm 包重复）

### 1.3 预存错误清单

#### 编译错误
- **0**（tsc --noEmit 全部通过）

#### 测试失败（6 个）
| # | 文件 | 测试名 | 原因 | 修复方案 |
|---|------|--------|------|---------|
| 1 | `core/src/hook/__tests__/hook.test.ts` | `builtin/lint > should return pass for...` | 写入 `/tmp/`（Linux 路径，Windows 不存在） | 改用 `os.tmpdir()` |
| 2 | `core/src/hook/__tests__/hook.test.ts` | `builtin/lint > should skip when result...` | 同上 | 同上 |
| 3 | `core/e2e-test/cli-flow.test.ts` | 全局 | `adaptLLMProvider` 已从 core/index.ts 删除，但 import 仍存在 | 迁移到 V2 或删除过时测试 |
| 4 | `cli/src/__tests__/llm-adapter.test.ts` | 全局 | 同上 | 同上 |
| 5 | `desktop/src/__tests__/sidecar-e2e.test.ts` | 全局 | 同上 | 同上 |
| 6 | `desktop/src/__tests__/sidecar-rpc.test.ts` | 全局 | 同上 | 同上 |

#### 功能未接线
| 功能 | 现状 | 目标 |
|------|------|------|
| **Plugin 系统** | 基础设施完整（registry/manifest/validation/host），但未接入生产 Layer，无实际插件加载 | 完整实现：接入 Layer + /plugin install 命令 + 配置文件加载 |
| **Question 孤儿文件** | `core/src/utils/question.ts` 是冗余 re-export（3 行），测试通过此路径导入 | 删除孤儿文件，修正测试 import 路径 |

---

## 2. 执行策略

### 2.1 分析方法论

对每个瘦身候选项，按以下流程操作：

```
发现 → 验证引用 → 评估风险 → 决策 → 执行 → 验证
```

1. **发现**: 通过搜索、grep、AST 分析定位候选代码
2. **验证引用**: 在整个 monorepo 中搜索所有导入/引用，确认是否真正未使用
3. **评估风险**: 判断删除/合并是否可能影响运行时行为
4. **决策**: 安全删除 / 需要迁移 / 保留 / 进一步调查
5. **执行**: 编辑文件，运行 `bun run lint` + `bun run test`
6. **验证**: 确认零新增编译错误、零新增测试失败

### 2.2 执行阶段

| 阶段 | 内容 | 风险 | 预估减行 |
|------|------|------|---------|
| **Phase 0** | 修复预存错误（6 个测试失败） | 低 | ~0 |
| **Phase 1** | 安全删除死代码/孤儿代码 | 低 | ~2,500 |
| **Phase 2** | 模块级评估与清理（context, repomap, hook 等） | 中 | ~1,000-2,000 |
| **Phase 3** | 架构合并与类型统一 | 中 | ~500-800 |
| **Phase 4** | V1 遗留清理 | 高 | ~500-700 |
| **Phase 5** | Plugin 系统完整实现 | 中 | +新增代码 |
| **Phase 6** | Question 功能清理与修正 | 低 | ~0 |

---

## 3. Phase 0: 修复预存错误

### 3.1 修复 Windows `/tmp/` 路径问题

**文件**: `packages/core/src/hook/__tests__/hook.test.ts`

**问题**: 测试直接使用 `/tmp/` 硬编码路径，在 Windows 上不存在。

**修复**: 将 `/tmp/` 替换为 `path.join(os.tmpdir(), ...)`。

```typescript
// Before
const tmpFile = '/tmp/test-lint-unsupported.txt'

// After
import { tmpdir } from 'os'
import { join } from 'path'
const tmpFile = join(tmpdir(), 'test-lint-unsupported.txt')
```

**影响**: 2 个测试用例。

### 3.2 修复 `adaptLLMProvider` 导入断裂

**涉及文件**:
1. `packages/core/e2e-test/cli-flow.test.ts`
2. `packages/cli/src/__tests__/llm-adapter.test.ts`
3. `packages/desktop/src/__tests__/sidecar-e2e.test.ts`
4. `packages/desktop/src/__tests__/sidecar-rpc.test.ts`

**问题**: `adaptLLMProvider` 在 `codebase-deep-slim-v2` 阶段从 `core/src/index.ts` 导出中删除，但这 4 个测试文件仍 import 它。

**修复方案**:
- 逐个检查 4 个测试文件的测试目标
- 如果测试验证的是 V1 适配器行为（已废弃）→ 删除过时测试
- 如果测试验证的是通用 LLM 适配逻辑 → 迁移到 V2 `makeRunnerProvider`
- 如果测试验证的是 sidecar RPC 通信（与 LLM 适配无关）→ 移除 LLM 适配部分，保留 RPC 测试

**影响**: 4 个测试文件。

---

## 4. Phase 1: 安全删除（低风险）

### 4.1 删除 TeammateService（~902 行）

**文件**: `packages/core/src/subagent/teammate.ts`

**证据**:
- 文件内注释: "TODO(evaluate for removal, P3-3 2026-07-17): TeammateService 当前无生产消费者"
- 全量搜索: 仅 Layer 注册（`runtime.ts`、`sidecar-layer.ts`）和测试文件引用
- 生产代码中零调用 `create`/`send`/`broadcast`/`run`/`stop`/`list`

**操作**:
1. 删除 `teammate.ts` 中 TeammateService 的实现（保留 ActiveTrackerService、SubagentRegistryService、TaskStopRegistryService 如果被 coordinator.ts 使用）
2. 从 `runtime.ts` 和 `sidecar-layer.ts` 中移除 TeammateService 的 Layer 注册
3. 从 `subagent/index.ts` 中移除 TeammateService 的 re-export
4. 删除对应测试文件（如果有独立的 teammate 测试）

**验证**: `bun run lint` + `bun run test` 通过。

### 4.2 删除孤儿文件 `core/src/utils/question.ts`（3 行）

**文件**: `packages/core/src/utils/question.ts`

**证据**: 3 行 re-export shim，`QuestionLive` 已直接从 `core/src/index.ts` 导出。

**操作**:
1. 删除 `packages/core/src/utils/question.ts`
2. 修正 `packages/core/src/utils/__tests__/question.test.ts` 的 import 路径：从 `../question` 改为 `@codepilot/tool`
3. 检查 `packages/core/src/constants.ts` 中的 `QUESTION_MAX_ATTEMPTS = 100` 是否与 `tool/src/question.ts` 中的常量重复，如是则删除 core 版

**验证**: `bun run lint` + `bun run test`。

### 4.3 删除 `tool/src/schema.ts` 中重复 Schema（~80 行）

**文件**: `packages/tool/src/schema.ts`

**重复 Schema（tool 版本未被任何生产代码消费）**:
- `PowerShellInput` + `PowerShellInputType`（lines 299-310, 476）
- `EnterPlanModeInput` + `EnterPlanModeInputType`（lines 313-317, 477）
- `ExitPlanModeInput` + `ExitPlanModeInputType`（lines 320-324, 478）
- `NotebookEditInput` + `NotebookEditInputType`（lines 284-296, 475）

**操作**: 从 `tool/src/schema.ts` 中删除这些定义。检查 `@codepilot/tool` 的 `index.ts` 是否 re-export 了这些类型，如是则一并删除。

**验证**: `bun run lint` 确认无消费者报错。

### 4.4 删除 tools/ 中 root↔builtin 重复文件（~477 行）

**重复文件**:
| 文件 | root 版行数 | builtin 版行数 | 说明 |
|------|-----------|--------------|------|
| `api.ts` | 330 | 330 | 完全重复 |
| `parser-loader.ts` | 73 | 73 | 完全重复 |
| `regex-fallback.ts` | 37 | 37 | 完全重复 |

**操作**:
1. 确认 builtin 版是权威版本（被 V2 Layer 注册使用）
2. 确认 root 版无独立消费者
3. 删除 root 版
4. 如有 root 版的独立 import，改为 import builtin 版

**验证**: `bun run lint` + `bun run test`。

### 4.5 删除 `@codepilot/core` 未使用的 package.json 依赖

**候选**:
| 依赖 | 版本 | 证据 |
|------|------|------|
| `@effect/schema` | 0.75.5 | core/src/ 中零 import（effect 自带 Schema） |
| `@effect/platform` | 0.96.2 | core/src/ 中零 import |
| `@effect/platform-node` | 0.107.0 | core/src/ 中零 import |
| `@modelcontextprotocol/sdk` | 1.29.0 | core/src/ 中零 import（使用在 @codepilot/mcp 中） |

**操作**:
1. 检查是否有间接依赖（peer dependency 要求）
2. 如确认未使用，从 `packages/core/package.json` 中删除
3. 运行 `bun install` 更新 lockfile
4. 运行 `bun run build` + `bun run test` 确认

**风险**: 如果某个包通过 `node_modules` 解析隐式依赖这些包，删除后可能运行时崩溃。需仔细验证。

### 4.6 删除 v2-adapter.ts 中注释掉的代码

**文件**: `packages/llm/src/v2-adapter.ts`（lines 177-179）

```typescript
// const routeEff = configToRoute(config);
// if (routeEff === null) return v1Path(config);
```

**操作**: 删除这 3 行注释。

---

## 5. Phase 2: 模块级评估与清理

### 5.1 评估 context providers 使用情况

**文件**: `packages/core/src/context/` 中的 6 个 provider

| Provider | 文件 | 行数 | 待验证 |
|----------|------|------|--------|
| web | `web.ts` | 149 | 是否被 context service 调用？ |
| directory | `directory.ts` | 141 | 同上 |
| file | `file.ts` | 118 | 同上 |
| diff | `diff.ts` | 115 | 同上 |
| git | `git.ts` | 109 | 同上 |
| search | `search.ts` | 181 | 同上 |

**操作**: 在 `context/service.ts` 和 `context/layer.ts` 中搜索这些 provider 的注册点，确认哪些是活跃的。未使用的 provider 可以删除。

### 5.2 评估 repomap 模块

**文件**: `packages/core/src/repomap/`（~1,009 行，含 ~400 行 PageRank 实现）

**待验证**:
1. `RepoMapService` 是否在生产层中注册？
2. `repomap` tool 是否被注册到 V2 Layer？
3. PageRank 实现是否必要，还是可以用更简单的排名替代？

### 5.3 评估 hook 类型精简空间

**文件**: `packages/core/src/hook/types.ts`（418 行）

**操作**: 交叉检查 `types.ts` 中定义的 hook event type 与 `registry.ts`/`factories.ts`/`stop-hooks.ts` 中实际 dispatch 的事件，识别未实现的事件类型。未实现的事件类型可以精简。

---

## 6. Phase 3: 架构合并与类型统一

### 6.1 合并 failover 实现

**现状**:
- `core/src/provider/failover.ts`（505 行）: 完整 failover，含 health check、resilience chain、backpressure
- `llm/src/failover.ts`（180 行）: 简化版 failover

**操作**:
1. 分析 core 版相对于 llm 版的增量功能（backpressure、health check intervals、resilience chain）
2. 将增量功能合并到 `llm/src/failover.ts` 中
3. 删除 `core/src/provider/failover.ts`
4. 更新 core 中的 import 指向 `@codepilot/llm`

**风险**: 中等。需确保合并后的行为与合并前完全一致。

### 6.2 统一 `decodeInput` 函数

**现状**:
- `tool/src/utils.ts`: 同步版本，英文错误信息
- `core/src/utils.ts`: 异步版本（Either），中文错误信息

**操作**:
1. 创建统一的 `decodeInput(input, schema, options?)` 函数
2. options 支持 `{ language: 'en' | 'zh' }` 或类似参数
3. 或者：统一使用一种语言（推荐英文，与 tool 包保持一致）
4. 更新所有 30+ 调用点

### 6.3 统一 `guardPathWithSandbox` 函数

**现状**:
- `tool/src/utils.ts`: 使用 SandboxService（Effect 服务）
- `core/src/utils.ts`: 简单 path traversal 检查

**操作**: 分析两个版本的使用场景，决定是否合并为一个参数化版本。

### 6.4 统一 ChatMessage 类型

**现状**:
- `shared/src/types.ts`: 完整版（10 字段：thinking, isStreaming, usage, error 等）
- `tui/src/components/MessageList.tsx`: 精简版（6 字段）

**操作**:
1. 让 tui 的 `MessageList.tsx` 从 `@codepilot/shared` 导入 `ChatMessage`
2. 如果 tui 不需要某些字段，可以在组件内部忽略（TypeScript 允许）
3. 删除 tui 中的本地 `ChatMessage` 定义

### 6.5 统一 ToolCallInfo 类型

**现状**:
- `shared/src/types.ts`: 完整版（6 字段含 durationMs, error）
- `desktop/src/renderer/context/Agent.tsx`: 本地版（5 字段）

**操作**: 让 desktop 的 `Agent.tsx` 从 `@codepilot/shared` 导入 `ToolCallInfo`，删除本地定义。

---

## 7. Phase 4: V1 遗留清理

### 7.1 迁移 CLI/Desktop 到 V2 LLMClient

**现状**:
- `cli/src/app.ts`: 构建 V1 `Provider`，传给 `AgentLoopConfig`
- `desktop/src/llm-adapter.ts`: 类似构造

**操作**:
1. 在 CLI 和 Desktop 中使用 `makeRunnerProvider`（V2 路径）替代 `adaptLLMProvider`
2. 更新 `AgentLoopConfig` 类型，移除 V1 `Provider` 字段
3. 删除 `core/src/agent/llm-adapter.ts` 中的 V1 部分（~130 行）

### 7.2 删除 V1 流解析器

**文件**: `packages/llm/src/stream.ts`

**待删除**:
- `parseOpenAIStream`（line 74-77, @deprecated）
- `parseAnthropicStream`（line 199-201, @deprecated）

**前置条件**: 确认无生产代码调用这些函数（仅 V1 provider 使用）。

### 7.3 删除 V1 `Provider` 接口

**文件**: `packages/core/src/agent/loop.ts`（lines 69-81）

**前置条件**: CLI/Desktop 已迁移到 V2 路径。

---

## 8. Phase 5: Plugin 系统完整实现

### 8.1 现状

Plugin 基础设施已完整实现但未接线：

| 组件 | 文件 | 行数 | 状态 |
|------|------|------|------|
| 类型定义 | `plugin/types.ts` | 404 | 完整 |
| 服务接口 | `plugin/service.ts` | 182 | 完整（3 个 Tag: PluginRegistryService, PluginHostService, PluginService） |
| 注册表实现 | `plugin/registry.ts` | 426 | 完整（PluginRegistryLive, PluginHostLive, PluginServiceLive, PluginLive） |
| Manifest Schema | `plugin/manifest.ts` | 77 | 完整 |
| 验证逻辑 | `plugin/validation.ts` | 120 | 完整 |
| 测试 | `plugin/__tests__/` | 838 | 完整（42+ 测试全部通过） |

**未接线的证据**:
- `createAppBase()` 不包含 `PluginLive`
- 零生产代码调用 `PluginService.load()`/`execute()`/`PluginHostService.initialize()`
- `/plugin install` 命令是 UI shell，打印"插件安装功能待实现"
- 零插件 manifest 文件存在

### 8.2 实现计划

#### Step 1: 接入生产 Layer

在 `core/src/runtime.ts` 的 `createAppBase()` 中添加 `PluginLive`：

```typescript
// 在 servicesLayer 组装中添加
const servicesLayer = Layer.mergeAll(
  // ... 现有 services ...
  PluginLive,  // 新增
)
```

同时在 `core/src/index.ts` 中导出完整的 plugin API（当前仅导出 `PluginRegistryService` Tag）。

#### Step 2: 实现插件配置加载

在 `core/src/config/` 中扩展配置 schema，支持 `plugins` 字段：

```typescript
// 在 config schema 中添加
plugins: Schema.optional(Schema.Array(Schema.Struct({
  path: Schema.String,          // 插件路径（本地文件或 npm 包名）
  enabled: Schema.optional(Schema.Boolean),  // 默认 true
  config: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),  // 插件自定义配置
})))
```

在 config 加载流程中，读取 `plugins` 配置并调用 `PluginService.load()` 加载每个插件。

#### Step 3: 实现 `/plugin` CLI 命令

完善 `cli/src/commands/mcp.ts` 中的 `/plugin` 命令组：

| 子命令 | 功能 | 实现方式 |
|--------|------|---------|
| `/plugin list` | 列出已加载的插件 | 从 `PluginRegistryService` 获取注册列表 |
| `/plugin install <path>` | 安装并加载插件 | 调用 `PluginService.load(path)`，验证 manifest，注册到 registry |
| `/plugin uninstall <name>` | 卸载插件 | 从 registry 移除，调用 `PluginService.unload(name)` |
| `/plugin info <name>` | 查看插件详情 | 从 registry 获取 manifest + capabilities |

#### Step 4: 验证端到端流程

1. 创建一个示例插件（minimal plugin manifest + module）
2. 通过 `/plugin install` 加载
3. 确认插件的 hook（如 `transform_system_prompt`）在 agent loop 中被调用
4. 运行完整测试套件确认无回归

### 8.3 插件与 Skill 的关系

当前 `skill/` 模块有 `asPluginTransform()` 方法可以将 skill 桥接为 plugin manifest，但从未被调用。实现 plugin 系统后：

- **Skill**: 轻量级、markdown-based、内置的扩展机制（已有 6 个 bundled skills）
- **Plugin**: 重量级、JS/TS module-based、用户可安装的扩展机制（本次实现）
- **桥接**: 未来可以通过 `asPluginTransform()` 让 skill 以 plugin 的形式被加载，但这不是本次的范围

---

## 9. Phase 6: Question 功能清理与修正

### 9.1 现状

Question 功能**已完整工作**：

| 组件 | 文件 | 状态 |
|------|------|------|
| QuestionService Tag | `tool/src/question.ts:66` | 完整 |
| QuestionLive 实现 | `tool/src/question.ts` (276 行) | 完整（consoleRead + consolePrint + 渲染 + 解析） |
| makeQuestionLayer 工厂 | `tool/src/question.ts` | 完整（支持自定义 print/read） |
| ask_user_question tool | `core/src/tools/ask-user-question.ts` (173 行) | 完整（单选/多选） |
| createAppBase 集成 | `core/src/runtime.ts:239` | 已接入 |
| 测试 | `core/src/utils/__tests__/question.test.ts` (328 行) | 全部通过 |

### 9.2 清理操作

1. **删除孤儿文件**: `core/src/utils/question.ts`（3 行 re-export shim）
2. **修正测试 import**: `core/src/utils/__tests__/question.test.ts` 从 `../question` 改为 `@codepilot/tool`
3. **合并重复常量**: `core/src/constants.ts` 中的 `QUESTION_MAX_ATTEMPTS = 100` 与 `tool/src/question.ts` 中的 `MAX_QUESTION_LENGTH = 2000` 是不同常量，保留各自用途。但检查是否有其他重复。

---

## 10. 测试策略

### 10.1 每个 Phase 的验证流程

```
编辑文件
  ↓
bun run lint (tsc --noEmit)  → 必须零错误
  ↓
bun run test                 → 不得新增失败
  ↓
手动检查 diff               → 确认无误删
```

### 10.2 特别关注的测试

- `hook.test.ts`: Phase 0 修复后需确认 Windows 兼容
- `subagent/` 测试: Phase 1 删除 TeammateService 后需确认
- `plugin/` 测试: Phase 5 实现后需扩展测试覆盖端到端流程
- `provider/` 测试: Phase 3 合并 failover 后需确认
- `question.test.ts`: Phase 6 修正 import 后需确认

---

## 11. 预估效果汇总

| 阶段 | 操作 | 预估行数变化 | 累计净变化 |
|------|------|------------|-----------|
| Phase 0 | 修复 6 个测试失败 | ~0 | ~0 |
| Phase 1 | 删除死代码、孤儿、重复、未用依赖 | -2,500 | -2,500 |
| Phase 2 | 模块级评估清理（context, repomap, hook） | -1,000~-2,000 | -3,500~-4,500 |
| Phase 3 | 架构合并、类型统一 | -500~-800 | -4,000~-5,300 |
| Phase 4 | V1 遗留清理 | -500~-700 | -4,500~-6,000 |
| Phase 5 | Plugin 系统完整实现 | +300~500（新增） | -4,200~-5,500 |
| Phase 6 | Question 清理 | -5 | -4,205~-5,505 |

**保守预估**: 净减少 ~4,200 行 (3.2%)
**乐观预估**: 净减少 ~5,500 行 (4.2%)

注：Phase 5 新增的 plugin 代码量取决于实现复杂度。Plugin 基础设施已存在，主要新增的是配置加载逻辑和 CLI 命令实现。

---

## 12. 不做的事情（明确排除）

1. **不拆分 core 包** — 虽然 core 是单体，但拆分需要大量接口重定义，风险高，不在本次范围
2. **不重构 Effect-TS 架构** — 84 个 Context.Tag 大部分是合理的，仅清理 subagent 簇
3. **不删除测试覆盖率高的模块** — 即使代码量大，如有活跃测试则保留
4. **不改变公共 API** — 所有变更仅影响内部实现（plugin API 是新增，不是变更）
5. **不升级依赖版本** — 本次仅删除未使用的依赖，不升级现有依赖
6. **不删除 plugin 模块** — plugin 是要启用的功能，不是死代码
7. **不删除 question 功能** — question 功能已完整工作，仅清理孤儿 re-export
