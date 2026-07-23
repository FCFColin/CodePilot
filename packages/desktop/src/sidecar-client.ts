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

let globalSidecarClient: SidecarClient | null = null;
let globalSidecarEndpoint: SidecarEndpoint = { port: null, password: null };

export function setSidecarClient(client: SidecarClient | null): void {
  globalSidecarClient = client;
  if (client === null) {
    globalSidecarEndpoint = { port: null, password: null };
  } else {
    globalSidecarEndpoint = { port: 0, password: null };
  }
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

function httpPathToRpcMethod(path: string, method: string): string | null {
  const cleanPath = path.split('?')[0];
  const segments = cleanPath.split('/').filter(Boolean);

  if (segments.length === 1 && segments[0] === 'sessions') {
    if (method === 'GET') return 'session:list';
    if (method === 'POST') return 'session:create';
    return null;
  }
  if (segments.length === 2 && segments[0] === 'sessions') {
    if (method === 'DELETE') return 'session:delete';
    if (method === 'PATCH') return 'session:update';
    return null;
  }
  if (segments.length === 1 && segments[0] === 'config') {
    if (method === 'GET') return 'config:get';
    if (method === 'PUT') return 'config:set';
    return null;
  }
  if (segments.length === 2 && segments[0] === 'config' && segments[1] === 'reset') {
    if (method === 'POST') return 'config:reset';
    return null;
  }
  if (segments.length === 1 && segments[0] === 'providers') {
    if (method === 'GET') return 'provider:list';
    return null;
  }
  if (segments.length === 2 && segments[0] === 'providers' && segments[1] === 'default') {
    if (method === 'PUT') return 'provider:set-default';
    return null;
  }
  // Task 7: GET /providers/configs → provider:list-configs（返回完整 ProviderConfig 对象）
  if (segments.length === 2 && segments[0] === 'providers' && segments[1] === 'configs') {
    if (method === 'GET') return 'provider:list-configs';
    return null;
  }
  // Task 7: PUT /providers/:id → provider:set（新增/更新）；DELETE /providers/:id → provider:delete
  // 注意：segments[1] !== 'default' 且 !== 'configs'（已在前面分支返回）
  if (segments.length === 2 && segments[0] === 'providers') {
    if (method === 'PUT') return 'provider:set';
    if (method === 'DELETE') return 'provider:delete';
    return null;
  }
  if (segments.length === 3 && segments[0] === 'providers' && segments[2] === 'test') {
    if (method === 'POST') return 'provider:test';
    return null;
  }
  if (segments.length === 1 && segments[0] === 'tools') {
    if (method === 'GET') return 'tool:list';
    return null;
  }
  if (segments.length === 2 && segments[0] === 'llm' && segments[1] === 'complete') {
    if (method === 'POST') return 'llm:complete';
    return null;
  }
  if (segments.length === 2 && segments[0] === 'agent' && segments[1] === 'run') {
    if (method === 'POST') return 'agent:run';
    return null;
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
