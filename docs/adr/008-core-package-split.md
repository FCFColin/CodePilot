# ADR-008: 拆分 @codepilot/core 为多个领域子包

## 状态

Proposed（待评审）— 部分证据已过时（深层 exports 已移除）

## 上下文

`@codepilot/core` 是当前 CodePilot CLI 仓库中的"上帝包"（god package），承载了 **23 个领域**：`layers`、`config`、`protocol`、`commands`、`agent`、`session`、`provider`、`subagent`、`hook`、`git`、`models`、`utils`、`runtime`、`db`、`context`、`memory`、`repomap`、`scheduler`、`skill`、`plugin`、`telemetry`、`schema`、`tools`，外加 `system-context` 与 `tool`（location-registry/managed-file 辅助模块）。

### 问题一：内部模块结构即公共 API

`packages/core/src/index.ts` 目前包含 **12 条以上的 `export *` 语句**（覆盖 `context`/`memory`/`repomap`/`scheduler`/`skill`/`plugin`/`telemetry`/`tools`/`layers`/`config`/`commands`/`subagent`/`hook`/`session`/`runtime`），叠加 5 条 namespace 导出（`provider`/`models`/`agent`/`security`/`git`）和若干显式符号 re-export。

更严重的是 `packages/core/package.json` 的 `exports` 字段直接暴露了深层路径：

```json
"exports": {
  ".": { "import": "./src/index.ts", "types": "./src/index.ts" },
  "./subagent/service": { "import": "./src/subagent/service.ts", "types": "./src/subagent/service.ts" },
  "./subagent/types":   { "import": "./src/subagent/types.ts",   "types": "./src/subagent/types.ts" }
}
```

这意味着 **内部目录布局本身就是对外契约**：任何对 `subagent/`、`tools/`、`agent/` 等目录的重命名、合并或迁移都会直接破坏外部消费者（`cli` / `desktop` / `tui` / `server`）的导入路径。

### 问题二：变更放大（Change Amplification）

由于所有领域挤在同一包内：

- 任何一个领域的改动（例如 `tools/` 新增工具、`agent/` 调整 loop 实现）都会触发整个 `@codepilot/core` 的重新构建与版本发布
- `core` 的 `package.json` 不得不声明所有领域的全部依赖（`simple-git`、`node-cron`、`tree-sitter-wasms`、`web-tree-sitter`、`@modelcontextprotocol/sdk` 等），即使某个消费者（例如 `server`）只想要 `session` 域，也会间接拉入 git / scheduler / tree-sitter 等无关依赖
- 并行开发受限：多个工程师同时修改 `core` 时容易在 `index.ts` 的 re-export 顺序、符号冲突上产生 merge conflict

### 问题三：依赖方向模糊

`AGENTS.md` 声明 `core → tool + llm + security + mcp + db`，但 `core` 内部的 23 个领域之间存在大量隐式耦合（例如 `agent/` 依赖 `session/runner`、`tools/` 依赖 `agent/context-epoch`、`subagent/` 依赖 `agent/` 与 `session/`），这些耦合被"全部塞进一个包"所掩盖，无法通过包边界显式表达。

本 ADR 来源于 `fix-architecture-debt-v1` 规格的 Task 9，旨在为上述问题提供可执行的拆分方案。

## 决策

将 `@codepilot/core` 拆分为 **5 个领域子包**，并将跨领域的基础设施保留在原 `core`（可重命名为 `@codepilot/foundation`）：

1. **`@codepilot/agent`** — Agent 循环、LLM 适配、子代理编排
2. **`@codepilot/session`** — 会话存储与生命周期管理
3. **`@codepilot/context`** — 上下文组装、记忆、仓库地图
4. **`@codepilot/tools-impl`** — 全部内置工具实现（与 `@codepilot/tool` 框架配套）
5. **`@codepilot/integrations`** — Git / Hook / Scheduler / Skill / Plugin / Telemetry 等外部集成

剩余的 `layers` / `config` / `protocol` / `commands` / `runtime` / `schema` 作为跨领域基础设施保留在 `core`（或 `foundation`）。

## 备选方案

### 方案 A：维持现状，仅收紧导出（Status quo）

