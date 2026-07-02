# 去耦合设计文档 (Decoupling Plan)

**日期**: 2026-07-03
**项目**: codepilot-cli v0.2.0

## 1. 目标

对 codepilot-cli 单体代码库进行系统化解耦，以**可维护性**为第一驱动目标，覆盖：接口隔离、多包拆分、可复用库提取、插件化架构四个维度。

## 2. 架构总览

```
┌──────────────────────────────────────────────────┐
│                  App Layer                        │
│   cli.py  app.py  app_factory.py  _repl.py       │
│   app_commands.py  commands/                     │
├──────────────────────────────────────────────────┤
│             Business Logic Layer                  │
│   agent/  context/  session/  hooks/  git/       │
├──────────────────────────────────────────────────┤
│              Core Domain Layer                    │
│   providers/protocols  tools/protocols           │
│   security/protocols                              │
├──────────────────────────────────────────────────┤
│            Foundation Layer (0 外部依赖)         │
│   exceptions  config  crypto  audit  utils       │
│   logging_config  resilience  migrations  undo   │
└──────────────────────────────────────────────────┘

Optional / Plugin Layer:
   mcp/  telemetry/  repomap/  memory/  cost/
```

**核心原则**：
- 上层依赖下层，禁止循环依赖
- 每层对外暴露明确的 Protocol 接口，实现细节不暴露给上层
- Foundation Layer 零外部依赖（仅 Python 标准库）
- Optional Layer 通过 entry_points 或 DI 注入，不硬 import

## 3. 分层详细设计

### 3.1 Foundation Layer（零外部依赖）

| 模块 | 策略 | 关键点 |
|------|------|--------|
| `exceptions.py` | 保留 | 只保留 `CodePilotError` 基础层次，移除业务异常引用 |
| `config/` | 保留，消除 Pydantic 硬依赖 | 提取 `ConfigProtocol`，Pydantic 降为实现细节 |
| `crypto.py` | 保留，加密接口协议化 | `CryptographerProtocol`，具体实现惰性加载 |
| `audit.py` | 保留 | 仅依赖标准库 + exceptions |
| `utils.py` | 保留并清理 | 仅保留通用工具函数，移除业务相关逻辑 |
| `logging_config.py` | 保留 | structlog 作为基础设施配置 |
| `resilience.py` | 保留 | `CircuitBreakerProtocol` 抽象 |
| `migrations.py` | 保留 | 仅标准库 |
| `undo.py` | 保留 | 仅标准库 |

**规则**：同层可互相引用，禁止引用 Core/Business/UI 层。

### 3.2 Core Domain Layer

每个子包拆分出 `_protocols.py` 定义纯接口，具体实现移入 `_impl/` 子目录。Business Layer 只依赖协议。

| 子包 | 协议文件 | 关键协议/类型 |
|------|---------|-------------|
| `providers/` | `_protocols.py` | `BaseProvider` Protocol、`AgentEvent`、`Message`、`ToolCall` |
| `tools/` | `_protocols.py` | `BaseTool` Protocol、`ToolRegistry` Protocol、`SandboxProtocol`、`ApprovalProtocol` |
| `security/` | `_protocols.py` | `SandboxInterface`、`ApprovalInterface` |

### 3.3 Business Logic Layer

| 子包 | 协议文件 | 依赖方向 |
|------|---------|---------|
| `agent/` | `_protocols.py` | Foundation + Core + context + session + hooks |
| `context/` | `_protocols.py` | Foundation + Core (token_counter) |
| `session/` | `_protocols.py` | Foundation |
| `hooks/` | `_protocols.py` | Foundation + Core |
| `git/` | `_protocols.py` | Foundation |

**规则**：
- Business Layer 模块之间允许按依赖方向引用（agent → context, agent → session 等）
- 禁止 Business Layer 直接引用 UI 层的具体类，依赖 `UICallback Protocol`
- 禁止 Business Layer 引用 Optional Layer

### 3.4 Optional / Plugin Layer

- 通过 `pyproject.toml` 的 `[project.entry-points."codepilot.extensions"]` 注册
- App 初始化时通过 `importlib.metadata.entry_points()` 发现并加载
- 每个扩展模块实现 `register(app)` 函数
- 对应 optional dependency 不安装时，该模块导入零开销

| 子包 | 依赖 | 加载方式 |
|------|------|---------|
| `mcp/` | `mcp`, `starlette`, `uvicorn` | `pip install codepilot[mcp]` → entry_point |
| `telemetry/` | `opentelemetry-*` | `pip install codepilot[telemetry]` → entry_point |
| `repomap/` | `tree-sitter-language-pack`, `networkx` | `pip install codepilot[repomap]` → entry_point |
| `memory/` | 标准库 | 原位注入，通过 `MemoryProtocol` |
| `cost/` | 标准库 | 原位注入 |

### 3.5 UI Layer

- `DisplayManager` 实现 `UICallback` Protocol（定义在 `agent/events.py`）
- 只通过回调接收数据，不主动 import Business/Core 的具体实现
- UI 渲染所需数据通过回调参数传入

### 3.6 Composition Root

- `App.__init__` 接受已组装完成的组件（Constructor Injection）
- `app_factory.py` 负责按依赖顺序构造所有组件
- App 降级为薄壳：持有组件引用 + 启动循环

## 4. 实施阶段

### Phase 0：协议先行（收益最高，变更最小）

1. 新建 `src/codepilot/protocols/` 包，集中存放跨层基础 Protocol
2. 在每个子包中新建 `_protocols.py`，提取现有接口
3. 添加 `import-linter` 配置，锁定分层导入方向
4. **产出**: 无需拆分代码即可获得可验证的分层边界

### Phase 1：Foundation 加固

5. 检查 Foundation 模块的外部依赖，通过 Protocol 抽象隔离
6. 清理 `exceptions` 层次，移除业务异常引用
7. **产出**: Foundation 零外部依赖验证通过

### Phase 2：Core Domain 分离

8. 拆分 `providers/`、`tools/`、`security/` 的协议与实现
9. 更新所有 Business Layer import 指向协议
10. **产出**: Business 与 Core 实现解耦

### Phase 3：可选模块插件化

11. `mcp/` → 注册为 `codepilot.extensions` entry_point
12. `telemetry/` → 惰性加载 + entry_point
13. `repomap/` → entry_point
14. **产出**: 用户按需安装可选依赖

### Phase 4（可选）：多包拆分

15. 评估是否将 Foundation / Core / Business 拆为独立包
16. 如需拆分，使用 hatchling monorepo 模式
17. **产出**: 独立版本化、发布的多包架构

## 5. 验证标准

- `import-linter` CI 检查通过，无违规导入
- 所有分层单元测试独立运行（mock 跨层依赖）
- Plugin Layer 模块在不安装对应 optional dependency 时导入零开销
- `App` 类的构造接受 mock 注入，单测无需实例化真实组件