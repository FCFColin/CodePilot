# CodePilot 当前状态（单一真相源）

> **本文档为 CodePilot 项目的单一真相源，与代码状态保持同步；任何架构变更必须同步更新本文档。**
>
> **文档定位**: 描述项目当前真实状态（What is）。设计规范与决策理由见 `ARCHITECTURE.md`。

---

## §1 技术栈

| 层 | 技术 | 版本 | 关键 ADR |
|----|------|------|----------|
| 语言 | TypeScript + ESM（strict，ES2022） | 5.6 | ADR-004 |
| 主运行时 | Bun（包管理 + 测试） | ≥ 1.3 | ADR-003 |
| 副运行时 | Node.js（Electron sidecar） | ≥ 26 | ADR-003 / 005 |
| 函数式核心 | Effect-TS（Layer / Effect / Context / Schema / Stream / Ref / Queue） | 3.21 | ADR-004 |
| 数据库 | Drizzle ORM + libsql/SQLite | 0.45 / 0.17 | — |
| TUI 渲染 | OpenTUI + SolidJS（FFI 原生 → Bun native → fallback ANSI 三态自适应） | 0.4 / 1.9 | ADR-003 |
| 桌面外壳 | Electron（`utilityProcess.fork` 内嵌 sidecar） | 42+ | ADR-005 |
| 构建 / 测试 | tsup（ESM 输出）/ bun:test | 8.x / — | — |
| 可观测性 | 结构化日志 + SQLite audit_log（本地优先，无企业级遥测） | — | ADR-001 |

---

## §2 包结构

Bun workspace monorepo，`packages/*` 下 **11 个 TS 包 + 1 个独立 Python SDK**（共 12 个工作区条目）。

| 包 | 职责 | @codepilot 依赖 |
|--------|------|-----------------|
| `security` | sandbox / command filter / approval / SSRF / secret | 0 |
| `llm` | 9+ Provider 适配 (1 config-driven) + retryEffect (指数退避重试) + 统一类型（含 `ProviderResponse` 单一真相源） | shared |
| `tool` | 工具框架（仅框架）：types / registry / executor / service / schema / question / truncate | security |
| `db` | Drizzle ORM schema / migrations / DrizzleDbService | 0（仅外部） |
| `shared` | 跨端共享 UI 工具与类型：ui-types / types / props / utils / stream / diff | 0（仅 peer：solid-js） |
| `core` | 核心域：AgentLoop / session / provider / config / commands / git / hooks / subagent / context / memory / repomap / skill / plugin / telemetry / **全部工具实现** + **server 适配层** + **14 个 Schema 模块** | tool + llm + security + mcp + db + server |
| `mcp` | MCP 客户端 + MCP 工具实现 | tool + security |
| `cli` | CLI 入口：`app.ts` 组合根 + REPL + 参数解析 | core + llm + server + tui |
| `tui` | TUI 层：SolidJS 组件树 + OpenTUI 渲染器 + legacy-ui 降级 | shared |
| `desktop` | Electron 桌面外壳：main / preload + sidecar + renderer | core + llm + server + shared + db |
| `server` | 纯 HTTP 服务器框架（零 @codepilot 业务依赖）：原生 http + 手写路由 + SSE + Auth/CORS。业务能力通过 5 个本地 Service Tag 暴露，调用方通过 `createServer(layer)` 注入适配 Layer | 0（仅外部：effect） |
| `sdk-python` | Python SDK（独立，不在 TS 构建图内） | 0 |

**依赖方向（无循环依赖）**：

```
cli → core + llm + server + tui
desktop → core + llm + server + shared + db
core → tool + llm + security + mcp + db + server
tool → security
mcp → tool + security
llm → shared
db → (external only: drizzle-orm, libsql)
shared → (external only: solid-js peerDependency)
tui → shared
server → (external only: effect)
```

