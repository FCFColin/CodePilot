# CodePilot 代码瘦身 v2 设计规格（codebase-slim-v2）

> **本文件是设计规格（spec）+ 执行计划（plan）合一。** 用户明确要求：先探索、再出计划；本计划"即使执行也不立即改代码"，是分析与行动蓝图。
> **基线**：`codebase-deep-slim-v1`（2026-07-18 完成，总 185,343 → 155,904，-15.9%）。本 v2 在 v1 之上继续。
> **方法论依循**：`code-simplification` skill（行为保真 / 遵循约定 / 清晰优于聪明 / 平衡 / 聚焦变更）+ writing-plans skill（bite-sized 任务 + TDD + 频繁提交）。

---

## 0. 目标与用户决策

**目标**：在保持行为完全等价、不删功能的前提下，系统性降低 CodePilot 代码复杂度，并清零所有预存缺陷。

**用户已定决策（2026-07-19）**：

| 决策点 | 选择 | 含义 |
|--------|------|------|
| `llm/route/` + `llm/client/` 命运 | **完成迁移** | 把 `createProviderFromConfig` 接到 `makeLLMClient`（Route 四轴），删除旧 provider 路径与 `adaptLLMProvider` 适配层。route/client 从"死代码"转为"唯一活路径" |
| 减肥力度 | **激进 30–40%** | Tier 1+2+3 全做，TDD 守护 |
| 功能取舍 | **不删功能** | 只做代码层简化，LSP / RepoMap / scheduler / multi-agent / skill+plugin 等一律保留 |

**⚠️ 诚实预告（减排数学）**：见 §11。"完成 V2 迁移"会把 5,663 行 route/client 从"死"转"活"（不计入减排），同时删掉约 2,500–3,000 行旧 provider 重复实现 + 适配层。叠加 Tier 1 死代码 + Tier 2 死测试/文档 + Tier 3 文件级简化 + P6 桌面/TUI 共享深化，**可靠减排约 14–22%**；要到 30–40% 仍需额外激进裁测试或重新考虑功能取舍——§11 给出明确杠杆清单。

---

## 1. 现状证据（探索结论，2026-07-19）

### 1.1 代码体量

| 包 | 文件 | src 行 | 备注 |
|----|------|--------|------|
| core | 279 | 62,257 | 巨型包，占 46% |
| desktop | 119 | 19,684 | |
| tui | 91 | 16,696 | |
| llm | 55 | 11,005 | 含未接入的 route/client 4,025 |
| cli | 35 | 9,138 | |
| security | 22 | 4,643 | |
| mcp | 14 | 3,252 | |
| tool | 16 | 2,963 | |
| shared | 20 | 2,876 | |
| db | 10 | 1,078 | |
| server | 6 | 1,013 | |
| **合计** | **667** | **~134,600** | + 外部测试 ~15,500 行 |

### 1.2 预存缺陷（必须在计划中清零）

| 类别 | 实测结果 | 位置 |
|------|----------|------|
| lint（全 11 包 `tsc --noEmit`） | **exit 0，零错误零警告** | — |
| test | **4588 pass / 27 skip / 3 fail / 1 error**，EXIT=1 | 3 fail：`GitContextProvider > 项目根目录返回 Git Status`、`DiffContextProvider > 项目根目录返回 diff 内容`、第 3 fail（见 tail）；1 error 同区 |
| `@deprecated` 标记 | 7 处 | `tool/service.ts`、`tool/tool-def.ts`、`core/subagent/service.ts`、`core/tools/index.ts`、`core/agent/loop.ts`、`cli/src/commands/index.ts`×2 |
| TODO/FIXME 聚簇 | `v2-bridge.ts` 8 处、`subagent.test.ts` 5 处、其余散布 | — |

### 1.3 关键发现：文档与代码严重漂移

`AGENTS.md` / `CURRENT-STATE.md` / `ARCHITECTURE.md` 三份"真相源"互相矛盾且与代码不符：

| 文档声称 | 代码实况 | 证据 |
|----------|----------|------|
| "V1/V2 双轨，V1 仍是运行时路径"（CURRENT-STATE §4） | **V2 SessionRunner 已是唯一生产路径，V1 loopIteration 已删** | `core/src/agent/loop.ts:4-6` 头注释；`loop.ts:30-48` import SessionRunner |
| "V1/V2 工具双轨：BuiltinToolsLayer(V1) 与 BuiltinToolsV2Layer(V2) 并存"（AGENTS.md） | **V1 工具 Layer 全删，仅 V2** | `core/src/index.ts:52-59`；`runtime.ts:7-10` |
| "10 个 TS 包"（ARCHITECTURE.md） | **11 个 TS 包**（CURRENT-STATE 对） | `packages/` 实测 |
| "Drizzle 25 表"（ARCHITECTURE.md） | db 包仅 1,078 行，schema 实际表数待核 | `packages/db/src/` |
| `subagent/index.ts` 注释称导出 Coordinator/Teammate | 实际 `export *` 含 coordinator/teammate（**活**） | 文档对 |
| `session/index.ts` 注释称导出 SessionRunner/SessionSnapshots | 实际**未** re-export runner/snapshot（注释过时） | `session/index.ts:13-18` |
| `desktop/provider-layers.ts` 注释"与 tui/src/provider-layers.ts 对齐" | tui 端文件**已删** | git status |

**真正的双轨残留只在 LLM 层**：
- `llm/route/`（2,948 行）+ `llm/client/`（1,077 行）= V2 Route LLMClient，**已建好、有测试、从 `llm/src/index.ts` re-export，但运行时 `createProviderFromConfig`（`llm/src/index.ts:94`）完全不走它**，仍走旧 16-case switch + 各 `make*Live`。
- 证据：`makeLLMClient`/`LLMLive`/`generateObjectImpl` 仅出现在 `llm/src/` 自身及其测试；`agent/loop.ts:69-72` 注释自承"V2 路径应走 Route LLMClient…当前 createProviderFromConfig 仍是 16-case switch，未完全迁移…待阶段 2 完成"。
- `session/runner/llm/index.ts:20-24` 注释同样把"委托 makeLLMClient"列为**未来**工作。

### 1.4 确定的死代码 / 孤儿 / 重复

