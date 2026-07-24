// MCP 服务端 — 将 CodePilot 工具暴露为 MCP 服务
// 迁移自 src/codepilot/mcp/server.py 的 CodePilotMCPServer
// ADR-025: 对接 @modelcontextprotocol/sdk Server
//
// 与 Python 等价行为:
// 1. stdio 模式 (默认，适配 Claude Desktop)
// 2. SSE 模式 (HTTP /sse GET + /messages POST)
// 3. list_tools: 从 ToolRegistryService 列出，转 MCP Tool
// 4. call_tool: 调用 ToolRegistryService.execute，转 TextContent
import { Context, Effect, Layer, Runtime } from 'effect';
import * as http from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ToolRegistryService, ToolExecutorService } from '../tool-framework';
import type { ToolContext, ToolResult, ToolError } from '../tool-framework';
import { McpError } from './types';

// ---------------------------------------------------------------------------
// 服务接口
// ---------------------------------------------------------------------------

export interface McpServerOptions {
  /** MCP 服务器名 (默认 "codepilot") */
  readonly serverName?: string;
  /** MCP 服务器版本 (默认 "0.1.0") */
  readonly serverVersion?: string;
  /** 默认 ToolContext (server 端不绑定会话) */
  readonly defaultContext?: ToolContext;
}

export interface McpServerInterface {
  /** stdio 模式运行 (阻塞) */
  readonly runStdio: () => Effect.Effect<void, McpError>;
  /** SSE 模式运行 (阻塞) */
  readonly runSse: (host: string, port: number) => Effect.Effect<void, McpError>;
}

export class McpServerService extends Context.Tag('McpServerService')<
  McpServerService,
  McpServerInterface
>() {}

// ---------------------------------------------------------------------------
// 默认 ToolContext (用于 server 端调用工具)
// ---------------------------------------------------------------------------

const DEFAULT_CTX: ToolContext = {
  sessionID: 'mcp-server',
  agentID: 'mcp',
  messageID: 'mcp',
  toolCallID: 'mcp',
};

// ---------------------------------------------------------------------------
// 内部: 构造 MCP Server 实例并注册 handler
// ---------------------------------------------------------------------------

function buildMcpServer(
  registry: typeof ToolRegistryService.Service,
  opts: McpServerOptions,
  // Task 1.3 (codebase-deep-slim-v2): 捕获 Layer 构造时的 runtime，
  // 供 MCP callback 通过 Runtime.runPromise 提供 Service 上下文
  // （ToolExecutorService.execute 内部 yield* ToolRegistryService / SecurityService 等）。
  // runtime 在 Layer 边界捕获，包含调用方注入的全部 Service。
  runtime: Runtime.Runtime<never>,
): Server {
  const server = new Server(
    { name: opts.serverName ?? 'codepilot', version: opts.serverVersion ?? '0.1.0' },
    { capabilities: { tools: {} } },
  );

  // list_tools handler
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const names = await Effect.runPromise(registry.list());
    const tools = await Promise.all(
      names.map(async (name) => {
        const t = await Effect.runPromise(registry.get(name));
        // ToolDefinition 暂未携带 inputSchema — 返回默认对象 schema
        // 对应 Python: `if not isinstance(params, dict): params = {"type":"object","properties":{}}`
        return {
          name: t.name,
          description: t.description,
          inputSchema: { type: 'object', properties: {} },
        };
      }),
    );
    return { tools };
  });

  // call_tool handler
  // Task 1.3 (codebase-deep-slim-v2): 工具执行统一走 ToolExecutorService（带权限检查 +
  // 命令过滤 + sanitizeToolResult + Telemetry + AuditLog），与 core/src/agent/loop.ts
  // 的 executeTool 适配器模式对齐。Task 1.1 已把 ToolExecutorService.execute 错误通道
  // 改为 never（Live 内部 catchAllCause 折叠为 isError=true 的 ToolResult），故 Some 分支
  // 无需再包 catchAllCause。
  // serviceOption fallback 保留 V1 tool.execute + Effect.either 路径，兼容未注入
  // ToolExecutorServiceLive 的环境（MCP server 调用方尚未注入；Task 1.5+ 处理）。
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const ctx = opts.defaultContext ?? DEFAULT_CTX;
    const either = await Runtime.runPromise(runtime)(
      Effect.either(
        Effect.gen(function* () {
          const executorOpt = yield* Effect.serviceOption(ToolExecutorService);
          if (executorOpt._tag === 'Some') {
            // V2 路径：ToolExecutorService.execute（错误通道 never，由 Live 折叠为 isError=true）
            return yield* executorOpt.value.execute(name, args, ctx);
          }
          // V1 fallback：直接 tool.execute（ToolError 由外层 Effect.either 捕获）
          const tool = yield* registry.get(name);
          return yield* tool.execute(args, ctx);
        }) as unknown as Effect.Effect<ToolResult, ToolError, never>,
      ),
    );
    if (either._tag === 'Left') {
      return {
        content: [{ type: 'text', text: either.left.message }],
        isError: true,
      };
    }
    return {
      content: [{ type: 'text', text: either.right.output }],
      isError: either.right.isError ?? false,
    };
  });

  return server;
}

