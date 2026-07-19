# CodePilot 当前状态（单一真相源）

> **本文档为 CodePilot 项目的单一真相源，与代码状态保持同步；任何架构变更必须同步更新本文档。**
>
> **文档定位**: 描述项目当前真实状态（What is）。
> **与 ARCHITECTURE.md 的关系**: ARCHITECTURE.md 描述设计规范与决策理由（What & Why），本文档描述当前代码事实（What is）。两者共同维护项目架构真相；状态性事实以本文档为准。

---

## §1 技术栈

当前实际使用的技术栈（版本来源于 `package.json`、`AGENTS.md`、`docs/adr/`）：

| 层 | 技术 | 版本 | 用途 | 关键 ADR |
|----|------|------|------|----------|
| 语言 | TypeScript + ESM | 5.6（strict mode，ES2022 target） | 全栈语言，已完成从早期 Python 原型的迁移 | ADR-004 |
| 主运行时 | Bun | ≥ 1.3（`packageManager: bun@1.3.14`） | 主运行时 + 包管理 + 测试运行器 | ADR-003 |
| 副运行时 | Node.js | ≥ 26 | Electron sidecar 运行时（`node:ffi` 需 `--experimental-ffi`） | ADR-003 / ADR-005 |
| 函数式核心 | Effect-TS | 3.21（Layer / Effect / Context / Schema / Stream / Ref / Queue） | 全栈架构：服务定义、依赖注入、错误建模、流式处理 | ADR-004 |
| 数据库 | Drizzle ORM + libsql/SQLite | 0.45 / libsql 0.17 | 持久化层（Drizzle ORM schema + 迁移 + DrizzleDbService） | — |
| TUI 渲染 | OpenTUI + SolidJS | 0.4（@opentui/core + @opentui/solid）+ SolidJS 1.9 | 原生终端 UI（FFI 原生 → Bun native → fallback ANSI 三态自适应） | ADR-003 |
| 桌面外壳 | Electron | 42+ | 桌面端外壳（`utilityProcess.fork` 内嵌 sidecar） | ADR-005 |
| 构建工具 | tsup | 8.x | 各包构建（ESM 输出） | — |
| 测试 | bun:test | — | 单元/集成测试 | — |
| 可观测性 | 结构化日志 + SQLite audit_log | — | 本地优先，无企业级遥测后端 | ADR-001 |

---

## §2 包结构

CodePilot 采用 Bun workspace monorepo，`packages/*` 下 **11 个 TypeScript 包 + 1 个独立 Python SDK 叶节点**（共 12 个工作区条目）。包结构、npm 名、职责与依赖方向均与 `AGENTS.md` 一致：

| 包目录 | npm 名 | 职责 | @codepilot 依赖 |
|--------|--------|------|-----------------|
| `packages/security` | `@codepilot/security` | 安全：sandbox / command filter / approval / SSRF / secret | 0 |
| `packages/llm` | `@codepilot/llm` | LLM 适配层：15+ Provider 适配 + CircuitBreaker / RateLimiter + 统一类型（含 ProviderResponse） | 0 |
| `packages/tool` | `@codepilot/tool` | 工具框架（仅框架）：types / registry / executor / service / schema / question / truncate | security |
| `packages/db` | `@codepilot/db` | 数据库层：Drizzle ORM schema / migrations / DrizzleDbService | 0（仅外部：drizzle-orm、libsql） |
| `packages/shared` | `@codepilot/shared` | 跨端共享 UI 工具与类型：ui-types / types / props / utils / stream / diff（提取自原 tui/desktop 重复代码，diff 含 simple-lcs + hunk-based 两套策略） | 0（仅 peer：solid-js） |
| `packages/core` | `@codepilot/core` | 核心域：AgentLoop / session / provider / config / commands / git / hooks / subagent / context / memory / repomap / scheduler / skill / plugin / telemetry / protocol / **全部工具实现**（builtin + advanced + extended）+ **server 适配层**（`server-adapter.ts` 把 core/db Service 桥接到 server 的 Service Tag）+ **18 个 Schema 模块**（`core/src/schema/`） | tool + llm + security + mcp + db + server |
| `packages/mcp` | `@codepilot/mcp` | MCP 客户端 + MCP 工具实现 | tool + security |
| `packages/cli` | `@codepilot/cli` | CLI 入口：`app.ts` 组合根 + REPL + 参数解析 + 控制台显示 | core + llm + server + tui |
| `packages/tui` | `@codepilot/tui` | TUI 层：SolidJS 组件树 + OpenTUI 渲染器 + legacy-ui 降级 | shared |
| `packages/desktop` | `@codepilot/desktop` | Electron 桌面外壳：main / preload + sidecar + renderer | core + llm + server + shared + db |
| `packages/server` | `@codepilot/server` | 纯 HTTP 服务器框架（零 @codepilot 业务依赖）：原生 http + 手写路由 + SSE + Auth/CORS。业务能力通过 5 个本地 Service Tag（`ServerSessionStore` / `ServerAgentRunner` / `ServerConfigStore` / `ServerProviderRegistry` / `ServerToolRegistry`）暴露，调用方通过 `createServer(layer)` 注入适配 Layer | 0（仅外部：effect） |
| `packages/sdk-python` | —（独立，不在 TS 构建图内） | Python SDK | 0 |

