/**
 * HTTP Server 核心实现 — 基于原生 Node.js http 模块。
 *
 * 设计要点：
 * - 轻量：不引入 express/fastify 等 framework，原生 http + 手写路由
 * - SSE：原生支持 Server-Sent Events 流式推送
 * - Auth：可选 Basic Auth 中间件
 * - CORS：默认允许所有来源（开发模式）
 * - Body 解析：JSON only，自动 Content-Type 检测
 */
import {
  createServer as httpCreateServer,
  type Server as HttpServerType,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { Layer } from 'effect';
import type { ServerEvent } from './events';
import { serializeSSEEvent, SSE_HEARTBEAT } from './events';
import { Api, type ApiRoute, matchRoute } from './routes';
import { createHandlers } from './handlers';

// ============================================================================
// 类型定义
// ============================================================================

export interface ServerOptions {
  readonly hostname?: string;
  readonly port?: number;
  readonly password?: string;
  readonly corsOrigin?: string;
}

export interface HttpRequest {
  readonly method: string;
  readonly path: string;
  readonly query: Record<string, string>;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly raw: IncomingMessage;
}

export interface HttpResponse {
  readonly status: (code: number) => HttpResponse;
  readonly header: (key: string, value: string) => HttpResponse;
  readonly json: (data: unknown) => void;
  readonly text: (data: string) => void;
  readonly raw: ServerResponse;
  /** 开始 SSE 流，返回写入函数和关闭函数 */
  readonly startSSE: () => { write: (event: ServerEvent) => void; close: () => void };
}

export interface HttpServer {
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly url: () => string;
  readonly port: () => number;
  readonly broadcast: (event: ServerEvent) => void;
}

// ============================================================================
// Body 解析
// ============================================================================

function parseBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'DELETE') {
      resolve(undefined);
      return;
    }
    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.includes('application/json')) {
      resolve(undefined);
      return;
    }
    let data = '';
    req.on('data', (chunk: Buffer) => {
      data += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!data) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(data));
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`));
      }
    });
    req.on('error', reject);
  });
}

// ============================================================================
// URL 解析
// ============================================================================

function parseUrl(url: string): { path: string; query: Record<string, string> } {
  const queryIndex = url.indexOf('?');
  const path = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const queryStr = queryIndex === -1 ? '' : url.slice(queryIndex + 1);
  const query: Record<string, string> = {};
  if (queryStr) {
    for (const pair of queryStr.split('&')) {
      const [key, value] = pair.split('=');
      if (key) query[decodeURIComponent(key)] = value ? decodeURIComponent(value) : '';
    }
  }
  return { path, query };
}

// ============================================================================
// Response 构造器
// ============================================================================

function createResponse(res: ServerResponse): HttpResponse {
  let status = 200;
  const headers: Record<string, string> = {};

  const self: HttpResponse = {
    status(code: number) {
      status = code;
      return self;
    },
    header(key: string, value: string) {
      headers[key] = value;
      return self;
    },
    json(data: unknown) {
      headers['content-type'] = 'application/json';
      res.writeHead(status, headers);
      res.end(JSON.stringify(data));
    },
    text(data: string) {
      headers['content-type'] = 'text/plain; charset=utf-8';
      res.writeHead(status, headers);
      res.end(data);
    },
    raw: res,
    startSSE() {
      headers['content-type'] = 'text/event-stream';
      headers['cache-control'] = 'no-cache';
      headers['connection'] = 'keep-alive';
      headers['access-control-allow-origin'] = '*';
      res.writeHead(status, headers);

      const write = (event: ServerEvent) => {
        try {
          res.write(serializeSSEEvent(event));
        } catch {}
      };
      const close = () => {
        try {
          res.end();
        } catch {}
      };
      return { write, close };
    },
  };
  return self;
}

// ============================================================================
// Auth 中间件
// ============================================================================

function checkAuth(req: IncomingMessage, password: string | undefined): boolean {
  if (!password) return true;
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    const [, pwd] = decoded.split(':');
    return pwd === password;
  } catch {
    return false;
  }
}

// ============================================================================
// CORS 预检
// ============================================================================

function handleCORS(req: IncomingMessage, res: ServerResponse, origin: string): boolean {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'access-control-allow-headers':
        'content-type, authorization, x-opencode-directory, x-opencode-workspace',
      'access-control-max-age': '86400',
    });
    res.end();
    return true;
  }
  return false;
}

// ============================================================================
// SSE 客户端管理
// ============================================================================

interface SSEClient {
  readonly res: ServerResponse;
  readonly sessionId?: string;
}

class SSEClientManager {
  private clients = new Set<SSEClient>();
  private heartbeatTimer: NodeJS.Timeout | undefined;

  add(client: SSEClient): void {
    this.clients.add(client);
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        for (const c of this.clients) {
          try {
            c.res.write(SSE_HEARTBEAT);
          } catch {}
        }
      }, 15_000);
    }
  }

  remove(client: SSEClient): void {
    this.clients.delete(client);
    if (this.clients.size === 0 && this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }

  broadcast(event: ServerEvent, sessionId?: string): void {
    for (const client of this.clients) {
      if (sessionId && client.sessionId && client.sessionId !== sessionId) continue;
      try {
        client.res.write(serializeSSEEvent(event));
      } catch {}
    }
  }

  size(): number {
    return this.clients.size;
  }
}

// ============================================================================
// createServer — 主入口
// ============================================================================

export function createServer(
  layer: Layer.Layer<any, any, never>,
  options: ServerOptions = {},
): HttpServer {
  const hostname = options.hostname ?? '127.0.0.1';
  const port = options.port ?? 0;
  const password = options.password;
  const corsOrigin = options.corsOrigin ?? '*';
  const sseManager = new SSEClientManager();

  const handlers = createHandlers(layer);

  let server: HttpServerType | null = null;
  let actualPort = port;

  async function handleRequest(req: IncomingMessage, res: ServerResponse) {
    // CORS 预检
    if (handleCORS(req, res, corsOrigin)) return;

    // Auth 检查
    if (!checkAuth(req, password)) {
      res.writeHead(401, {
        'content-type': 'application/json',
        'www-authenticate': 'Basic realm="codepilot"',
        'access-control-allow-origin': corsOrigin,
      });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    const { path, query } = parseUrl(req.url ?? '/');
    const body = await parseBody(req).catch(() => undefined);
    const httpRequest: HttpRequest = {
      method: req.method ?? 'GET',
      path,
      query,
      headers: Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.join(',') : (v ?? ''),
        ]),
      ),
      body,
      raw: req,
    };
    const httpResponse = createResponse(res);
    httpResponse.header('access-control-allow-origin', corsOrigin);

    // 路由匹配
    const route = matchRoute(httpRequest.method, httpRequest.path);
    if (!route) {
      httpResponse
        .status(404)
        .json({ error: `Not found: ${httpRequest.method} ${httpRequest.path}` });
      return;
    }

    // 特殊处理 SSE 端点
    if (route.handler === 'events.subscribe') {
      const sseClient: SSEClient = {
        res,
        sessionId: route.params.sessionId,
      };
      sseManager.add(sseClient);

      // 发送连接事件
      try {
        res.write(
          serializeSSEEvent({
            type: 'server.connected',
            data: { timestamp: Date.now() },
          }),
        );
      } catch {}

      req.on('close', () => {
        sseManager.remove(sseClient);
      });
      return;
    }

    // 普通路由处理
    try {
      const handler = (
        handlers as Record<
          string,
          (req: HttpRequest, res: HttpResponse, params: Record<string, string>) => Promise<void>
        >
      )[route.handler];
      if (!handler) {
        httpResponse.status(501).json({ error: `Handler not implemented: ${route.handler}` });
        return;
      }
      await handler(httpRequest, httpResponse, route.params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      try {
        httpResponse.status(500).json({ error: message });
      } catch {}
    }
  }

  return {
    async start() {
      return new Promise<void>((resolve, reject) => {
        server = httpCreateServer(handleRequest);
        server!.on('error', reject);
        server!.listen(port, hostname, () => {
          const addr = server!.address();
          actualPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve();
        });
      });
    },

    async stop() {
      return new Promise((resolve) => {
        if (server) {
          server.close(() => {
            server = null;
            resolve();
          });
        } else {
          resolve();
        }
      });
    },

    url() {
      return `http://${hostname}:${actualPort}`;
    },

    port() {
      return actualPort;
    },

    broadcast(event: ServerEvent) {
      sseManager.broadcast(event);
    },
  };
}
