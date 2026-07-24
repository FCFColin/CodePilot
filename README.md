# CodePilot

一款基于 TypeScript + OpenTUI + Electron 的 AI 编码助手 CLI/Desktop 应用。CodePilot 参考 [OpenCode](https://github.com/sst/opencode) 的技术栈（Effect-TS / Drizzle / OpenTUI / Bun / Electron）与功能列表（Session V2 / 协议栈 / 三层安全 / Provider / Tools / Context / Skill / Plugin / Scheduler / RepoMap / Memory 等），构建独立的 AI 编码助手产品。

- **配置目录**: `~/.codepilot/`
- **npm 包名**: `codepilot`
- **品牌**: CodePilot（独立产品，非 OpenCode 本身）

---

## 特性

- **多 Provider 支持（9+）**: Anthropic / OpenAI / Google / Groq / Mistral / Azure / OpenRouter / Together / DeepSeek / ollama / lmstudio / mock 等（1 个 config-driven provider 聚合多个 OpenAI 兼容预设）
- **三层安全模型**: 沙箱执行 + 操作审批 + 输出过滤 + SSRF 防护
- **Session V2 持久化**: 基于 Drizzle ORM + SQLite，支持会话恢复与检查点
- **多形态入口**: Electron 桌面应用 + OpenTUI 终端界面 + CLI 命令行 + 纯 HTTP 服务端
- **Effect-TS 函数式架构**: 基于 Layer / Service / Effect 的可测试架构
- **Context 智能压缩**: summary / hybrid / L2 分层压缩策略
- **工具系统**: 基础工具（shell/edit/read/write/grep/glob/fetch）+ 高级工具（web_search/mcp/skill/todo 等）
- **Skill / Plugin 系统**: 可扩展的技能与插件机制
- **RepoMap**: 基于 tree-sitter + PageRank 的代码库结构映射
- **Scheduler**: 内置 cron 调度器支持定时任务
- **Memory**: 长期记忆与知识库管理

---

## 技术栈

| 类别 | 技术 | 版本 |
|------|------|------|
| Runtime | Bun | 1.3+（packageManager `bun@1.3.14`）|
| Language | TypeScript | 5.6.x |
| Framework | Effect-TS | 3.21+ |
| ORM | Drizzle ORM | 0.45+ |
| Database | SQLite（@libsql/client）| 0.17+ |
| TUI | OpenTUI（@opentui/core + @opentui/solid）| 0.4+ |
| Desktop | Electron + electron-vite | 42+ / 5+ |
| Build | tsup | 8.3+ |
| Test | bun:test | 内置 |
| Monorepo | Bun Workspaces | - |

---

## 安装

### 前置要求

- **Bun** 1.3+（构建与运行时）
- **Node** 26+（TUI FFI 渲染 / Electron sidecar 需要）
- **git**（RepoMap / Checkpoint 功能需要）

### 安装步骤

```bash
# 克隆仓库
git clone <repo-url> codepilot
cd codepilot

# 安装依赖
bun install

# 构建全部包
bun run build

# 开发模式
bun run dev

# 运行测试
bun run test
```

---

## 使用方式

### CLI 命令行

```bash
# 通过 bun 运行
bun run cli

# 或安装后使用全局命令
codepilot
```

### TUI 终端界面

```bash
bun run tui
```

> TUI 使用 OpenTUI 原生渲染器（ADR-007），依赖 Node 26+ 提供 FFI 能力。

### Desktop 桌面应用

```bash
bun run desktop
```

> 基于 Electron 42+ 构建（ADR-005），支持 macOS / Windows / Linux 三平台。

### 配置

- 配置目录: `~/.codepilot/`
- 配置文件示例: `.codepilot.yml.example`
- 环境变量示例: `.codepilot.env.example`

---

## 开发指南

### 常用脚本

| 命令 | 说明 |
|------|------|
| `bun run dev` | 开发模式（全部包并行 dev）|
| `bun run build` | 构建全部包 |
| `bun run test` | 运行测试 |
| `bun run lint` | 类型检查（全部包 tsc --noEmit）|
| `bun run clean` | 清理构建产物 |

### 包结构（Bun Workspaces，11 包）

```
packages/
├── cli/        # CLI 入口（app.ts 组合 root Layer + REPL）
├── core/       # 核心域：AgentLoop / session / provider / config / commands / git / hooks / subagent / context / memory / repomap / skill / plugin / telemetry / 全部工具实现 / server 适配层 / 14 Schema 模块
├── db/         # 数据库层：Drizzle ORM schema / migrations / DrizzleDbService
├── desktop/    # Electron shell + 完整 SolidJS UI（main/preload/sidecar + UI 组件库 + 18 语言 i18n + pages 系统 + shared 组件层）
├── llm/        # LLM 适配层：9+ Provider 适配器（1 config-driven）+ retryEffect（指数退避重试）+ 统一类型（含 ProviderResponse）
├── mcp/        # MCP client + MCP 工具实现
├── security/   # 安全：sandbox / command filter / approval / SSRF / secret
├── server/     # 纯 HTTP 服务端框架（零 @codepilot 业务依赖）：native http + 手写路由 + SSE + Auth/CORS
├── shared/     # 跨端共享 UI 工具与类型：ui-types / types / props / utils / stream / diff
├── tool/       # 工具框架（仅类型/registry/executor/service/schema）
└── tui/        # 终端 UI：SolidJS + OpenTUI 渲染器
```

依赖方向（无循环依赖）：

```
cli → core + llm + server + tui
desktop → core + llm + server + shared + db
core → tool + llm + security + mcp + db + server
tool → security
mcp → tool + security
llm → shared
db → (外部: drizzle-orm, libsql)
shared → (外部: solid-js peerDependency)
tui → shared
server → (外部: effect)
```

### 测试

```bash
# 运行全部测试
bun run test

# 仅运行 core 包测试
cd packages/core && bun test

# TUI 测试需在 tui 包目录下运行
cd packages/tui && bun test
```

---

## 架构说明

### Effect-TS Layer 架构

CodePilot 采用 Effect-TS 的 Layer 模式组织依赖注入：

- **ConfigLayer** / **DbLayer** / **LoggerLayer**: 基础设施层
- **SessionStoreLive** / **ToolRegistryService** / **ProviderRegistry**: 核心服务层
- **SecurityLayer**: 安全层（sandbox + approval + filter + SSRF）

详细架构见 [`ARCHITECTURE.md`](ARCHITECTURE.md)。

### Drizzle Schema（25 表）

核心数据模型基于 Drizzle ORM 定义，按业务域拆分为 4 个子模块（tables-session / tables-provider / tables-tool / tables-misc），覆盖会话、Provider、工具、认证、配置、记忆、知识库、审计、遥测、工作区、调度、RepoMap 等。

Schema 实现见 [`packages/db/src/schema.ts`](packages/db/src/schema.ts)。

### 三层安全模型

1. **沙箱执行（Sandbox）**: 工具调用在受限环境中执行，限制文件系统与网络访问
2. **操作审批（Approval）**: 高风险操作需用户显式确认
3. **输出过滤（Output Filter）**: 工具输出经安全过滤后再返回模型

安全模块见 [`packages/security/`](packages/security/)。

### ADR 文档

架构决策记录存放于 [`docs/adr/`](docs/adr/)，共 11 份（ADR-001 ~ ADR-011），索引见 [`docs/adr/README.md`](docs/adr/README.md)：

- [ADR-001](docs/adr/001-no-enterprise-telemetry.md) - 禁用企业级遥测
- [ADR-002](docs/adr/002-event-based-provider-streaming.md) - 基于事件的 Provider 流式
- [ADR-003](docs/adr/003-tui-architecture.md) - TUI 架构
- [ADR-004](docs/adr/004-effect-ts-architecture.md) - Effect-TS 全栈架构
- [ADR-005](docs/adr/005-desktop-strategy.md) - Desktop 策略
- [ADR-006](docs/adr/archive/006-effect-v4-migration-assessment.md) - Effect v4 迁移评估（已归档）
- [ADR-007](docs/adr/007-opentui-terminal-capabilities.md) - OpenTUI 终端能力
- [ADR-008](docs/adr/archive/008-core-package-split.md) - Core 拆分评估（已归档）
- [ADR-009](docs/adr/009-v1-v2-tool-convergence.md) - V1/V2 工具收敛
- [ADR-010](docs/adr/010-tui-plugin-and-ui-kit-extraction.md) - TUI 插件与 UI kit 评估
- [ADR-011](docs/adr/011-cross-package-context-tag-sharing.md) - 跨包 Context.Tag 重名模式

---

## 许可证

MIT License

---

## 致谢

CodePilot 的技术栈选型与功能设计参考了 [OpenCode](https://github.com/sst/opencode) 项目（Effect-TS / Drizzle / OpenTUI / Bun / Electron 技术栈，Session V2 / 三层安全 / Provider / Tools / Context 等功能列表）。感谢 OpenCode 团队开源的优秀实践。
