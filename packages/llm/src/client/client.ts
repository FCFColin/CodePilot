// packages/llm/src/client/client.ts
// LLMClient interface + makeLLMClient 工厂
//
// makeLLMClient(route) 是实际执行者，对应一条 Route（protocol+endpoint+auth+framing）。
//
// 韧性模块桥接（Task 4.6 P3 已启用）：
// makeLLMClient(route, resilience?) 内部 fetch 调用用 CircuitBreaker.withCircuitBreaker
// + RateLimiter.withRateLimiter 包裹（当 resilience 配置提供对应 Service 实例时）。
// resilience 为可选参数：未提供时退化为直接 fetch（向后兼容 makeLLMClient(route) 调用）。
// service.ts 的 LLMLive 通过 Effect.serviceOption(CircuitBreaker | RateLimiter) 可选解析
// 韧性服务并传入；装配 CircuitBreakerLayer / RateLimiterLayer 后自动启用，未装配时
// 退化为直接 fetch（向后兼容旧调用方）。
//
// generate(req) 执行流程：
//   1. route.protocol.formatRequest(toProviderRequest(req)) → provider-native body
//   2. route.endpoint.resolve(protocol.type, req.model) → URL
//   3. route.auth.apply(headers, {model}) → 认证后的 headers
//   4. Effect.tryPromise(() => fetch(url, {POST, headers, body}))
//      → 经 CircuitBreaker + RateLimiter 包裹（若提供）
//      → Response
//   5. response.json() → unknown
//   6. route.protocol.parseStreamChunk(json) → Partial<ProviderResponse>[]
//   7. mergePartials(partials) → LLMResponse
//
// stream(req) 执行流程：
//   1-4. 同 generate（强制 stream:true，fetch 同样经韧性包裹）
//   5. 读取 response.body 作为 ReadableStream
//   6. 解析 SSE 帧（data: 行 + \n\n 分隔）
//   7. 每个 data JSON 调 route.protocol.parseStreamChunk → partials
//   8. partials 转换为 LLMStreamPart 并 emit（text-delta / tool-call）
//   9. 流结束 emit finish；解析错误 emit error part

import { Effect, Stream } from 'effect';
import type { Route, StreamFormat } from '../route';
import { ProtocolError } from '../route/protocol';
import { RouteAuthError } from '../route/auth';
import type { ProviderResponse, LLMRequest as ProviderLLMRequest } from '../types';
import type { CircuitBreakerService } from '../circuit-breaker';
import type { RateLimiterService } from '../rate-limiter';
import { withCircuitBreaker, CircuitBreakerOpenError } from '../circuit-breaker';
import { withRateLimiter } from '../rate-limiter';
import type { LLMRequest, LLMResponse, LLMStreamPart, LLMToolCall } from './types';
import { LLMError } from './service';

// ============================================================================
// LLMClient interface
// ============================================================================

export interface LLMClient {
  readonly generate: (req: LLMRequest) => Effect.Effect<LLMResponse, LLMError>;
  readonly stream: (req: LLMRequest) => Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError>;
}

// ============================================================================
// 辅助：client LLMRequest → types.ts LLMRequest（供 Protocol.formatRequest 消费）
// ----------------------------------------------------------------------------
// Protocol.formatRequest 期望 types.ts 的 LLMRequest（model 为 ProviderModel 对象）。
// 此处做字段适配：model string → {provider:"", model}（provider 信息由 Route 持有，
// protocol 不依赖 provider 字段）。
// ============================================================================

const toProviderRequest = (req: LLMRequest): ProviderLLMRequest =>
  ({
    model: { provider: '', model: req.model },
    messages: req.messages.map((m) => ({
      role: m.role,
      content: typeof m.content === 'string' ? m.content : (m.content as unknown as object[]),
    })),
    systemPrompt: req.systemPrompt ?? '',
    tools: req.tools ? [...req.tools] : [],
    stream: req.stream ?? false,
    maxTokens: req.maxTokens,
    temperature: req.temperature ?? 0,
  }) as unknown as ProviderLLMRequest;

// ============================================================================
// 辅助：normalizeFinishReason — provider stopReason → LLMResponse.finishReason
// ============================================================================

const normalizeFinishReason = (
  reason: string | undefined,
): 'stop' | 'length' | 'tool-calls' | 'content-filter' => {
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
    case 'max_tokens':
      return 'length';
    case 'tool_calls':
      return 'tool-calls';
    case 'content_filter':
      return 'content-filter';
    default:
      return 'stop';
  }
};

// ============================================================================
// 辅助：mergePartials — 合并 Partial<ProviderResponse>[] → LLMResponse
// ============================================================================

