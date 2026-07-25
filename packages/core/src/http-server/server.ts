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
import { timingSafeEqual } from 'node:crypto';
import type { Layer } from 'effect';
import type { ServerEvent } from './events';
import { serializeSSEEvent, SSE_HEARTBEAT } from './events';
import { Api, type ApiRoute, matchRoute } from './routes';
import { createHandlers } from './handlers';
import type { HttpRequest, HttpResponse } from './types';

// 类型从 ./types 抽离以打破 server.ts ↔ handlers.ts 循环依赖；
// 此处 re-export 保持对外 API 向后兼容。
export type { HttpRequest, HttpResponse } from './types';

// ============================================================================
// 类型定义
// ============================================================================

export interface ServerOptions {
  readonly hostname?: string;
  readonly port?: number;
  readonly password?: string;
  readonly corsOrigin?: string;
  readonly rateLimit?: { readonly maxRpm: number; readonly windowMs?: number };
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

export function createResponse(res: ServerResponse, corsOrigin: string): HttpResponse {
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
      headers['access-control-allow-origin'] = corsOrigin;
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

export function checkAuth(req: IncomingMessage, password: string | undefined): boolean {
  if (!password) return true;
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    const [, pwd] = decoded.split(':');
    const a = Buffer.from(pwd ?? '');
    const b = Buffer.from(password);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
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
// 速率限制 (P2-A-4): 按客户端 IP 的固定窗口计数器
// ============================================================================

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly hits = new Map<string, RateLimitEntry>();
  private readonly windowMs: number;

  constructor(private readonly maxRpm: number, windowMs: number = 60_000) {
    this.windowMs = windowMs;
  }

  /**
   * 检查 IP 是否在限额内。每次调用计数 +1。
   * 返回 allowed / remaining / retryAfterMs。
   */
  check(ip: string): { allowed: boolean; remaining: number; retryAfterMs: number } {
    const now = Date.now();
    const entry = this.hits.get(ip);
    if (!entry || now > entry.resetAt) {
      const ne: RateLimitEntry = { count: 1, resetAt: now + this.windowMs };
      this.hits.set(ip, ne);
      return { allowed: true, remaining: Math.max(0, this.maxRpm - 1), retryAfterMs: this.windowMs };
    }
    entry.count++;
    const allowed = entry.count <= this.maxRpm;
    return {
      allowed,
      remaining: Math.max(0, this.maxRpm - entry.count),
      retryAfterMs: Math.max(0, entry.resetAt - now),
    };
  }

  /** 清除指定 IP 或全部计数 */
  reset(ip?: string): void {
    if (ip) this.hits.delete(ip);
    else this.hits.clear();
  }

  /** 当前追踪的 IP 数 (测试/监控用) */
  size(): number {
    return this.hits.size;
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
  const rateLimiter = options.rateLimit
    ? new RateLimiter(options.rateLimit.maxRpm, options.rateLimit.windowMs ?? 60_000)
    : null;

  const handlers = createHandlers(layer);

  let server: HttpServerType | null = null;
  let actualPort = port;

  async function handleRequest(req: IncomingMessage, res: ServerResponse) {
    // CORS 预检
    if (handleCORS(req, res, corsOrigin)) return;

    // 速率限制 (P2-A-4): 按客户端 IP 限流，超限返回 429
    if (rateLimiter) {
      const ip = req.socket.remoteAddress ?? 'unknown';
      const rl = rateLimiter.check(ip);
      if (!rl.allowed) {
        const retryAfter = Math.max(1, Math.ceil(rl.retryAfterMs / 1000));
        res.writeHead(429, {
          'content-type': 'application/json',
          'retry-after': String(retryAfter),
          'access-control-allow-origin': corsOrigin,
        });
        res.end(JSON.stringify({ error: 'Too Many Requests', retryAfter }));
        return;
      }
    }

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
    const httpResponse = createResponse(res, corsOrigin);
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
