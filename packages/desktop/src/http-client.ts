/**
 * HttpClient — Desktop 端 HTTP 客户端，直接与 @codepilot/server 通信。
 *
 * 替代原有的 SidecarClient IPC 机制，改用 HTTP + SSE：
 * - REST 调用：fetch() → JSON 响应
 * - SSE 流式：EventSource → 实时事件推送
 * - 自动重连：SSE 断开后指数退避重连
 * - 认证：可选 Basic Auth header
 *
 * 对齐 OpenCode 的 client.ts 模式。
 */

// ============================================================================
// 类型定义
// ============================================================================

export interface HttpClientOptions {
  readonly baseUrl: string;
  readonly password?: string;
  readonly timeoutMs?: number;
}

export interface SSESubscription {
  readonly close: () => void;
}

export type SSEEventHandler = (event: { type: string; data: unknown }) => void;

// ============================================================================
// HttpClient 实现
// ============================================================================

export class HttpClient {
  private readonly baseUrl: string;
  private readonly password?: string;
  private readonly timeoutMs: number;
  private sseConnections = new Set<SSESubscription>();

  constructor(opts: HttpClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.password = opts.password;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  // ── REST 方法 ──

  async get<T = unknown>(path: string, query?: Record<string, string>): Promise<T> {
    const url = this.buildUrl(path, query);
    return this.fetchJson<T>(url, { method: 'GET' });
  }

  async post<T = unknown>(path: string, body?: unknown): Promise<T> {
    const url = this.buildUrl(path);
    return this.fetchJson<T>(url, {
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async put<T = unknown>(path: string, body?: unknown): Promise<T> {
    const url = this.buildUrl(path);
    return this.fetchJson<T>(url, {
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async patch<T = unknown>(path: string, body?: unknown): Promise<T> {
    const url = this.buildUrl(path);
    return this.fetchJson<T>(url, {
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async delete<T = unknown>(path: string): Promise<T> {
    const url = this.buildUrl(path);
    return this.fetchJson<T>(url, { method: 'DELETE' });
  }

  // ── SSE 订阅 ──

  subscribeSSE(path: string, handler: SSEEventHandler): SSESubscription {
    const url = this.buildUrl(path);
    const headers: Record<string, string> = {
      accept: 'text/event-stream',
    };
    if (this.password) {
      headers['authorization'] = `Basic ${Buffer.from(`:${this.password}`).toString('base64')}`;
    }

    // 使用 fetch + ReadableStream 实现 SSE（Electron 环境兼容）
    let controller: AbortController | null = null;
    let closed = false;

    const connect = async () => {
      controller = new AbortController();
      try {
        const response = await fetch(url, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`SSE connection failed: ${response.status}`);
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error('No response body');

        const decoder = new TextDecoder();
        let buffer = '';

        while (!closed) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });

          // 解析 SSE 帧
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const event = parseSSEFrame(frame);
            if (event) {
              handler(event);
            }
          }
        }
      } catch (err) {
        if (!closed && err instanceof Error && err.name !== 'AbortError') {
          // 指数退避重连
          setTimeout(() => {
            if (!closed) connect();
          }, 3000);
        }
      }
    };

    connect();

    const subscription: SSESubscription = {
      close: () => {
        closed = true;
        controller?.abort();
        this.sseConnections.delete(subscription);
      },
    };
    this.sseConnections.add(subscription);
    return subscription;
  }

  // ── SSE 流式 Agent 运行 ──

  async runAgent(
    sessionId: string,
    prompt: string,
    opts?: { goalMode?: boolean; goal?: string },
    onEvent?: (event: unknown) => void,
  ): Promise<void> {
    const path = `/api/session/${sessionId}/agent/run`;
    const url = this.buildUrl(path);

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'text/event-stream',
    };
    if (this.password) {
      headers['authorization'] = `Basic ${Buffer.from(`:${this.password}`).toString('base64')}`;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt, ...opts }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => 'unknown error');
      throw new Error(`Agent run failed: ${response.status} ${text}`);
    }

    if (!response.body) return;

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        const event = parseSSEFrame(frame);
        if (event && onEvent) {
          onEvent(event);
        }
      }
    }
  }

  // ── 内部方法 ──

  private buildUrl(path: string, query?: Record<string, string>): string {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    if (!query || Object.keys(query).length === 0) return url;
    const qs = Object.entries(query)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    return `${url}?${qs}`;
  }

  private async fetchJson<T>(url: string, init: RequestInit): Promise<T> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...((init.headers as Record<string, string>) ?? {}),
    };
    if (this.password) {
      headers['authorization'] = `Basic ${Buffer.from(`:${this.password}`).toString('base64')}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => 'unknown error');
        throw new Error(`HTTP ${response.status}: ${text}`);
      }

      const text = await response.text();
      if (!text) return undefined as T;
      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  // ── 清理 ──

  close(): void {
    for (const conn of this.sseConnections) {
      conn.close();
    }
    this.sseConnections.clear();
  }
}

// ============================================================================
// SSE 帧解析
// ============================================================================

function parseSSEFrame(frame: string): { type: string; data: unknown } | null {
  let eventType = 'message';
  let dataStr = '';

  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) {
      eventType = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataStr += line.slice(5).trim();
    }
  }

  if (!dataStr) return null;

  try {
    return { type: eventType, data: JSON.parse(dataStr) };
  } catch {
    return { type: eventType, data: dataStr };
  }
}

// ============================================================================
// API 便利方法
// ============================================================================

export function createApiClient(opts: HttpClientOptions): ApiClient {
  const client = new HttpClient(opts);

  return {
    client,

    // Session
    listSessions: () => client.get('/api/session'),
    createSession: () => client.post('/api/session'),
    getSession: (id: string) => client.get(`/api/session/${id}`),
    updateSession: (id: string, title: string) => client.patch(`/api/session/${id}`, { title }),
    deleteSession: (id: string) => client.delete(`/api/session/${id}`),
    getSessionMessages: (id: string) => client.get(`/api/session/${id}/messages`),

    // Agent
    runAgent: (
      sessionId: string,
      prompt: string,
      opts?: { goalMode?: boolean; goal?: string },
      onEvent?: (e: unknown) => void,
    ) => client.runAgent(sessionId, prompt, opts, onEvent),
    promptAgent: (
      sessionId: string,
      prompt: string,
      opts?: { goalMode?: boolean; goal?: string },
    ) => client.post(`/api/session/${sessionId}/agent/prompt`, { prompt, ...opts }),

    // Config
    getConfig: (key?: string) => client.get('/api/config', key ? { key } : undefined),
    setConfig: (key: string, value: unknown) => client.put('/api/config', { key, value }),
    resetConfig: () => client.post('/api/config/reset'),

    // Provider
    listProviders: () => client.get('/api/provider'),
    setDefaultProvider: (provider: string) => client.put('/api/provider/default', { provider }),
    testProvider: (id: string) => client.post(`/api/provider/${id}/test`),

    // Tool
    listTools: () => client.get('/api/tool'),

    // Health
    checkHealth: () => client.get('/api/health'),

    // SSE
    subscribeEvents: (handler: SSEEventHandler) => client.subscribeSSE('/api/event', handler),
    subscribeSessionEvents: (sessionId: string, handler: SSEEventHandler) =>
      client.subscribeSSE(`/api/session/${sessionId}/events`, handler),

    // Cleanup
    close: () => client.close(),
  };
}

export interface ApiClient {
  readonly client: HttpClient;
  // Session
  listSessions: () => Promise<unknown>;
  createSession: () => Promise<unknown>;
  getSession: (id: string) => Promise<unknown>;
  updateSession: (id: string, title: string) => Promise<unknown>;
  deleteSession: (id: string) => Promise<unknown>;
  getSessionMessages: (id: string) => Promise<unknown>;
  // Agent
  runAgent: (
    sessionId: string,
    prompt: string,
    opts?: { goalMode?: boolean; goal?: string },
    onEvent?: (e: unknown) => void,
  ) => Promise<void>;
  promptAgent: (
    sessionId: string,
    prompt: string,
    opts?: { goalMode?: boolean; goal?: string },
  ) => Promise<unknown>;
  // Config
  getConfig: (key?: string) => Promise<unknown>;
  setConfig: (key: string, value: unknown) => Promise<unknown>;
  resetConfig: () => Promise<unknown>;
  // Provider
  listProviders: () => Promise<unknown>;
  setDefaultProvider: (provider: string) => Promise<unknown>;
  testProvider: (id: string) => Promise<unknown>;
  // Tool
  listTools: () => Promise<unknown>;
  // Health
  checkHealth: () => Promise<unknown>;
  // SSE
  subscribeEvents: (handler: SSEEventHandler) => SSESubscription;
  subscribeSessionEvents: (sessionId: string, handler: SSEEventHandler) => SSESubscription;
  // Cleanup
  close: () => void;
}