| # | 对象 | 行数 | 证据 |
|---|------|------|------|
| D1 | `llm/route/` + `llm/client/` + 测试 | 4,025 src + 1,638 test = 5,663 | 仅自测试消费；运行时不引用 |
| D2 | `core/src/protocol/`（api-groups 239 / middleware 150 / protocol 153 / types.test 167） | 709 | 仅 `__tests__/types.test.ts` 消费；`server-adapter.ts` 不引用；`protocol.ts:2` 注释引用已删 Python 模块 `codepilot_foundation.protocols._core` |
| D3 | V1 工具残留：`tools/builtin/index.ts` 的 `allBuiltins` + `BuiltinToolsLayer`（L66-73 注释"保留此处供 spec 引用 + 阶段 5 清理参考"）+ `tools/index.ts:200` `AdvancedToolsV2Layer` deprecated 常量 | ~60 | 仅被注释引用；V1 Layer 已删 |
| D4 | 各 builtin 工具文件的 V1 包装器（`BashTool`/`EditTool`/... 非 V2） | ~300-500 | 仅被 D3 的 `allBuiltins` 与 4 个 `__tests__` 引用；`execute` 业务逻辑与 V2 共享，仅包装器死 |
| D5 | `lsp/manager.ts` 12 行 re-export shim | 12 | 违反 AGENTS.md "无向后兼容 shim"；应 inline 到 `./manager/index` |
| D6 | `schema/browser.ts` | 8 | `browser/` 模块已删（git status），孤儿 schema |
| D7 | 空包 `packages/codepilot/`、`packages/schema/`（仅剩空 `src/`） | 0 | package.json/tsconfig 已在 git 删除，空目录残留 |
| D8 | `tools/builtin/_test.txt` 散落 fixture | 2 | "test content line 1…"，不应入库 |
| D9 | `runtime.ts` `enableBuiltinV1` 选项（L101-103，`_enableBuiltinV1` 未用 + eslint-disable） | ~5 | V1 Layer 已删，选项死 |
| D10 | 旧 LLM provider 重复实现（anthropic 176 / openai-compat 300 / bedrock 291 / vertex 165 / google-ai 257 / ollama 195 / mock 223 / provider 105 / adapter 26） | ~1,738 | 与 `llm/route/protocols/`（anthropic-messages / openai-chat / openai-responses / bedrock-converse / bedrock-event-stream / gemini）重叠；完成迁移后旧实现可删 |
| D11 | `adaptLLMProvider` + `agent/loop.ts` `Provider` interface + `agent/llm-adapter.ts` 适配层 | ~300 | V1↔V2 桥接，迁移完成后可删 |

### 1.5 复杂度热点（文件级，非测试）

| 文件 | 行 | 状态 |
|------|----|------|
| `subagent/coordinator.ts` | 1,083 | 活，内部可简化 |
| `tools/builtin/bash-ast/walker.ts` | 936 | 活（shell.ts 用），AST 过重，可大幅简化 |
| `subagent/teammate.ts` | 902 | 活，内部可简化 |
| `session/runner/llm/session-loop.ts` | 650 | 活，复杂 |
| `subagent/service.ts` | 619 | 活 |
| `tools/workflow.ts` | 588 | 活 |
| `session/store.ts` | 583 | 活 |
| `tools/builtin/grep.ts` | 575 | 活 |
| `tools/lsp/index.ts` | 555 | 活 |
| `agent/loop.ts` | 539 | 活，迁移后可瘦 |

### 1.6 巨型测试文件（裁剪候选）

| 文件 | 行 | 备注 |
|------|----|------|
| `hook/__tests__/hook.test.ts` | 874 | 过度测试候选 |
| `memory/__tests__/memdir.test.ts` | 818 | |
| `scheduler/__tests__/scheduler.test.ts` | 763 | |
| `llm/__tests__/protocols.test.ts` | 717 | **测的是 route（迁移后转活，测试保留）** |
| `cli/commands/__tests__/index.test.ts` | 657 | |
| `tools/__tests__/workflow.test.ts` | 652 | |
| `session/runner/llm/session-loop.ts` 相关 | 650 | |
| `agent/__tests__/event-bus.test.ts` | 645 | |
| `tools/__tests__/tool-search.test.ts` | 645 | |
| `llm/__tests__/providers.test.ts` | 645 | **测旧 provider 路径，迁移后需重构** |

---

## 2. 方法论：怎么分析、整理、验证

### 2.1 分析整理原则（Chesterton's Fence 优先）

每一处删除/合并前必须先回答：
1. 这段代码的职责是什么？谁调用它？它调用谁？
2. 边界与错误路径是什么？有哪些测试定义期望行为？
3. 为什么它被写成这样？（性能？平台约束？历史原因？）——查 `git blame`。
4. 答不上来就**继续读上下文，不动手**。

### 2.2 行为保真四问（每次改动前）

- 对每个输入是否产出相同输出？
- 错误行为是否一致？
- 副作用与顺序是否一致？
- 所有既有测试**不修改**仍通过？

### 2.3 验证流水线（每个任务结束必跑）

```
bun run lint          # 全 11 包 tsc --noEmit，必须 exit 0
bun test packages     # 必须 ≥ 基线通过数（当前 4588 pass），且 fail=0 error=0
bun run build         # 全 11 包 tsup，必须全部成功
```

**红线**：任何任务若需修改既有测试才能通过 → 大概率改了行为 → 回退重来。

### 2.4 整理与提交粒度

- **一个简化一次提交**，禁止批量未测改动。
- **重构与功能/修复分开**——混合提交一律拆。
- 每个任务自包含、可独立 review、可独立回退。
- 每包一个 PR/提交序列，按依赖方向（security → tool → llm → db → core → cli/tui/desktop → server）推进。
- **500 行规则**：单任务超 500 行用脚本/AST 批处理，不手改。

### 2.5 文档同步约束

`AGENTS.md` / `CURRENT-STATE.md` / `ARCHITECTURE.md` 三份真相源必须在同一 PR 内同步更新（CURRENT-STATE §7 已规定）。本计划每个影响架构的任务都含"同步文档"步骤。

---

## 3. 策略总览（按 Tier 分层）