// ---------------------------------------------------------------------------
// Live Layer
// ---------------------------------------------------------------------------

export const McpServerLive = (
  opts: McpServerOptions = {},
): Layer.Layer<McpServerService, never, ToolRegistryService> =>
  Layer.effect(
    McpServerService,
    Effect.gen(function* () {
      const registry = yield* ToolRegistryService;
      // Task 1.3 (codebase-deep-slim-v2): 捕获当前 runtime（包含 Layer 上下文中所有
      // 已注入的 Service，如 ToolExecutorService / SecurityService 等），供 MCP callback
      // 通过 Runtime.runPromise 提供 Service 上下文。ToolExecutorService 未注入时
      // serviceOption 返回 None，自动 fallback 到 V1 tool.execute 路径。
      const runtime = (yield* Effect.runtime()) as unknown as Runtime.Runtime<never>;
      return McpServerService.of({
        runStdio: () =>
          Effect.gen(function* () {
            const server = buildMcpServer(registry, opts, runtime);
            const transport = new StdioServerTransport();
            yield* Effect.tryPromise({
              try: () => server.connect(transport),
              catch: (e) =>
                McpError.connection(
                  '(server)',
                  `stdio connect failed: ${e instanceof Error ? e.message : String(e)}`,
                  e,
                ),
            });
            // 阻塞直到 server 关闭
            yield* Effect.never;
          }),

        runSse: (host, port) =>
          Effect.gen(function* () {
            const server = buildMcpServer(registry, opts, runtime);
            // 跟踪活跃 SSE transport (按 sessionId)
            const transports = new Map<string, SSEServerTransport>();

            const httpServer = http.createServer((req, res) => {
              const url = req.url ?? '/';
              if (url === '/sse') {
                // 建立 SSE 连接
                const transport = new SSEServerTransport('/messages', res);
                const sid = transport.sessionId;
                transports.set(sid, transport);
                void server.connect(transport).catch((e) => {
                  // 连接失败时记录但不抛 (Python 行为一致)
                  void e;
                });
                transport.onclose = () => transports.delete(sid);
              } else if (url.startsWith('/messages')) {
                // POST 消息路由到对应 transport
                // 简化实现: 用查询参数 sessionId 路由
                const u = new URL(`http://x${url}`);
                const sid = u.searchParams.get('sessionId') ?? '';
                const transport = transports.get(sid);
                if (!transport) {
                  res.writeHead(404);
                  res.end('session not found');
                  return;
                }
                void transport.handlePostMessage(req, res).catch(() => undefined);
              } else {
                res.writeHead(404);
                res.end('not found');
              }
            });

            yield* Effect.tryPromise({
              try: () =>
                new Promise<void>((resolve, reject) => {
                  httpServer.on('error', reject);
                  httpServer.listen(port, host, () => {
                    // 阻塞直到 server 关闭 (与 uvicorn.serve 等价)
                    httpServer.on('close', resolve);
                  });
                }),
              catch: (e) =>
                McpError.connection(
                  '(server)',
                  `SSE listen failed: ${e instanceof Error ? e.message : String(e)}`,
                  e,
                ),
            });
          }),
      });
    }),
  );
