// packages/llm/src/route/index.ts
// Route 四轴组合器：Protocol + Endpoint + Auth + Framing
//
// Route 是四轴的具名组合，Task 10 实现 LLM Client 时消费 Route 执行实际调用。
// Route.make(...) 接收 ProtocolType（而非 Protocol 实例），通过 protocolRegistry
// 解析为 Protocol 实例，再与 Endpoint / Auth / Framing 组装为 Route。
//
// Task P3-9：4 个高频 protocol 实现已迁入 ./protocols/，通过 protocols barrel
// 暴露 make 函数供测试与外部直接构造使用。
//
// Task P2-1c：Route 新增可选 streamFormat 字段（"sse" | "ndjson"），默认 "sse"。
// client.ts 根据 streamFormat 选择流解析策略：SSE（data: 行 + \n\n 分隔）或
// NDJSON（每行一个 JSON 对象 + \n 分隔）。Ollama /api/chat 使用 NDJSON，
// 其余 provider 均使用 SSE。

import { Effect } from 'effect';
import type { Auth } from './auth';
import type { Endpoint } from './endpoint';
import type { Framing } from './framing';
import type { Protocol, ProtocolType } from './protocol';
import { ProtocolError, resolveProtocol } from './protocol';

// ── 四轴类型 re-export ──
export * from './protocol';
export * from './protocols';
export * from './endpoint';
export * from './auth';
export * from './framing';

// ============================================================================
// Route interface — 四轴组合
// ============================================================================

/** 流式传输格式：SSE（Server-Sent Events）或 NDJSON（Newline-Delimited JSON） */
export type StreamFormat = 'sse' | 'ndjson';

export interface Route {
  /** 协议轴：wire-format 编解码（formatRequest / parseStreamChunk / parseToolCall） */
  readonly protocol: Protocol;
  /** 端点轴：URL 构造（baseUrl / path / resolve） */
  readonly endpoint: Endpoint;
  /** 认证轴：headers 认证信息注入（apply 返回 Effect） */
  readonly auth: Auth;
  /** 分帧轴：消息结构转换（wrapSystemPrompt / wrapUserMessage / extractToolCalls） */
  readonly framing: Framing;
  /** 流式传输格式（默认 "sse"；Ollama 等使用 "ndjson"） */
  readonly streamFormat?: StreamFormat;
}

// ============================================================================
// makeRoute — Route 组合器
// ============================================================================

/**
 * 通过四轴构造一条 Route。
 *
 * @param opts.protocol - ProtocolType 字面量，经 protocolRegistry 解析为 Protocol 实例
 * @param opts.endpoint - Endpoint 实例（含 baseUrl / path / resolve）
 * @param opts.auth - Auth 实例（含 type / apply）
 * @param opts.framing - Framing 实例（含 wrap / extract 方法族）
 * @param opts.streamFormat - 流式传输格式（默认 "sse"；Ollama 等使用 "ndjson"）
 * @returns Effect<Route, ProtocolError> — 失败仅当 ProtocolType 未知
 */
export const makeRoute = (opts: {
  protocol: ProtocolType;
  endpoint: Endpoint;
  auth: Auth;
  framing: Framing;
  streamFormat?: StreamFormat;
}): Effect.Effect<Route, ProtocolError> =>
  resolveProtocol(opts.protocol).pipe(
    Effect.map((protocol) => ({
      protocol,
      endpoint: opts.endpoint,
      auth: opts.auth,
      framing: opts.framing,
      streamFormat: opts.streamFormat,
    })),
  );