const mergePartials = (partials: readonly Partial<ProviderResponse>[]): LLMResponse => {
  let content = '';
  const toolCalls: LLMToolCall[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let finishReason: 'stop' | 'length' | 'tool-calls' | 'content-filter' = 'stop';

  for (const p of partials) {
    if (typeof p.text === 'string') content += p.text;
    if (p.toolCalls) {
      for (const tc of p.toolCalls) {
        toolCalls.push({
          id: tc.id,
          name: tc.name,
          args: tc.arguments,
        });
      }
    }
    if (p.usage) {
      promptTokens += p.usage.inputTokens;
      completionTokens += p.usage.outputTokens;
    }
    if (typeof p.stopReason === 'string' && p.stopReason) {
      finishReason = normalizeFinishReason(p.stopReason);
    }
  }

  return {
    content,
    toolCalls,
    usage: { promptTokens, completionTokens },
    finishReason,
  };
};

// ============================================================================
// 辅助：trySync — 将同步抛出的 ProtocolError / 其他 Error 转为 LLMError
// ----------------------------------------------------------------------------
// trySync 是防御性辅助函数：当前 7 个 protocol 实现已完整，不再抛 ProtocolError；
// 但为兼容未来可能新增的 stub protocol（Task 11 之后扩展），仍用 Effect.try
// 捕获同步 throw 并映射为 LLMError typed error（在 Effect 上下文中，同步 throw
// 会变成 defect 而非 typed error，需要显式捕获以保持错误通道统一）。
// ============================================================================

const trySync = <A>(fn: () => A, model: string, label: string): Effect.Effect<A, LLMError> =>
  Effect.try({
    try: fn,
    catch: (e) =>
      e instanceof ProtocolError
        ? new LLMError({
            message: `${label}: protocol error (${e.protocol}): ${e.message}`,
            model,
            cause: e,
          })
        : new LLMError({
            message: `${label}: unexpected error: ${e instanceof Error ? e.message : String(e)}`,
            model,
            cause: e,
          }),
  });

// ============================================================================
// 辅助：将 RouteAuthError 映射为 LLMError
// ============================================================================

const mapAuthError =
  (model: string) =>
  (e: RouteAuthError): LLMError =>
    new LLMError({
      message: `auth error (${e.authType}): ${e.message}`,
      model,
      cause: e,
    });

// ============================================================================
// 辅助：构建 HTTP 错误信息（包含状态码、状态文本和响应 body 片段）
// ============================================================================

const formatHttpError = async (
  label: string,
  response: Response,
  model: string,
): Promise<LLMError> => {
  let bodySnippet = '';
  try {
    const text = await response.text();
    bodySnippet = text.length > 500 ? text.slice(0, 500) + '...' : text;
  } catch {
    bodySnippet = '(failed to read response body)';
  }
  return new LLMError({
    message: `${label}: HTTP ${response.status} ${response.statusText}${bodySnippet ? `: ${bodySnippet}` : ''}`,
    model,
  });
};

// ============================================================================
// 韧性模块桥接 — Task 11 改造点 3
// ----------------------------------------------------------------------------
// applyResilience 将一个 fetch Effect 用 CircuitBreaker + RateLimiter 包裹。
// - breaker: 熔断器，失败累积达阈值后短路请求（CircuitBreakerOpenError）
// - limiter: 限流器，控制单位时间内的请求数（阻塞等待，不引入新错误）
// 两者均未提供时，applyResilience 为恒等映射（向后兼容 makeLLMClient(route) 单参调用）。
// CircuitBreakerOpenError 映射为 LLMError，保持 generate / stream 的错误通道统一。
// ============================================================================

/** makeLLMClient 的韧性配置（可选）。 */
export interface LLMClientResilience {
  /** 熔断器 Service 实例（来自 makeCircuitBreaker）。未提供则不启用熔断保护。 */
  readonly breaker?: CircuitBreakerService;
  /** 限流器 Service 实例（来自 makeRateLimiter）。未提供则不启用限流。 */
  readonly limiter?: RateLimiterService;
}

const mapResilienceError =
  (model: string) =>
  (e: LLMError | CircuitBreakerOpenError): LLMError =>
    e instanceof CircuitBreakerOpenError
      ? new LLMError({
          message: `circuit breaker open: ${e.message}`,
          model,
          cause: e,
        })
      : e;

/**
 * 用 CircuitBreaker + RateLimiter 包裹一个 fetch Effect。
 * 顺序：limiter.acquire（阻塞等待令牌）→ breaker.allowCall → fetch → recordSuccess/Failure。
 * 等价于 withCircuitBreaker(withRateLimiter(eff, limiter), breaker)。
 * CircuitBreakerOpenError 经 mapResilienceError 映射回 LLMError，保持错误通道统一。
 */
const applyResilience = <A>(
  eff: Effect.Effect<A, LLMError>,
  resilience: LLMClientResilience | undefined,
  model: string,
): Effect.Effect<A, LLMError> => {
  if (!resilience) return eff;
  let wrapped = eff;
  if (resilience.limiter) {
    wrapped = withRateLimiter(wrapped, resilience.limiter);
  }
  if (resilience.breaker) {
    wrapped = withCircuitBreaker(wrapped, resilience.breaker).pipe(
      Effect.mapError(mapResilienceError(model)),
    );
  }
  return wrapped;
};

// ============================================================================
// makeLLMClient — 工厂
// ============================================================================

export const makeLLMClient = (route: Route, resilience?: LLMClientResilience): LLMClient => {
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

      // 4. fetch（经 CircuitBreaker + RateLimiter 包裹，若 resilience 提供）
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
      const response = yield* applyResilience(fetchEffect, resilience, req.model);

      if (!response.ok) {
        return yield* Effect.tryPromise({
          try: () => formatHttpError('generate', response, req.model),
          catch: (e) =>
            new LLMError({
              message: `generate: HTTP ${response.status} ${response.statusText} (failed to read error body: ${e instanceof Error ? e.message : String(e)})`,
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

      // 4. fetch（经 CircuitBreaker + RateLimiter 包裹，若 resilience 提供）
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
      const response = yield* applyResilience(fetchEffect, resilience, req.model);

      if (!response.ok) {
        return yield* Effect.tryPromise({
          try: () => formatHttpError('stream', response, req.model),
          catch: (e) =>
            new LLMError({
              message: `stream: HTTP ${response.status} ${response.statusText} (failed to read error body: ${e instanceof Error ? e.message : String(e)})`,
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
          for (const p of partials) {
            if (typeof p.text === 'string' && p.text) {
              emit.single({ type: 'text-delta', text: p.text });
            }
            if (p.toolCalls) {
              for (const tc of p.toolCalls) {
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
