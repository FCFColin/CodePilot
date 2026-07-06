# 补完 TS 迁移：让 CodePilot 真正可执行 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 补完 TS 迁移中缺失的 CLI 入口、应用组装层、具体 LLM Provider 实现、命名修正（opencode → codepilot），使 `bun run packages/cli/src/index.ts` 能真正启动智能体执行任务并通过 `test_complex/suite` 端到端测试。

**Architecture:** 原迁移完成了 `packages/core` 和 `packages/llm` 的模块级实现（843 单测通过），但缺少"总装层"——没有任何代码将 CLI 参数 → 配置加载 → Provider 构造 → 工具注册 → AgentLoop 驱动 → 终端输出串联起来。同时整个项目充斥 "opencode" 命名（从参考代码直接拷贝），需要统一为 "codepilot"。本计划分 7 个 Task 补完这些缺口。

**Tech Stack:** TypeScript, Bun 1.3+, Effect-TS 3.21+, @effect/platform (HttpClient), @effect/schema, Drizzle ORM

## Global Constraints

- 编译产物名称必须为 `codepilot`，不是 `opencode`
- 包名为 `codepilot`（npm 发布名），不是 `opencode-ai`
- npm scope 为 `@codepilot/*`，不是 `@opencode-ai/*`
- 配置目录保持 `~/.codepilot/`，不改为 `~/.opencode/`
- 环境变量前缀保持 `CODEPILOT_`，不改为 `OPENCODE_`
- Docker 镜像为 `ghcr.io/codepilot/codepilot`
- AUR 包名为 `codepilot-bin`，Homebrew formula 为 `codepilot.rb`
- 原始 Python 代码在 `legacy/python/codepilot/` 作为参考
- 所有 Effect Service 遵循 `Context.Tag("Name")<Self, Interface>() {}` 模式
- 测试用 `bun:test`

---

## Gap Analysis（调研发现的所有缺口）

| # | 缺口 | 严重度 | 对应 Task |
|---|------|--------|----------|
| G1 | 全局命名 opencode（包名/bin/Docker/AUR/HB/Nix） | 高 | Task 1 |
| G2 | 无具体 LLM Provider 实现（Anthropic/OpenAI HTTP 调用） | 致命 | Task 2 |
| G3 | AgentLoop `tools: []` 硬编码空数组，LLM 无法发起工具调用 | 致命 | Task 3 |
| G4 | LLMProviderService 与 AgentLoop.Provider 接口不兼容，无适配器 | 致命 | Task 4 |
| G5 | 无控制台 DisplayManager（AgentEvent 无法渲染到终端） | 高 | Task 5 |
| G6 | 无 CLI 入口 + 应用组装层（9 个包是 `export {}` 空壳） | 致命 | Task 6 |
| G7 | test_complex/suite 调用 `python -m codepilot`（已损坏） | 高 | Task 7 |
| G8 | 9 个 TS 包是空壳 (cli/client/opencode/plugin/schema/sdk/server/ui/web) | 中 | 后续 |
| G9 | TUI 是接口骨架无实际终端渲染 | 中 | 后续 |
| G10 | src/codepilot/ Python 残留文件 import 已断裂 | 低 | 后续清理 |

---

## File Structure

### 新建文件

| 文件 | 职责 |
|------|------|
| `packages/cli/src/index.ts` | CLI 主入口：解析参数 → 调用 app.run |
| `packages/cli/src/args.ts` | 命令行参数解析（对应 Python cli.py parse_args） |
| `packages/cli/src/app.ts` | 应用组装根：Provider + ToolRegistry + AgentLoop + Display 装配 |
| `packages/cli/src/llm-adapter.ts` | LLMProviderService → AgentLoop.Provider 适配器 |
| `packages/cli/src/console-display.ts` | 控制台 DisplayManager 实现 |
| `packages/cli/src/repl.ts` | 交互式 REPL 循环 |
| `packages/cli/src/__tests__/args.test.ts` | 参数解析测试 |
| `packages/cli/src/__tests__/app.test.ts` | 应用组装测试 |
| `packages/cli/src/__tests__/llm-adapter.test.ts` | LLM 适配器测试 |
| `packages/cli/src/__tests__/console-display.test.ts` | 控制台显示测试 |
| `packages/llm/src/anthropic.ts` | Anthropic Provider 具体实现 |
| `packages/llm/src/openai-compat.ts` | OpenAI 兼容 Provider 具体实现 |
| `packages/llm/src/__tests__/anthropic.test.ts` | Anthropic Provider 测试 |
| `packages/llm/src/__tests__/openai-compat.test.ts` | OpenAI Provider 测试 |

### 重命名