**关键边界**：
- 工具框架在 `@codepilot/tool`，**全部工具实现**在 `@codepilot/core/src/tools/`。`BuiltinToolsLayer` 定义在 `@codepilot/core/src/tools/`，**不在** `@codepilot/tool`。
- `ProviderResponse` 单一真相源在 `@codepilot/llm/src/types.ts`。
- 无向后兼容 shim — 直接导入（用 `@codepilot/db`，不是 `core/db`）。
- `@codepilot/server` 是纯 HTTP 框架；`server-adapter.ts`（在 core 内）负责把 core/db Service 桥接到 server 的 Service Tag。

---

## §3 ADR 索引

实际 ADR 文件位于 `docs/adr/`，共 11 份（ADR-001 ~ ADR-011），完整索引见 [`docs/adr/README.md`](adr/README.md)。

| 编号 | 标题 | 状态 |
|------|------|------|
| ADR-001 | 遥测后端分层策略——本地 Noop + desktop/server 允许 OTLP（SaaS 永禁） | Accepted (Implemented) |
| ADR-002 | Provider 流式接口使用 Effect.Stream + typed events | Accepted (Implemented) |
| ADR-003 | TUI 架构——OpenTUI + SolidJS | Accepted (Implemented) |
| ADR-004 | Effect-TS 全栈架构 | Accepted (Implemented) |
| ADR-005 | 桌面端策略——Electron | Accepted (Implemented) |
| ADR-006 | Effect v4 Beta 迁移评估（延后迁移） | Archived |
| ADR-007 | OpenTUI 0.4 终端能力支持评估 | Accepted (Implemented) |
| ADR-008 | 拆分 @codepilot/core 为多个领域子包 | Archived |
| ADR-009 | V1/V2 双轨工具收敛与 v2-bridge 占位修复 | Accepted (Implemented) |
| ADR-010 | TUI 插件体系与 UI kit 抽取评估 | Accepted (Implemented) |
| ADR-011 | 跨包 Context.Tag 重名模式 | Accepted (Implemented) |

---

## §4 关键文件位置索引

| 模块 | 实际路径 |
|------|----------|
| Drizzle Schema | `packages/db/src/schema.ts` |
| Security 层 | `packages/security/src/{sandbox,filter,approval,ssrf,evaluator,ruleset,secret}.ts` |
| Tool 框架 | `packages/tool/src/{executor,registry,service,types,schema}.ts` |
| Session | `packages/core/src/session/{store,types,checkpoint,status-service}.ts`（SessionStore 7 方法：append/list/get/update/delete/archive/restore） |
| Agent Loop | `packages/core/src/agent/`（`loop.ts` 主体，`run()` 返回 `Effect<Stream<AgentEvent>>`） |
| Context | `packages/core/src/context/{service,layer,types,tokenizer,strategies,compress-llm,provider-registry}.ts` |
| LLM Providers | `packages/llm/src/{openai-compat,provider,retry,retry-http,types}.ts` |
| CLI 组合根 | `packages/cli/src/app.ts` |

### V2 目录（codebase-deep-slim-v2 阶段 1-4 完成后已接入主流程）

| 模块 | 实际路径 |
|------|----------|
| V2 SessionRunner | `packages/core/src/session/runner/` |
| V2 SessionSnapshots | `packages/core/src/session/snapshot/` |
| V2 SystemContext | `packages/core/src/system-context/` |
| V2 Coordinator/Teammate | `packages/core/src/subagent/{coordinator,teammate}.ts` |
| V2 LLM Route | `packages/llm/src/route/` |
| V2 LLM Client | `packages/llm/src/client/` |
| V2 工具桥接 | `packages/core/src/tools/registry/`（`v2-bridge.ts` / `location-registry.ts` / `managed-file.ts`） |

**已删除模块（不再存在，请勿引用）**：`core/src/acp/`、`core/src/location/`、`core/src/pty/`、`core/src/event/`、`llm/src/protocol.ts`、`packages/session-ui/`、`core/src/provider/provider-layers-shared.ts`、`security/src/permission-v2.ts`、`security/src/permission-engine.ts`（详见 `AGENTS.md` "Deleted Modules" 节）。