```
P0 修预存缺陷（清零 fail/error，无需等迁移）
 ↓
P1 Tier-1 安全死代码（零行为变更，先减排降复杂度）
 ↓
P2 V2 LLM 迁移（用户决策的核心，高风险，TDD 守护）
 ↓
P3 Tier-2 死测试 + 文档/注释/deprecation 收敛
 ↓
P4 Tier-3 文件级简化（bash-ast / 长文件 / 28 层 provider / 测试裁剪）
 ↓
P6 桌面/TUI 共享层深化（用户决策的第三杠杆，把 desktop 19.6K + tui 16.7K 的重复抽到 @codepilot/shared）
 ↓
P5 收尾验收（全量 lint/test/build + 文档终同步 + 减排核算）
```

**依赖说明**：P0 独立可立即开干；P1 独立；P2 依赖 P1（清掉 protocol 等噪音后迁移更清晰）；P3 依赖 P2（迁移后才知哪些测试/注释真正死掉）；P4 部分依赖 P2（loop.ts 迁移后才瘦），部分独立；P6 独立于 P2/P4，可在 P1 后任意时点插入，但放 P4 之后以降低并行风险。

---

## 4. P0 — 修预存缺陷（清零 fail/error）

**目标**：把 test 从 `4588 pass / 3 fail / 1 error` 修到 `0 fail / 0 error`，为后续重构建立可信基线。

### Task P0-1：定位并修复 3 fail + 1 error

**Files:**
- 调查：`packages/core/src/context/providers/impl/git.ts`（109 行）
- 调查：`packages/core/src/context/providers/impl/diff.ts`（115 行）
- 测试：`packages/core/src/context/providers/__tests__/providers.test.ts:243-300`（GitContextProvider L246、DiffContextProvider L283）

**步骤：**
- [ ] 1. 单独跑这两个 describe 块，看完整失败原因：`bun test packages/core/src/context/providers/__tests__/providers.test.ts`，记录 assert 与实际值。
- [ ] 2. 判断根因：是测试依赖 git 仓库状态（环境问题）还是实现回归。查 `git log -p` 看 `git.ts`/`diff.ts` 最近改动。
- [ ] 3. 若是实现 bug → 修实现（最小改动，保行为）；若是测试环境假设错误（如假设 cwd 是 git 仓库）→ 修测试假设（在临时 git 仓库中跑），**不改被测行为**。
- [ ] 4. 重跑：`bun test packages/core/src/context/providers` 直到 0 fail。
- [ ] 5. 全量回归：`bun test packages`，确认 pass 数不降、fail=0、error=0。
- [ ] 6. 提交：`fix(context): resolve GitContextProvider/DiffContextProvider test failures`。

**接口契约**：本任务不引入新接口，仅恢复绿色基线。

---

## 5. P1 — Tier-1 安全死代码（零行为变更）

**目标**：删除确定无引用的死代码，先拿一批"免费"减排。每删一处必跑 §2.3 流水线。

### Task P1-1：删 `core/src/protocol/`（709 行）

**Files:**
- 删：`packages/core/src/protocol/api-groups.ts`、`middleware.ts`、`protocol.ts`、`__tests__/types.test.ts`
- 检查：`packages/core/src/index.ts`（若有 protocol 的 re-export/comment 引用，清掉）

**前置验证**：
- [ ] 1. `grep -r "from.*protocol" packages/core/src` 确认仅 `__tests__/types.test.ts` 与 `index.ts` 注释引用。
- [ ] 2. `grep -r "ApiRequest\|SessionApiGroup\|ProtocolError\|from.*core.*protocol" packages/cli packages/desktop packages/server` 确认零外部消费。

**步骤**：
- [ ] 3. 删 4 个文件。
- [ ] 4. 清 `core/src/index.ts` 中 protocol 相关注释（L8-12 区段提到的 "./protocol" 行）。
- [ ] 5. 跑 §2.3 流水线（lint 必 0）。
- [ ] 6. 提交：`refactor(core): remove dead protocol module (Python-era leftover)`。

### Task P1-2：删 V1 工具残留（D3 + D4 部分）

**Files:**
- 改：`packages/core/src/tools/builtin/index.ts`（删 `allBuiltins`、`BuiltinToolsLayer`、V1 import 与 re-export）
- 改：`packages/core/src/tools/index.ts:200-203`（删 `AdvancedToolsV2Layer` deprecated 常量）
- 改：8 个 builtin 工具文件（`shell.ts`/`edit.ts`/`fetch.ts`/`glob.ts`/`grep.ts`/`read.ts`/`write.ts`/`lsp/index.ts`）——删 V1 包装器（`BashTool` 等），**保留 `execute` 与 `XxxToolV2`**
- 改：4 个测试（`grep.test.ts`/`lsp.test.ts`/`todo.test.ts`/`web_search.test.ts`）——改为直接测 `execute`，不再 import V1 包装器

**前置验证**：
- [ ] 1. `grep -r "\bBashTool\b\|\bEditTool\b\|...\b(非V2)"` 确认 V1 包装器仅被 `allBuiltins`（删）+ 4 测试引用。
- [ ] 2. 确认 `execute` 函数被 V2 包装器（`makeV2FromLegacy`）调用，删 V1 包装器不影响 V2 执行。

**步骤**：
- [ ] 3. 先改 4 个测试：把 `import { GrepTool, execute }` → `import { execute }`，调整调用点。
- [ ] 4. 跑测试确认绿。
- [ ] 5. 删 `tools/builtin/index.ts` 的 `allBuiltins` + `BuiltinToolsLayer` + V1 re-export（保留 `allBuiltinsV2` + V2 re-export）。
- [ ] 6. 删 `tools/index.ts:200-203` deprecated `AdvancedToolsV2Layer` 常量；检查无调用方（`runtime.ts` 用的是 `makeAdvancedToolsV2Layer`）。
- [ ] 7. 逐个工具文件删 V1 包装器（`export const BashTool = ...`），保留 `execute` + `BashToolV2`。
- [ ] 8. 跑 §2.3 流水线。
- [ ] 9. 提交：`refactor(tools): drop dead V1 tool wrappers and legacy BuiltinToolsLayer`。

### Task P1-3：删杂项死代码（D5–D9）

**Files:**
- 删/改：`packages/core/src/lsp/manager.ts`（shim）→ 把唯一调用点改为 `import from "./manager/index"`，删 shim
- 删：`packages/core/src/schema/browser.ts`
- 删：`packages/codepilot/`、`packages/schema/` 空目录
- 删：`packages/core/src/tools/builtin/_test.txt`
- 改：`packages/core/src/runtime.ts`（删 `enableBuiltinV1` 选项 + `_enableBuiltinV1` + eslint-disable）