**依赖方向（无循环依赖）**：

```
cli → core + llm + server + tui
desktop → core + llm + server + shared + db
core → tool + llm + security + mcp + db + server
tool → security
mcp → tool + security
db → (external only: drizzle-orm, libsql)
shared → (external only: solid-js peerDependency)
tui → shared
server → (external only: effect)
```

> **注**：`server` 是纯 HTTP 框架（零 @codepilot 业务依赖，仅外部依赖 `effect`）。业务能力通过 `server/src/services.ts` 定义的 5 个本地 Service Tag 暴露；`core/src/server-adapter.ts` 提供 `ServerAdapterLive` 把 core/db 的 `SessionStore` / `AgentLoopService` / `ConfigManager` / `LLMProviderRegistry` / `ToolRegistryService` / `DrizzleDbService` 桥接到这 5 个 Tag。调用方（`cli/src/commands/server.ts`、`desktop/src/sidecar-layer.ts`）在调用 `createServer(layer)` 前把 `ServerAdapterLive` merge 进 fullLayer。

**关键边界**：
- 工具框架在 `@codepilot/tool`，**全部工具实现**在 `@codepilot/core/src/tools/`（builtin/ + advanced + extended）。`BuiltinToolsLayer` 定义在 `@codepilot/core/src/tools/`，**不在** `@codepilot/tool`。
- `ProviderResponse` 单一真相源在 `@codepilot/llm/src/types.ts`。
- 无向后兼容 shim — 直接导入（用 `@codepilot/db`，不是 `core/db`）。
- `@codepilot/server` 是纯 HTTP 框架（零 @codepilot 业务依赖）；`server-adapter.ts`（在 core 内）负责把 core/db Service 桥接到 server 的 Service Tag，业务 Layer 通过 `createServer(layer)` 注入。

---

## §3 ADR 索引

实际 ADR 文件位于 `docs/adr/`，共 10 个（001-005、007-011；**006 缺失**），状态见下表：

| 编号 | 标题 | 状态 | 文件路径 |
|------|------|------|----------|
| ADR-001 | 遥测后端分层策略——本地 Noop + desktop/server 允许 OTLP（SaaS 永禁） | Accepted（2026-07-17 修订） | `docs/adr/001-no-enterprise-telemetry.md` |
| ADR-002 | Provider 流式接口使用 Effect.Stream + typed events | Accepted | `docs/adr/002-event-based-provider-streaming.md` |
| ADR-003 | TUI 架构——OpenTUI + SolidJS | Accepted | `docs/adr/003-tui-architecture.md` |
| ADR-004 | Effect-TS 全栈架构 | Accepted | `docs/adr/004-effect-ts-architecture.md` |
| ADR-005 | 桌面端策略——Electron | Accepted | `docs/adr/005-desktop-strategy.md` |
| ADR-007 | OpenTUI 0.4 终端能力支持评估 | Accepted | `docs/adr/007-opentui-terminal-capabilities.md` |
| ADR-008 | 拆分 @codepilot/core 为多个领域子包 | Proposed（待评审） | `docs/adr/008-core-package-split.md` |
| ADR-009 | V1/V2 双轨工具收敛与 v2-bridge 占位修复 | Accepted（保守推进） | `docs/adr/009-v1-v2-tool-convergence.md` |
| ADR-010 | TUI 插件体系与 UI kit 抽取评估 | Accepted（不抽取 `packages/ui/`） | `docs/adr/010-tui-plugin-and-ui-kit-extraction.md` |
| ADR-011 | 跨包 Context.Tag 重名模式 | Accepted（2026-07-17） | `docs/adr/011-cross-package-context-tag-sharing.md` |

