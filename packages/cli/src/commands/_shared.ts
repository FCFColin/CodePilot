// packages/cli/src/commands/_shared.ts
// 命令共享辅助：LLM 文本生成 helper（供 /commit /review 等直接调用 LLM）
//
// 不同于 AgentLoop 路径（带工具调用与多轮），本 helper 用于单轮、纯文本生成场景：
// - /commit: 将 git diff 传给 LLM 生成规范 commit message
// - /review: 将 git diff 传给 LLM 输出代码审查建议
//
// 实现策略：从 app.config 构造一次性 LLMProvider Layer，调用 generate() 收集 TextDelta。
// 失败时通过 write 输出错误信息并返回 undefined（不抛异常，符合 slash 命令的错误模式）。

import { Effect } from 'effect';
import { createProviderFromConfig, LLMProvider, type ProviderConfig } from '@codepilot/llm';
import type { AppRuntime, AppConfig } from '../app';

// ============================================================================
// 辅助：从 AppConfig 提取 apiKey 字符串（兼容 SecretStr 与明文）
// ============================================================================

/**
 * 从 AppConfig 提取 apiKey 字符串。
 *
 * 生产环境（app.ts）apiKey 是明文 string；
 * 测试 mock 可能传入 { getSecret: () => "..." } 形式。
 * 本函数兼容两种形态。
 */
export function extractApiKey(cfg: AppConfig): string {
  const k = cfg.apiKey as unknown;
  if (typeof k === 'string') return k;
  if (
    k &&
    typeof k === 'object' &&
    typeof (k as { getSecret?: () => unknown }).getSecret === 'function'
  ) {
    return String((k as { getSecret: () => unknown }).getSecret() ?? '');
  }
  return '';
}

// ============================================================================
// callLLMForText — 调用 LLM 生成文本（非流式，单轮）
// ============================================================================

/**
 * 调用 LLM 生成文本（单轮，非流式）。
 *
 * @param app AppRuntime（使用 config.providerType / apiKey / baseUrl / model）
 * @param systemPrompt 系统提示
 * @param userPrompt 用户提示（含 diff / code 等上下文）
 * @param options 可选: maxTokens / temperature / write（错误输出回调）
 * @returns 生成的文本；失败返回 undefined（错误已通过 write 输出）
 */
export async function callLLMForText(
  app: AppRuntime,
  systemPrompt: string,
  userPrompt: string,
  options?: {
    readonly maxTokens?: number;
    readonly temperature?: number;
    readonly write?: (text: string) => void;
  },
): Promise<string | undefined> {
  const write = options?.write ?? (() => {});
  const cfg = app.config;
  const apiKey = extractApiKey(cfg);

  if (!apiKey) {
    write('✗ 未配置 API Key，无法调用 LLM\n');
    write('  使用 /login <provider> <api-key> 配置，或设置 CODEPILOT_API_KEY 环境变量\n');
    return undefined;
  }

  const providerConfig: ProviderConfig = {
    type: cfg.providerType,
    apiKey,
    baseUrl: cfg.baseUrl,
  };

  try {
    const llmLayer = createProviderFromConfig(providerConfig);
    const text = await Effect.runPromise(
      Effect.gen(function* () {
        const llm = yield* LLMProvider;
        const events = yield* llm.generate({
          model: { provider: cfg.providerName, model: cfg.model },
          messages: [{ role: 'user', content: userPrompt }],
          systemPrompt,
          tools: [],
          stream: false,
          maxTokens: options?.maxTokens ?? 2048,
          temperature: options?.temperature ?? 0,
        });
        // 收集所有 TextDelta 事件的文本
        let result = '';
        for (const ev of events) {
          if (ev._tag === 'TextDelta') {
            result += ev.text;
          }
        }
        return result;
      }).pipe(Effect.provide(llmLayer)),
    );
    return text;
  } catch (e) {
    write(`✗ LLM 调用失败: ${e instanceof Error ? e.message : String(e)}\n`);
    return undefined;
  }
}

// ============================================================================
// runInLayer — 在 app.layer 中运行 Effect 程序的统一辅助
// ============================================================================

/**
 * 在 app.layer 中运行 Effect 程序并返回结果。
 * 统一错误处理：捕获所有错误并写入 write。
 *
 * 与各命令文件中本地 runInLayer 行为一致，提取为共享以减少重复。
 */
export async function runInLayer<A>(
  app: AppRuntime,
  program: Effect.Effect<A, unknown, unknown>,
  write: (text: string) => void,
  errorMsg = '操作失败',
): Promise<A | undefined> {
  try {
    return await Effect.runPromise(
      Effect.provide(program as never, app.layer as never) as Effect.Effect<A, never, never>,
    );
  } catch (e) {
    write(`${errorMsg}: ${e instanceof Error ? e.message : String(e)}\n`);
    return undefined;
  }
}
