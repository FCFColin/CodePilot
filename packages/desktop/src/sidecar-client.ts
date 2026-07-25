// sidecar-client.ts — Sidecar 客户端 (utilityProcess IPC)

import { existsSync } from 'node:fs';
import { Effect, Schema } from 'effect';

import {
  createRpcDispatcher,
  type SidecarStatus,
  type SidecarRequest,
  type SidecarResponse,
  type SidecarEvent,
  type SidecarMessage,
  type RpcDispatcher,
  type RpcPending,
} from './sidecar-rpc';
import { getLogger } from './logging';

// Re-export protocol types for consumers
export type {
  SidecarStatus,
  SidecarRequest,
  SidecarResponse,
  SidecarEvent,
  SidecarEventName,
  SidecarMessage,
  RpcDispatcher,
  RpcPending,
} from './sidecar-rpc';

// Re-export factory for test consumers (createRpcDispatcher is a value, not a type)
export { createRpcDispatcher } from './sidecar-rpc';

// ─── SidecarClient 接口 ─────────────────────────────────────────

export interface SidecarClient {
  start(): Promise<void>;
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
  getStatus(): SidecarStatus;
  stop(): Promise<void>;
  onStatusChange(callback: (status: SidecarStatus) => void): () => void;
  onEvent(callback: (event: SidecarEvent) => void): () => void;
}

export interface SidecarClientOptions {
  readonly entryPath: string;
  readonly startTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  readonly nodeArgs?: string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly forkImpl?: UtilityProcessFork;
}

export interface UtilityProcessFork {
  (
    modulePath: string,
    args?: string[],
    options?: { env?: NodeJS.ProcessEnv; serviceName?: string },
  ): UtilityProcessChild;
}

export interface UtilityProcessChild {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: unknown) => void): this;
  on(event: 'exit', listener: (code: number) => void): this;
  kill(): boolean;
  pid?: number;
}

// ─── SidecarClient 实现 ─────────────────────────────────────────