---

## §4 关键文件位置索引

以下路径均已通过文件系统验证存在。修改任一模块时，请先定位此处的实际路径：

| 模块 | 实际路径 | 说明 |
|------|----------|------|
| **Drizzle Schema** | `packages/db/src/schema.ts` | 数据库表定义（单一真相源） |
| **Drizzle 迁移** | `drizzle/0000_talented_eternals.sql` | 初始迁移文件 |
| **Security 层** | `packages/security/src/sandbox.ts` | 沙箱路径校验（sandbox.validatePath） |
| | `packages/security/src/filter.ts` | 命令过滤器（CommandFilter） |
| | `packages/security/src/approval.ts` | 审批管理器（ApprovalManager） |
| | `packages/security/src/ssrf.ts` | SSRF 校验 |
| | `packages/security/src/evaluator.ts` | 权限评估器 |
| | `packages/security/src/ruleset.ts` | 规则集 |
| | `packages/security/src/secret.ts` | 密钥管理 |
| **Tool 框架** | `packages/tool/src/executor.ts` | 工具执行器 |
| | `packages/tool/src/registry.ts` | 工具注册表 |
| | `packages/tool/src/service.ts` | 工具服务 |
| | `packages/tool/src/types.ts` | 工具类型定义 |
| | `packages/tool/src/schema.ts` | 工具 schema |
| **Session** | `packages/core/src/session/store.ts` | SessionStore（7 方法，Drizzle ORM） |
| | `packages/core/src/session/manager.ts` | Session 管理器 |
| | `packages/core/src/session/types.ts` | Session 类型 |
| | `packages/core/src/session/checkpoint.ts` | Session 检查点 |
| | `packages/core/src/session/status-service.ts` | Session 状态服务 |
| **Agent Loop** | `packages/core/src/agent/` | AgentLoop 目录（共 9 个文件） |
| | `packages/core/src/agent/loop.ts` | AgentLoopService 主体（`run()` 返回 `Effect<Stream<AgentEvent>>`） |
| | `packages/core/src/agent/index.ts` | Agent 模块入口 |
| | `packages/core/src/agent/pipeline.ts` | 流水线（LoopDetector + DOOM_LOOP_CONFIG 已删除，V2 SessionRunner 取代） |
| | `packages/core/src/agent/event-bus.ts` | 事件总线 |
| | `packages/core/src/agent/llm-adapter.ts` | LLM 适配器 |
| | `packages/core/src/agent/tool-registry-adapter.ts` | 工具注册表适配器 |
| | `packages/core/src/agent/agent-registry.ts` | Agent 注册表 |
| | `packages/core/src/agent/plan-mode-v2.ts` | PlanStore（tier/phase/PewterLedger 等增强部分已删除，仅保留 PlanStore 持久化） |
| | `packages/core/src/agent/types.ts` | Agent 类型 |
| **Context** | `packages/core/src/context/service.ts` | Context 服务 |
| | `packages/core/src/context/layer.ts` | Context Layer |
| | `packages/core/src/context/types.ts` | Context 类型 |
| | `packages/core/src/context/tokenizer.ts` | Tokenizer |
| | `packages/core/src/context/strategies.ts` | 压缩策略 |
| | `packages/core/src/context/compress-llm.ts` | LLM 压缩 |
| | `packages/core/src/context/provider-registry.ts` | Provider 注册表 |
| **LLM Providers** | `packages/llm/src/anthropic.ts` | Anthropic Provider |
| | `packages/llm/src/openai.ts` | OpenAI Provider |
| | `packages/llm/src/provider.ts` | Provider 抽象 |
| | `packages/llm/src/failover.ts` | Failover |
| | `packages/llm/src/circuit-breaker.ts` | CircuitBreaker（熔断） |
| | `packages/llm/src/rate-limiter.ts` | RateLimiter（限流） |
| | `packages/llm/src/resilience.ts` | 韧性组合 |
| | `packages/llm/src/types.ts` | **ProviderResponse 单一真相源** |
| **CLI 组合根** | `packages/cli/src/app.ts` | 根 Layer 组装 + REPL |

### V2 目录（codebase-deep-slim-v2 阶段 1-4 完成后已接入主流程）

以下 9 个 V2 目录/文件已接入主流程（V2 SessionRunner 承担 8 个 provider 生产调用，V1 AgentLoop 保留 7 个 case 待后续收敛）：

