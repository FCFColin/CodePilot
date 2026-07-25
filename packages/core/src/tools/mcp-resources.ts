import { Effect, Schema } from 'effect';
import {
  ListMcpResourcesInput,
  McpAuthInput,
  ReadMcpResourceInput,
  toInputSchema,
} from '../schema';
import {
  Tool,
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
  type ToolV2,
} from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import { McpClientService } from '../mcp-client';

/**
 * MCP resource tools — 列出/读取 MCP 资源 + 认证管理（P4-3）。
 *
 * 三个工具共享 McpClientService 依赖（可选注入）：
 * - list_mcp_resources: 列出服务器暴露的资源
 * - read_mcp_resource: 读取指定资源内容
 * - mcp_auth: 管理 OAuth 认证（login/logout/status）
 *
 * 当 McpClientService 未装配时返回降级提示（与 mcp 工具一致）。
 * McpClientService 的资源/认证 API 待后续扩展，当前为骨架。
 */

// ---------------------------------------------------------------------------
// list_mcp_resources
// ---------------------------------------------------------------------------

export const listName = 'list_mcp_resources';

export const listDescription = `List resources exposed by MCP servers. Pass an optional 'server' name to scope to one server; omit to list resources across all connected servers. Resources are addressable via read_mcp_resource.`;

const decodeList = makeDecoder(listName, ListMcpResourcesInput);

/** list_mcp_resources 核心逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。 */
function runList(
  input: typeof ListMcpResourcesInput.Type,
): Effect.Effect<ToolResult, ToolError, McpClientService> {
  return Effect.gen(function* () {
    const mcpOpt = yield* Effect.serviceOption(McpClientService);
    if (mcpOpt._tag === 'None') {
      return textResult(
        `MCP resources listing unavailable: McpClientService not configured.${input.server ? ` (requested server: ${input.server})` : ''}`,
        { metadata: { available: false, server: input.server } },
      );
    }
    // McpClientService 资源列举 API 待扩展；当前返回工具列表作为降级
    const tools = yield* mcpOpt.value
      .listAllTools()
      .pipe(Effect.catchAll(() => Effect.succeed([])));
    return textResult(
      `MCP resources (skeleton): ${tools.length} tool(s) available${input.server ? ` on '${input.server}'` : ''}.\nResource listing API not yet wired; tool inventory returned as fallback.`,
      { metadata: { available: true, server: input.server, toolCount: tools.length } },
    );
  });
}

