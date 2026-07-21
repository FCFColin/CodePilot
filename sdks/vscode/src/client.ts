// src/client.ts
// CodePilot CLI 子进程封装。
//
// 通过 `child_process.spawn` 启动 `codepilot sidecar --stdio`，以 NDJSON
// over stdio 作为传输层与 sidecar 交换 JSON-RPC 消息。协议形状与
// @codepilot/desktop sidecar-client.ts 对齐（见 src/protocol.ts）。
//
// 关键职责：
// - start(): spawn 子进程，等待 `ready` 事件
// - request(method, params): 发送 RPC 请求并匹配响应（带超时）
// - sendMessage(text): 发送 `agent:run` 请求，触发流式回复
// - onMessage(cb): 注册入站消息回调（响应 + 事件）
// - onEvent(cb): 注册事件回调（仅 SidecarEvent）
// - stop(): kill 子进程并清理待处理请求
// - 进程崩溃时自动重启（最多 maxRestarts 次）

import { ChildProcess, spawn } from 'node:child_process';
import * as vscode from 'vscode';
import {
  AgentRunParams,
  AgentRunResult,
  SidecarEvent,
  SidecarMessage,
  SidecarRequest,
  SidecarResponse,
  isEvent,
  isResponse,
  parseMessage,
  serializeMessage,
} from './protocol';
import { log, uuid } from './utils';

/** 客户端状态。 */
export type ClientStatus = 'pending' | 'starting' | 'running' | 'stopped' | 'crashed';

/** CodePilotClient 配置。 */
export interface CodePilotClientOptions {
  /** codepilot 二进制绝对路径。 */
  readonly binaryPath: string;
  /** 工作目录（spawn cwd）。 */
  readonly cwd?: string;
  /** 单次 RPC 请求超时（毫秒），默认 30000。 */
  readonly requestTimeoutMs?: number;
  /** 启动超时（毫秒），默认 5000。 */
  readonly startTimeoutMs?: number;
  /** 进程崩溃后最大重启次数，默认 3。 */
  readonly maxRestarts?: number;
  /** 额外环境变量（覆盖进程 env）。 */
  readonly env?: NodeJS.ProcessEnv;
}

/** 待处理请求句柄。 */
interface PendingRequest {
  readonly id: string;
  readonly method: string;
  readonly timer: NodeJS.Timeout;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

/**
 * CodePilot sidecar 客户端。
 *
 * 生命周期：
 * 1. `start()` → spawn 子进程，等待 `ready` 事件 → status="running"
 * 2. `request()` / `sendMessage()` → 通过 stdin 发送 JSON-RPC
 * 3. stdout NDJSON → 分发到响应匹配 / 事件回调
 * 4. 进程异常退出 → 自动重启（受 maxRestarts 限制）→ status="crashed"
 * 5. `stop()` → kill 子进程，reject 所有待处理请求 → status="stopped"
 */
export class CodePilotClient {
  private readonly binaryPath: string;
  private readonly cwd: string | undefined;
  private readonly requestTimeoutMs: number;
  private readonly startTimeoutMs: number;
  private readonly maxRestarts: number;
  private readonly env: NodeJS.ProcessEnv;

  private status: ClientStatus = 'pending';
  private child: ChildProcess | null = null;
  private startTimer: NodeJS.Timeout | undefined;
  private stdoutBuffer = '';
  private readonly pending = new Map<string, PendingRequest>();
  private readonly messageListeners = new Set<(message: SidecarMessage) => void>();
  private readonly eventListeners = new Set<(event: SidecarEvent) => void>();
  private readonly statusListeners = new Set<(status: ClientStatus) => void>();
  private restartCount = 0;
  private intentionalStop = false;

  constructor(options: CodePilotClientOptions) {
    this.binaryPath = options.binaryPath;
    this.cwd = options.cwd;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.startTimeoutMs = options.startTimeoutMs ?? 5_000;
    this.maxRestarts = options.maxRestarts ?? 3;
    this.env = { ...process.env, ...options.env };
  }

  /** 当前状态。 */
  getStatus(): ClientStatus {
    return this.status;
  }