export function createSidecarClient(options: SidecarClientOptions): SidecarClient {
  const startTimeoutMs = options.startTimeoutMs ?? 5000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
  const entryPath = options.entryPath;

  let status: SidecarStatus = 'pending';
  let child: UtilityProcessChild | null = null;
  let startReject: ((e: Error) => void) | null = null;
  let startTimer: NodeJS.Timeout | undefined;
  const statusListeners = new Set<(s: SidecarStatus) => void>();
  const eventListeners = new Set<(e: SidecarEvent) => void>();
  const dispatcher = createRpcDispatcher(requestTimeoutMs);

  if (!entryPath || !existsSync(entryPath)) {
    throw new Error(`sidecar entry not found: ${entryPath}`);
  }

  const setStatus = (next: SidecarStatus) => {
    if (status === next) return;
    status = next;
    for (const cb of statusListeners) {
      try {
        cb(next);
      } catch (err) {
        Effect.runSync(Effect.logError('[sidecar-client] status listener error', err));
      }
    }
  };

  const handleEvent = (event: SidecarEvent) => {
    if (event.event === 'ready' && status === 'starting') {
      if (startTimer) {
        clearTimeout(startTimer);
        startTimer = undefined;
      }
      startReject = null;
      setStatus('running');
    }
    for (const cb of eventListeners) {
      try {
        cb(event);
      } catch (err) {
        Effect.runSync(Effect.logError('[sidecar-client] event listener error', err));
      }
    }
  };

  return {
    async start() {
      if (status === 'running' || status === 'starting') return;
      if (!options.forkImpl) {
        const electronModule = await import('electron');
        const electron =
          (electronModule as { default?: typeof import('electron') }).default ?? electronModule;
        const forkImpl: UtilityProcessFork = (modulePath, args, opts) =>
          electron.utilityProcess.fork(modulePath, args, {
            env: opts?.env,
            serviceName: opts?.serviceName ?? 'codepilot-sidecar',
          });
        return startWithFork(forkImpl);
      }
      return startWithFork(options.forkImpl);
    },

    async request<T>(method: string, params?: unknown): Promise<T> {
      if (status !== 'running' || !child) {
        throw new Error(`sidecar not running (status=${status}), cannot request: ${method}`);
      }
      const pending = dispatcher.dispatch(method, params);
      child.postMessage({ id: pending.id, method, params } satisfies SidecarRequest);
      return (await pending.promise) as T;
    },

    getStatus() {
      return status;
    },

    async stop() {
      if (child) {
        try {
          child.kill();
        } catch (err) {
          Effect.runSync(Effect.logError('[sidecar-client] kill error', err));
        }
        child = null;
      }
      dispatcher.rejectAll('sidecar stopped');
      setStatus('stopped');
    },

    onStatusChange(callback) {
      statusListeners.add(callback);
      return () => statusListeners.delete(callback);
    },

    onEvent(callback) {
      eventListeners.add(callback);
      return () => eventListeners.delete(callback);
    },
  };

  function startWithFork(forkImpl: UtilityProcessFork): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      setStatus('starting');
      startReject = reject;
      startTimer = setTimeout(() => {
        if (status === 'starting') {
          const err = new Error(`sidecar startup timeout after ${startTimeoutMs}ms`);
          if (child) {
            try {
              child.kill();
            } catch {}
            child = null;
          }
          reject(err);
          setStatus('crashed');
        }
      }, startTimeoutMs);

      try {
        child = forkImpl(entryPath, options.nodeArgs ?? [], {
          env: options.env ?? process.env,
          serviceName: 'codepilot-sidecar',
        });
      } catch (err) {
        clearTimeout(startTimer);
        startTimer = undefined;
        setStatus('crashed');
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      child.on('message', (message: unknown) => {
        const event = dispatcher.handleMessage(message);
        if (event) handleEvent(event);
      });

      child.on('exit', (code: number) => {
        // 可观测性: 通过 electron-log 持久化 sidecar utilityProcess exit code 到日志文件
        // （console.error 不会被 electron-log 捕获，stdout 断裂时日志会丢失）
        const log = getLogger();
        if (code === 0) {
          log.info('[sidecar-client] utilityProcess exit (clean)', { code });
        } else {
          log.error('[sidecar-client] utilityProcess exit', { code });
        }
        dispatcher.rejectAll(`sidecar exited with code ${code}`);
        if (startTimer) {
          clearTimeout(startTimer);
          startTimer = undefined;
        }
        if (startReject) {
          startReject(new Error(`sidecar exited before ready signal (code=${code})`));
          startReject = null;
        }
        setStatus(status === 'stopped' ? 'stopped' : 'crashed');
      });

      const onReady = (s: SidecarStatus) => {
        if (s === 'running') resolve();
        else if (s === 'crashed' || s === 'stopped')
          reject(new Error(`sidecar failed to start (status=${s})`));
      };
      statusListeners.add(onReady);
      const removeOnReady = () => statusListeners.delete(onReady);
      const wrap = (s: SidecarStatus) => {
        if (s === 'running' || s === 'crashed' || s === 'stopped') removeOnReady();
      };
      statusListeners.add(wrap);
    });
  }
}

export function createDefaultSidecarClient(
  entryPath: string,
  extraOptions?: Partial<Omit<SidecarClientOptions, 'entryPath'>>,
): SidecarClient {
  return createSidecarClient({ entryPath, ...extraOptions });
}

// ─── HTTP-style 适配层 (main.ts 期望 API) ───────────────────────

export class SidecarNotReadyError extends Schema.TaggedError<SidecarNotReadyError>()(
  'SidecarNotReadyError',
  { message: Schema.String },
) {
  constructor(message = 'sidecar not ready') {
    super({ message });
  }
}

export interface SidecarEndpoint {
  port: number | null;
  password: string | null;
}

export interface CallSidecarOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
}

// P1-3: sidecar HTTP Server 的随机 token（由 sidecar-entry.ts 生成，经 ready IPC event 回传）。
// renderer 经 sidecar:getToken IPC bridge 获取，注入 Authorization: Basic base64(:token) 请求头。
// P1-4: sidecar 实际装配的 OTLP 配置（由 sidecar-entry.ts 从 env 读取，经 ready IPC event 回传）。
let globalSidecarToken: string | null = null;
let globalSidecarOtlp: { readonly endpoint: string | null; readonly headers: Readonly<Record<string, string>> } = {
  endpoint: null,
  headers: {},
};

