// packages/llm/src/client/client.ts
// LLMClient interface + makeLLMClient 工厂
//
// 从原 client.ts 精简（Task 6.2）：辅助函数拆出到兄弟文件，本文件保留：
// - LLMClient interface（公共类型）
// - makeLLMClient(route) 工厂（generate + stream 实现）
//
// 拆出的兄弟文件：
// - ./request   — toProviderRequest（client LLMRequest → types.ts LLMRequest）
// - ./response  — normalizeFinishReason + mergePartials（响应合并）
// - ./errors    — trySync + mapAuthError + formatHttpError（错误映射）
//
// makeLLMClient(route) 是实际执行者，对应一条 Route（protocol+endpoint+auth+framing）。
//
// generate(req) 执行流程：
//   1. route.protocol.formatRequest(toProviderRequest(req)) → provider-native body
//   2. route.endpoint.resolve(protocol.type, req.model) → URL
//   3. route.auth.apply(headers, {model}) → 认证后的 headers
//   4. Effect.tryPromise(() => fetch(url, {POST, headers, body}))
//      → Response
//   5. response.json() → unknown
//   6. route.protocol.parseStreamChunk(json) → Partial<ProviderResponse>[]
//   7. mergePartials(partials) → LLMResponse
//
// stream(req) 执行流程：
//   1-4. 同 generate（强制 stream:true）
//   5. 读取 response.body 作为 ReadableStream
//   6. 解析 SSE 帧（data: 行 + \n\n 分隔）
//   7. 每个 data JSON 调 route.protocol.parseStreamChunk → partials
//   8. partials 转换为 LLMStreamPart 并 emit（text-delta / tool-call）
//   9. 流结束 emit finish；解析错误 emit error part

import { Effect, Stream } from 'effect';
import type { Route, StreamFormat } from '../route';
import { ProtocolError } from '../route/protocol';
import type { ProviderResponse } from '../types';
import type { LLMRequest, LLMResponse, LLMStreamPart } from './types';
import { LLMError } from './service';
import { toProviderRequest } from './request';
import { normalizeFinishReason, mergePartials } from './response';
import { trySync, mapAuthError, formatHttpError } from './errors';

// ============================================================================
// LLMClient interface
// ============================================================================

export interface LLMClient {
  readonly generate: (req: LLMRequest) => Effect.Effect<LLMResponse, LLMError>;
  readonly stream: (req: LLMRequest) => Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError>;
}

// ============================================================================
// makeLLMClient — 工厂
// ============================================================================

