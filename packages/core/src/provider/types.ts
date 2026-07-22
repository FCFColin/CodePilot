// @codepilot/core — provider 子模块类型定义
//
// ProviderType / ProviderConfig / ThinkingConfig 统一从 @codepilot/llm re-export，
// 消除两套不兼容的类型定义。本文件仅保留 core 特有的路由函数。

// ── 统一类型（从 @codepilot/llm re-export）──
export type { ProviderType, ProviderConfig, ThinkingConfig } from '@codepilot/llm';

import type { ThinkingConfig, ProviderConfig } from '@codepilot/llm';

/** 默认配置 */
export const DEFAULT_PROVIDER_CONFIG: Partial<Omit<ProviderConfig, 'type'>> = {
  apiKey: '',
  // maxTokens 不设默认值：不同模型有不同默认 max_tokens，强制设置反而可能导致输出截断或API错误
  // maxTokens: 8192,
  temperature: 0.7,
  topP: 1.0,
  stream: true,
  thinking: { enabled: false, reasoningEffort: 'high' },
  connectTimeoutMs: 10_000,
  requestTimeoutMs: 60_000,
};

// ============================================================================
// Provider 路由（对应 Python routing.py）
// ============================================================================

const REASONING_MODEL_PREFIXES = [
  'o1',
  'o3',
  'o4',
  'deepseek-reasoner',
  'deepseek-r1',
  'claude-sonnet-4',
  'claude-opus-4',
  'claude-3-7',
] as const;

const PROMPT_CACHE_MODEL_PREFIXES = [
  'claude-3-5-sonnet',
  'claude-3-7',
  'claude-sonnet-4',
  'claude-opus-4',
  'gpt-4o',
  'gpt-4-turbo',
] as const;

/** 检查模型是否支持推理/思考模式 */
export function isReasoningModel(model: string): boolean {
  const m = model.toLowerCase();
  return REASONING_MODEL_PREFIXES.some((p) => m.startsWith(p));
}

/** 检查模型是否支持 prompt cache */
export function supportsPromptCache(model: string, provider = ''): boolean {
  if (provider.toLowerCase() === 'anthropic') return true;
  const m = model.toLowerCase();
  return PROMPT_CACHE_MODEL_PREFIXES.some((p) => m.startsWith(p));
}

/** 路由推理内容配置 */
export function routeReasoningContent(
  thinking: ThinkingConfig | undefined,
  model: string,
  provider = '',
): Record<string, unknown> {
  if (!thinking?.enabled) return {};
  if (!isReasoningModel(model)) return {};
  const config: Record<string, unknown> = {};
  const lowerModel = model.toLowerCase();
  if (provider.toLowerCase() === 'anthropic' || lowerModel.startsWith('claude')) {
    config.thinking = {
      type: 'enabled',
      budget_tokens: thinking.budgetTokens ?? 10000,
    };
  } else if (isReasoningModel(model)) {
    if (lowerModel.startsWith('o1') || lowerModel.startsWith('o3') || lowerModel.startsWith('o4')) {
      config.reasoning_effort = thinking.reasoningEffort;
    }
    if (lowerModel.startsWith('deepseek')) {
      config.enable_reasoning = true;
    }
  }
  return config;
}

/** 统一消息路由入口 */
export function routeMessages(
  messages: ReadonlyArray<Record<string, unknown>>,
  provider = '',
  model = '',
  thinking?: ThinkingConfig,
): { messages: ReadonlyArray<Record<string, unknown>>; extraParams: Record<string, unknown> } {
  const routed = applyPromptCache(messages, provider, model);
  const extraParams = routeReasoningContent(thinking, model, provider);
  return { messages: routed, extraParams };
}

/** Anthropic prompt cache 路由 */
export function applyPromptCache(
  messages: ReadonlyArray<Record<string, unknown>>,
  provider = '',
  model = '',
): ReadonlyArray<Record<string, unknown>> {
  if (!supportsPromptCache(model, provider)) return messages;
  const routed = messages.map((m) => ({ ...m })) as Array<Record<string, unknown>>;
  for (let i = routed.length - 1; i >= 0; i--) {
    const msg = routed[i];
    if (msg.role !== 'user') continue;
    const content = msg.content;
    if (typeof content === 'string') {
      routed[i] = {
        ...msg,
        content: [{ type: 'text', text: content, cache_control: { type: 'ephemeral' } }],
      };
    } else if (Array.isArray(content) && content.length > 0) {
      for (let j = content.length - 1; j >= 0; j--) {
        const block = content[j] as Record<string, unknown>;
        if (block && typeof block === 'object' && block.type === 'text') {
          if (!('cache_control' in block)) {
            routed[i] = {
              ...msg,
              content: (content as Record<string, unknown>[]).map((b, idx) =>
                idx === j ? { ...b, cache_control: { type: 'ephemeral' } } : { ...b },
              ),
            };
          }
          break;
        }
      }
    }
    break;
  }
  return routed;
}