let globalSidecarClient: SidecarClient | null = null;
let globalSidecarEndpoint: SidecarEndpoint = { port: null, password: null };

export function setSidecarClient(client: SidecarClient | null): void {
  globalSidecarClient = client;
  if (client === null) {
    globalSidecarEndpoint = { port: null, password: null };
    globalSidecarToken = null;
    globalSidecarOtlp = { endpoint: null, headers: {} };
  } else {
    globalSidecarEndpoint = { port: 0, password: null };
  }
}

/** P1-3: 存储 sidecar ready event 回传的 token（main process onEvent('ready') 调用）。 */
export function setSidecarToken(token: string | null): void {
  globalSidecarToken = token;
  // 同步更新 endpoint.password，使 getSidecarEndpoint() 返回的 password 字段对齐
  // （await-initialization IPC handler 已返回 endpoint.password 给 renderer）。
  globalSidecarEndpoint = { ...globalSidecarEndpoint, password: token };
}

/** P1-3: 读取 sidecar token（ipc.ts sidecar:getToken handler 调用，转发给 renderer）。 */
export function getSidecarToken(): string | null {
  return globalSidecarToken;
}

/** P1-4: 存储 sidecar ready event 回传的 OTLP 配置。 */
export function setSidecarOtlp(
  otlp: { readonly endpoint: string | null; readonly headers: Readonly<Record<string, string>> } | null,
): void {
  globalSidecarOtlp = otlp ?? { endpoint: null, headers: {} };
}

/** P1-4: 读取 sidecar 实际装配的 OTLP 配置。 */
export function getSidecarOtlp(): {
  readonly endpoint: string | null;
  readonly headers: Readonly<Record<string, string>>;
} {
  return globalSidecarOtlp;
}

export function isSidecarReady(): boolean {
  return globalSidecarClient !== null && globalSidecarClient.getStatus() === 'running';
}

export function getSidecarEndpoint(): SidecarEndpoint {
  return { ...globalSidecarEndpoint };
}

export function setSidecarEndpoint(port: number, password: string | null): void {
  if (globalSidecarClient === null) {
    globalSidecarEndpoint = { port, password };
  }
}

export function setSidecarProcess(_proc: unknown): void {
  void _proc;
}

export function clearSidecarEndpoint(): void {
  globalSidecarClient = null;
  globalSidecarEndpoint = { port: null, password: null };
  globalSidecarToken = null;
  globalSidecarOtlp = { endpoint: null, headers: {} };
}

export function killSidecar(): { killed: boolean; reason?: string } {
  if (!globalSidecarClient) return { killed: false, reason: 'sidecar client not initialized' };
  void globalSidecarClient.stop().catch((err) => {
    Effect.runSync(Effect.logError('[sidecar-client] kill error', err));
  });
  return { killed: true };
}

export async function callSidecar<T = unknown>(
  path: string,
  opts: CallSidecarOptions = {},
): Promise<T> {
  if (!isSidecarReady()) throw new SidecarNotReadyError(`sidecar not ready (path=${path})`);
  const method = opts.method ?? 'GET';
  const rpcMethod = httpPathToRpcMethod(path, method);
  if (!rpcMethod) throw new Error(`callSidecar: unsupported path/method: ${method} ${path}`);
  const params = opts.body ?? extractQueryParams(path);
  return globalSidecarClient!.request<T>(rpcMethod, params);
}

// ─── HTTP path → RPC method 注册表 (Task 7.3: CC 47 → ≤20) ─────
//
// 将原 httpPathToRpcMethod 中的 14 个 if-else 分支重构为路由表查表。
// 模式语法：
//   - 字面量段（如 'sessions'）：精确匹配
//   - ':id'              ：匹配任意非空段
//   - ':id!default,configs'：匹配任意段，但排除 'default' / 'configs'
//     （用于 /providers/:id 路由，避免误匹配 /providers/default 与 /providers/configs）
// 顺序敏感：字面量路由必须排在同长度+同方法的 :id 路由之前。