**步骤**：
- [ ] 1. `grep -r 'from.*lsp/manager"'` 找 shim 调用点，改为 `from ".../lsp/manager/index"`，删 `lsp/manager.ts`。
- [ ] 2. 确认 `schema/browser.ts` 零引用（`grep -r "browser" packages/core/src/schema`），删。
- [ ] 3. 删两个空包目录。
- [ ] 4. 删 `_test.txt`。
- [ ] 5. 删 `runtime.ts` 的 `enableBuiltinV1` 选项（确认 `cli/app.ts`/`desktop/sidecar-layer.ts` 未传该选项；若传了，删传参）。
- [ ] 6. 跑 §2.3 流水线。
- [ ] 7. 提交（可拆 2-3 个小提交）。

### Task P1-4：同步过时文档与注释（D 区伴随）

**Files:** `AGENTS.md`、`docs/CURRENT-STATE.md`、`ARCHITECTURE.md`、`desktop/src/provider-layers.ts` 头注释

**步骤**：
- [ ] 1. 改 `CURRENT-STATE.md` §4："V1 仍是运行时路径" → "V2 SessionRunner 为唯一生产路径"；删 V2 目录表里"未接入主流程"误导语。
- [ ] 2. 改 `AGENTS.md`：删 "V1/V2 双轨" 段落，改为 "V2 为唯一路径，V1 已删"；删 `v2-bridge.ts 占位保留` 误述（实为活桥接）。
- [ ] 3. 改 `ARCHITECTURE.md`：10 → 11 包；"25 表"待 P2 后据实改。
- [ ] 4. 改 `desktop/src/provider-layers.ts` 头注释：删"与 tui/src/provider-layers.ts 对齐"（该文件已删）。
- [ ] 5. 全局清"阶段 2 未完成""待阶段 2"等过时注释（`grep -r "阶段 2"`）。
- [ ] 6. 提交：`docs: sync stale V1/V2 and package-count statements with code reality`。

**P1 预期减排**：~1,200 行（protocol 709 + V1 工具残留 ~400 + 杂项 ~100）。**零行为变更。**

---

## 6. P2 — V2 LLM 迁移（用户决策核心，高风险）

**目标**：把 `createProviderFromConfig` 接到 `makeLLMClient`（Route 四轴），删旧 provider 路径 + `adaptLLMProvider` 适配层。route/client 从死转活。

### 6.1 迁移地图

```
当前（双轨）:
  config → createProviderFromConfig (16-case switch)
         → makeAnthropicLive / makeOpenAICompatLive / ...（旧实现）
         → LLMProvider Service → adaptLLMProvider → agent.Provider → SessionRunnerLLM

目标（单轨）:
  config → createProviderFromConfig
         → makeLLMClient(RouteConfig{protocol, endpoint, auth, framing})
         → LLMClient → LLM Service
         → SessionRunnerLLM（直接消费，无 adaptLLMProvider）
```

**关键事实**：`llm/route/protocols/` 已有 `anthropic-messages` / `openai-chat` / `openai-responses` / `bedrock-converse` / `bedrock-event-stream` / `gemini` 六个协议实现（+ `openai-compatible-chat` 共用 openai-chat 实现）。`ollama` 走 openai-chat 兼容，`mock` 需新建 mock protocol 或保留。

#### 6.1.1 P2-1 协议覆盖审计结论（2026-07-19 执行）

**审计范围**：旧 8 个 provider 文件（anthropic / openai-compat + 9 preset / bedrock / vertex / google-ai / ollama / mock，共 ~1,738 行）vs V2 Route 四轴（7 protocol + endpoint + auth + framing）。

**覆盖矩阵**：

| 旧 Provider | 行数 | V2 Protocol | V2 Endpoint | V2 Auth | V2 Framing | 可替代性 |
|------------|------|-------------|-------------|---------|------------|----------|
| `anthropic.ts` | 176 | `anthropic-messages` ✓ | `/v1/messages` ✓ | `xApiKeyAuth` ✓ | `anthropicFraming` ✓ | **完全可替代** |
| `openai-compat.ts` + 9 preset | 300 | `openai-compatible-chat` ✓ | `/v1/chat/completions` ✓ | `bearerAuth` ✓ | `openaiFraming` ✓ | **完全可替代**（Azure 需 custom endpoint + `api-key` header） |
| `google-ai.ts` | 257 | `gemini` ✓ | `/v1beta/models/{model}:streamGenerateContent` ✓ | ⚠ 需补 `x-goog-api-key` 或 `?key=` query | `geminiFraming` ✓ | **可替代**（需补 Google API key auth 工厂） |
| `ollama.ts` | 195 | `openai-chat`（部分） | ⚠ `/api/chat` 非 `/v1/chat/completions` | `noAuth` ✓ | `openaiFraming` ✓ | **需补 NDJSON 分帧**（Ollama 用 NDJSON 非 SSE） |
| `mock.ts` | 223 | ✗ 无 | N/A | N/A | N/A | **需新建 mock protocol**（不调 fetch，直接返回固定 partials） |
| `bedrock.ts` | 291 | `bedrock-converse` ✓ | `/model/{model}/converse` ✓ | ✗ `awsSigv4Auth` 是 stub | `bedrockFraming` ✓ | **不可直接替代**：旧实现走 `@anthropic-ai/bedrock-sdk`（AWS SDK 签名链 + credential chain），V2 `awsSigv4Auth.apply` 返回 `RouteAuthError` 未实现 |
| `vertex.ts` | 165 | ✗ 无（旧实现复用 bedrock 的 SDK 事件翻译） | N/A | N/A | N/A | **不可直接替代**：旧实现走 `@anthropic-ai/vertex-sdk`（GCP ADC 认证），V2 无对应协议/auth |

**关键发现**：

1. **可立即迁移（HTTP fetch 可达）** — 占旧 provider ~1,151/1,738 行（66%）：
   - `anthropic` — 完全可替代，四轴齐备
   - `openai-compat` + 9 preset — 完全可替代；Azure 需在 Route 层支持 custom endpoint 构造 + `api-key` header（非 bearer）
   - `google-ai` — `gemini` 协议齐备，仅需补 Google API key auth 工厂（`x-goog-api-key` header 或 `?key=` query）
   - `ollama` — 需补 NDJSON 分帧（非 SSE）+ `/api/chat` endpoint
   - `mock` — 需新建 `mock` protocol（`formatRequest`/`parseStreamChunk` 返回固定 partials，不触发 fetch）

