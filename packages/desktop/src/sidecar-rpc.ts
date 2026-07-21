// sidecar-rpc.ts — RPC 协议类型 + RPC 调度器 (纯逻辑, 无 electron 依赖)

import { randomUUID } from 'node:crypto';

// ─── RPC 协议 ───────────────────────────────────────────────────

export type SidecarStatus = 'pending' | 'starting' | 'running' | 'stopped' | 'crashed';

export interface SidecarRequest {
  readonly id: string;
  readonly method: string;
  readonly params?: unknown;
}

export interface SidecarResponse {
  readonly id: string;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: string;
}

export interface SidecarEvent {
  readonly event: string;
  readonly payload?: unknown;
}

export type SidecarEventName = 'ready' | 'error' | 'agent:delta' | 'agent:end' | 'agent:error';

export type SidecarMessage = SidecarResponse | SidecarEvent;

// ─── RPC 调度器 ─────────────────────────────────────────────────

export interface RpcDispatcher {
  dispatch(method: string, params?: unknown): RpcPending;
  handleMessage(message: unknown): SidecarEvent | null;
  rejectAll(error: string): void;
  pendingCount(): number;
}

export interface RpcPending {
  readonly id: string;
  readonly promise: Promise<unknown>;
  cancel(error: string): void;
}

export function createRpcDispatcher(requestTimeoutMs: number): RpcDispatcher {
  const pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();

  return {
    dispatch(method, params) {
      const id = randomUUID();
      const request: SidecarRequest = { id, method, params };
      let timer: NodeJS.Timeout | undefined;
      const promise = new Promise<unknown>((resolve, reject) => {
        timer = setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id);
            reject(
              new Error(
                `sidecar request timeout: method=${method} id=${id} after ${requestTimeoutMs}ms`,
              ),
            );
          }
        }, requestTimeoutMs);
        pending.set(id, { resolve, reject, timer });
      });
      void timer;
      return {
        id,
        promise,
        cancel(error) {
          const entry = pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            pending.delete(id);
            entry.reject(new Error(error));
          }
        },
      };
    },

    handleMessage(message) {
      if (typeof message !== 'object' || message === null) return null;
      const msg = message as { id?: unknown; ok?: unknown; event?: unknown };
      if (typeof msg.id === 'string') {
        const entry = pending.get(msg.id);
        if (entry) {
          clearTimeout(entry.timer);
          pending.delete(msg.id);
          if (msg.ok === true) {
            entry.resolve((message as SidecarResponse).result);
          } else {
            entry.reject(new Error((message as SidecarResponse).error ?? 'sidecar request failed'));
          }
        }
        return null;
      }
      if (typeof msg.event === 'string') {
        return message as SidecarEvent;
      }
      return null;
    },

    rejectAll(error) {
      for (const [, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(error));
      }
      pending.clear();
    },

    pendingCount() {
      return pending.size;
    },
  };
}