| 模块 | 实际路径 | 说明 |
|------|----------|------|
| **V2 SessionRunner** | `packages/core/src/session/runner/` | V2 Session Runner（`index.ts` / `llm.ts` / `model.ts`） |
| **V2 SessionExecution** | `packages/core/src/session/execution/` | V2 SessionExecutionLocal（`index.ts` / `local.ts`） |
| **V2 SessionSnapshots** | `packages/core/src/session/snapshot/` | V2 Session 快照（`index.ts`） |
| **V2 SystemContext** | `packages/core/src/system-context/` | V2 SystemContext Registry（`builtins.ts` / `epoch.ts` / `index.ts`） |
| **V2 Coordinator** | `packages/core/src/subagent/coordinator.ts` | V2 Coordinator Service |
| **V2 Teammate** | `packages/core/src/subagent/teammate.ts` | V2 Teammate Service |
| **V2 LLM Route** | `packages/llm/src/route/` | V2 Route 四轴 LLM（`auth.ts` / `endpoint.ts` / `framing.ts` / `protocol.ts` / `index.ts`） |
| **V2 LLM Client** | `packages/llm/src/client/` | V2 LLM Client（`client.ts` / `generate-object.ts` / `service.ts` / `types.ts` / `index.ts`） |
| **V2 工具桥接** | `packages/core/src/tools/registry/` | V2 工具桥接：`v2-bridge.ts` / `location-registry.ts` / `managed-file.ts` / `index.ts`（core-internal-cleanup-v1 D6-A 从 `core/src/tool/` 合并至 `tools/registry/`） |

**已删除模块（不再存在，请勿引用）**：`core/src/acp/`、`core/src/location/`、`core/src/pty/`、`core/src/event/`、`llm/src/protocol.ts`、`packages/session-ui/`、`core/src/provider/provider-layers-shared.ts`、`security/src/permission-v2.ts`、`security/src/permission-engine.ts`（详见 `AGENTS.md` "Deleted Modules" 节）。

---

## §5 常用命令

来自 `AGENTS.md` 与 `package.json`（通过 `bun run --filter "*" <task>` 编排）：

| 命令 | 作用 |
|------|------|
| `bun run build` | 构建所有包（tsup，ESM 输出，`dependsOn: ^build`） |
| `bun run test` | 运行测试（bun:test，`dependsOn: build`） |
| `bun run lint` | 类型检查（`tsc --noEmit`，per-package） |
| `bun run dev` | 开发模式（`cache: false`，`persistent: true`） |
| `bun run clean` | 清理产物（dist/out/coverage） |

---

## §6 文档导航

项目其他文档及其定位：

| 文档 | 定位 |
|------|------|
| `ARCHITECTURE.md` | 设计规范（What & Why）——技术栈选型理由、核心设计原则、ADR 索引 |
| `docs/future-design.md` | 未实现的未来设计意图与已实现约束 |
| `docs/roadmap.md` | 项目路线图 |
| `docs/adr/` | 详细决策记录（001-005、007-011；006 缺失，见 §3） |
| `docs/budgets.md` | 预算 / 成本策略 |
| `docs/cli-reference.md` | CLI 参考手册 |
| `docs/error-handling-policy.md` | 错误处理策略 |
| `docs/logging-policy.md` | 日志策略 |
| `docs/security-policy.md` | 安全策略 |
| `AGENTS.md` | AI agent 工作规则（技术栈、命令、包结构、代码约定、边界） |
| `CONTRIBUTING.md` | 贡献指南 |

---

## §7 维护约定

**本文档为单一真相源，必须与代码状态同步。**

以下任一变更发生时，**必须同步更新本文档**对应章节：

| 变更类型 | 需更新的章节 |
|----------|--------------|
| 新增 / 删除 / 重命名 包 | §2 包结构表 + 依赖方向图 |
| 修改包间依赖方向 | §2 依赖方向图 |
| 新增 ADR | §3 ADR 索引 |
| 升级核心技术栈版本（TS / Effect-TS / Drizzle / OpenTUI / Bun / Node / Electron） | §1 技术栈表 |
| 移动 / 重命名 / 删除关键文件（schema / security / tool / session / agent / context / providers / CLI 组合根 / 迁移） | §4 关键文件位置索引 |
| 删除既有模块或新增"已删除模块"条目 | §4 已删除模块小节 |
| 新增 / 修改常用命令 | §5 常用命令 |
| 新增 / 删除项目级文档 | §6 文档导航 |