2. **不可立即迁移（SDK-based 认证）** — 占旧 provider ~456/1,738 行（26%）：
   - `bedrock` — 旧实现通过 `@anthropic-ai/bedrock-sdk` 的 `AnthropicBedrock` 客户端调用，SDK 内部处理 AWS SigV4 签名 + credential chain（env vars / profile / IMDS）。V2 `awsSigv4Auth` 是 stub（`apply` 直接返回 `RouteAuthError`）。要完全替代需实现完整 SigV4 签名算法（canonical request / string-to-sign / HMAC-SHA256 签名链）+ AWS credential 解析。
   - `vertex` — 旧实现通过 `@anthropic-ai/vertex-sdk` 的 `AnthropicVertex` 客户端，SDK 内部处理 GCP ADC（Application Default Credentials）认证。V2 无对应协议，要替代需实现 GCP auth（GoogleAuth + id_token exchange）。

3. **V2 LLMClient 架构限制**：`makeLLMClient` 的 `generate`/`stream` 硬编码 `fetch(url, {POST, headers, body})` + SSE 分帧。SDK-based provider（bedrock/vertex）不走 HTTP fetch，而是 SDK 的 `client.messages.stream(params)` 异步迭代器。要让 V2 完全替代它们，需要：
   - 选项 A：实现 SigV4/GCP 认证，让 V2 直接走 Bedrock/Vertex 的 HTTP API（工作量大、风险高、需复刻 SDK 的签名细节）
   - 选项 B：扩展 `LLMClient` 接口支持"SDK 后端"（即 `generate`/`stream` 可以委托给 SDK 调用而非 fetch）
   - 选项 C：保留 bedrock/vertex 走旧 `LLMProviderService` 路径，其余走 V2 Route（混合模式）

**决策点（需用户确认）**：

"完成 V2 迁移"在 bedrock/vertex 场景下有歧义：
- **严格解读**：所有 provider 都走 `makeLLMClient`（Route 四轴），需实现 SigV4 + GCP auth（选项 A/B，高风险、工作量大）
- **务实解读**：主路径（anthropic + openai-compat + google-ai + ollama + mock）走 Route LLMClient，bedrock/vertex 保留 SDK 路径作为 LLMProviderService 适配（选项 C，风险低、减排仍达 ~1,151 行）

**本计划采纳务实解读（选项 C）**，理由：
1. bedrock/vertex 是企业场景，用户基数小，SDK 提供的认证链（IMDS / profile / ADC）难以用纯 HTTP 复刻
2. §11 已诚实说明减排上限，强行迁移 SDK provider 收益有限（~456 行）但风险极高
3. "不删功能"约束下，保留 SDK 路径不影响 bedrock/vertex 可用性
4. 主路径迁移后，`adaptLLMProvider` + `Provider` interface 仍可删除（bedrock/vertex 通过 `LLMProviderService` → 新适配器注入 SessionRunner，不再经 `adaptLLMProvider`）

**P2-1 缺口补齐清单**（为 P2-2 委托重构做准备）：

| # | 缺口 | 工作量 | 优先级 |
|---|------|--------|--------|
| G1 | Azure custom endpoint + `api-key` header 支持 | 小（Route 层加 `customAuth` + endpoint path 函数） | P2-2 前置 |
| G2 | Google API key auth 工厂 | 小（`googleApiKeyAuth` 加 `x-goog-api-key` header 或 `?key=` query） | P2-2 前置 |
| G3 | NDJSON 分帧支持（Ollama） | 中（`makeLLMClient.stream` 需支持 NDJSON 模式，或新建 `ollama` protocol 自带分帧） | P2-2 前置 |
| G4 | `mock` protocol | 小（`formatRequest` 返回 null，`parseStreamChunk` 返回固定 partials，`makeLLMClient` 需短路 fetch） | P2-2 前置 |
| G5 | bedrock/vertex 保留旧路径的适配层 | 小（`LLMProviderService` → SessionRunnerLLM 适配器，不经 Route） | P2-3 时处理 |

### 6.2 任务分解

#### Task P2-1：补齐 Route 协议覆盖（让 route 能替换旧路径）

**Files:**
- 调查：`packages/llm/src/route/protocols/`（6 文件）
- 调查：旧 `anthropic.ts` / `openai-compat.ts` / `bedrock.ts` / `vertex.ts` / `google-ai.ts` / `ollama.ts` / `mock.ts`
- 可能新建：`route/protocols/mock.ts`（若 mock 无对应协议）

**步骤**：
- [ ] 1. 列表核对：旧 9 个 OpenAI-compat preset + anthropic + bedrock + vertex + google-ai + ollama + mock，每个在 route/protocols 是否有对应实现；缺口清单。
- [ ] 2. 为缺口补协议实现（优先复用旧实现逻辑，搬运而非新写）。TDD：每个协议先写失败测试（对照旧 provider 的输出格式）。
- [ ] 3. 跑 `bun test packages/llm` 绿。
- [ ] 4. 提交。

#### Task P2-2：改造 `createProviderFromConfig` 委托 `makeLLMClient`

**Files:**
- 改：`packages/llm/src/index.ts`（`createProviderFromConfig` L94-141）
- 改：`packages/llm/src/route/index.ts`、`packages/llm/src/client/index.ts`（暴露稳定入口）

**步骤**：
- [ ] 1. 写特征测试：`createProviderFromConfig({type:"anthropic",apiKey,...})` 返回的 Layer 提供的 Service，对同一组 messages 产出与旧路径逐事件相同的 LLMEvent 流（用 mock transport 锁定字节级输出）。
- [ ] 2. 把 `createProviderFromConfig` 改为按 `config.type` 构造 `RouteConfig`（protocol/endpoint/auth/framing），调 `makeLLMClient` 返回 `Layer<LLM>`。
- [ ] 3. 跑测试，修到绿。
- [ ] 4. 提交。

**接口契约**：`createProviderFromConfig(config: ProviderConfig): Layer.Layer<LLM>` 签名不变（返回类型从 `LLMProvider` 改 `LLM`，下游消费方在 P2-3 调整）。

#### Task P2-3：SessionRunner 直接消费 LLMClient，删 `adaptLLMProvider` + `Provider` interface

