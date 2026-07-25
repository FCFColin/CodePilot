// packages/llm/src/client/errors.ts
// 错误映射辅助：LLMError 定义 + 同步异常 / 认证错误 / HTTP 错误 → LLMError
//
// P1-2-2: LLMError 类从 service.ts 移入此文件，消除循环依赖：
//   原循环: client.ts → service.ts(LLMError) → client.ts(makeLLMClient)
//   修复后: client.ts → errors.ts(LLMError)，service.ts → errors.ts(LLMError)
//   errors.ts 不导入 client.ts / service.ts，循环断裂。
//
// 从 client/client.ts 拆出（Task 6.2）。职责：
// - LLMError：V2 client 专用 TaggedError（从 service.ts 迁移）
// - trySync：将同步抛出的 ProtocolError / 其他 Error 转为 LLMError（防御性捕获）
// - mapAuthError：RouteAuthError → LLMError
// - formatHttpError：构建 HTTP 错误信息（包含状态码、状态文本和响应 body 片段）
//
// trySync 是防御性辅助函数：当前 7 个 protocol 实现已完整，不再抛 ProtocolError；
// 但为兼容未来可能新增的 stub protocol（Task 11 之后扩展），仍用 Effect.try
// 捕获同步 throw 并映射为 LLMError typed error（在 Effect 上下文中，同步 throw
// 会变成 defect 而非 typed error，需要显式捕获以保持错误通道统一）。

import { Effect, Schema } from 'effect';
import { ProtocolError } from '../route/protocol';
import { RouteAuthError } from '../route/auth';

// ============================================================================
// LLMError — TaggedError（V2 client 专用）
// ---------------------------------------------------------------------------
// V1/V2 双轨说明（ADR-009 阶段 2）：
// - V1 LLMError：packages/llm/src/types.ts 中的 Schema.Union(AuthError |
//   RateLimitError | TimeoutError | ProviderError | FailoverError)，由 V1
//   Provider（anthropic.ts / openai-compat.ts / ...）在 stream
//   方法中抛出，承载细粒度错误分类（retryable / retryAfterMs）。
// - V2 LLMError：此处 class 形式（TaggedError），由 V2 LLMClient / LLM Service
//   抛出，承载 Route+Client 层的运行时错误（fetch 失败 / HTTP 非 2xx /
//   protocol 同步抛错 / schema 解码失败等）。
//
// 关系：V2 class 是 V1 Union 在 Route+Client 层的运行时载体——V1 Provider 抛出
// 的细粒度错误（如 AuthError / RateLimitError）在 V2 路径上经由 adaptLLMProvider
// 适配（V1 LLMProviderService → Provider）后由 AgentLoop 消费；V2 LLMClient
// 自身的错误通道则统一用 V2 class（cause 字段可携带原始 V1 错误作为底层信息）。
// ============================================================================

export class LLMError extends Schema.TaggedError<LLMError>()('LLMError', {
  message: Schema.String,
  model: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// trySync — 将同步抛出的 ProtocolError / 其他 Error 转为 LLMError
// ============================================================================

export const trySync = <A>(fn: () => A, model: string, label: string): Effect.Effect<A, LLMError> =>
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
// mapAuthError — RouteAuthError → LLMError
// ============================================================================

export const mapAuthError =
  (model: string) =>
  (e: RouteAuthError): LLMError =>
    new LLMError({
      message: `auth error (${e.authType}): ${e.message}`,
      model,
      cause: e,
    });

// ============================================================================
// formatHttpError — 构建 HTTP 错误信息（包含状态码、状态文本和响应 body 片段）
// ============================================================================

export const formatHttpError = async (
  label: string,
  response: Response,
  model: string,
  url?: string,
): Promise<LLMError> => {
  let bodySnippet = '';
  try {
    const text = await response.text();
    bodySnippet = text.length > 500 ? text.slice(0, 500) + '...' : text;
  } catch {
    bodySnippet = '(failed to read response body)';
  }
  const urlInfo = url ? ` (${url})` : '';
  return new LLMError({
    message: `${label}: HTTP ${response.status} ${response.statusText}${urlInfo}${bodySnippet ? `: ${bodySnippet}` : ''}`,
    model,
  });
};
