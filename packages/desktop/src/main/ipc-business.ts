// @codepilot/desktop - CodePilot 业务 IPC handlers (Phase 6.1 拆分自 main.ts)
//
// 职责: 注册 sidecar 业务 API 转发 handler (session / config / provider / tool / llm / agent)。
//       sidecar 就绪时通过 callSidecar RPC 调用 core 服务; 未就绪时优雅降级返回空值 + 日志。
//
// 来源: 原 main.ts L436-642 (registerIpcHandlers 内的业务分支)。
// 注: 59 个 IPC handler 中, 此处注册 13 个业务 handler; 其余在 ipc.ts 注册。

import { randomUUID } from 'node:crypto';
import { ipcMain } from 'electron';
import { getLogger } from '../logging';
import { callSidecar, SidecarNotReadyError } from '../sidecar-client';

/**
 * 注册 CodePilot 业务 IPC handlers (经 sidecar-client RPC 转发到 core 服务)。
 *
 * sidecar 未就绪时 (SidecarNotReadyError) 优雅降级:
 *   - 查询类 handler 返回空值 (空列表 / null / idle 状态)
 *   - 写入类 handler 抛错或返回错误对象
 */
export function registerBusinessIpcHandlers(): void {
  const log = getLogger();

  // ─── CodePilot 业务 API (T5.4: sidecar HTTP 通信经 sidecar-client 模块) ──
  // sidecar 就绪时通过 HTTP 调用 core 服务; 未就绪时优雅降级返回空值 + 日志警告。
  ipcMain.handle(
    'session:list',
    async (): Promise<Array<{ id: string; title?: string; updatedAt?: string }>> => {
      try {
        return await callSidecar<Array<{ id: string; title?: string; updatedAt?: string }>>(
          '/sessions',
        );
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] session:list: sidecar not ready, returning empty list');
          return [];
        }
        log.error('[main] session:list failed', error);
        return [];
      }
    },
  );
  ipcMain.handle('session:create', async (_event, title?: string): Promise<{ id: string }> => {
    try {
      return await callSidecar<{ id: string }>('/sessions', {
        method: 'POST',
        body: { title },
      });
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] session:create: sidecar not ready');
        throw new Error('sidecar not ready');
      }
      log.error('[main] session:create failed', error);
      throw error;
    }
  });
  ipcMain.handle('session:delete', async (_event, id: string): Promise<void> => {
    try {
      await callSidecar<void>(`/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        body: { id },
      });
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] session:delete: sidecar not ready');
        throw new Error('sidecar not ready');
      }
      log.error('[main] session:delete failed', error);
      throw error;
    }
  });
  ipcMain.handle(
    'session:update',
    async (_event, id: string, updates: { title?: string }): Promise<void> => {
      try {
        await callSidecar<void>(`/sessions/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: { id, ...updates },
        });
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] session:update: sidecar not ready');
          throw new Error('sidecar not ready');
        }
        log.error('[main] session:update failed', error);
        throw error;
      }
    },
  );
  // P5-6: 会话状态查询 — GET /sessions/:id/status → session:status:get
  ipcMain.handle(
    'session:status:get',
    async (_event, sessionId: string): Promise<{ sessionId: string; status: string }> => {
      try {
        return await callSidecar<{ sessionId: string; status: string }>(
          `/sessions/${encodeURIComponent(sessionId)}/status`,
          { body: { sessionId } },
        );
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] session:status:get: sidecar not ready, returning idle');
          return { sessionId, status: 'idle' };
        }
        log.error('[main] session:status:get failed', error);
        return { sessionId, status: 'idle' };
      }
    },
  );
  // P5-6: 会话状态订阅 — POST /sessions/:id/status → session:status:subscribe
  // 订阅后状态变更通过 sidecar session:status:change 事件推送 (main 中转发为 webContents.send)
  ipcMain.handle(
    'session:status:subscribe',
    async (_event, sessionId: string): Promise<{ ok: boolean }> => {
      try {
        await callSidecar<{ ok: boolean; subscribed: boolean }>(
          `/sessions/${encodeURIComponent(sessionId)}/status`,
          { method: 'POST', body: { sessionId } },
        );
        return { ok: true };
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] session:status:subscribe: sidecar not ready');
          return { ok: false };
        }
        log.error('[main] session:status:subscribe failed', error);
        return { ok: false };
      }
    },
  );
  ipcMain.handle('config:get', async (_event, key?: string): Promise<unknown> => {
    try {
      const query = key ? `?key=${encodeURIComponent(key)}` : '';
      return await callSidecar<unknown>(`/config${query}`);
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] config:get: sidecar not ready, returning null');
        return null;
      }
      log.error('[main] config:get failed', error);
      return null;
    }
  });
  ipcMain.handle('config:set', async (_event, key: string, value: unknown): Promise<void> => {
    try {
      await callSidecar<void>('/config', {
        method: 'PUT',
        body: { key, value },
      });
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] config:set: sidecar not ready');
        throw new Error('sidecar not ready');
      }
      log.error('[main] config:set failed', error);
      throw error;
    }
  });
  ipcMain.handle('config:reset', async (): Promise<void> => {
    try {
      await callSidecar<void>('/config/reset', { method: 'POST' });
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] config:reset: sidecar not ready');
        throw new Error('sidecar not ready');
      }
      log.error('[main] config:reset failed', error);
      throw error;
    }
  });
  ipcMain.handle(
    'provider:list',
    async (): Promise<Array<{ id: string; name: string; enabled: boolean }>> => {
      try {
        return await callSidecar<Array<{ id: string; name: string; enabled: boolean }>>(
          '/providers',
        );
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] provider:list: sidecar not ready, returning empty list');
          return [];
        }
        log.error('[main] provider:list failed', error);
        return [];
      }
    },
  );
  ipcMain.handle(
    'provider:test',
    async (_event, id: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        return await callSidecar<{ ok: boolean; error?: string }>(
          `/providers/${encodeURIComponent(id)}/test`,
          { method: 'POST' },
        );
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          return { ok: false, error: 'sidecar not ready' };
        }
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  );
  ipcMain.handle('provider:set-default', async (_event, id: string): Promise<void> => {
    try {
      await callSidecar<void>('/providers/default', {
        method: 'PUT',
        body: { provider: id },
      });
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] provider:set-default: sidecar not ready');
        throw new Error('sidecar not ready');
      }
      log.error('[main] provider:set-default failed', error);
      throw error;
    }
  });
  // ─── Task 7: Provider 配置 CRUD（新增/更新/删除/列出完整配置） ──────
  // provider:set            — 新增/更新单个 provider 配置，写回 ~/.config/codepilot/config.json
  // provider:delete         — 删除单个 provider 配置，写回文件（复用 ConfigManager.deleteProvider）
  // provider:list-configs   — 返回完整 providers 对象 Record<id, ProviderConfig>
  ipcMain.handle(
    'provider:set',
    async (_event, id: string, config: unknown): Promise<void> => {
      try {
        await callSidecar<void>(`/providers/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: { id, config },
        });
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] provider:set: sidecar not ready');
          throw new Error('sidecar not ready');
        }
        log.error('[main] provider:set failed', error);
        throw error;
      }
    },
  );
  ipcMain.handle('provider:delete', async (_event, id: string): Promise<void> => {
    try {
      await callSidecar<void>(`/providers/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        body: { id },
      });
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] provider:delete: sidecar not ready');
        throw new Error('sidecar not ready');
      }
      log.error('[main] provider:delete failed', error);
      throw error;
    }
  });
  ipcMain.handle(
    'provider:list-configs',
    async (): Promise<Record<string, Record<string, unknown>>> => {
      try {
        return await callSidecar<Record<string, Record<string, unknown>>>('/providers/configs');
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] provider:list-configs: sidecar not ready, returning empty object');
          return {};
        }
        log.error('[main] provider:list-configs failed', error);
        return {};
      }
    },
  );
  ipcMain.handle('tool:list', async (): Promise<Array<{ name: string; description: string }>> => {
    try {
      return await callSidecar<Array<{ name: string; description: string }>>('/tools');
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        log.warn('[main] tool:list: sidecar not ready, returning empty list');
        return [];
      }
      log.error('[main] tool:list failed', error);
      return [];
    }
  });
  ipcMain.handle(
    'llm:complete',
    async (
      _event,
      prompt: string,
      opts?: { model?: string; provider?: string },
    ): Promise<string> => {
      try {
        const result = await callSidecar<{ text: string }>('/llm/complete', {
          method: 'POST',
          body: { prompt, model: opts?.model, provider: opts?.provider },
        });
        return result?.text ?? '';
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] llm:complete: sidecar not ready, returning empty string');
          return '';
        }
        log.error('[main] llm:complete failed', error);
        return '';
      }
    },
  );

  // ─── Agent Stream (P1-2.2: 流式 AI 回复 IPC 转发) ──────────────────
  // agent:stream:start — 调用 sidecar agent:run RPC (立即返回 streamStarted),
  //   实际 AgentEvent 流通过 sidecarClient.onEvent → webContents.send 异步推送。
  //   事件转发在 sidecar.ts 中全局注册 (广播到所有 BrowserWindow, 单窗口场景下无歧义)。
  //   sidecar 未就绪时抛错, renderer 的 Promise.reject 触发错误 UI;
  //   流式过程中的错误通过 agent:stream:error 事件推送。
  ipcMain.handle(
    'agent:stream:start',
    async (
      _event,
      params: { prompt: string; sessionId: string; goalMode?: boolean; goal?: string },
    ): Promise<void> => {
      // Task P6-6: 为本次 agent 流生成 requestId, 随 IPC body 传播到 sidecar,
      // 供跨进程 trace 关联 (renderer → main → sidecar)。与 sidecar-client 附加的
      // traceparent 互补: requestId 作业务级 correlation, traceparent 作 W3C trace 串联。
      const requestId = randomUUID();
      try {
        await callSidecar<{ ok: boolean; streamStarted: boolean }>('/agent/run', {
          method: 'POST',
          body: { ...params, requestId },
        });
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          log.warn('[main] agent:stream:start: sidecar not ready');
          throw new Error('sidecar not ready');
        }
        log.error('[main] agent:stream:start failed', error);
        throw error;
      }
    },
  );
}
