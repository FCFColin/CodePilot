/**
 * MCP 模块入口。
 *
 * 架构:
 * - `types.ts`         — McpError / McpToolInfo / McpServerConfig / 命名约定
 * - `transport.ts`     — stdio / streamable HTTP 传输构造 (Effect 封装)
 * - `client.ts`        — McpClientService (Effect Service): 多服务器管理 + 熔断 + 重试
 * - `server.ts`        — McpServerService (Effect Service): 将 ToolRegistry 暴露为 MCP
 * - `registry.ts`      — 桥接 McpClient 与 ToolRegistry (sync bootstrap)
 * - `sandbox-proxy.ts` — McpSandboxProxyService: 路径/命令校验
 *
 * ADR-024 (全盘 Effect-TS): 所有 MCP I/O 通过 Effect 表达。
 * ADR-025 (全盘 OpenCode 协议栈): 对接 @modelcontextprotocol/sdk。
 *
 * 工具命名规则: `{server}__{tool}` (双下划线分隔，对齐 Python 实现)。
 */

export * from "./types"
export * from "./transport"
export * from "./client"
export * from "./server"
export * from "./registry"
export * from "./sandbox-proxy"