**维护原则**：
1. 任何 PR 若涉及上述变更，必须在同一 PR 中更新本文档。
2. 本文档只描述"当前真实状态"，不描述"计划中的未来状态"——后者属于 `docs/future-design.md`。
3. 文件路径必须经过文件系统验证存在，禁止写入未验证的路径。
4. 版本号必须与 `package.json` / `AGENTS.md` / ADR 实际内容一致。

---

## §8 瘦身历史（codebase-deep-slim-v1 2026-07-18 + codebase-deep-slim-v2 阶段 1-4 完成）

> 本节记录 `codebase-deep-slim-v1` spec 的最终瘦身结果。Spec 归档于 `.trae/specs/codebase-deep-slim-v1/`。

### 8.1 行数下降

| 指标 | 基线 | 完成 | 减少 | 降幅 |
|------|------|------|------|------|
| `packages/*/src/` 行数 | 169,264 | 122,029 | -47,235 | **-27.9%** |
| 外部测试行数（test / integration-test / e2e-test / test-utils） | 16,079 | 16,703 | +624 | +3.9% |
| **总行数** | **185,343** | **138,732** | **-46,611** | **-25.1%** |

v1 达成 P6 主目标（src ≤ 145,000 / 总下降 ≥ 15,000）；v2 阶段 1-4 进一步将 src 降至 122,029，已超额完成激进目标 src ≤ 135,000。

### 8.2 删除的模块（零引用）

- `core/src/auth/` — OAuth / Keychain / Auth / Mtls / CaCerts / AuthPortable 服务
- `core/src/bridge/` — PeerSession / TrustedDevice / WorkSecret / JwtUtils
- `core/src/image/` — ImageStoreService（`shared/image/` 纯函数模块保留）
- `core/src/ide/` — IdeService / vscode-bridge / jetbrains diff
- `core/src/session/event-sourced/` — V1 event-sourced session（V2 替代完成）
- `core/src/session/execution/` — V1 session execution（V2 替代完成）
- `core/src/agent/compaction.ts` — V1 CompactionService（`/compact` 命令迁移到 `snip-compaction`）
- `core/src/agent/pipeline.ts` 中 LoopDetector + DOOM_LOOP_CONFIG — V2 SessionRunner 取代
- `core/src/layers/provider-layer.ts` — FailoverProviderService（与 `llm/src/failover.ts` 重复）
- `desktop/src/sidecar-entry-utils.ts` — 合并入 `sidecar-entry.ts`
- `core/src/tools/builtin/bash-ast.ts` — re-export shim 删除（`bash.ts` 直接 import `bash-ast/`）

### 8.3 合并的工具

- `bash.ts` + `power-shell.ts` → `shell.ts`
- `fetch.ts` + `web_fetch.ts` → `fetch.ts`
- `grep.ts` + `ripgrep.ts` → `grep.ts`
- `_utils.ts`（`globToRegex` + `readDirSafe`）+ `_ssrf.ts`（SSRF / URL 校验）样板提取

### 8.4 合并的 Provider

9 个 OpenAI 兼容 provider 薄 wrapper（deepseek / openai / groq / lmstudio / mistral / together / grok / openrouter / azure）合并为 1 个 config-driven provider（`OPENAI_COMPAT_PRESETS` 配置表）。

### 8.5 删除的 UI 组件

`desktop/src/ui/components/` 中 13 个未使用组件：avatar / badge / card / checkbox / dialog / icon-button / select / spinner / switch / tabs / tag / toast / tooltip。

### 8.6 i18n 合并

`desktop/src/renderer/i18n/` 18 个语言文件合并为单文件 `dictionaries.ts`。

### 8.7 类型与协议简化

- `TokenUsage` / `MessageRole` / `SecretStr` 等重复类型统一到 `@codepilot/shared` 或 `@codepilot/security`
- `llm/src/route/protocol.ts` 739 → 134 行（拆分为 4 个 protocol 文件 + 注册表）
- `llm/src/failover.ts` 改用 `CircuitBreaker`；`resilience.ts` 桶文件压缩至 ~37 行
- `core/src/index.ts` + `core/src/agent/index.ts` 中 14 个 `export *` 替换为显式导出

### 8.8 零缺陷验证（P6）

| 验证项 | 结果 |
|--------|------|
| lint（全 11 包） | exit 0，零错误零警告 |
| test | 4,787 pass / 27 skip / **0 fail** / 0 error |
| build（全 11 包） | 全部成功 |