**v3 瘦身新增删除（codebase-deep-slim-v3，2026-07-22）**：`core/src/tools/{ctx-inspect,notebook-edit,snip}.ts`、`core/src/provider/{side-query,failover}.ts`（core 副本）、`core/src/schema/lsp.ts`、`llm/src/adapter.ts`、`core/src/session/manager.ts`、`core/src/tools/multi-agent/`（整个目录：5 工具 + index + helpers）、`core/src/subagent/teammate.ts` 中 TaskStopRegistryService（文件保留）、`core/src/schema/tool-inputs.ts` 中 CtxInspect/Snip/NotebookEdit 三个 Input schema、`desktop/src/ui/theme/themes/` 下 30 个未导入 JSON 主题文件。

---

## §5 常用命令

| 命令 | 作用 |
|------|------|
| `bun run build` | 构建所有包（tsup，ESM 输出） |
| `bun run test` | 运行测试（bun:test） |
| `bun run lint` | 类型检查（`tsc --noEmit`，per-package） |
| `bun run dev` | 开发模式 |
| `bun run clean` | 清理产物 |

---

## §6 文档导航

| 文档 | 定位 |
|------|------|
| `ARCHITECTURE.md` | 设计规范（What & Why） |
| `docs/future-design.md` | 未实现的未来设计意图与已实现约束 |
| `docs/roadmap.md` | 项目路线图 |
| `docs/adr/` | 详细决策记录（001-011，共 11 份；索引见本文 §3） |
| `docs/{budgets,cli-reference,logging-policy,security-policy}.md` | 预算 / CLI 参考 / 日志 / 安全策略 |
| `docs/archive/error-handling-policy-python.md` | 错误处理策略（Python 时代遗留，已归档） |
| `AGENTS.md` | AI agent 工作规则（技术栈、命令、包结构、代码约定、边界） |
| `CONTRIBUTING.md` | 贡献指南 |

---

## §7 维护约定

**本文档为单一真相源，必须与代码状态同步。** 以下任一变更发生时，**必须同步更新本文档**对应章节：新增/删除/重命名 包或修改包间依赖方向（§2）、新增 ADR（§3）、升级核心技术栈版本（§1）、移动/重命名/删除关键文件或新增"已删除模块"条目（§4）、新增/修改常用命令（§5）、新增/删除项目级文档（§6）。

**维护原则**：
1. 任何 PR 若涉及上述变更，必须在同一 PR 中更新本文档。
2. 本文档只描述"当前真实状态"，不描述"计划中的未来状态"——后者属于 `docs/future-design.md`。
3. 文件路径必须经过文件系统验证存在；版本号必须与 `package.json` / `AGENTS.md` / ADR 实际内容一致。

---

## §8 瘦身历史摘要

`codebase-deep-slim-v1`（2026-07-18）+ `codebase-deep-slim-v2`（阶段 1-4 完成）累计：
- `packages/*/src/` 行数 169,264 → 122,029（**-27.9%**）；总行数 185,343 → 138,732（**-25.1%**）。
- 删除模块：`core/src/{auth,bridge,image,ide}/`、`core/src/session/{event-sourced,execution}/`、`core/src/agent/compaction.ts`、`core/src/agent/pipeline.ts` 中 LoopDetector + DOOM_LOOP_CONFIG、`core/src/layers/provider-layer.ts` 等。
- 合并工具：`bash.ts` + `power-shell.ts` → `shell.ts`；`fetch.ts` + `web_fetch.ts` → `fetch.ts`；`grep.ts` + `ripgrep.ts` → `grep.ts`。
- 合并 Provider：9 个 OpenAI 兼容 provider 薄 wrapper → 1 个 config-driven provider（`OPENAI_COMPAT_PRESETS`）。
- 删除 13 个未使用 UI 组件 + i18n 18 语言文件合并为单文件 `dictionaries.ts`。
- 验证：lint exit 0；test 4,787 pass / 27 skip / **0 fail**；build 全部成功。