保留 `@codepilot/core` 作为单一巨型包，只把 `index.ts` 的 `export *` 改为显式符号导出，移除 `package.json` 中的深层 `exports` 路径。

**否决理由**：
- 无法解决依赖膨胀问题：`simple-git` / `node-cron` / `tree-sitter-wasms` 仍会被所有消费者间接拉入
- 无法解决并行开发冲突：所有领域仍在同一包内
- 无法通过包边界表达领域间依赖方向
- 显式导出只是"创可贴"，领域边界仍然没有强制力

### 方案 B：完全拆分为 23 个微包

将 23 个领域逐一拆为独立包（`@codepilot/agent` / `@codepilot/session` / `@codepilot/context` / `@codepilot/memory` / `@codepilot/repomap` / `@codepilot/git` / `@codepilot/hook` / `@codepilot/scheduler` / `@codepilot/skill` / `@codepilot/plugin` / `@codepilot/telemetry` / `@codepilot/schema` / ...）。

**否决理由**：
- 包数量从 10 爆炸到 30+，维护成本（`package.json` / `tsconfig.json` / `tsup.config.ts` / CHANGELOG）过高
- 部分领域高度耦合（`memory` + `repomap` + `context` 共同构成上下文组装链；`git` + `hook` + `scheduler` + `skill` + `plugin` + `telemetry` 都是外部集成），强行拆开会引入大量包间循环依赖
- `schema` 作为独立包已在 `bridge-benchmark-gaps-v1` 的 P1-10 中规划，其余领域没有单独成包的必要
- 违反"主次分明、详略得当"原则：把高内聚的领域群拆散反而增加认知负担

### 方案 C：拆分为 5 个领域包（采纳）

按业务聚合度划分为 5 个领域包 + 1 个基础设施包（详见下节）。

**采纳理由**：
- 每个包对应一个清晰的业务能力域（Agent 执行 / 会话管理 / 上下文组装 / 工具实现 / 外部集成）
- 包数量从 10 增至 15，增量可控
- 高内聚领域（`memory` + `repomap` + `context`）被合并为一包，避免循环依赖
- 与 `bridge-benchmark-gaps-v1` 的 `@codepilot/schema` 独立化计划兼容
- 允许增量迁移：通过兼容期 re-export 保证旧导入路径继续可用

## 详细拆分方案

### `@codepilot/agent`

- **迁入模块**：
  - `packages/core/src/agent/`（`loop.ts` / `loop-runner.ts` / `pipeline.ts` / `service.ts` / `llm-adapter.ts` / `tool-registry-adapter.ts` / `context-epoch.ts` / `overflow-recovery.ts` / `streaming-tool-executor.ts` / `compaction.ts` / `event-bus.ts` / `recovery.ts` / `stream-reducer.ts` / `system-prompt-engine.ts` / `agent-registry.ts` / `loop-helpers.ts` / `types.ts`）
  - `packages/core/src/subagent/`（`orchestrator.ts` / `service.ts` / `types.ts`）— 子代理编排与 Agent 循环强耦合，同迁
  - 可选：`packages/core/src/session/runner/`（`llm.ts` / `model.ts`）— 与 Agent 循环紧密绑定，建议一并迁入；`session/` 的存储部分留在 `@codepilot/session`
- **公共 API**：`AgentLoopService`、`AgentLoopLive`、`adaptLLMProvider`、`mapLLMEventToAgentEvent`、`makeToolRegistryAdapter`、`SubagentService`、`SubagentOrchestrator`、`ContextEpochService`、`OverflowRecovery`
- **依赖**：`@codepilot/llm`、`@codepilot/tool`、`@codepilot/security`、`@codepilot/session`（用于会话持久化）、`@codepilot/context`（用于上下文组装）

### `@codepilot/session`

- **迁入模块**：
  - `packages/core/src/session/`（`store.ts` / `manager.ts` / `status-service.ts` / `checkpoint.ts` / `types.ts` / `execution/` / `snapshot/`）
  - 注意：`session/runner/` 是否迁入 `@codepilot/agent` 见上节（建议迁入 agent，session 只保留存储/管理）
