# CodePilot CLI 系统架构文档

> 单用户本地优先的编码智能体，支持 CLI / TUI / Electron 桌面三种入口，共享同一 Effect-TS 核心域。

## 1. 系统架构总览

CodePilot 是 TypeScript + Effect-TS 编码智能体，采用 Effect Layer 组合根模式在 `packages/cli/src/app.ts` 的 `createApp` 中组装所有 Service。

### 1.1 包结构（8 个包）

```
security (0 deps) ← llm ← core ← cli / desktop
                   ↑         ↑
                  tool ← mcp  tui
```

| 包 | 职责 | 依赖 |
|---|---|---|
| `@codepilot/security` | 沙箱、命令过滤、审批、SSRF、密钥 | (无) |
| `@codepilot/llm` | 7+ LLM 适配器 + 熔断器 + 限流器 + SSE | security |
| `@codepilot/tool` | 工具框架：类型、注册表、执行器、7 个内置工具 | security |
| `@codepilot/core` | 核心域：AgentLoop、会话、Provider、DB、上下文、记忆等 | tool, llm, security, mcp |
| `@codepilot/mcp` | MCP 客户端 + MCP 工具实现 | tool, security |
| `@codepilot/cli` | CLI 入口 + REPL | core, llm, tui |
| `@codepilot/tui` | 终端 UI（SolidJS + OpenTUI） | (peer: effect) |
| `@codepilot/desktop` | Electron 外壳 + 渲染层 + sidecar | core, llm |

### 1.2 核心组件

| 组件 | 路径 | 职责 |
|------|------|------|
| createApp | `cli/src/app.ts` | Effect Layer 组装根 |
| AgentLoopService | `core/src/agent/loop.ts` | agentic tool-use 循环 |
| LLM 适配 | `core/src/agent/llm-adapter.ts` | LLM → Agent.Provider 适配 |
| FailoverProvider | `core/src/provider/failover.ts` | 健康轮询 + 故障切换 |
| SessionStore | `core/src/session/store.ts` | Drizzle SQLite 持久化 |
| ToolRegistry | `tool/src/registry.ts` | 工具注册、查找、执行 |
| Sandbox | `security/src/sandbox.ts` | 路径越界 + 命令校验 |
| AcpServer | `core/src/acp/server.ts` | JSON-RPC 协议（编辑器集成） |

## 2. Agent 循环数据流

```
用户输入 → AgentLoopService.run() → Stream<AgentEvent>
  ↓
  loop: Provider.stream(context, tools) → Stream<AgentEvent>
    ├─ 无 ToolCall → turn_end
    └─ 有 ToolCall → ToolRegistry.execute(name, input) → ToolResult
         → SessionStore.persistMessage
```

### AgentEvent 类型

| 事件 | 用途 |
|------|------|
| text_delta | 流式文本片段 |
| thinking_delta | 思考过程片段 |
| tool_call | 工具调用请求 |
| tool_result | 工具执行结果 |
| usage | token 用量 |
| error | 错误事件（不中断流） |
| turn_end | 轮次结束 |

## 3. 工具系统

| 来源 | 数量 | 位置 |
|------|------|------|
| builtin | 7 | `@codepilot/tool/src/builtin/` |
| advanced | 10+ | `@codepilot/core/src/tools/` |
| mcp | 动态 | `@codepilot/mcp/src/mcp-tool.ts` |

工具框架（类型、注册表、执行器）在 `@codepilot/tool`，工具实现在 `@codepilot/core`。

## 4. 安全层级

| 层 | 组件 | 防护 |
|----|------|------|
| L1 | Sandbox.validatePath | 路径遍历、符号链接逃逸 |
| L2 | CommandFilter | 危险命令、链式注入 |
| L3 | ApprovalManager | 写文件/执行命令需确认 |
| L4 | PinnedDnsService | SSRF 防护（DNS 钉扎） |
| L5 | audit_log 表 | 本地 SQLite 留痕 |
| L6 | CircuitBreaker | Provider 不可用时快速失败 |

## 5. 已知限制

| 限制 | 缓解 |
|------|------|
| 单进程 | FailoverProvider 故障切换 + 会话持久化 |
| MCP 同步连接 | 断线时 log warning |
| 文件操作无原子性 | Git 自动提交提供回退 |
| Windows 路径 | path normalize + realpath |
