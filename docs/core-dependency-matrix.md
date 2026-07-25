# `@codepilot/core` 内部依赖矩阵

> 来源: `tmp2.md` P1-D（core 包内部依赖治理）
> 状态: **已实施** — P1-D-1 / P1-D-2 / P1-D-3 / P1-D-4 全部完成
> 最后验证: 2026-07-24

## 1. 问题根因

`@codepilot/core` 占全部 TS 代码 51%（336 文件 / 70K LOC），内含 20+ 职责域。
改动单个模块触发整个 core 重编译/重测试，任意两个模块间均可自由互导，循环依赖易形成。
P0-C 修复了已存在的循环；本文档定义的 DAG + ESLint 规则用于**防止未来再生**。

## 2. 允许的依赖方向（DAG）

```
schema → (无依赖，最底层)
database → schema
tool-framework → schema, database
mcp-client → tool-framework
session → tool-framework, database, schema
agent → session, tool-framework
tools/* → tool-framework, mcp-client
http-server → (仅 Service Tags，无实现依赖 — 适配器层)
subagent → agent, session
```

### 2.1 可视化图（Mermaid）

```mermaid
graph TD
    schema[schema<br/>Schema 模块]
    database[database<br/>Drizzle ORM 层]
    tool-framework[tool-framework<br/>工具框架]
    mcp-client[mcp-client<br/>MCP 客户端]
    session[session<br/>会话存储]
    agent[agent<br/>AgentLoop]
    tools[tools/*<br/>工具实现集]
    subagent[subagent<br/>子代理]
    http-server[http-server<br/>适配器层]

    schema --> database
    schema --> tool-framework
    schema --> session
    database --> tool-framework
    database --> session
    tool-framework --> mcp-client
    tool-framework --> session
    tool-framework --> agent
    tool-framework --> tools
    mcp-client --> tools
    session --> agent
    session --> subagent
    agent --> subagent

    http-server -.->|仅 Service Tags<br/>无实现依赖| agent

    classDef leaf fill:#e8f5e9,stroke:#4caf50
    classDef adapter fill:#fff3e0,stroke:#ff9800
    class schema leaf
    class http-server adapter
```

### 2.2 ASCII 版本

```
                    +----------+
                    |  schema  |  (最底层，无依赖)
                    +----+-----+
              +----------+----------+----------+
              v          v          v
        +----------+ +--------------+ +----------+
        | database | | tool-framework| | session  |
        +----+-----+ +------+-------+ +----+-----+
             |              |              |
             |       +------+-------+      |
             |       v              v      |
             | +----------+ +----------+   |
             | |mcp-client| |  agent   |<--+
             | +----+-----+ +----+-----+
             |      |            |
             |      v            v
             | +----------+ +----------+
             | |  tools/* | | subagent |
             | +----------+ +----------+
             |
    +----------------+
    |  http-server   |  (适配器层 — 仅依赖 Service Tags)
    +----------------+
```

## 3. 模块逐项：允许的依赖

| 模块 | 目录 | 允许依赖（内部） | 允许依赖（外部） |
|------|------|------------------|------------------|
| **schema** | `src/schema/` | （无） | effect |
| **database** | `src/database/` | schema | effect, drizzle-orm, @libsql/client |
| **tool-framework** | `src/tool-framework/` | schema, database | effect, @codepilot/security |
| **mcp-client** | `src/mcp-client/` | tool-framework | effect, @modelcontextprotocol/sdk |
| **session** | `src/session/` | tool-framework, database, schema | effect |
| **agent** | `src/agent/` | session, tool-framework | effect, @codepilot/llm |
| **tools/\*** | `src/tools/` | tool-framework, mcp-client | effect, @codepilot/security |
| **http-server** | `src/http-server/` | **仅自身 `./services.ts` 的 Service Tags** | effect, node:http |
| **subagent** | `src/subagent/` | agent, session | effect |

## 4. 禁止的导入方向

