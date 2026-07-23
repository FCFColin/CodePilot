# CodePilot CLI 删除/合并历史

本文件记录 codebase-deep-slim 系列重构中删除与合并的模块，从 AGENTS.md 迁出以保持主文件简洁。

## Deleted Modules (no longer exists)
- `core/src/acp/` — ACP protocol (deleted, zero external references)
- `core/src/location/` — Location abstraction (deleted, zero external references)
- `core/src/pty/` — PTY module (deleted, zero external references)
- `core/src/event/` — EventV2 persistence (deleted, zero external references)
- `llm/src/protocol.ts` — LLM Protocol abstraction (deleted, zero external references)
- `packages/session-ui/` — Session UI shared package (deleted, desktop has own shared/)
- `core/src/provider/provider-layers-shared.ts` — Unused shared metadata (deleted)
- `security/src/permission-v2.ts` — Permission V2 system (deleted, using evaluator+ruleset)
- `security/src/permission-engine.ts` — Permission Engine (deleted, using evaluator+ruleset)

### codebase-deep-slim-v1 新增删除/合并（2026-07-18）
- `core/src/auth/` — OAuth/Keychain/Auth/Mtls/CaCerts/AuthPortable 服务（删除，零引用）
- `core/src/bridge/` — PeerSession/TrustedDevice/WorkSecret/JwtUtils（删除，零引用）
- `core/src/image/` — ImageStoreService（删除，零引用，`shared/image/` 纯函数模块保留）
- `core/src/ide/` — IdeService/vscode-bridge/jetbrains diff（删除，零引用）
- `core/src/session/event-sourced/` — V1 event-sourced session（删除，V2 替代完成）
- `core/src/session/execution/` — V1 session execution（删除，V2 替代完成）
- `core/src/agent/compaction.ts` — V1 CompactionService（删除，`/compact` 命令迁移到 `snip-compaction`）
- `core/src/agent/pipeline.ts` 中 LoopDetector + DOOM_LOOP_CONFIG — 删除（V2 SessionRunner 取代，`pipeline.ts` 文件保留）
- `core/src/agent/plan-mode-v2.ts` — 裁剪至仅 PlanStore（tier/phase/PewterLedger 等增强部分删除，文件保留）
- `core/src/layers/provider-layer.ts` — FailoverProviderService（删除，与 `llm/src/failover.ts` 重复）
- 9 个 OpenAI 兼容 provider 文件（deepseek/openai/groq/lmstudio/mistral/together/grok/openrouter/azure）— 合并为 `openai-compat.ts` 配置表（`OPENAI_COMPAT_PRESETS`）
- `core/src/tools/builtin/bash.ts` + `power-shell.ts` — 合并为 `shell.ts`
- `core/src/tools/builtin/ripgrep.ts` — 合并入 `grep.ts`
- `core/src/tools/web_fetch.ts` — 合并入 `fetch.ts`
- `core/src/tools/builtin/bash-ast.ts` — re-export shim 删除（`bash.ts` 直接 import `bash-ast/`）
- `desktop/src/sidecar-entry-utils.ts` — 合并入 `sidecar-entry.ts`
- `desktop/src/ui/components/` 13 个组件 — avatar/badge/card/checkbox/dialog/icon-button/select/spinner/switch/tabs/tag/toast/tooltip（删除，零引用）
- `desktop/src/renderer/i18n/` 18 个语言文件 — 合并为单文件 `dictionaries.ts`

### codebase-deep-slim-v3 新增删除/合并（2026-07-22）
- `core/src/tools/ctx-inspect.ts` / `notebook-edit.ts` / `snip.ts` — 零引用死代码工具（删除）
- `core/src/provider/side-query.ts` / `failover.ts`（core 副本） — 与 `llm/src/failover.ts` 重复 / 零引用（删除）
- `core/src/schema/lsp.ts` — LSP schema（删除，LSP 模块已于 v1 移除）
- `core/src/schema/tool-inputs.ts` 中 CtxInspectInput / SnipInput / NotebookEditInput — 随对应工具删除
- `llm/src/adapter.ts` — LLM 旧适配器（删除，零引用）
- `core/src/session/manager.ts` — V1 导出层（删除，仅测试使用）
- `core/src/tools/multi-agent/` 整个目录 — 5 工具 + index.ts + helpers.ts（删除，零生产调用 + task_stop 崩溃 + 与 subagent 重叠）；`MultiAgentToolsV2Layer` 一并删除
- `core/src/subagent/teammate.ts` 中 TaskStopRegistryService — 随 multi-agent 工具集删除（211→36 行，文件保留）
- `core/src/schema/` 16→14 模块 — subagent→agent、mcp→tool 合并
- `core/src/telemetry/` cost-types.ts + cost-service.ts — 合并为 `cost.ts`
- `desktop/src/ui/theme/themes/` 30 个未导入 JSON 主题文件 — 删除
- `core/src/index.ts` — 移除 44 个零外部引用 re-export（169→109 行）
- `agent/plan-mode-v2.ts` 裁为 stub（PlanStore 持久化层删除）；`agent/pipeline.ts` 237→140 行（删除 12 个死导出）
- Phase 6：12 个超 500 行源文件拆分为 30+ 个文件（全部 ≤ 500 行）

### codebase-deep-slim-v4 (2026-07-22)
- `core/src/memory/claudemd-loader.ts` + `claude-discovery.ts` + `memdir/` — Claude 协议兼容死岛（~3,618 行）
- `core/src/commands/` — 整模块删除，CLI 已有独立实现（~1,193 行）
- `core/src/agent/plan-mode-v2.ts` — 空文件
- `core/src/agent/agent-registry.ts` — AgentRegistry 实现（~110 行）
- `llm/src/tls-config.ts` + `stream.ts` + `failover.ts` — 死模块（~862 行）
- `llm/src/circuit-breaker.ts` + `rate-limiter.ts` + `client/resilience.ts` + `resilience.ts` — 从未激活的熔断/限流（~350 行）
- `mcp/src/elicitation.ts` + `sandbox-proxy.ts` — 死模块（~399 行）
- `shared/src/stream.ts` + `props.ts` + utils.ts 6 函数 — 死代码（~321 行）
- `tui/src/ui-data/` — 整个目录（~590 行）
- `tui/src/components/` — 7 个零渲染组件（~965 行）
- `desktop/src/shared/file-tree/` + 4 个零渲染组件（~1,316 行）
- `scripts/publish.ts` — 死脚本（388 行）
- V1 ToolDefinition 对象 + V1 make*Tool 工厂 + llm-adapter 死函数（~431 行）
- globToRegex 三处实现统一、isPrivateHost 双重实现合并、ripgrep.ts 合并入 grep.ts