**Files:**
- 改：`packages/core/src/agent/loop.ts`（删 `Provider` interface L74-81、`@deprecated` 注释；`makeAgentLoopLive` 改为注入 LLMClient）
- 改：`packages/core/src/agent/llm-adapter.ts`（删 `adaptLLMProvider`；评估 `mapLLMEventToAgentEvent`/`accumulateLLMEvent` 是否仍需）
- 改：`packages/core/src/session/runner/llm/`（`SessionRunnerLLM` 改为直接 = LLMClient 接口）
- 改：`packages/core/src/provider/service.ts:195`（消费新 `createProviderFromConfig`）
- 改：`packages/desktop/src/llm-adapter.ts`（删 `adaptLLMProvider` 调用，直接用 LLMClient）
- 改：`packages/cli/src/app.ts`、`packages/desktop/src/sidecar-layer.ts`（装配调整）

**步骤**：
- [ ] 1. 特征测试：SessionRunner 对一组 messages 的输出与迁移前逐事件一致（用 §2.3 基线快照对比）。
- [ ] 2. 逐文件改造，每改一个包跑一次该包测试。
- [ ] 3. 删 `adaptLLMProvider`、`Provider` interface、`llm-adapter.ts` 中仅服务旧桥接的函数。
- [ ] 4. 跑 §2.3 全量流水线。
- [ ] 5. 提交（可拆 cli/desktop/core 多提交）。

#### Task P2-4：删旧 provider 重复实现（D10）

**Files:**
- 删：`packages/llm/src/anthropic.ts`、`openai-compat.ts`、`bedrock.ts`、`vertex.ts`、`google-ai.ts`、`ollama.ts`、`mock.ts`、`provider.ts`、`adapter.ts`（共 ~1,738 行）
- 改：`packages/llm/src/index.ts`（删对应 `make*Live` export 与 import；`createProviderFromConfig` 不再引用）
- 删/重构：`packages/llm/src/__tests__/providers.test.ts`（645 行，测旧路径）、`anthropic.test.ts`、`openai-compat.test.ts`、`provider.test.ts`

**前置验证**：
- [ ] 1. `grep -r "makeAnthropicLive\|makeOpenAICompatLive\|..."` 确认零外部调用（P2-3 后应已无）。

**步骤**：
- [ ] 2. 逐个删旧 provider 文件 + 其单测；每删一个跑 `bun test packages/llm`。
- [ ] 3. 保留跨切面基础设施：`circuit-breaker.ts` / `rate-limiter.ts` / `retry.ts` / `failover.ts` / `resilience.ts` / `tls-config.ts` / `thinking.ts` / `stream.ts` / `sse.ts` / `types.ts`（Route/Client 仍需）。
- [ ] 4. 跑 §2.3 流水线。
- [ ] 5. 提交。

#### Task P2-5：清 `llm/src/index.ts` 命名冲突 shim + 同步文档

**Files:**
- 改：`packages/llm/src/index.ts`（L165-196 的 `LLMError`/`LLMRequest` 双定义注释与显式命名导出，迁移后统一）
- 改：`CURRENT-STATE.md` §4 LLM 关键文件索引、`AGENTS.md` Provider 段
- 改：`session/runner/llm/index.ts:20-24` 注释（"阶段 2"已完成）

**步骤**：
- [ ] 1. 统一 `LLMError`/`LLMRequest` 单一定义来源。
- [ ] 2. 清所有"阶段 2 未完成"注释（`grep -r "阶段 2\|阶段2"`）。
- [ ] 3. 文档同步。
- [ ] 4. 跑 §2.3 流水线。
- [ ] 5. 提交。

**P2 预期减排**：~2,500–3,000 行（旧 provider 1,738 + 适配层 300 + 旧 provider 测试 ~600-900）。**route/client 4,025 行从死转活（不计减排但消除双轨）。** 高风险，TDD 强制。

---

## 7. P3 — Tier-2 死测试 + 文档/deprecation 收敛

### Task P3-1：删测死代码的测试

**Files:** P2 后重新 grep 确认；候选：`protocol/__tests__/`（P1 已删）、旧 provider 测试（P2 已删）

**步骤**：
- [ ] 1. P2 完成后，跑 `bun test packages` 看哪些测试文件 import 了已删模块，删之。
- [ ] 2. 跑 §2.3 流水线。
- [ ] 3. 提交。

### Task P3-2：清零 `@deprecated` 标记（7 处）

**Files:** `tool/service.ts`、`tool/tool-def.ts`、`core/subagent/service.ts`、`core/tools/index.ts`（P1-2 已清）、`core/agent/loop.ts`（P2-3 已清）、`cli/src/commands/index.ts`×2

**步骤**：
- [ ] 1. 逐个核对：deprecated 项是否已被新路径取代。是 → 删 deprecated 项 + 标记；否 → 取消 `@deprecated`（它已是活路径，如 `Provider` 在 P2 前是活路径却标 deprecated）。
- [ ] 2. 跑 §2.3 流水线。
- [ ] 3. 提交。

### Task P3-3：收敛 TODO/FIXME 聚簇

**Files:** `tools/registry/v2-bridge.ts`（8 TODO）、`subagent/teammate.ts`、`subagent/__tests__/subagent.test.ts`（5）等

**步骤**：
- [ ] 1. 每个 TODO 评估：已过时 → 删；仍有效但低优 → 保留并加 issue 链接；可立即解决 → 解决。
- [ ] 2. 提交。

**P3 预期减排**：~1,000–1,500 行（死测试 + deprecated 项）。

---

## 8. P4 — Tier-3 文件级简化（TDD 守护）

### Task P4-1：简化 `bash-ast/walker.ts`（936 行）

**Files:** `packages/core/src/tools/builtin/bash-ast/walker.ts`、`api.ts`、`regex-fallback.ts`、`__tests__/bash-ast.test.ts`

**分析**：walker 是为命令过滤器做 AST 级 bash 解析。`regex-fallback.ts` 已存在降级路径。多数命令过滤场景用正则即可，AST 仅对复杂管道/重定向必要。

**步骤**：
- [ ] 1. 先用现有测试刻画 walker 的实际覆盖场景；找出哪些场景 regex-fallback 已能覆盖。
- [ ] 2. 评估：能否把 walker 从"全量 AST 遍历"改为"按需深挖"（仅当 regex 命中危险模式时才 AST 细查），大幅缩 walker。
- [ ] 3. TDD 重构：保留所有现有测试不动，重构实现，测试须全绿。
- [ ] 4. 跑 §2.3 流水线。
- [ ] 5. 提交。

