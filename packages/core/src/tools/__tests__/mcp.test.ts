import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { executeMcpTool, makeMcpToolV2 } from '../mcp';
import { McpClientService } from '../../mcp-client';
import {
  McpError,
  type McpClientStatus,
  type McpHealthReport,
  type McpServerConfig,
  type McpToolInfo,
  type McpToolResult,
} from '../../mcp-client';
import { Tool, ToolContext } from '../../tool-framework';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const DEFAULT_RESULT: McpToolResult = {
  output: 'tool result text',
  isError: false,
  server: 'test-server',
  tool: 'test-tool',
  content: [],
};

const DEFAULT_STATUS: McpClientStatus = {
  connected: false,
  servers: {},
};

const DEFAULT_HEALTH: McpHealthReport = {
  servers: {},
};

const makeMockClient = (
  overrides: {
    connectAll?: () => Effect.Effect<
      Readonly<Record<string, ReadonlyArray<McpToolInfo>>>,
      McpError
    >;
    connectServer?: (
      name: string,
      config: McpServerConfig,
    ) => Effect.Effect<ReadonlyArray<McpToolInfo>, McpError>;
    callTool?: (
      prefixedName: string,
      args: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<McpToolResult, McpError>;
    listAllTools?: () => Effect.Effect<ReadonlyArray<McpToolInfo>, never>;
    getStatus?: () => Effect.Effect<McpClientStatus, never>;
    reconnect?: (name: string) => Effect.Effect<boolean, McpError>;
    reconnectAll?: () => Effect.Effect<number, McpError>;
    disconnect?: (name: string) => Effect.Effect<boolean, McpError>;
    addServer?: (name: string, config: McpServerConfig) => Effect.Effect<boolean, McpError>;
    removeServer?: (name: string) => Effect.Effect<boolean, McpError>;
    disconnectAll?: () => Effect.Effect<void, McpError>;
    healthCheck?: () => Effect.Effect<McpHealthReport, never>;
  } = {},
): typeof McpClientService.Service => ({
  connectAll: overrides.connectAll ?? (() => Effect.succeed({})),
  connectServer: overrides.connectServer ?? (() => Effect.succeed([])),
  callTool: overrides.callTool ?? (() => Effect.succeed(DEFAULT_RESULT)),
  listAllTools: overrides.listAllTools ?? (() => Effect.succeed([])),
  getStatus: overrides.getStatus ?? (() => Effect.succeed(DEFAULT_STATUS)),
  reconnect: overrides.reconnect ?? (() => Effect.succeed(true)),
  reconnectAll: overrides.reconnectAll ?? (() => Effect.succeed(0)),
  disconnect: overrides.disconnect ?? (() => Effect.succeed(true)),
  addServer: overrides.addServer ?? (() => Effect.succeed(true)),
  removeServer: overrides.removeServer ?? (() => Effect.succeed(true)),
  disconnectAll: overrides.disconnectAll ?? (() => Effect.succeed(undefined)),
  healthCheck: overrides.healthCheck ?? (() => Effect.succeed(DEFAULT_HEALTH)),
});

const run = (client: typeof McpClientService.Service, input: unknown) =>
  Effect.runPromise(Effect.either(executeMcpTool({ client }, input, ctx)));

describe('makeMcpTool — definition', () => {
  it('should produce a valid ToolV2', () => {
    const tool = makeMcpToolV2({ client: makeMockClient() });
    expect(tool.name).toBe('mcp');
    const info = Tool.info(tool);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it('should mention {server}__{tool} naming in description', () => {
    const { description } = Tool.info(makeMcpToolV2({ client: makeMockClient() }));
    expect(description).toMatch(/\{server\}__\{tool\}/);
  });
});

describe('makeMcpTool.execute — input validation', () => {
  it('should fail when toolName is missing', async () => {
    const either = await run(makeMockClient(), {});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when args is missing', async () => {
    const either = await run(makeMockClient(), { toolName: 'test__tool' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('makeMcpTool.execute — callTool invocation', () => {
  it('should call client.callTool and return merged text', async () => {
    const mockClient = makeMockClient({
      callTool: (name: string, args: Readonly<Record<string, unknown>>) =>
        Effect.succeed({
          output: `called ${name} with ${JSON.stringify(args)}`,
          isError: false,
          server: 'github',
          tool: 'create_issue',
          content: [],
        }),
    });
    const either = await run(mockClient, {
      toolName: 'github__create_issue',
      args: { title: 'Test' },
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('Server: github');
      expect(either.right.output).toContain('Tool: create_issue');
      expect(either.right.output).toContain('called github__create_issue');
      expect(either.right.metadata?.server).toBe('github');
      expect(either.right.metadata?.tool).toBe('create_issue');
      expect(either.right.isError).toBeFalsy();
    }
  });

  it('should propagate isError flag from MCP result', async () => {
    const mockClient = makeMockClient({
      callTool: () =>
        Effect.succeed({
          output: 'tool failed',
          isError: true,
          server: 'test',
          tool: 'tool',
          content: [],
        }),
    });
    const either = await run(mockClient, { toolName: 'test__tool', args: {} });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.metadata?.isError).toBe(true);
    }
  });

  it('should map McpError to ToolExecutionError', async () => {
    const mockClient = makeMockClient({
      callTool: () => Effect.fail(McpError.execution('test__tool', 'MCP server down')),
    });
    const either = await run(mockClient, { toolName: 'test__tool', args: {} });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/MCP call failed/);
      expect(either.left.message).toMatch(/MCP server down/);
    }
  });
});