| 被禁止（target） | 不可导入自（from） | 理由 |
|------------------|--------------------|------|
| `schema/**` | `database/**`, `agent/**`, `session/**`, `tools/**`, `http-server/**`, `subagent/**` | schema 是最底层，不可反向依赖上层 |
| `database/**` | `agent/**`, `session/**`, `tools/**`, `http-server/**`, `subagent/**` | database 是底层，不可反向依赖业务层 |
| `http-server/**` | `session/**`, `agent/**`, `database/**`, `tools/**`, `subagent/**`（实现文件） | http-server 是适配器层，仅可依赖 Service Tags，不可导入具体实现 |

> **注意**: http-server 的适配器实现（`ServerAdapterLive`）位于 `src/server-adapter.ts`（core 包根级），
> NOT 在 `src/http-server/` 内部。`http-server/` 目录本身保持纯框架属性。

## 5. 其他模块分类

以下目录不在 DAG 显式定义中，按职责归类：

| 目录 | 归类 | 说明 |
|------|------|------|
| `types/` | 叶子模块 | 纯类型定义，无运行时依赖 |
| `utils/` | 叶子模块 | 纯工具函数 |
| `models/` | 叶子模块 | 数据模型定义 |
| `config/` | 独立模块 | 配置管理，不依赖业务层 |
| `context/` | 独立模块 | 上下文管理 |
| `provider/` | 独立模块 | LLM Provider 注册表 |
| `commands/` | 上层模块 | 命令系统，可依赖 agent/session |
| `git/` | 独立模块 | Git 操作封装 |
| `hook/` | 独立模块 | Hook 系统 |
| `lsp/` | 独立模块 | LSP 集成 |
| `memory/` | 独立模块 | 记忆系统 |
| `plugin/` | 独立模块 | 插件系统 |
| `repomap/` | 独立模块 | 仓库地图 |
| `skill/` | 独立模块 | Skill 系统 |
| `telemetry/` | 独立模块 | 遥测（ADR-001: Local Noop for CLI/TUI） |
| `layers/` | 组合层 | Layer 装配，可依赖所有模块（最终组装点） |
| `server-adapter.ts` | 适配器 | 桥接 core/db Service → http-server Service Tags |

## 6. 强制机制

### 6.1 tsconfig paths 别名（P1-D-2）

`packages/core/tsconfig.json` 定义逻辑边界别名，作为文档与 IDE 导航辅助：

```json
{
  "compilerOptions": {
    "paths": {
      "@core/schema": ["./src/schema/index.ts"],
      "@core/database": ["./src/database/index.ts"],
      "@core/tool-framework": ["./src/tool-framework/index.ts"],
      "@core/agent": ["./src/agent/index.ts"],
      "@core/session": ["./src/session/index.ts"]
    }
  }
}
```

> 这些别名是**累加性**的，不改变现有路径解析，当前代码可继续使用相对路径导入。

### 6.2 ESLint `import/no-restricted-paths`（P1-D-3）

根目录 `eslint.config.js` 配置 `eslint-plugin-import` 的 `no-restricted-paths` 规则，
禁止反向依赖。规则针对 `packages/core/src/` 下的 3 个边界：

1. `schema/**` 不可导入 `database/agent/session/tools/http-server/subagent`
2. `database/**` 不可导入 `agent/session/tools/http-server/subagent`
3. `http-server/**` 不可导入 `session/agent/database/tools/subagent` 实现文件

### 6.3 http-server 适配器层标注（P1-D-4）

`packages/core/src/http-server/index.ts` 顶部注释明确标注适配器层属性；
http-server 内部文件仅导入 `effect`、`node:http`、`node:crypto` 及自身子模块，
不导入任何业务实现文件。

## 7. 当前验证结果（2026-07-24）

通过 Grep 对实际代码验证：

| 检查项 | 结果 |
|--------|------|
| `schema/` 是否导入上层模块 | 无违规（0 处） |
| `database/` 是否导入业务层 | 无违规（0 处） |
| `mcp-client/` 是否导入 agent/session/tools 等 | 无违规（0 处） |
| `subagent/` 是否导入 tools/provider 等 | 无违规（0 处） |
| `http-server/` 是否导入 store-live/impl 实现 | 无违规（0 处） |
| `http-server/` 导入来源 | 仅 effect + node: + 自身子模块 |
| 5 个 index.ts 入口文件 | 全部存在 |

**结论**: 当前代码完全符合 DAG，无禁止方向的导入。