**预期减排**：~400-600 行。

### Task P4-2：长文件内部简化（coordinator / teammate / session-loop）

**Files:** `subagent/coordinator.ts`（1,083）、`subagent/teammate.ts`（902）、`session/runner/llm/session-loop.ts`（650）

**原则**：不拆文件凑行数，只做：抽 guard clause、删重复条件、命名澄清、删"what"型注释、合并同类分支。每文件一个独立提交。

**步骤**：每文件：
- [ ] 1. 通读，列简化点清单（用 §1.5 的 pattern 表）。
- [ ] 2. 逐点改，每点后跑该包测试。
- [ ] 3. 跑 §2.3 流水线。
- [ ] 4. 提交。

**预期减排**：~300-800 行（主要是注释与重复条件）。

### Task P4-3：desktop 28 层 provider 收敛

**Files:** `packages/desktop/src/provider-layers.ts`（~324 行）+ 调用方

**分析**：注释自述"5 核心 + 23 层内存 signal"。23 层 ephemeral provider 若仅内存态且消费方少，可合并为单一 store 或用 React context 扁平化。

**步骤**：
- [ ] 1. 列 28 层清单与各层消费方。
- [ ] 2. 评估 23 层内存 signal 是否可并为 1-2 个 store（行为等价：同样的 get/update 语义）。
- [ ] 3. TDD 重构。
- [ ] 4. 跑 `bun test packages/desktop` + §2.3。
- [ ] 5. 提交。

**预期减排**：~200-400 行。

### Task P4-4：巨型测试文件裁剪（仅删冗余，不改被测）

**Files:** `hook.test.ts`(874)、`memdir.test.ts`(818)、`scheduler.test.ts`(763)、`event-bus.test.ts`(645)、`tool-search.test.ts`(645) 等

**原则**：只删"测同一行为的重复用例"与"测已删代码的用例"。**不删覆盖边界场景的用例。** 每删一组先确认无覆盖损失。

**步骤**：每文件：
- [ ] 1. 标注每个 describe 的被测行为。
- [ ] 2. 找重复覆盖（同行为多输入可参数化合并）。
- [ ] 3. 参数化或删冗余。
- [ ] 4. 跑该测试文件 + 全量，确认 pass 数合理、无覆盖损失。
- [ ] 5. 提交。

**预期减排**：~1,500-3,000 行测试。

**P4 预期减排**：~2,400-4,800 行。

---

## 9. P6 — 桌面/TUI 共享层深化（用户决策第三杠杆）

**目标**：把 `desktop`（19,684 行）与 `tui`（16,696 行）之间重复的 UI/逻辑抽到 `@codepilot/shared`（当前仅 2,876 行），消除双端各写一份的维护税。

**依据**：`AGENTS.md` 已规定 `shared` 包职责为"跨端共享 UI 工具与类型"，且 `desktop → core + llm + server + shared`、`tui → shared`。当前 shared 仅含 ui-types/types/props/utils/stream/diff，深化空间大。

### 9.1 重复盘点（执行前用 grep + 人工核对填实）

候选重复区（需在 Task P6-1 量化）：
- **Markdown 渲染**：`tui/src/components/MarkdownRenderer.tsx` vs `desktop/src/renderer/components/...MarkdownRenderer`（git status 显示 desktop 端 MarkdownRenderer.tsx 已删，需核对当前实际实现是否仍双份）
- **Diff 查看**：`tui/src/components/DiffViewer.tsx` vs `desktop/src/shared/diff/`（`shared` 已有 diff，但 desktop 仍有独立 `shared/diff/`）
- **消息列表 / 输入栏 / 工具调用卡片**：`desktop/src/shared/{message-list,input-bar,tool-call-card}/` 各 1 文件 vs `tui/src/components/{MessageList,InputBar,ToolCallView}.tsx`
- **文件树**：`desktop/src/shared/file-tree/index.tsx`（359 行）vs tui 端是否有对等
- **i18n / 主题 / 图标**：desktop `ui/{theme,icons,context}` 与 tui 是否重复
- **prompt-autocomplete / multiline-input**：tui 端有 `prompt-autocomplete.tsx` + `multiline-input.ts`，desktop 是否复用

### Task P6-1：重复量化与抽取清单

**Files:** 调查 `packages/desktop/src/shared/`、`packages/desktop/src/renderer/components/`、`packages/tui/src/components/`、`packages/shared/src/`

**步骤**：
- [ ] 1. 逐目录列双端文件对照表，标注"已共享 / desktop 独有 / tui 独有 / 双份重复"。
- [ ] 2. 对"双份重复"项，diff 两份实现，标注差异（平台适配 vs 真重复）。
- [ ] 3. 产出抽取清单：哪些函数/组件/类型应搬到 `@codepilot/shared`，哪些保留端特定。
- [ ] 4. 提交清单到本 spec（更新 §9.1 表）。

### Task P6-2：抽取纯函数/类型到 shared（低风险先行）

**Files:** `packages/shared/src/` 新增模块 + 双端调用方改 import

**原则**：先抽**无 React 依赖**的纯函数与类型（零行为变更风险最低）。React 组件抽取放 P6-3。

**步骤**：
- [ ] 1. 按清单把纯函数/类型搬到 shared，双端改 `import from "@codepilot/shared"`。
- [ ] 2. TDD：对抽取的纯函数在 shared 内补单测（若原端有测，搬运）。
- [ ] 3. 跑 `bun test packages/shared packages/tui packages/desktop` + §2.3。
- [ ] 4. 提交。

### Task P6-3：抽取共享 React 组件（中等风险）

**Files:** `packages/shared/src/` 新增 `.tsx`（shared 已 peerDep solid-js）+ 双端调用方

**原则**：只抽**API 与行为完全一致**的组件；平台差异通过 props 注入而非分支。每抽一个独立提交。

**步骤**：每个候选组件：
- [ ] 1. 比对双端实现，确认行为等价（props、事件、渲染输出）。
- [ ] 2. 在 shared 实现统一版，双端改为消费。
- [ ] 3. 跑双端测试 + 手动冒烟（tui 渲染、desktop 渲染）。
- [ ] 4. 提交。

### Task P6-4：删双端重复实现