- **公共 API**：`SessionStore`、`SessionManager`、`SessionStatusService`、`SessionCheckpoint`
- **依赖**：`@codepilot/db`、`@codepilot/schema`

### `@codepilot/context`

- **迁入模块**：
  - `packages/core/src/context/`（`service.ts` / `layer.ts` / `provider-registry.ts` / `strategies.ts` / `tokenizer.ts` / `compress-llm.ts` / `providers/` 含 `file` / `directory` / `git` / `diff` / `search` / `web` 等上下文提供者）
  - `packages/core/src/memory/`（`service.ts` / `memdir/` / `claudemd-loader.ts` / `claude-discovery.ts` / `migrate.ts`）
  - `packages/core/src/repomap/`（`service.ts` / `parser.ts` / `pagerank.ts`）
  - `packages/core/src/system-context/`（`builtins.ts` / `epoch.ts`）
- **公共 API**：`ContextService`、`ContextLayer`、`MemoryService`、`RepomapService`、`SystemContextService`、`ContextProviderRegistry`
- **依赖**：`@codepilot/db`、`@codepilot/security`（web 上下文提供者需 SSRF 校验）、`@codepilot/llm`（用于 `compress-llm`）、`web-tree-sitter` / `tree-sitter-wasms`（repomap parser）

### `@codepilot/tools-impl`

- **迁入模块**：
  - `packages/core/src/tools/`（全部 31 个工具实现：`builtin/` 下的 `bash` / `edit` / `fetch` / `glob` / `grep` / `html-to-markdown` / `read` / `write`，以及 `ask-user-question` / `ctx-inspect` / `mcp` / `mcp-resources` / `memory` / `notebook-edit` / `plan-mode` / `plugin-registry` / `power-shell` / `repomap` / `skill` / `sleep` / `snip` / `subagent` / `task` / `todo` / `verify` / `web-browser` / `web_fetch` / `web_search` / `workflow` / `worktree`）
  - `packages/core/src/tool/`（`location-registry.ts` / `managed-file.ts` 辅助模块）
- **公共 API**：`BuiltinToolsLayer`、`AdvancedToolsLayer`、各工具的 `*Live` 实现与 `*Service` 接口
- **说明**：本包与 `@codepilot/tool`（仅含框架：`types` / `registry` / `executor` / `service` / `schema` / `question` / `truncate`）配套：`@codepilot/tool` 定义工具框架，`@codepilot/tools-impl` 提供具体工具实现
- **依赖**：`@codepilot/tool`、`@codepilot/security`、`@codepilot/mcp`、`@codepilot/agent`（`subagent` / `task` 工具需要 Agent 循环）、`@codepilot/context`（`memory` / `repomap` 工具需要对应服务）、`@codepilot/integrations`（`skill` / `git` 工具需要对应服务）

### `@codepilot/integrations`

- **迁入模块**：
  - `packages/core/src/git/`（`service.ts` / `commit-gen.ts`）
  - `packages/core/src/hook/`（`service.ts` / `registry.ts` / `enhanced.ts` / `builtin/git-commit.ts` / `builtin/lint.ts`）
  - `packages/core/src/scheduler/`（`service.ts` / `cron.ts`）
  - `packages/core/src/skill/`（`service.ts` / `bundled/`）
  - `packages/core/src/plugin/`（`service.ts` / `registry.ts` / `manifest.ts` / `scoped-runtime.ts` / `validation.ts`）
  - `packages/core/src/telemetry/`（`service.ts` / `audit-log-service.ts` / `cost-service.ts` / `trace-context.ts`）
- **公共 API**：`GitService`、`HookService`、`SchedulerService`、`SkillService`、`PluginService`、`PluginScopedRuntime`、`TelemetryService`、`AuditLogService`、`CostService`
- **依赖**：`@codepilot/db`、`@codepilot/security`、`simple-git`（git）、`node-cron`（scheduler）

### 保留在 `@codepilot/core`（或重命名为 `@codepilot/foundation`）

