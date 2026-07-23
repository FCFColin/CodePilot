// packages/llm/src/client/errors.ts
// 错误映射辅助：同步异常 / 认证错误 / HTTP 错误 → LLMError
//
// 从 client/client.ts 拆出（Task 6.2）。职责：
// - trySync：将同步抛出的 ProtocolError / 其他 Error 转为 LLMError（防御性捕获）
// - mapAuthError：RouteAuthError → LLMError
// - formatHttpError：构建 HTTP 错误信息（包含状态码、状态文本和响应 body 片段）
//
// trySync 是防御性辅助函数：当前 7 个 protocol 实现已完整，不再抛 ProtocolError；
// 但为兼容未来可能新增的 stub protocol（Task 11 之后扩展），仍用 Effect.try
// 捕获同步 throw 并映射为 LLMError typed error（在 Effect 上下文中，同步 throw
// 会变成 defect 而非 typed error，需要显式捕获以保持错误通道统一）。

import { Effect } from 'effect';
import { ProtocolError } from '../route/protocol';
import { RouteAuthError } from '../route/auth';
import { LLMError } from './service';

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