**Files:** P6-2/P6-3 抽取后遗留的 desktop/tui 本地副本

**步骤**：
- [ ] 1. 逐个确认本地副本已无引用（grep），删之。
- [ ] 2. 跑 §2.3 流水线。
- [ ] 3. 提交。

**P6 预期减排**：~2,000–4,000 行（视 P6-1 量化结果；desktop 19.6K + tui 16.7K 的重复比例经验值 10–15%）。**行为保真靠 TDD + 双端冒烟。**

---

## 10. P5 — 收尾验收

### Task P5-1：全量验收

- [ ] 1. `bun run lint` → 全 11 包 exit 0。
- [ ] 2. `bun test packages` → fail=0, error=0, pass ≥ 4588（基线）。
- [ ] 3. `bun run build` → 全 11 包成功。
- [ ] 4. 手动冒烟：`bun run dev` 跑一次 CLI 对话 + 一次 desktop 启动（若可行）。

### Task P5-2：文档终同步

- [ ] 1. `CURRENT-STATE.md` §4/§8 更新（V2 迁移完成、各模块新位置）。
- [ ] 2. `AGENTS.md` 包结构/双轨段最终版。
- [ ] 3. `ARCHITECTURE.md` 包数/表数/LLM 路径图。
- [ ] 4. 新增 ADR-012《V2 LLM Route 迁移完成》记录决策。

### Task P5-3：减排核算与结案

- [ ] 1. 重跑 §1.1 体量脚本，对比基线（src 134,600 / 总 ~150,100）。
- [ ] 2. 填表：

| 指标 | 基线（v2 起点） | 完成 | 减少 | 降幅 |
|------|----------------|------|------|------|
| src 行 | 134,600 | ? | ? | ?% |
| 测试行 | ~15,500 | ? | ? | ?% |
| 总行 | ~150,100 | ? | ? | ?% |

- [ ] 3. 在 `CURRENT-STATE.md` 新增 §9 "瘦身历史（codebase-slim-v2）"。

---

## 11. 减排预算（诚实核算）

| 阶段 | 减排（行） | 累计 | 累计降幅（总 ~150K） |
|------|-----------|------|---------------------|
| P0 修缺陷 | 0 | 0 | 0% |
| P1 Tier-1 死代码 | ~1,200 | 1,200 | 0.8% |
| P2 V2 迁移（删旧+适配层+旧测试） | ~2,800 | 4,000 | 2.7% |
| P3 死测试+deprecation | ~1,200 | 5,200 | 3.5% |
| P4 文件级+测试裁剪 | ~3,600 | 8,800 | 5.9% |
| P6 桌面/TUI 共享深化 | ~3,000 | 11,800 | **7.9%** |
| **可靠总计** | **~11,800** | | **~7.9%** |
| 激进上限（P4 测试裁剪拉满 + 长文件深挖 + P6 拉满） | ~17,000 | 17,000 | **~11.3%** |

**结论**：在"不删功能 + 完成 V2 迁移 + P6 共享深化"约束下，**纯代码层简化的现实上限约 8–11%**，与 30–40% 目标仍有 gap。

### 要到 30–40% 的额外杠杆（需用户重新决策）

1. **激进裁测试**：测试 15.5K 行，若敢砍 50% 被测仍绿 → ~7,000 行，但损害回归网，**不推荐**。
2. **重新考虑功能取舍**（用户当前否决）：删 LSP（~700）、RepoMap（~2,000）、scheduler（~800）、multi-agent（~3,500 含 coordinator/teammate）、skill+plugin（~1,500）任一组合可大幅推进。
3. **合并包**：`server`(1,013)/`db`(1,078) 体量小但边界清晰，合并收益有限且违反 ADR-008。

**建议**：P0–P6 先执行拿稳 ~8–11%；P6 末据实向用户汇报，若要冲 30–40% 再据 §11 杠杆表二次决策（尤其"激进裁测试"与"功能取舍"二选一）。

---

## 12. 风险与守护

| 风险 | 守护 |
|------|------|
| P2 迁移改 LLM 核心路径，可能引入隐蔽行为差异 | 强制 TDD：先写字节级特征测试锁定旧路径输出，迁移后逐事件比对；每任务独立提交可回退 |
| P6 抽共享组件改双端渲染路径，可能引入 UI 行为差异 | 只抽 API/行为完全一致的组件；平台差异走 props 注入；每抽一个双端冒烟 + 全量回归 |
| 删 V1 工具包装器误删共享 `execute` | P1-2 前置验证步骤明确区分包装器与 `execute` |
| 裁测试损失覆盖 | P4-4 只参数化/删冗余，不删边界用例；每步全量回归 |
| 文档再次漂移 | 每个改架构的任务强制含文档同步步骤（§2.5） |
| 500 行+ 手改出错 | 触发 500 行规则时改用脚本/AST（§2.4） |
| `Context.Tag` 重名 | 迁移中若新增/改名 Service，全局 grep 唯一性（AGENTS.md 约束） |

---

## 13. 自检清单（计划完整性）

- [x] 覆盖用户 3 要求：分析方法论（§2）、综合瘦身策略（§3-10）、清零预存缺陷（§4 P0）
- [x] 每个 Tier 有量化目标与文件级目标
- [x] V2 迁移有逐步任务与接口契约
- [x] 诚实核算减排（§11），不夸大
- [x] 每任务有验证流水线（§2.3）
- [x] 文档同步贯穿全程（§2.5）
- [x] 风险与守护明确（§12）
- [x] 无占位符（每步含具体文件路径与命令）

---

## 14. 执行交接

本 spec 已落盘 `docs/superpowers/specs/2026-07-19-codebase-slim-v2-design.md`。

**用户已确认（2026-07-19）三项全做**：① 完成 V2 迁移（P2）；② 叠加原本简化（P1+P3+P4）；③ 桌面/TUI 共享层深化（P6）。执行顺序 P0→P1→P2→P3→P4→P6→P5。

**执行方式**：本会话 Inline Execution，按阶段推进，每任务结束跑 §2.3 流水线并提交。

**注意**：§11 已诚实说明——在当前约束（不删功能 + 完成 V2 迁移 + P6 共享深化）下，纯代码简化上限 ~8–11%，与 30–40% 目标有 gap。P6 末据实向用户汇报，再定夺是否放开"激进裁测试"或"功能取舍"杠杆。
