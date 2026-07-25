/**
 * HTTP Server 共享类型定义。
 *
 * 从 server.ts 抽离以打破 server.ts ↔ handlers.ts 的循环依赖：
 * - server.ts (value import) → handlers.ts (createHandlers)
 * - handlers.ts (type import) → server.ts (HttpRequest/HttpResponse)
 *
 * 抽离后双方均从 ./types 导入类型，依赖方向单向化。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServerEvent } from './events';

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