function executeList(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, McpClientService> {
  return Effect.gen(function* () {
    const input = yield* decodeList(rawInput);
    return yield* runList(input);
  });
}

export const ListMcpResourcesTool: ToolDefinition = {
  name: listName,
  description: listDescription,
  inputSchema: toInputSchema(ListMcpResourcesInput),
  execute: executeList,
  maxResultSizeChars: 10000,
};

// ---------------------------------------------------------------------------
// read_mcp_resource
// ---------------------------------------------------------------------------

export const readName = 'read_mcp_resource';

export const readDescription = `Read a specific MCP resource by URI from the given server. Requires 'server' and 'uri'. Returns the resource content as text.`;

const decodeRead = makeDecoder(readName, ReadMcpResourceInput);

/** read_mcp_resource 核心逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。 */
function runRead(
  input: typeof ReadMcpResourceInput.Type,
): Effect.Effect<ToolResult, ToolError, McpClientService> {
  return Effect.gen(function* () {
    const mcpOpt = yield* Effect.serviceOption(McpClientService);
    if (mcpOpt._tag === 'None') {
      return textResult(
        `MCP resource read unavailable: McpClientService not configured (server='${input.server}', uri='${input.uri}').`,
        { isError: true, metadata: { available: false, server: input.server, uri: input.uri } },
      );
    }
    return textResult(
      `MCP resource read (skeleton): server='${input.server}' uri='${input.uri}'.\nResource read API not yet wired; no content returned.`,
      { metadata: { available: true, server: input.server, uri: input.uri } },
    );
  });
}

function executeRead(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, McpClientService> {
  return Effect.gen(function* () {
    const input = yield* decodeRead(rawInput);
    return yield* runRead(input);
  });
}

export const ReadMcpResourceTool: ToolDefinition = {
  name: readName,
  description: readDescription,
  inputSchema: toInputSchema(ReadMcpResourceInput),
  execute: executeRead,
  maxResultSizeChars: 30000,
};

// ---------------------------------------------------------------------------
// mcp_auth
// ---------------------------------------------------------------------------

export const authName = 'mcp_auth';

export const authDescription = `Manage OAuth authentication for an MCP server. Actions: login (start OAuth flow), logout (revoke token), status (check auth state). Requires 'server' and 'action'.`;

const decodeAuth = makeDecoder(authName, McpAuthInput);

/** mcp_auth 核心逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。 */
function runAuth(
  input: typeof McpAuthInput.Type,
): Effect.Effect<ToolResult, ToolError, McpClientService> {
  return Effect.gen(function* () {
    const mcpOpt = yield* Effect.serviceOption(McpClientService);
    if (mcpOpt._tag === 'None') {
      return textResult(
        `MCP auth unavailable: McpClientService not configured (server='${input.server}', action='${input.action}').`,
        { metadata: { available: false, server: input.server, action: input.action } },
      );
    }
    const config = yield* mcpOpt.value
      .getStatus()
      .pipe(Effect.catchAll(() => Effect.succeed(undefined)));
    if (!config) {
      return textResult(`MCP auth: server '${input.server}' is not configured.`, {
        metadata: {
          available: true,
          server: input.server,
          action: input.action,
          configured: false,
        },
      });
    }
    return textResult(
      `MCP auth (skeleton): server='${input.server}' action='${input.action}'.\nOAuth flow management not yet wired; intent recorded only.`,
      {
        metadata: { available: true, server: input.server, action: input.action, configured: true },
      },
    );
  });
}

function executeAuth(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, McpClientService> {
  return Effect.gen(function* () {
    const input = yield* decodeAuth(rawInput);
    return yield* runAuth(input);
  });
}

export const McpAuthTool: ToolDefinition = {
  name: authName,
  description: authDescription,
  inputSchema: toInputSchema(McpAuthInput),
  execute: executeAuth,
  maxResultSizeChars: 5000,
};

// ============================================================================
// V2 Tool Definitions（P2-C-1: 原生 Tool.make 构造，不再经 toolDefinitionToV2）
// ============================================================================

/**
 * list_mcp_resources 工具 V2 实例（opaque ToolV2）。
 * 原生 Tool.make，execute 接收已解码输入 + V2 ToolCallContext。
 * 未集成 ManagedFiles（output 为工具清单摘要，不会超阈值）。
 */
export const ListMcpResourcesToolV2: ToolV2<typeof ListMcpResourcesInput.Type, unknown> =
  Tool.make({
    name: listName,
    description: listDescription,
    input: ListMcpResourcesInput,
    output: Schema.Unknown,
    execute: (input, _ctx) => runList(input),
  });

/**
 * read_mcp_resource 工具 V2 实例（opaque ToolV2）。
 * 原生 Tool.make，execute 接收已解码输入 + V2 ToolCallContext。
 * 未集成 ManagedFiles（skeleton output 为意图确认，不会超阈值）。
 */
export const ReadMcpResourceToolV2: ToolV2<typeof ReadMcpResourceInput.Type, unknown> =
  Tool.make({
    name: readName,
    description: readDescription,
    input: ReadMcpResourceInput,
    output: Schema.Unknown,
    execute: (input, _ctx) => runRead(input),
  });

/**
 * mcp_auth 工具 V2 实例（opaque ToolV2）。
 * 原生 Tool.make，execute 接收已解码输入 + V2 ToolCallContext。
 * 未集成 ManagedFiles（output 为认证状态文本，不会超阈值）。
 */
export const McpAuthToolV2: ToolV2<typeof McpAuthInput.Type, unknown> = Tool.make({
  name: authName,
  description: authDescription,
  input: McpAuthInput,
  output: Schema.Unknown,
  execute: (input, _ctx) => runAuth(input),
});
