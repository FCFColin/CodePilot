// packages/llm/src/client/request.ts
// client LLMRequest → types.ts LLMRequest 转换（供 Protocol.formatRequest 消费）
//
// 从 client/client.ts 拆出（Task 6.2）。职责：
// toProviderRequest 将 client 层的 LLMRequest（model 为 string）转换为
// types.ts 的 LLMRequest（model 为 ProviderModel 对象），供 Protocol.formatRequest 消费。
//
// Protocol.formatRequest 期望 types.ts 的 LLMRequest（model 为 ProviderModel 对象）。
// 此处做字段适配：model string → {provider:"", model}（provider 信息由 Route 持有，
// protocol 不依赖 provider 字段）。

import type { LLMRequest as ProviderLLMRequest } from '../types';
import type { LLMRequest } from './types';

export const toProviderRequest = (req: LLMRequest): ProviderLLMRequest =>
  ({
    model: { provider: '', model: req.model },
    messages: req.messages.map((m) => {
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        const content = typeof m.content === 'string' ? m.content : '';
        const validToolCalls = m.toolCalls.filter((tc) => tc.name && tc.name.length > 0);
        if (validToolCalls.length === 0) {
          return { role: m.role, content };
        }
        return {
          role: m.role,
          content: {
            role: 'assistant',
            content,
            tool_calls: validToolCalls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: {
                name: tc.name,
                arguments:
                  typeof tc.args === 'string'
                    ? tc.args || '{}'
                    : JSON.stringify(tc.args ?? {}),
              },
            })),
          },
        };
      }
      if (m.role === 'tool') {
        const content = typeof m.content === 'string' ? m.content : '';
        return {
          role: m.role,
          content: {
            role: 'tool',
            tool_call_id: m.toolCallId ?? '',
            content,
          },
        };
      }
      return {
        role: m.role,
        content: typeof m.content === 'string' ? m.content : (m.content as unknown as object[]),
      };
    }),
    systemPrompt: req.systemPrompt ?? '',
    tools: req.tools ? [...req.tools] : [],
    stream: req.stream ?? false,
    maxTokens: req.maxTokens,
    temperature: req.temperature ?? 0,
  }) as unknown as ProviderLLMRequest;