  /** 启动 sidecar 子进程，等待 ready。 */
  async start(): Promise<void> {
    if (this.status === 'running' || this.status === 'starting') return;
    this.intentionalStop = false;
    return this.spawnChild();
  }

  /** 停止 sidecar 子进程。 */
  async stop(): Promise<void> {
    this.intentionalStop = true;
    if (this.startTimer) {
      clearTimeout(this.startTimer);
      this.startTimer = undefined;
    }
    if (this.child) {
      try {
        this.child.kill();
      } catch (err) {
        log('client', `kill error: ${String(err)}`);
      }
      this.child = null;
    }
    this.rejectAllPending('sidecar stopped');
    this.setStatus('stopped');
  }

  /**
   * 发送 RPC 请求并等待响应。
   * @param method RPC 方法名
   * @param params 方法参数
   * @returns 响应 result
   */
  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (this.status !== 'running' || !this.child || !this.child.stdin) {
      throw new Error(`sidecar not running (status=${this.status}), cannot request: ${method}`);
    }
    const id = uuid();
    const request: SidecarRequest = { id, method, params };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const entry = this.pending.get(id);
        if (entry) {
          this.pending.delete(id);
          reject(
            new Error(
              `sidecar request timeout: method=${method} id=${id} after ${this.requestTimeoutMs}ms`,
            ),
          );
        }
      }, this.requestTimeoutMs);

      this.pending.set(id, { id, method, timer, resolve: resolve as (v: unknown) => void, reject });

      const line = serializeMessage(request) + '\n';
      this.child!.stdin!.write(line, (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(new Error(`failed to write request to stdin: ${err.message}`));
        }
      });
    });
  }

  /**
   * 发送用户消息（触发 `agent:run` 流式回复）。
   *
   * 立即返回 sidecar 的 ACK（streamStarted），后续 AgentEvent 通过
   * `agent:delta` / `agent:end` / `agent:error` 事件推送，监听者用
   * `onEvent()` 或 `onMessage()` 接收。
   *
   * @param text 用户输入文本
   * @param sessionId 可选会话 ID
   * @returns sidecar 返回的 AgentRunResult
   */
  async sendMessage(text: string, sessionId?: string): Promise<AgentRunResult> {
    const params: AgentRunParams = { userInput: text, sessionId };
    return this.request<AgentRunResult>('agent:run', params);
  }

  /**
   * 注册入站消息回调（响应 + 事件）。
   * @returns 取消订阅函数
   */
  onMessage(callback: (message: SidecarMessage) => void): () => void {
    this.messageListeners.add(callback);
    return () => this.messageListeners.delete(callback);
  }

  /**
   * 注册事件回调（仅 SidecarEvent）。
   * @returns 取消订阅函数
   */
  onEvent(callback: (event: SidecarEvent) => void): () => void {
    this.eventListeners.add(callback);
    return () => this.eventListeners.delete(callback);
  }

  /**
   * 注册状态变更回调。
   * @returns 取消订阅函数
   */
  onStatusChange(callback: (status: ClientStatus) => void): () => void {
    this.statusListeners.add(callback);
    return () => this.statusListeners.delete(callback);
  }

  // ------------------------------------------------------------------------
  // 内部实现
  // ------------------------------------------------------------------------

  private spawnChild(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.setStatus('starting');

      let child: ChildProcess;
      try {
        child = spawn(this.binaryPath, ['sidecar', '--stdio'], {
          cwd: this.cwd,
          env: this.env,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        this.setStatus('crashed');
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      this.child = child;

      // 启动超时
      this.startTimer = setTimeout(() => {
        if (this.status === 'starting') {
          log('client', `startup timeout after ${this.startTimeoutMs}ms`);
          this.killChild();
          this.setStatus('crashed');
          reject(new Error(`sidecar startup timeout after ${this.startTimeoutMs}ms`));
        }
      }, this.startTimeoutMs);

      // stdout：按行解析 NDJSON
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        this.stdoutBuffer += chunk;
        this.drainStdout();
      });

      // stderr：日志透传
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        process.stderr.write(`[codepilot:sidecar] ${chunk}`);
      });

      // 进程退出
      child.on('exit', (code, signal) => {
        this.handleExit(code, signal, resolve, reject);
      });

      child.on('error', (err) => {
        log('client', `process error: ${err.message}`);
        if (this.startTimer) {
          clearTimeout(this.startTimer);
          this.startTimer = undefined;
        }
        this.rejectAllPending(`sidecar process error: ${err.message}`);
        this.setStatus('crashed');
        reject(err);
      });
    });
  }

  /** 按 `\n` 切分 stdout 缓冲并逐行解析。 */
  private drainStdout(): void {
    let newlineIndex: number;
    while ((newlineIndex = this.stdoutBuffer.indexOf('\n')) >= 0) {
      const line = this.stdoutBuffer.slice(0, newlineIndex);
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);
      const message = parseMessage(line);
      if (message) this.dispatchMessage(message);
    }
  }

  /** 分发入站消息：响应匹配 / 事件广播。 */
  private dispatchMessage(message: SidecarMessage): void {
    // 广播原始消息
    for (const cb of this.messageListeners) {
      try {
        cb(message);
      } catch (err) {
        log('client', `message listener error: ${String(err)}`);
      }
    }

    if (isResponse(message)) {
      this.resolveResponse(message);
    } else if (isEvent(message)) {
      // ready 事件：启动完成
      if (message.event === 'ready' && this.status === 'starting') {
        if (this.startTimer) {
          clearTimeout(this.startTimer);
          this.startTimer = undefined;
        }
        this.restartCount = 0;
        this.setStatus('running');
      }
      for (const cb of this.eventListeners) {
        try {
          cb(message);
        } catch (err) {
          log('client', `event listener error: ${String(err)}`);
        }
      }
    }
  }

  /** 匹配响应到待处理请求。 */
  private resolveResponse(response: SidecarResponse): void {
    const entry = this.pending.get(response.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(response.id);
    if (response.ok) {
      entry.resolve(response.result);
    } else {
      entry.reject(new Error(response.error ?? 'sidecar request failed'));
    }
  }

  /** 进程退出处理：清理 + 自动重启。 */
  private handleExit(
    code: number | null,
    signal: NodeJS.Signals | null,
    startResolve: () => void,
    startReject: (err: Error) => void,
  ): void {
    log('client', `process exit: code=${code} signal=${signal}`);
    if (this.startTimer) {
      clearTimeout(this.startTimer);
      this.startTimer = undefined;
    }
    this.child = null;
    this.stdoutBuffer = '';
    this.rejectAllPending(`sidecar exited (code=${code} signal=${signal})`);

    if (this.intentionalStop) {
      this.setStatus('stopped');
      return;
    }

    // 启动阶段退出：直接 reject
    if (this.status === 'starting') {
      this.setStatus('crashed');
      startReject(new Error(`sidecar exited before ready (code=${code})`));
      return;
    }

    // 运行阶段异常退出：尝试自动重启
    this.setStatus('crashed');
    if (this.restartCount < this.maxRestarts) {
      this.restartCount++;
      log('client', `auto-restart attempt ${this.restartCount}/${this.maxRestarts}`);
      // 异步重启，不阻塞当前 exit 回调
      this.spawnChild()
        .then(() => startResolve())
        .catch((err) => startReject(err));
    }
  }

  private killChild(): void {
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // ignore
      }
      this.child = null;
    }
  }

  private rejectAllPending(reason: string): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private setStatus(next: ClientStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const cb of this.statusListeners) {
      try {
        cb(next);
      } catch (err) {
        log('client', `status listener error: ${String(err)}`);
      }
    }
  }
}

/**
 * 从 VSCode 配置构造 CodePilotClient。
 *
 * @param binaryPath codepilot 二进制绝对路径
 * @param config VSCode 配置节
 * @param cwd 工作目录
 */
export function createClientFromConfig(
  binaryPath: string,
  config: vscode.WorkspaceConfiguration,
  cwd?: string,
): CodePilotClient {
  return new CodePilotClient({
    binaryPath,
    cwd,
    requestTimeoutMs: config.get<number>('requestTimeoutMs', 30_000),
    maxRestarts: config.get<number>('maxRestarts', 3),
  });
}