export interface HttpRouteEntry {
  /** 路径段模式数组（字面量 / ':id' / ':id!excl1,excl2'） */
  readonly pattern: ReadonlyArray<string>;
  /** HTTP 方法（GET / POST / PUT / PATCH / DELETE） */
  readonly method: string;
  /** 对应的 sidecar RPC method 名 */
  readonly rpcMethod: string;
}

export const HTTP_RPC_ROUTES: readonly HttpRouteEntry[] = [
  // sessions
  { pattern: ['sessions'], method: 'GET', rpcMethod: 'session:list' },
  { pattern: ['sessions'], method: 'POST', rpcMethod: 'session:create' },
  { pattern: ['sessions', ':id'], method: 'DELETE', rpcMethod: 'session:delete' },
  { pattern: ['sessions', ':id'], method: 'PATCH', rpcMethod: 'session:update' },
  // config
  { pattern: ['config'], method: 'GET', rpcMethod: 'config:get' },
  { pattern: ['config'], method: 'PUT', rpcMethod: 'config:set' },
  { pattern: ['config', 'reset'], method: 'POST', rpcMethod: 'config:reset' },
  // providers（字面量 default/configs 必须排在 :id 之前；:id 排除 default/configs）
  { pattern: ['providers'], method: 'GET', rpcMethod: 'provider:list' },
  { pattern: ['providers', 'default'], method: 'PUT', rpcMethod: 'provider:set-default' },
  { pattern: ['providers', 'configs'], method: 'GET', rpcMethod: 'provider:list-configs' },
  { pattern: ['providers', ':id!default,configs'], method: 'PUT', rpcMethod: 'provider:set' },
  { pattern: ['providers', ':id!default,configs'], method: 'DELETE', rpcMethod: 'provider:delete' },
  // 3 段路由：:id 不排除 default/configs（原实现 segments[2]==='test' 不校验 segments[1]）
  { pattern: ['providers', ':id', 'test'], method: 'POST', rpcMethod: 'provider:test' },
  // tools / llm / agent
  { pattern: ['tools'], method: 'GET', rpcMethod: 'tool:list' },
  { pattern: ['llm', 'complete'], method: 'POST', rpcMethod: 'llm:complete' },
  { pattern: ['agent', 'run'], method: 'POST', rpcMethod: 'agent:run' },
];

/** 匹配单个路径段：字面量精确匹配；':id' 匹配任意段；':id!a,b' 匹配排除列表外的任意段。 */
function matchSegment(pattern: string, segment: string): boolean {
  if (pattern.startsWith(':')) {
    const exclIdx = pattern.indexOf('!');
    if (exclIdx === -1) return true;
    const excluded = pattern.slice(exclIdx + 1).split(',');
    return !excluded.includes(segment);
  }
  return pattern === segment;
}

/** 匹配路由条目：HTTP method 一致 + 长度一致 + 每段匹配。 */
function matchRoute(route: HttpRouteEntry, segments: string[], method: string): boolean {
  if (route.method !== method) return false;
  if (route.pattern.length !== segments.length) return false;
  return route.pattern.every((p, i) => matchSegment(p, segments[i]));
}

/** HTTP-style path + method → sidecar RPC method（注册表查表，CC ≤ 20）。 */
export function httpPathToRpcMethod(path: string, method: string): string | null {
  const cleanPath = path.split('?')[0];
  const segments = cleanPath.split('/').filter(Boolean);
  for (const route of HTTP_RPC_ROUTES) {
    if (matchRoute(route, segments, method)) return route.rpcMethod;
  }
  return null;
}

function extractQueryParams(path: string): unknown {
  const queryIndex = path.indexOf('?');
  if (queryIndex === -1) return undefined;
  const query = path.slice(queryIndex + 1);
  const params: Record<string, string> = {};
  for (const pair of query.split('&')) {
    const [key, value] = pair.split('=');
    if (key) params[decodeURIComponent(key)] = value ? decodeURIComponent(value) : '';
  }
  if (Object.keys(params).length === 1 && params.key) return params.key;
  return Object.keys(params).length > 0 ? params : undefined;
}