- **保留模块**：
  - `layers/`（`config-layer.ts` / `db-layer.ts` / `logger-layer.ts` / `provider-layer.ts`）— 跨领域 Layer 组装
  - `config/`（`service.ts` / `layer.ts` / `schema.ts` / `settings-merger.ts`）— 全局配置
  - `protocol/`（`protocol.ts` / `api-groups.ts` / `middleware.ts`）— 协议定义
  - `commands/`（`registry.ts` / `service.ts` / `types.ts`）— 命令注册框架
  - `runtime/`（`runtime.ts`）— 运行时入口
  - `schema/`（若 `bridge-benchmark-gaps-v1` P1-10 已执行，则迁移至独立 `@codepilot/schema`；否则暂留）
  - 顶层 `constants.ts` / `utils.ts` / `types.d.ts`
- **说明**：这些是跨领域横切关注点，被所有新包共享，保留在 foundation 中避免循环依赖

## 迁移策略

### Phase 1：创建新包骨架

为每个新包创建独立目录（`packages/agent/` / `packages/session/` / `packages/context/` / `packages/tools-impl/` / `packages/integrations/`），每个包配备：

- `package.json`（声明自身的 `name` / `exports` / `dependencies`）
- `tsconfig.json`（继承根 `tsconfig`）
- `tsup.config.ts`（构建配置）
- `src/index.ts`（按"显式符号导出"原则，不使用 `export *`）

将 `packages/core/src/<domain>/` 目录内容**移动**到对应新包的 `src/` 下。

### Phase 2：在 core 中保留兼容 re-export

`packages/core/src/index.ts` 改写为兼容 shim：

```ts
// 兼容期 re-export —— 新代码应直接 import 自具体子包
export * from "@codepilot/agent";
export * from "@codepilot/session";
export * from "@codepilot/context";
export * from "@codepilot/tools-impl";
export * from "@codepilot/integrations";

// 保留在 core 的横切关注点
export * from "./layers";
export * from "./config";
export * as protocol from "./protocol/protocol";
export * from "./commands";
export * from "./runtime";
```

同时移除 `package.json` 中的深层 `exports` 路径（`./subagent/service` / `./subagent/types`），改为只暴露 `"."`。

### Phase 3：更新所有消费者

将 `cli` / `desktop` / `tui` / `server` 的导入从 `@codepilot/core` 改为具体子包：

- `import { AgentLoopService } from "@codepilot/agent"`
- `import { SessionStore } from "@codepilot/session"`
- `import { ContextService } from "@codepilot/context"`
- `import { BuiltinToolsLayer } from "@codepilot/tools-impl"`
- `import { GitService } from "@codepilot/integrations"`

每个消费者只拉入实际需要的子包，避免传递依赖膨胀。

### Phase 4：删除 core 的兼容 re-export

当所有消费者（含 `tui` / `desktop` / `server`）都已直接 import 自子包后，删除 `core/src/index.ts` 中的 `export * from "@codepilot/agent"` 等兼容 shim。

### Phase 5：core 的最终归宿

二选一：

- **方案 5a**：删除 `@codepilot/core`，将其剩余的 `layers` / `config` / `protocol` / `commands` / `runtime` / `schema` 迁入新包 `@codepilot/foundation`
- **方案 5b**：保留 `@codepilot/core` 作为聚合 barrel（仅 re-export foundation 内容 + 各子包），便于一次性 import；但这会重新引入"聚合包"问题，**不推荐**

推荐 **5a**：彻底删除 core，重命名为 `@codepilot/foundation`，让包边界与领域边界严格对齐。

## 兼容期

- **Phase 1–3 期间**：`core/src/index.ts` 保留 `export * from "@codepilot/agent"` 等兼容 shim，旧代码可继续从 `@codepilot/core` 导入
- **新代码规则**： SHALL 直接从具体子包导入（例如 `import { AgentLoopService } from "@codepilot/agent"`），禁止新增对 `@codepilot/core` 的导入
- **兼容 shim 移除时机**：Phase 4 完成后立即移除，避免长期维护两套导入路径
- 注意：本 ADR 中的兼容 shim 是**有截止日期的过渡手段**，与 `AGENTS.md` 中"No backward compatibility shims — direct imports only"原则在最终状态下不冲突；过渡期内允许存在，但必须在 Phase 4 清除

## 与 `bridge-benchmark-gaps-v1` 的协调

