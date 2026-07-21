# ADR-008: 拆分 @codepilot/core 为多个领域子包

## 状态

Proposed（待评审）— 部分证据已过时（深层 exports 已移除）

## 上下文

`@codepilot/core` 是当前 CodePilot CLI 仓库中的"上帝包"（god package），承载了 **23 个领域**：`layers`、`config`、`protocol`、`commands`、`agent`、`session`、`provider`、`subagent`、`hook`、`git`、`models`、`utils`、`runtime`、`db`、`context`、`memory`、`repomap`、`scheduler`、`skill`、`plugin`、`telemetry`、`schema`、`tools`，外加 `system-context` 与 `tool`（location-registry/managed-file 辅助模块）。

### 问题一：内部模块结构即公共 API
`packages/core/src/index.ts` 包含 **12 条以上的 `export *` 语句**，叠加 5 条 namespace 导出。`packages/core/package.json` 的 `exports` 字段曾直接暴露深层路径（`./subagent/service` / `./subagent/types`），意味着**内部目录布局本身就是对外契约**：任何对子目录的重命名、合并或迁移都会直接破坏外部消费者（`cli` / `desktop` / `tui` / `server`）的导入路径。

### 问题二：变更放大（Change Amplification）
任何一个领域的改动都会触发整个 `@codepilot/core` 的重新构建与版本发布；`core` 的 `package.json` 不得不声明所有领域的全部依赖（`simple-git`、`node-cron`、`tree-sitter-wasms`、`web-tree-sitter`、`@modelcontextprotocol/sdk` 等），即使某个消费者只想要 `session` 域，也会间接拉入 git / scheduler / tree-sitter 等无关依赖。

### 问题三：依赖方向模糊
`AGENTS.md` 声明 `core → tool + llm + security + mcp + db`，但 `core` 内部 23 个领域之间存在大量隐式耦合（例如 `agent/` 依赖 `session/runner`、`tools/` 依赖 `agent/context-epoch`、`subagent/` 依赖 `agent/` 与 `session/`），这些耦合被"全部塞进一个包"所掩盖，无法通过包边界显式表达。

## 决策

将 `@codepilot/core` 拆分为 **5 个领域子包**，并将跨领域的基础设施保留在原 `core`（可重命名为 `@codepilot/foundation`）：

1. **`@codepilot/agent`** — Agent 循环、LLM 适配、子代理编排（含 `agent/` + `subagent/`，可选 `session/runner/`）
2. **`@codepilot/session`** — 会话存储与生命周期管理（含 `session/` 存储部分）
3. **`@codepilot/context`** — 上下文组装、记忆、仓库地图（含 `context/` + `memory/` + `repomap/` + `system-context/`）
4. **`@codepilot/tools-impl`** — 全部内置工具实现（与 `@codepilot/tool` 框架配套）
5. **`@codepilot/integrations`** — Git / Hook / Scheduler / Skill / Plugin / Telemetry 等外部集成

剩余的 `layers` / `config` / `protocol` / `commands` / `runtime` / `schema` 作为跨领域基础设施保留在 `core`（或 `foundation`）。

## 备选方案

- **方案 A：维持现状，仅收紧导出（否决）**：无法解决依赖膨胀；无法解决并行开发冲突；显式导出只是"创可贴"，领域边界仍无强制力。
- **方案 B：完全拆分为 23 个微包（否决）**：包数量从 10 爆炸到 30+，维护成本过高；部分高内聚领域（`memory` + `repomap` + `context`）强行拆开会引入循环依赖；违反"主次分明、详略得当"原则。
- **方案 C：拆分为 5 个领域包（采纳）**：每个包对应一个清晰的业务能力域；包数量 10 → 15 增量可控；高内聚领域被合并为一包，避免循环依赖；允许增量迁移，通过兼容期 re-export 保证旧导入路径继续可用。

## 迁移策略

- **Phase 1**：创建新包骨架（`packages/agent/` / `packages/session/` / `packages/context/` / `packages/tools-impl/` / `packages/integrations/`），每个包配备 `package.json` / `tsconfig.json` / `tsup.config.ts` / `src/index.ts`（显式符号导出，不使用 `export *`）。将 `packages/core/src/<domain>/` 目录内容移动到对应新包的 `src/` 下。
- **Phase 2**：在 core 中保留兼容 re-export。`packages/core/src/index.ts` 改写为兼容 shim，re-export 各新包内容 + 保留横切关注点。同时移除 `package.json` 中的深层 `exports` 路径，改为只暴露 `"."`。
- **Phase 3**：更新所有消费者（`cli` / `desktop` / `tui` / `server`）的导入从 `@codepilot/core` 改为具体子包。每个消费者只拉入实际需要的子包，避免传递依赖膨胀。
- **Phase 4**：删除 core 的兼容 re-export。当所有消费者都已直接 import 自子包后，删除 `core/src/index.ts` 中的兼容 shim。
- **Phase 5**：core 的最终归宿——推荐方案 5a：彻底删除 core，重命名为 `@codepilot/foundation`，让包边界与领域边界严格对齐。

## 兼容期

- Phase 1–3 期间：`core/src/index.ts` 保留兼容 shim，旧代码可继续从 `@codepilot/core` 导入。
- 新代码规则：SHALL 直接从具体子包导入，禁止新增对 `@codepilot/core` 的导入。
- 兼容 shim 移除时机：Phase 4 完成后立即移除。
- 本 ADR 中的兼容 shim 是**有截止日期的过渡手段**，与 `AGENTS.md` 中"No backward compatibility shims"原则在最终状态下不冲突。

## 影响

**正面**：封装性恢复（每个子包的 `index.ts` 只导出有意公开的符号）；变更放大降低（修改 `@codepilot/integrations/git` 不再触发 `@codepilot/agent` 重新构建）；并行开发更顺；依赖聚焦（`@codepilot/agent` 不必声明 `simple-git` / `node-cron`）；包边界即依赖方向（编译期可检测循环依赖）；构建时间下降。

**负面**：包数量增加（10 → 15）；迁移工作量显著（23 个目录移动 + 数百处 import 路径更新）；短期构建时间可能持平或略增；跨包重构成本上升。

**中性**：总代码量不变，仅重新组织；Effect-TS 的 `Layer.mergeAll` 组合根仍在 `cli/src/app.ts`，不受包边界影响。

## 未决问题

- `@codepilot/db` 保持独立（叶子数据层，被 `session` / `context` / `integrations` 共享）
- `@codepilot/security` 保持独立（叶子依赖，被 `tool` / `llm` / `mcp` / 所有新包共享）
- `@codepilot/llm` 保持独立（叶子依赖，被 `agent` / `context` 共享）
- `@codepilot/mcp` 保持独立（依赖 `tool` + `security`，被 `tools-impl` 消费）
- `session/runner/` 归属倾向迁入 `@codepilot/agent`（与 loop 强耦合），需在 Phase 1 验证是否引入循环依赖
- `schema/` 若 `bridge-benchmark-gaps-v1` P1-10 已执行则归 `@codepilot/schema`；否则暂留 foundation

## 参考

- `docs/adr/004-effect-ts-architecture.md` — ADR-004
- `packages/core/src/index.ts` — 当前 `export *` 与深层 `exports` 路径的证据
- `packages/core/package.json` — 当前依赖清单与深层 `exports` 字段
- `AGENTS.md` — 包依赖方向、代码规范、边界约束
- `bridge-benchmark-gaps-v1` 规格 — P1-10（schema 独立化）与 P0-3（opaque Tool 重构）的协调对象
- `fix-architecture-debt-v1` 规格 — 本 ADR 的父规格（Task 9）