export const makeLLMClient = (route: Route): LLMClient => {
  const generate = (req: LLMRequest): Effect.Effect<LLMResponse, LLMError> =>
    Effect.gen(function* () {
      // 1. formatRequest（防御性 trySync，捕获潜在 ProtocolError）
      const providerReq = yield* trySync(
        () => route.protocol.formatRequest(toProviderRequest(req)),
        req.model,
        'generate.formatRequest',
      );

      // 2. 解析 URL
      const url = route.endpoint.resolve(route.protocol.type, req.model);

      // 3. 应用认证
      const baseHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(route.endpoint.headers ?? {}),
      };
      const headers = yield* route.auth
        .apply(baseHeaders, { model: req.model })
        .pipe(Effect.mapError(mapAuthError(req.model)));

      // 4. fetch
      const fetchEffect = Effect.tryPromise({
        try: () =>
          fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(providerReq),
            signal: req.signal,
          }),
        catch: (e) =>
          new LLMError({
            message: `generate.fetch failed: ${e instanceof Error ? e.message : String(e)}`,
            model: req.model,
            cause: e,
          }),
      });
      const response = yield* fetchEffect;

      if (!response.ok) {
        return yield* Effect.tryPromise({
          try: () => formatHttpError('generate', response, req.model, url),
          catch: (e) =>
            new LLMError({
              message: `generate: HTTP ${response.status} ${response.statusText} (${url}) (failed to read error body: ${e instanceof Error ? e.message : String(e)})`,
              model: req.model,
              cause: e,
            }),
        }).pipe(Effect.flatMap(Effect.fail));
      }

      // 5. 解析 JSON
      const json = yield* Effect.tryPromise({
        try: () => response.json() as Promise<unknown>,
        catch: (e) =>
          new LLMError({
            message: `generate.responseJSON failed: ${e instanceof Error ? e.message : String(e)}`,
            model: req.model,
            cause: e,
          }),
      });

      // 6. parseStreamChunk（防御性 trySync，捕获潜在 ProtocolError）
      const partials = yield* trySync(
        () => route.protocol.parseStreamChunk(json),
        req.model,
        'generate.parseStreamChunk',
      );

      // 7. 合并为 LLMResponse
      return mergePartials(partials);
    });

  const stream = (req: LLMRequest): Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError> =>
    Effect.gen(function* () {
      // 1. formatRequest（强制 stream:true）
      const streamReq: LLMRequest = { ...req, stream: true };
      const providerReq = yield* trySync(
        () => route.protocol.formatRequest(toProviderRequest(streamReq)),
        req.model,
        'stream.formatRequest',
      );

      // 2. 解析 URL
      const url = route.endpoint.resolve(route.protocol.type, req.model);

      // 3. 应用认证
      const streamFmt: StreamFormat = route.streamFormat ?? 'sse';
      const baseHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: streamFmt === 'ndjson' ? 'application/x-ndjson' : 'text/event-stream',
        ...(route.endpoint.headers ?? {}),
      };
      const headers = yield* route.auth
        .apply(baseHeaders, { model: req.model })
        .pipe(Effect.mapError(mapAuthError(req.model)));

      // 4. fetch
      const fetchEffect = Effect.tryPromise({
        try: () =>
          fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(providerReq),
            signal: req.signal,
          }),
        catch: (e) =>
          new LLMError({
            message: `stream.fetch failed: ${e instanceof Error ? e.message : String(e)}`,
            model: req.model,
            cause: e,
          }),
      });
      const response = yield* fetchEffect;

      if (!response.ok) {
        return yield* Effect.tryPromise({
          try: () => formatHttpError('stream', response, req.model, url),
          catch: (e) =>
            new LLMError({
              message: `stream: HTTP ${response.status} ${response.statusText} (${url}) (failed to read error body: ${e instanceof Error ? e.message : String(e)})`,
              model: req.model,
              cause: e,
            }),
        }).pipe(Effect.flatMap(Effect.fail));
      }

      if (!response.body) {
        return yield* Effect.fail(
          new LLMError({
            message: 'stream: response has no body stream',
            model: req.model,
          }),
        );
      }

      // 5. ReadableStream → Stream<LLMStreamPart>（SSE/NDJSON 解析 + protocol.parseStreamChunk）
      //
      // streamFormat 决定如何从原始字节流中切分出独立的事件 / JSON 行：
      // - "sse"：事件以 \n\n 分隔，每个事件内提取 data: 行，拼接后 JSON.parse
      // - "ndjson"：每行（\n 分隔）是一个独立 JSON 对象，直接 JSON.parse
      //
      // 两种格式共用相同的后续逻辑：protocol.parseStreamChunk → emit LLMStreamPart
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // normalizeFinishReason 可能返回 "content-filter"，但 LLMStreamPart.finish 仅允许
      // "stop"|"length"|"tool-calls"，emit 时通过 toStreamFinishReason 收窄
      let finishReason: 'stop' | 'length' | 'tool-calls' | 'content-filter' | undefined;
      let streamEnded = false;

      // 将 normalizeFinishReason 的 4 值收窄为 LLMStreamPart.finish 的 3 值
      const toStreamFinishReason = (
        r: 'stop' | 'length' | 'tool-calls' | 'content-filter' | undefined,
      ): 'stop' | 'length' | 'tool-calls' =>
        r === 'length' ? 'length' : r === 'tool-calls' ? 'tool-calls' : 'stop';

      // ── 辅助：从 buffer 中切分出完整事件，返回事件列表和剩余 buffer ──
      // SSE: 事件以 \n\n 分隔；NDJSON: 行以 \n 分隔
      const splitBuffer = (
        buf: string,
        fmt: StreamFormat,
      ): { readonly events: string[]; readonly remaining: string } => {
        if (fmt === 'ndjson') {
          const events: string[] = [];
          let cursor = 0;
          while (true) {
            const nl = buf.indexOf('\n', cursor);
            if (nl === -1) break;
            events.push(buf.slice(cursor, nl));
            cursor = nl + 1;
          }
          return { events, remaining: buf.slice(cursor) };
        }
        // SSE
        const events: string[] = [];
        let remaining = buf;
        let idx: number;
        while ((idx = remaining.indexOf('\n\n')) !== -1) {
          events.push(remaining.slice(0, idx));
          remaining = remaining.slice(idx + 2);
        }
        return { events, remaining };
      };

      // ── 辅助：将一个事件字符串解析为 JSON 对象（或特殊哨兵）──
      // SSE: 提取 data: 行，拼接后 JSON.parse；[DONE] 哨兵表示流结束
      // NDJSON: 直接 JSON.parse 整行；无 [DONE] 哨兵
      // 返回 null 表示跳过（空行 / 解析失败 / 非 data 行）
      const DONE_SENTINEL = Symbol('done');
      const parseEvent = (
        evt: string,
        fmt: StreamFormat,
      ): unknown | typeof DONE_SENTINEL | null => {
        if (fmt === 'ndjson') {
          const trimmed = evt.trim();
          if (!trimmed) return null;
          try {
            return JSON.parse(trimmed);
          } catch {
            return null;
          }
        }
        // SSE: 提取 data: 行
        const dataLines = evt
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length === 0) return null;
        const dataStr = dataLines.join('\n');
        if (dataStr === '[DONE]') return DONE_SENTINEL;
        try {
          return JSON.parse(dataStr);
        } catch {
          return null;
        }
      };

      const partStream: Stream.Stream<LLMStreamPart> = Stream.async<LLMStreamPart>((emit) => {
        // ── 辅助：处理 protocol.parseStreamChunk 的结果，emit 对应 LLMStreamPart ──
        // 注：processPartials / safeParseStreamChunk 必须在 Stream.async 回调内
        // 定义，才能闭包捕获 emit（之前的 emit 作用域 bug 导致 stream 测试失败）
        const processPartials = (partials: readonly Partial<ProviderResponse>[]): void => {
          const seenToolCallIds = new Set<string>();
          for (const p of partials) {
            if (typeof p.text === 'string' && p.text) {
              emit.single({ type: 'text-delta', text: p.text });
            }
            if (p.toolCalls) {
              for (const tc of p.toolCalls) {
                // 防御性去重：某些 OpenAI 兼容 provider 可能在同一 chunk 中同时返回
                // finish_reason='tool_calls' 和 message.tool_calls，导致重复的 toolCalls。
                if (tc.id && !seenToolCallIds.has(tc.id)) {
                  seenToolCallIds.add(tc.id);
                  emit.single({
                    type: 'tool-call',
                    toolCall: {
                      id: tc.id,
                      name: tc.name,
                      args: tc.arguments,
                    },
                  });
                }
              }
            }
            if (typeof p.stopReason === 'string' && p.stopReason) {
              finishReason = normalizeFinishReason(p.stopReason);
            }
          }
        };

        // ── 辅助：安全调用 protocol.parseStreamChunk，捕获同步异常 → emit error ──
        // 返回 partials 或 null（null 表示已 emit error，调用方应 return）
        const safeParseStreamChunk = (
          parsed: unknown,
        ): readonly Partial<ProviderResponse>[] | null => {
          try {
            return route.protocol.parseStreamChunk(parsed);
          } catch (e) {
            const err =
              e instanceof ProtocolError
                ? new LLMError({
                    message: `stream.parseStreamChunk: protocol error (${e.protocol}): ${e.message}`,
                    model: req.model,
                    cause: e,
                  })
                : new LLMError({
                    message: `stream.parseStreamChunk failed: ${e instanceof Error ? e.message : String(e)}`,
                    model: req.model,
                    cause: e,
                  });
            emit.single({ type: 'error', error: err });
            streamEnded = true;
            emit.end();
            return null;
          }
        };

        const pump = async (): Promise<void> => {
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });

              // 按 streamFormat 切分 buffer
              const { events, remaining } = splitBuffer(buffer, streamFmt);
              buffer = remaining;

              for (const evt of events) {
                const parsed = parseEvent(evt, streamFmt);
                if (parsed === null) continue;

                // [DONE] 哨兵（仅 SSE）：流结束
                if (parsed === DONE_SENTINEL) {
                  if (!streamEnded) {
                    streamEnded = true;
                    emit.single({
                      type: 'finish',
                      finishReason: toStreamFinishReason(finishReason),
                    });
                  }
                  emit.end();
                  return;
                }

                // protocol.parseStreamChunk
                const partials = safeParseStreamChunk(parsed);
                if (partials === null) return;
                processPartials(partials);
              }
            }
            // 流自然结束，emit finish（若未 emit）
            if (!streamEnded) {
              streamEnded = true;
              emit.single({
                type: 'finish',
                finishReason: toStreamFinishReason(finishReason),
              });
            }
            emit.end();
          } catch (e) {
            const err = new LLMError({
              message: `stream.read failed: ${e instanceof Error ? e.message : String(e)}`,
              model: req.model,
              cause: e,
            });
            emit.single({ type: 'error', error: err });
            emit.end();
          }
        };
        pump().catch((e) => {
          const err = new LLMError({
            message: `stream.pump failed: ${e instanceof Error ? e.message : String(e)}`,
            model: req.model,
            cause: e,
          });
          emit.single({ type: 'error', error: err });
          emit.end();
        });
      });

      return partStream;
    });

  return { generate, stream };
};