- **bridge P1-10（独立 `@codepilot/schema` 包）**：可作为本拆分的**首个提取**执行 — `schema` 是纯数据定义包，无运行时依赖，是最安全的先行拆分对象。本 ADR 的"保留在 foundation"分支已注明"若 P1-10 已执行则迁出"
- **bridge P0-3（opaque Tool 重构）**：不冲突 — P0-3 修改的是 `@codepilot/tool`（框架），本 ADR 拆出的是 `@codepilot/tools-impl`（实现），两者正交
- 执行顺序建议：先 P1-10（schema 独立）→ 再本 ADR Phase 1（5 个新包）→ 最后 P0-3（tool 框架重构）

## 影响

### 正面影响

- **封装性恢复**：每个子包的 `index.ts` 只导出有意公开的符号，内部模块布局不再是对外契约
- **变更放大降低**：修改 `@codepilot/integrations/git` 不再触发 `@codepilot/agent` 的重新构建
- **并行开发更顺**：不同领域的工程师在不同包内工作，`index.ts` 的 merge conflict 显著减少
- **依赖聚焦**：`@codepilot/agent` 不必再声明 `simple-git` / `node-cron` 等无关依赖；消费者按需拉取
- **包边界即依赖方向**：`agent → session` / `tools-impl → agent + context + integrations` 等方向通过 `package.json` 的 `dependencies` 显式表达，编译期可检测循环依赖
- **构建时间**：单包构建时间下降，整体构建时间可通过 turbo / nx 增量构建进一步优化

### 负面影响

- **包数量增加**：10 → 15 个包，`package.json` / `tsconfig.json` / `tsup.config.ts` 维护成本上升
- **迁移工作量**：估计显著（涉及 23 个目录移动 + 数百处 import 路径更新），但可通过 codemod 与 Phase 2 兼容期分摊
- **短期构建时间**：在 turbo 未引入前，整体构建时间可能持平或略增（多包各自构建有重复开销）
- **跨包重构成本**：原本同包内的重命名现在可能涉及多包发版

### 中性影响

- 总代码量不变，仅重新组织
- Effect-TS 的 `Layer.mergeAll` 组合根仍在 `cli/src/app.ts`，不受包边界影响

## 未决问题

- **`@codepilot/db` 是否合并进新包？** 建议保持独立 — 它是纯数据层，无 `@codepilot` 依赖，作为叶子包被 `session` / `context` / `integrations` 共享更清晰
- **`@codepilot/security` 是否保持独立？** 是 — 它是叶子依赖，被 `tool` / `llm` / `mcp` / 所有新包共享，必须独立
- **`@codepilot/llm` 如何处理？** 保持独立 — 同为叶子依赖，被 `agent` / `context`（compress-llm）共享
- **`@codepilot/mcp` 如何处理？** 保持独立 — 它依赖 `tool` + `security`，被 `tools-impl` 消费
- **`session/runner/` 归属？** 倾向迁入 `@codepilot/agent`（与 loop 强耦合），但需在 Phase 1 验证是否引入 `agent → session` 的循环依赖；若有循环，则 runner 留在 `@codepilot/session`
- **`schema/` 归属？** 若 `bridge-benchmark-gaps-v1` P1-10 已执行则归 `@codepilot/schema`；否则暂时保留在 foundation，待 P1-10 启动时再迁出

## 参考

- `docs/adr/001-no-enterprise-telemetry.md` — ADR-001
- `docs/adr/002-event-based-provider-streaming.md` — ADR-002
- `docs/adr/003-tui-architecture.md` — ADR-003
- `docs/adr/004-effect-ts-architecture.md` — ADR-004
- `docs/adr/005-desktop-strategy.md` — ADR-005
- `docs/adr/007-opentui-terminal-capabilities.md` — ADR-007
- `packages/core/src/index.ts` — 当前 12 条 `export *` + 深层 `exports` 路径的证据
- `packages/core/package.json` — 当前依赖清单与深层 `exports` 字段
- `AGENTS.md` — 包依赖方向、代码规范、边界约束
- `bridge-benchmark-gaps-v1` 规格 — P1-10（schema 独立化）与 P0-3（opaque Tool 重构）的协调对象
- `fix-architecture-debt-v1` 规格 — 本 ADR 的父规格（Task 9）