| 旧路径 | 新路径 |
|--------|--------|
| `packages/opencode/` | `packages/codepilot/` |
| `scripts/homebrew/opencode.rb` | `scripts/homebrew/codepilot.rb` |
| `scripts/nix/opencode.nix` | `scripts/nix/codepilot.nix` |

---

## Task 1: 全局命名修正 opencode → codepilot

**Files:**
- Rename: `packages/opencode/` → `packages/codepilot/`
- Modify: `packages/codepilot/package.json`
- Modify: `scripts/publish.ts`
- Modify: `scripts/build-standalone.ts`
- Modify: `scripts/aur/PKGBUILD`
- Rename + Modify: `scripts/homebrew/opencode.rb` → `codepilot.rb`
- Rename + Modify: `scripts/nix/opencode.nix` → `codepilot.nix`
- Modify: `.github/workflows/release.yml`

- [ ] **Step 1: 重命名 packages/opencode → packages/codepilot**

```bash
git mv packages/opencode packages/codepilot
```

- [ ] **Step 2: 修改 packages/codepilot/package.json**

将 `"name": "opencode-ai"` → `"codepilot"`，`bin` 名 → `codepilot`，所有平台子包 `opencode-*` → `codepilot-*`

- [ ] **Step 3: 修改 scripts/publish.ts**

全局替换：`opencode-ai` → `codepilot`，`opencode-bin` → `codepilot-bin`，`packages/opencode/` → `packages/codepilot/`，`bin/opencode.exe` → `bin/codepilot.exe`，`ghcr.io/codepilot/opencode` → `ghcr.io/codepilot/codepilot`，AUR/HB 包名

- [ ] **Step 4: 修改 scripts/build-standalone.ts**

`opencode` → `codepilot` 全局替换

- [ ] **Step 5: 修改 scripts/aur/PKGBUILD**

`opencode-bin` → `codepilot-bin`，`provides=('opencode')` → `provides=('codepilot')`

