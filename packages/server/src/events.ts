/**
 * SSE 事件类型 — Server 向客户端推送的事件。
 *
 * 对齐 OpenCode 的 EventV2 事件模型：
 * - session.created / session.updated / session.deleted
 * - message.updated / message.part.updated
 * - agent.delta / agent.turn_end / agent.error
 * - session.status.changed
 */
export type ServerEvent =
  | { readonly type: 'server.connected'; readonly data: Record<string, unknown> }
  | {
      readonly type: 'session.created';
      readonly data: { readonly sessionId: string; readonly title: string };
    }
  | {
      readonly type: 'session.updated';
      readonly data: { readonly sessionId: string; readonly title?: string };
    }
  | { readonly type: 'session.deleted'; readonly data: { readonly sessionId: string } }
  | {
      readonly type: 'session.status.changed';
      readonly data: { readonly sessionId: string; readonly status: string };
    }
  | {
      readonly type: 'agent.delta';
      readonly data: { readonly sessionId: string; readonly event: unknown };
    }
  | { readonly type: 'agent.turn_end'; readonly data: { readonly sessionId: string } }
  | {
      readonly type: 'agent.error';
      readonly data: { readonly sessionId: string; readonly error: string };
    }
  | { readonly type: 'error'; readonly data: { readonly message: string } };

/** SSE 事件序列化为文本帧 */
export function serializeSSEEvent(event: ServerEvent): string {
  const lines: string[] = [];
  lines.push(`event: ${event.type}`);
  lines.push(`data: ${JSON.stringify(event.data)}`);
  lines.push('');
  lines.push('');
  return lines.join('\n');
}

/** SSE heartbeat 注释帧 */
export const SSE_HEARTBEAT = `: heartbeat\n\n`;
