// packages/llm/src/route/endpoint.ts
// Route 四轴之 Endpoint：URL 构造抽象
//
// Endpoint 持有一条 route 的 URL 构造逻辑。
// 有规范化 host 的 route 把 baseUrl 放在这里；provider helper 可在选模型前
// 通过配置 route 覆盖它。
//
// path 可以是字符串（静态路径）或函数（动态路径，URL 中嵌入 model id /
// body 字段，例如 Gemini）。

import { Schema } from 'effect';
import type { ProtocolType } from './protocol';

// ============================================================================
// EndpointError — TaggedError
// ============================================================================

export class EndpointError extends Schema.TaggedError<EndpointError>()('EndpointError', {
  message: Schema.String,
  endpoint: Schema.String,
}) {}

// ============================================================================
// Endpoint interface
// ============================================================================

export interface Endpoint {
  /** 基础 URL（如 "https://api.openai.com"） */
  readonly baseUrl: string;
  /** 路径模板（可含 {model} 占位符）；默认根据 protocol 推断 */
  readonly path?: string;
  /** 额外 query 参数 */
  readonly queryParams?: Readonly<Record<string, string>>;
  /** 额外 headers */
  readonly headers?: Readonly<Record<string, string>>;
  /** 根据 protocol 和 model 解析完整 URL */
  readonly resolve: (protocol: ProtocolType, model: string) => string;
}

// ============================================================================
// 默认 path 推断 — 根据 protocol 类型
// ============================================================================

export const defaultPathFor = (protocol: ProtocolType): string => {
  switch (protocol) {
    case 'openai-chat':
      return '/v1/chat/completions';
    case 'openai-responses':
      return '/v1/responses';
    case 'anthropic-messages':
      return '/v1/messages';
    case 'gemini':
      // Gemini URL 嵌入 model id，{model} 由 resolve 替换
      return '/v1beta/models/{model}:streamGenerateContent';
    case 'openai-compatible-chat':
      return '/v1/chat/completions';
    default: {
      // exhaustive check — 编译期保证所有 ProtocolType 都已覆盖
      const _exhaustive: never = protocol;
      return _exhaustive;
    }
  }
};

// ============================================================================
// 默认 Endpoint 工厂
// ============================================================================

/**
 * 创建一个 Endpoint 实例。
 *
 * path 若未提供，则根据 protocol 类型从 defaultPathFor 推断。
 * path 中的 `{model}` 占位符在 resolve 时被 URL-encoded model 替换。
 */
export const makeEndpoint = (opts: {
  readonly baseUrl: string;
  readonly path?: string;
  readonly queryParams?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
}): Endpoint => {
  const { baseUrl, path, queryParams, headers } = opts;
  return {
    baseUrl,
    path,
    queryParams,
    headers,
    resolve: (protocol, model) => {
      const pathTemplate = path ?? defaultPathFor(protocol);
      const resolvedPath = pathTemplate.replace('{model}', encodeURIComponent(model));
      const baseUrlObj = new URL(baseUrl);
      const basePathname = baseUrlObj.pathname;
      const trimmedBase = baseUrl.replace(/\/+$/, '');
      let finalPath = resolvedPath;

      if (basePathname !== '/' && basePathname !== '') {
        const normalizedBasePath = basePathname.replace(/\/+$/, '');
        if (finalPath === normalizedBasePath || finalPath.startsWith(normalizedBasePath + '/')) {
          finalPath = finalPath.slice(normalizedBasePath.length);
        }
      }

      if (!finalPath.startsWith('/')) {
        finalPath = '/' + finalPath;
      }

      const url = new URL(`${trimmedBase}${finalPath}`);
      if (queryParams) {
        for (const [k, v] of Object.entries(queryParams)) {
          url.searchParams.set(k, v);
        }
      }
      return url.toString();
    },
  };
};
