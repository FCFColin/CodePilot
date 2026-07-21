// mcp 模块 Schema 定义
// MCP 工具元信息跨进程 IPC / 持久化使用
import { Schema } from 'effect';

/** MCP 工具描述 (对应 mcp/types.ts McpToolInfo 的 IPC 投影)。 */
export class McpTool extends Schema.Class<McpTool>('McpTool')({
  server_name: Schema.String,
  name: Schema.String,
  description: Schema.String,
  input_schema: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
}) {}
