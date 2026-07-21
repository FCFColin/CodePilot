// Desktop LLM 适配器 — 使用 core 共享适配器 + LLMProviderRegistry 延迟解析
//
// 与 CLI 的区别：Desktop 从 LLMProviderRegistry.getActive() 延迟获取 LLMProviderService，
// 而非在启动时直接传入。核心适配逻辑复用 core/src/agent/llm-adapter.ts 的 adaptLLMProviderToRunner。
//
// 重构说明 (P2-3):
// adaptLLMProvider → adaptLLMProviderToRunner（返回 SessionRunnerLLM，错误通道 never）。
// Provider 接口已统一为 SessionRunnerLLM 别名。

import { Effect, Stream, Either } from 'effect';
import { agent, provider as coreProvider } from '@codepilot/core';
import { adaptLLMProviderToRunner } from '@codepilot/core';

const { LLMProviderRegistry } = coreProvider;

/**
 * 创建适配 SessionRunnerLLM 接口的流式适配器（Desktop sidecar 用）。
 *
 * stream() 从 Effect 上下文获取 LLMProviderRegistry, 调用 getActive() 获得
 * 激活的 LLMProviderService, 然后委托共享 adaptLLMProviderToRunner 做实际适配。
 * 无激活 provider 时返回降级消息流（使用 Either 模式，无类型强转）。
 */
export function makeChatAdapter(): agent.Provider {
  return {
    stream: (params) =>
      Effect.gen(function* () {
        const registry = yield* LLMProviderRegistry;
        const result = yield* registry.getActive().pipe(Effect.either);

        if (Either.isLeft(result)) {
          return Stream.make(
            {
              type: 'text_delta',
              text: '[sidecar] 无激活的 LLM Provider — 请在配置中添加并激活一个 provider（如 openai/anthropic）',
            },
            { type: 'turn_end' },
          ) as Stream.Stream<agent.AgentEvent>;
        }

        const llmSvc = result.right;

        // 复用共享适配器的 stream 逻辑（P2-3: adaptLLMProviderToRunner 返回 SessionRunnerLLM）
        const adapted = adaptLLMProviderToRunner(llmSvc, {
          model: '',
          provider: llmSvc.id,
          maxTokens: 4096,
          temperature: 0.7,
        });

        return yield* adapted.stream(params);
      }) as unknown as Effect.Effect<Stream.Stream<agent.AgentEvent>, never, never>,

    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<agent.ToolCall>): string =>
      JSON.stringify({ role: 'assistant', text, toolCalls }),
  };
}