- [ ] **Step 6: 重命名 + 修改 scripts/homebrew/ 和 scripts/nix/**

```bash
git mv scripts/homebrew/opencode.rb scripts/homebrew/codepilot.rb
git mv scripts/nix/opencode.nix scripts/nix/codepilot.nix
```

文件内容中 `opencode` → `codepilot`

- [ ] **Step 7: 修改 .github/workflows/release.yml**

`opencode` → `codepilot`

- [ ] **Step 8: 验证无残留**

Run: `grep -r "opencode" packages/ scripts/ .github/ --include="*.ts" --include="*.json" --include="*.yml" --include="*.rb" --include="*.nix" --include="PKGBUILD" | grep -v node_modules | grep -v opencode-temp`
Expected: 0 matches

- [ ] **Step 9: 验证 bun install 正常**

Run: `bun install`
Expected: 成功

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "fix: 全局命名修正 opencode → codepilot"
```

---

## Task 2: 具体 LLM Provider 实现（Anthropic + OpenAI 兼容）

**Files:**
- Create: `packages/llm/src/anthropic.ts`
- Create: `packages/llm/src/openai-compat.ts`
- Modify: `packages/llm/src/index.ts`
- Modify: `packages/llm/package.json`
- Test: `packages/llm/src/__tests__/anthropic.test.ts`
- Test: `packages/llm/src/__tests__/openai-compat.test.ts`

**参考:** `legacy/python/codepilot/providers/_impl/anthropic.py`、`legacy/python/codepilot/providers/_impl/openai_compat.py`

**问题:** `packages/llm/` 有 SSE 解析器和接口定义，但没有实际的 HTTP API 调用实现。没有 `AnthropicProvider` 或 `OpenAICompatProvider`。

- [ ] **Step 1: 修改 packages/llm/package.json 添加 @effect/platform**

- [ ] **Step 2: 编写 packages/llm/src/anthropic.ts**

实现 `AnthropicLive` Layer，用 `@effect/platform` HttpClient 调用 `POST https://api.anthropic.com/v1/messages`：
- headers: `x-api-key`, `anthropic-version: 2023-06-01`
- body: `{ model, max_tokens, temperature, system, messages, stream: true, tools }`
- 响应用 `parseAnthropicStream` 解析
- `nativeTools`: `{ name, description, input_schema }` 格式
- `formatToolResult`: `{ role: "user", content: [{ type: "tool_result", tool_use_id, content }] }`
- `formatAssistantMessage`: `{ role: "assistant", content: [text + tool_use] }`

- [ ] **Step 3: 编写 packages/llm/src/openai-compat.ts**

实现 `OpenAICompatLive` Layer，调用 `POST {baseUrl}/v1/chat/completions`：
- headers: `Authorization: Bearer {apiKey}`
- body: `{ model, messages, tools, stream: true }`（system 消息在 messages 数组中）
- 响应用 `parseOpenAIStream` 解析
- `nativeTools`: `{ type: "function", function: { name, description, parameters } }` 格式
- `formatToolResult`: `{ role: "tool", tool_call_id, content }`

- [ ] **Step 4: 添加 createProviderFromConfig 工厂函数到 index.ts**

根据 `config.providers[config.provider].type` 选择 `AnthropicLive` 或 `OpenAICompatLive`

- [ ] **Step 5: 编写测试（mock HTTP）**

- [ ] **Step 6: 运行测试**

Run: `bun test packages/llm`
Expected: 全部通过

- [ ] **Step 7: Commit**

---

## Task 3: AgentLoop 工具集成修复

**Files:**
- Modify: `packages/core/src/agent/loop.ts`
- Modify: `packages/core/src/tool/service.ts`
- Test: `packages/core/src/agent/__tests__/loop.test.ts`

**问题:** `loopIteration` 第 347 行 `tools: []` 硬编码空数组，LLM 无法获知可用工具。

- [ ] **Step 1: ToolRegistry 接口添加 formatToolsForLLM 方法**

在 `loop.ts` 的 `ToolRegistry` interface 添加 `formatToolsForLLM()`，在 `service.ts` 的 `ToolRegistryLive` 实现它

- [ ] **Step 2: 修改 loopIteration 传递工具定义**

`tools: []` → `tools: config.toolRegistry.formatToolsForLLM()`

- [ ] **Step 3: 更新现有测试中的 mock ToolRegistry**

添加 `formatToolsForLLM` 到所有 mock 对象

- [ ] **Step 4: 添加测试：工具定义被传递给 provider**

- [ ] **Step 5: 运行测试**

Run: `bun test packages/core/src/agent`
Expected: 全部通过

- [ ] **Step 6: Commit**

---

## Task 4: LLM Provider → AgentLoop Provider 适配器

**Files:**
- Create: `packages/cli/src/llm-adapter.ts`
- Test: `packages/cli/src/__tests__/llm-adapter.test.ts`

**问题:** AgentLoop 的 `Provider` interface 期望 `chat()` 返回 `Effect<ProviderResponse>`（非流式），而 `LLMProviderService` 有 `stream()` 返回 `Stream<LLMEvent>` 和 `generate()` 返回 `Effect<ReadonlyArray<LLMEvent>>`。需要适配器将 LLM 事件流收集为 `ProviderResponse`。

- [ ] **Step 1: 编写 packages/cli/src/llm-adapter.ts**

`adaptLLMProvider(llm: LLMProviderService): Provider`：
- `chat()`: 调用 `llm.generate(request)`，遍历事件数组提取 text/toolCalls/thinking/usage 组装为 `ProviderResponse`
- `formatAssistantMessage()`: 委托 `llm.formatAssistantMessage()`

- [ ] **Step 2: 编写测试**

- [ ] **Step 3: 运行测试**

Run: `bun test packages/cli/src/__tests__/llm-adapter.test.ts`
Expected: 全部通过

- [ ] **Step 4: Commit**

---

## Task 5: 控制台 DisplayManager 实现

**Files:**
- Create: `packages/cli/src/console-display.ts`
- Test: `packages/cli/src/__tests__/console-display.test.ts`

**参考:** `legacy/python/codepilot/ui/display.py`

- [ ] **Step 1: 编写 packages/cli/src/console-display.ts**

`createConsoleDisplay(opts)` 返回 `UICallback`：
- `onTextDelta` → stdout
- `onToolCall` → stderr（带 ⚙ 图标）
- `onToolResult` → stderr（带 ✅/❌ 图标）
- `onError` → stderr（红色）
- `onUsage` → stderr（verbose 模式）
- `onTurnEnd` → stdout 换行

- [ ] **Step 2: 编写测试**

- [ ] **Step 3: 运行测试**

- [ ] **Step 4: Commit**

---

## Task 6: CLI 参数解析 + 应用组装根

**Files:**
- Create: `packages/cli/src/args.ts`
- Create: `packages/cli/src/app.ts`
- Create: `packages/cli/src/repl.ts`
- Modify: `packages/cli/src/index.ts`
- Modify: `packages/cli/package.json`
- Test: `packages/cli/src/__tests__/args.test.ts`
- Test: `packages/cli/src/__tests__/app.test.ts`

**参考:** `legacy/python/codepilot/cli.py`、`legacy/python/codepilot/app.py`、`legacy/python/codepilot/app_factory.py`

- [ ] **Step 1: 修改 packages/cli/package.json**

添加 dependencies (@codepilot/core, @codepilot/llm, effect, @effect/platform) + bin + scripts

- [ ] **Step 2: 编写 packages/cli/src/args.ts**

对应 Python `cli.py parse_args`。支持：prompt (位置参数), --provider, --model, --api-key, --workspace, --no-approve, --no-auto-commit, --config, --verbose, --dry-run, --json, -c/--continue, -r/--resume, -g/--goal, --version, --help

- [ ] **Step 3: 编写 args.test.ts**

- [ ] **Step 4: 编写 packages/cli/src/app.ts**

对应 Python `app.py` + `app_factory.py`。用 Effect Layer 组装：
1. ConfigManager → 加载配置
2. createProviderFromConfig(config) → LLMProvider Layer
3. ToolRegistryLive + BuiltinToolsLayer → 工具注册表
4. SessionStoreLive → 会话存储
5. adaptLLMProvider(llm) → AgentLoop Provider
6. makeAgentLoopLive(config) → AgentLoopService
7. createConsoleDisplay() → UICallback

导出 `createApp(config, cliArgs)` 返回 `AppRuntime`

- [ ] **Step 5: 编写 packages/cli/src/repl.ts**

`runRepl(app)`: readline 交互循环
`runSingle(app, prompt)`: 单次执行
`runGoal(app, goal)`: goal 模式

- [ ] **Step 6: 编写 packages/cli/src/index.ts（主入口）**

`main()`: parseArgs → ConfigManager.load → createApp → runRepl/runSingle/runGoal

- [ ] **Step 7: 编写 app.test.ts**

- [ ] **Step 8: 运行所有 CLI 测试**

Run: `bun test packages/cli`
Expected: 全部通过

- [ ] **Step 9: 手动验证 CLI 可启动**

Run: `bun run packages/cli/src/index.ts --version`
Expected: `CodePilot v0.1.0`

Run: `bun run packages/cli/src/index.ts --help`
Expected: 显示帮助文本

- [ ] **Step 10: Commit**

---

## Task 7: 端到端测试适配 + 验证

**Files:**
- Modify: `test_complex/suite/runner.py`
- Modify: `test_complex/run.py`

**问题:** `runner.py` 调用 `python -m codepilot`（已损坏），需改为 `bun run packages/cli/src/index.ts`。`run.py` 在 output 目录不存在时崩溃。

- [ ] **Step 1: 修改 runner.py 的 _run_codepilot**

`python -m codepilot` → `bun run packages/cli/src/index.ts`

- [ ] **Step 2: 修改 run.py 确保 output 目录存在**

添加 `OUTPUT_DIR.mkdir(parents=True, exist_ok=True)`

- [ ] **Step 3: 运行 T6 测试验证**

Run: `python test_complex/run.py T6`
Expected: 智能体真正运行，有输出，检查项有通过/失败结果

- [ ] **Step 4: 运行 T1 测试验证**

Run: `python test_complex/run.py T1`
Expected: 脚手架文件生成

- [ ] **Step 5: 运行完整测试套件**

Run: `python test_complex/run.py --all`
Expected: 所有测试执行完毕

- [ ] **Step 6: 运行 TS 单元测试全量验证**

Run: `bun test packages/core packages/llm packages/cli`
Expected: 全部通过

- [ ] **Step 7: Commit**

---

## Self-Review

### 1. Spec coverage

| 需求 | 覆盖 Task |
|------|----------|
| 编译产物为 codepilot 不是 opencode | Task 1 |
| 文件夹/包名统一为 codepilot | Task 1 |
| CLI 入口 | Task 6 |
| 应用组装层 (wiring) | Task 6 |
| 具体 LLM Provider 实现 | Task 2 |
| AgentLoop 工具集成 (tools:[] 修复) | Task 3 |
| LLM ↔ AgentLoop 接口适配 | Task 4 |
| 终端输出渲染 | Task 5 |
| 端到端测试可运行 | Task 7 |

### 2. Placeholder scan

无 TBD/TODO 占位。每个 Task 有具体文件路径、代码结构、测试验证步骤。

### 3. Type consistency

- `Provider` interface 定义在 `loop.ts`，Task 3/4/6 一致引用
- `LLMProviderService` 定义在 `llm/provider.ts`，Task 2/4 一致引用
- `UICallback` 定义在 `agent/types.ts`，Task 5/6 一致引用
- `formatToolsForLLM` 在 Task 3 定义，Task 6 使用
- `adaptLLMProvider` 在 Task 4 定义，Task 6 使用
- `createConsoleDisplay` 在 Task 5 定义，Task 6 使用

### 4. 依赖顺序

Task 1 (命名) → Task 2 (Provider) → Task 3 (工具修复) → Task 4 (适配器) → Task 5 (Display) → Task 6 (CLI 组装) → Task 7 (端到端验证)

Task 1-3 可并行（无相互依赖）。Task 4 依赖 Task 2+3。Task 6 依赖 Task 4+5。Task 7 依赖 Task 6。
