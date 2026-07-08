// mcp 模块 Schema 定义 (T3.5 #86)
// 对应 mcp/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 MCP server/tool 注册 IPC 传输使用
import { Schema } from "effect"

/** MCP 传输类型 (对应 mcp/types.ts McpTransport)。 */
export const McpTransport = Schema.Literal("stdio", "sse", "http")
export type McpTransport = Schema.Schema.Type<typeof McpTransport>

/** MCP server 配置 (对应 mcp/types.ts McpServerConfig)。 */
export class McpServerConfig extends Schema.Class<McpServerConfig>("McpServerConfig")({
  name: Schema.String,
  transport: McpTransport,
  command: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Array(Schema.String)),
  url: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
  enabled: Schema.Boolean,
}) {}

/** MCP tool 定义 (对应 mcp/types.ts McpTool)。 */
export class McpTool extends Schema.Class<McpTool>("McpTool")({
  server_name: Schema.String,
  name: Schema.String,
  description: Schema.String,
  input_schema: Schema.Unknown,
}) {}

/** MCP tool 调用结果 (对应 mcp/types.ts McpToolResult)。 */
export class McpToolResult extends Schema.Class<McpToolResult>("McpToolResult")({
  tool_name: Schema.String,
  content: Schema.String,
  is_error: Schema.Boolean,
}) {}