### codebase-deep-slim-v3（2026-07-22，阶段 1-8 全部完成）

在 v1/v2 基础上继续瘦身，八阶段累计：

- **Phase 1（删除死代码）**：删除 8 个零引用源文件——`core/src/tools/{ctx-inspect,notebook-edit,snip}.ts`、`core/src/provider/{side-query,failover}.ts`（core 副本）、`core/src/schema/lsp.ts`、`llm/src/adapter.ts`、`core/src/schema/tool-inputs.ts` 中 CtxInspect/Snip/NotebookEdit 三个 Input schema；删除 `desktop/src/ui/theme/themes/` 下 30 个未导入 JSON 主题文件。
- **Phase 2（裁剪死导出）**：`agent/plan-mode-v2.ts` 裁为 stub（PlanStore 持久化层删除）；`agent/pipeline.ts` 237→140 行（删除 12 个死导出）；`session/manager.ts` 删除（V1 导出层仅测试使用）；`test-utils/fixtures.ts` 288→129 行（EvalRunner 删除）。
- **Phase 3（清理测试死代码）**：删除 `plan-mode-v2.test.ts`；编辑 8 个测试文件移除死代码引用；合并 TUI 重复测试为 `components.test.ts`（77 用例）。
- **Phase 4（合并重复）**：`tui/components/StatusBar.tsx` 提取 formatTokenCount 闭包为模块级函数；`core/src/schema/` 16→14 模块（subagent→agent、mcp→tool 合并）；`core/src/telemetry/` cost-types.ts + cost-service.ts → cost.ts；`core/src/index.ts` 移除 44 个零外部引用 re-export（169→109 行）。
- **Phase 5（删除低使用模块）**：删除 `core/src/tools/multi-agent/` 整个目录（5 工具 + index.ts + helpers.ts，零生产调用 + task_stop 生产崩溃 + 与 subagent 重叠）+ `__tests__/task-stop.test.ts`；`core/src/subagent/teammate.ts` 中 TaskStopRegistryService 删除（211→36 行，文件保留）；保留 `tui/src/renderers/fallback.ts`（Node<26 用户可达 + CI/测试依赖）。
- **Phase 6（拆分超 500 行文件）**：12 个源文件拆分为 30+ 个文件（全部 ≤ 500 行）；新增 re-export barrel 保持公共 API 不变。
- **Phase 7（文档同步）**：修复 `docs/budgets.md` / `ARCHITECTURE.md` / `docs/CURRENT-STATE.md` / `AGENTS.md` 与代码状态的漂移（路径引用、包数量 10→11、依赖方向补 llm→shared、已删模块清单）。
- **Phase 8（最终验证）**：
  - **LOC 变化**：src 84,778 → 80,509（**-5.0%**）；所有源文件 ≤ 500 非空行（spec 硬约束排除测试文件）。
  - **lint**：10/11 包 exit 0（tui 预存 shiki 模块缺失，非 v3 导致）。
  - **test**：v3 完成时 core 2,167 / desktop 610 / llm 367 / mcp 51 / shared 96 / security 172 / tool 68 / db 9 pass — 3,540 pass / 0 fail；当前 **4,080 pass / 26 skip / 0 fail**（cli/tui 因预存 `@opentui/solid/preload` 问题无法运行，lint 通过）。
  - **build**：10/11 包成功（llm 预存 undici 依赖问题，非 v3 导致）。
  - **架构质量**：Effect-TS Layer/Service 模式（Context.Tag / Layer.effect / Layer.scoped）完整保留；Schema.TaggedError 错误模式保留；无循环依赖引入（walker-redirects.ts↔walker.ts 使用现有 ESM live-binding 模式）。
