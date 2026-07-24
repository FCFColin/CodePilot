/**
 * MCP 集成测试 — T1.H.1
 *
 * 验证 MCP 客户端完整管道 (使用 makeTestLayer, 不连接真实服务器):
 * - buildMcpToolName / parseMcpToolName 命名约定 (server__tool)
 * - McpError 工厂方法 (connection/toolNotFound/execution/timeout/circuitOpen/ssrfBlocked/validation)
 * - McpClientService via makeTestLayer: connectAll/connectServer/callTool/listAllTools/getStatus
 * - 自定义 callImpl 模拟工具调用
 * - 工具发现 (validateToolList) + 失败处理
 *
 * 不连接真实 MCP 服务器 (stdio/http), 全部基于 makeTestLayer mock。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import * as mcp from '../src/mcp-client';
const {
  McpClientService,
  McpClientLive,
  makeTestLayer,
  McpError,
  buildMcpToolName,
  parseMcpToolName,
  MCP_NAME_SEPARATOR,
  MCP_PATH_KEYS,
  MCP_COMMAND_KEYS,
} = mcp;
import type { McpToolInfo, McpServerConfig, McpToolResult, McpClientStatus } from '../src/mcp-client';

// ============================================================================
// Mock 数据: 工具列表
// ============================================================================

function makeTool(server: string, name: string, description = ''): McpToolInfo {
  return {
    server,
    name: buildMcpToolName(server, name),
    description,
    inputSchema: { type: 'object', properties: {} },
    originalName: name,
  };
}

const fsTools: ReadonlyArray<McpToolInfo> = [
  makeTool('fs', 'read_file', 'Read a file'),
  makeTool('fs', 'write_file', 'Write a file'),
  makeTool('fs', 'list_files', 'List files'),
];

const gitTools: ReadonlyArray<McpToolInfo> = [
  makeTool('git', 'status', 'Git status'),
  makeTool('git', 'diff', 'Git diff'),
];

// ============================================================================
// 辅助: 装配 makeTestLayer
// ============================================================================

function withTestLayer<R, A>(
  tools: Readonly<Record<string, ReadonlyArray<McpToolInfo>>>,
  callImpl: (
    server: string,
    originalName: string,
    args: Record<string, unknown>,
  ) => Effect.Effect<ReadonlyArray<{ type: string; text: string }>, McpError>,
  program: Effect.Effect<A, never, R | McpClientService>,
): Promise<A> {
  const layer = makeTestLayer(tools, callImpl);
  return Effect.runPromise(Effect.provide(program, layer));
}

// ============================================================================
// 测试用例
// ============================================================================

describe('MCP 集成测试 (T1.H.1)', () => {
  describe('工具命名约定 buildMcpToolName / parseMcpToolName', () => {
    it('buildMcpToolName 使用双下划线分隔', () => {
      expect(buildMcpToolName('fs', 'read_file')).toBe('fs__read_file');
      expect(buildMcpToolName('git', 'status')).toBe('git__status');
    });

    it('buildMcpToolName 不重复添加分隔符', () => {
      // 即使 originalName 含 __ 也只附加一次 (server__ + originalName)
      expect(buildMcpToolName('fs', 'already__tool')).toBe('fs__already__tool');
    });

    it('parseMcpToolName 拆分合法名称', () => {
      const parsed = parseMcpToolName('fs__read_file');
      expect(parsed).not.toBeNull();
      expect(parsed!.server).toBe('fs');
      expect(parsed!.originalName).toBe('read_file');
    });

    it('parseMcpToolName 含多个分隔符时取第一个', () => {
      const parsed = parseMcpToolName('fs__already__tool');
      expect(parsed!.server).toBe('fs');
      expect(parsed!.originalName).toBe('already__tool');
    });

    it('parseMcpToolName 无分隔符返回 null', () => {
      expect(parseMcpToolName('no-separator')).toBeNull();
      expect(parseMcpToolName('')).toBeNull();
    });

    it('MCP_NAME_SEPARATOR 为双下划线', () => {
      expect(MCP_NAME_SEPARATOR).toBe('__');
    });
  });

  describe('MCP_PATH_KEYS / MCP_COMMAND_KEYS 沙箱键集合', () => {
    it('MCP_PATH_KEYS 含 path/file_path/directory 等键', () => {
      expect(MCP_PATH_KEYS.has('path')).toBe(true);
      expect(MCP_PATH_KEYS.has('file_path')).toBe(true);
      expect(MCP_PATH_KEYS.has('directory')).toBe(true);
      expect(MCP_PATH_KEYS.has('folder')).toBe(true);
    });

    it('MCP_COMMAND_KEYS 含 command/cmd/shell 等键', () => {
      expect(MCP_COMMAND_KEYS.has('command')).toBe(true);
      expect(MCP_COMMAND_KEYS.has('cmd')).toBe(true);
      expect(MCP_COMMAND_KEYS.has('shell')).toBe(true);
      expect(MCP_COMMAND_KEYS.has('script')).toBe(true);
    });

    it('MCP_PATH_KEYS 与 MCP_COMMAND_KEYS 不重叠', () => {
      for (const k of MCP_PATH_KEYS) {
        expect(MCP_COMMAND_KEYS.has(k)).toBe(false);
      }
    });
  });

  describe('McpError 工厂方法', () => {
    it('connection 错误含 serverName', () => {
      const e = McpError.connection('srv', 'failed');
      expect(e._tag).toBe('McpConnectionError');
      expect(e.serverName).toBe('srv');
      expect(e.message).toContain('failed');
    });

    it('toolNotFound 错误含 toolName', () => {
      const e = McpError.toolNotFound('srv__missing');
      expect(e._tag).toBe('McpToolNotFoundError');
      expect(e.toolName).toBe('srv__missing');
    });

    it('execution 错误含 toolName + cause', () => {
      const cause = new Error('inner');
      const e = McpError.execution('srv__tool', 'exec failed', cause);
      expect(e._tag).toBe('McpToolExecutionError');
      expect(e.toolName).toBe('srv__tool');
      expect(e.cause).toBe(cause);
    });

    it('timeout 错误含超时时长', () => {
      const e = McpError.timeout('srv__tool', 30000);
      expect(e._tag).toBe('McpTimeoutError');
      expect(e.message).toContain('30000');
    });

    it('circuitOpen 错误含 server + tool', () => {
      const e = McpError.circuitOpen('srv__tool', 'srv');
      expect(e._tag).toBe('McpCircuitBreakerOpenError');
      expect(e.serverName).toBe('srv');
      expect(e.toolName).toBe('srv__tool');
    });

    it('ssrfBlocked 错误含 server + url', () => {
      const e = McpError.ssrfBlocked('srv', 'http://localhost');
      expect(e._tag).toBe('McpSsrfBlockedError');
      expect(e.serverName).toBe('srv');
      expect(e.message).toContain('localhost');
    });

    it('validation 错误', () => {
      const e = McpError.validation('bad input');
      expect(e._tag).toBe('McpValidationError');
      expect(e.message).toBe('bad input');
    });
  });

  describe('McpClientService makeTestLayer 基础', () => {
    it('connectAll 返回所有服务器工具', async () => {
      const tools = { fs: fsTools, git: gitTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.connectAll();
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(Object.keys(result)).toContain('fs');
      expect(Object.keys(result)).toContain('git');
      expect(result.fs.length).toBe(3);
      expect(result.git.length).toBe(2);
    });

    it('connectServer 返回指定服务器工具', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.connectServer('fs', { type: 'stdio', command: 'x' });
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result.length).toBe(3);
    });

    it('connectServer 不存在的服务器返回空数组', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.connectServer('nonexistent', { type: 'stdio', command: 'x' });
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result.length).toBe(0);
    });

    it('listAllTools 合并所有服务器工具', async () => {
      const tools = { fs: fsTools, git: gitTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.listAllTools();
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result.length).toBe(5);
    });

    it('listAllTools 空配置返回空数组', async () => {
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.listAllTools();
      });
      const result = await withTestLayer(
        {},
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result.length).toBe(0);
    });

    it('getStatus 返回连接状态', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.getStatus();
      });
      const status = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(status.connected).toBe(true);
      expect(status.servers.fs.connected).toBe(true);
      expect(status.servers.fs.tools).toBe(3);
    });

    it('getStatus 空配置 connected=false', async () => {
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.getStatus();
      });
      const status = await withTestLayer(
        {},
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(status.connected).toBe(false);
    });
  });

  describe('McpClientService callTool', () => {
    it('调用存在的工具返回结果', async () => {
      const tools = { fs: fsTools };
      const callImpl = (server: string, name: string) =>
        Effect.succeed([{ type: 'text', text: `result:${server}:${name}` }]);
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.callTool('fs__read_file', { path: '/test.txt' });
      });
      const result = await withTestLayer(tools, callImpl, program);
      expect(result.output).toBe('result:fs:read_file');
      expect(result.isError).toBe(false);
      expect(result.server).toBe('fs');
      expect(result.tool).toBe('read_file');
    });

    it('调用不存在的服务器返回 McpToolNotFoundError', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* Effect.either(c.callTool('nonexistent__tool', {}));
      });
      const either = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(either._tag).toBe('Left');
      if (either._tag === 'Left') {
        expect(either.left._tag).toBe('McpToolNotFoundError');
      }
    });

    it('调用不存在的工具名返回 McpToolNotFoundError', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* Effect.either(c.callTool('fs__missing_tool', {}));
      });
      const either = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(either._tag).toBe('Left');
      if (either._tag === 'Left') {
        expect(either.left._tag).toBe('McpToolNotFoundError');
      }
    });

    it('无效工具名 (无分隔符) 返回 McpToolNotFoundError', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* Effect.either(c.callTool('no-separator', {}));
      });
      const either = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(either._tag).toBe('Left');
    });

    it('callImpl 返回多行 text 时 output 用换行合并', async () => {
      const tools = { fs: fsTools };
      const callImpl = () =>
        Effect.succeed([
          { type: 'text', text: 'line1' },
          { type: 'text', text: 'line2' },
          { type: 'text', text: 'line3' },
        ]);
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.callTool('fs__read_file', {});
      });
      const result = await withTestLayer(tools, callImpl, program);
      expect(result.output).toBe('line1\nline2\nline3');
    });

    it('callImpl 失败时返回 McpError', async () => {
      const tools = { fs: fsTools };
      const callImpl = () => Effect.fail(McpError.execution('fs__read_file', 'boom'));
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* Effect.either(c.callTool('fs__read_file', {}));
      });
      const either = await withTestLayer(tools, callImpl, program);
      expect(either._tag).toBe('Left');
      if (either._tag === 'Left') {
        expect(either.left._tag).toBe('McpToolExecutionError');
      }
    });

    it('无 callImpl 时使用默认实现 (返回 ok:工具名)', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.callTool('fs__read_file', {});
      });
      // 不传 callImpl, 使用 makeTestLayer 默认实现
      const layer = makeTestLayer(tools);
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result.output).toBe('ok:read_file');
    });
  });

  describe('McpClientService 连接管理', () => {
    it('reconnect 返回 true', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.reconnect('fs');
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result).toBe(true);
    });

    it('reconnectAll 返回 0 (testLayer 无失败服务器)', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.reconnectAll();
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result).toBe(0);
    });

    it('disconnect 返回 true', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.disconnect('fs');
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result).toBe(true);
    });

    it('addServer 返回 true', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.addServer('new', { type: 'stdio', command: 'x' });
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result).toBe(true);
    });

    it('removeServer 返回 true', async () => {
      const tools = { fs: fsTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        return yield* c.removeServer('fs');
      });
      const result = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      expect(result).toBe(true);
    });

    it('disconnectAll 完成', async () => {
      const tools = { fs: fsTools, git: gitTools };
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        yield* c.disconnectAll();
        return yield* c.getStatus();
      });
      const status = await withTestLayer(
        tools,
        () => Effect.succeed([{ type: 'text', text: 'ok' }]),
        program,
      );
      // testLayer 的 disconnectAll 不修改状态, 但应正常完成
      expect(status).toBeDefined();
    });
  });

  describe('McpClientService 完整管道', () => {
    it('connectAll → listAllTools → callTool 完整流程', async () => {
      const tools = { fs: fsTools, git: gitTools };
      const callImpl = (server: string, name: string) =>
        Effect.succeed([{ type: 'text', text: `exec:${server}:${name}` }]);
      const program = Effect.gen(function* () {
        const c = yield* McpClientService;
        yield* c.connectAll();
        const all = yield* c.listAllTools();
        const result = yield* c.callTool('git__status', {});
        return { all, result };
      });
      const { all, result } = await withTestLayer(tools, callImpl, program);
      expect(all.length).toBe(5);
      expect(result.output).toBe('exec:git:status');
      expect(result.server).toBe('git');
    });
  });
});
