# CodePilot

一款基于 TypeScript + OpenTUI + Electron 的 AI 编码助手 CLI/Desktop 应用。CodePilot 参考 [OpenCode](https://github.com/sst/opencode) 的技术栈（Effect-TS / Drizzle / OpenTUI / Bun / Electron）与功能列表（Session V2 / 协议栈 / 三层安全 / Provider / Tools / Context / Skill / Plugin / Scheduler / RepoMap / Memory 等），构建独立的 AI 编码助手产品。

- **配置目录**: `~/.codepilot/`
- **npm 包名**: `codepilot`
- **品牌**: CodePilot（独立产品，非 OpenCode 本身）

---

## 特性

- **多 Provider 支持（12 个）**: Anthropic / OpenAI / Google / Groq / Mistral / Azure / OpenRouter / Together / DeepSeek / ollama / lmstudio / mock
- **三层安全模型**: 沙箱执行 + 操作审批 + 输出过滤
- **Session V2 持久化**: 基于 Drizzle ORM + SQLite，支持会话恢复与检查点
- **双形态入口**: Electron 桌面应用 + OpenTUI 终端界面 + CLI 命令行
- **Effect-TS 函数式架构**: 基于 Layer / Service / Effect 的可测试架构
- **Context 智能压缩**: summary / hybrid / L2 分层压缩策略
- **工具系统**: 基础工具（bash/edit/read/write/grep/glob/fetch）+ 高级工具（web_search/mcp/skill/todo 等）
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
| FFI | @ff-labs/fff-bun | 0.9+ |

---

## 安装

### 前置要求

- **Bun** 1.3+（构建与运行时）
- **Node** 26+（TUI FFI 渲染需要；若使用 Bun+Node 双栈方案，见 ADR-022）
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

> TUI 使用 OpenTUI 原生渲染器（ADR-023），依赖 Node 26+ 提供 FFI 能力。

### Desktop 桌面应用

```bash
bun run desktop
```

> 基于 Electron 42+ 构建（ADR-026），支持 macOS / Windows / Linux 三平台。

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
| `bun test` | 运行测试（core + llm + tui）|
| `bun run lint` | 类型检查（全部包 tsc --noEmit）|
| `bun run clean` | 清理构建产物 |

### 包结构（Bun Workspaces）

> **#46/#54 修复（2026-07-07）**: 包结构表更新为 10 包（与 `packages/` 目录实际一致）。原表声明 13 包含 `client/` / `ui/` / `web/` 三包实际不存在——`client/` 由 ADR-024 Deferred 解释（服务端架构推迟），`ui/` 与 `web/` 无 ADR 解释已移除。

```
packages/
├── core/              # 核心模块（agent/tool/security/context/provider/db/...）
├── llm/               # LLM Provider 层（Anthropic/OpenAI 兼容/failover/resilience）
├── tui/               # 终端界面（OpenTUI + Solid）
├── cli/               # CLI 入口与 REPL
├── desktop/           # Electron 桌面应用
├── codepilot/         # 发布用聚合包（bin 入口）
├── server/            # 服务端 barrel（ADR-024 Status=Deferred，仅保留包结构占位）
├── schema/            # 公共 schema 定义
├── sdk/               # 外部 SDK
└── plugin/            # 插件运行时
```

**规划中未实现的包**（不计入 10 包，待 ADR-024 重新激活时实施）:

- `client/` — 客户端协议（ADR-025 已 Accepted 但依赖 ADR-024 重新激活）
- `ui/` — 共享 UI 组件（无 ADR，待后续规划）
- `web/` — Web 界面（无 ADR，待后续规划）

### 测试

```bash
# 运行全部测试
bun test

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
- **SecurityLayer**: 安全层（sandbox + approval + filter）

详细架构见 [`docs/architecture.md`](docs/architecture.md)。

### Drizzle Schema（19 表）

核心数据模型基于 Drizzle ORM 定义，覆盖：

| 模块 | 表 |
|------|----|
| 会话 | `session` / `session_message` / `session_file` / `session_permission` |
| Provider | `provider` / `provider_model` |
| 工具 | `tool` / `tool_call` |
| 认证 | `auth_token` / `auth_permission` |
| 配置 | `config` / `config_override` |
| 记忆 | `memory` / `memory_chunk` |
| 知识库 | `knowledge_base` / `knowledge_doc` |
| 审计 | `audit_log` |
| 遥测 | `telemetry` |
| 工作区 | `workspace` |

Schema 实现见 [`packages/core/src/db/schema.ts`](packages/core/src/db/schema.ts)。

### 三层安全模型

1. **沙箱执行（Sandbox）**: 工具调用在受限环境中执行，限制文件系统与网络访问
2. **操作审批（Approval）**: 高风险操作需用户显式确认
3. **输出过滤（Output Filter）**: 工具输出经安全过滤后再返回模型

安全模块见 [`packages/core/src/security/`](packages/core/src/security/)。

### ADR 文档

架构决策记录存放于 [`docs/adr/`](docs/adr/)，关键 ADR：

- [ADR-021](docs/adr/021-tui-evolution.md) - TUI 演进
- [ADR-022](docs/adr/022-runtime-selection.md) - 运行时选择（Bun + Node 双栈）
- [ADR-023](docs/adr/023-opentui-native-renderer.md) - OpenTUI 原生渲染器
- [ADR-024](docs/adr/024-server-architecture.md) - 服务端架构
- [ADR-025](docs/adr/025-client-protocol.md) - 客户端协议
- [ADR-026](docs/adr/026-desktop-strategy.md) - Desktop 策略
- [ADR-027](docs/adr/027-storage-migration.md) - 存储迁移
- [ADR-028](docs/adr/028-testing-infrastructure.md) - 测试基础设施

---

## 许可证

MIT License

---

## 致谢

CodePilot 的技术栈选型与功能设计参考了 [OpenCode](https://github.com/sst/opencode) 项目（Effect-TS / Drizzle / OpenTUI / Bun / Electron 技术栈，Session V2 / 三层安全 / Provider / Tools / Context 等功能列表）。感谢 OpenCode 团队开源的优秀实践。
