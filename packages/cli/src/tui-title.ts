// packages/cli/src/tui-title.ts
//
// Task 6 (v7): Session 标题生成逻辑，从 tui.ts 拆出以控制单文件行数 < 500。
//
// - updateSessionTitle: 更新 session 标题（失败不阻断主流程）
// - extractLocalTitle: 本地规则提取 3-6 字简写标题
// - generateConciseTitle: 本地规则优先，失败时调用轻量 LLM 生成标题

import { Effect, Stream, Logger, LogLevel } from 'effect';
import { agent, makeRunnerProvider } from '@codepilot/core';
import type { ProviderConfig } from '@codepilot/llm';
import type { AppRuntime } from './app';

const { SessionStore } = agent;

/**
 * 更新 session 标题（失败不阻断主流程）。
 */
export async function updateSessionTitle(
  sid: string,
  title: string,
  tuiLayer: unknown,
): Promise<void> {
  await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        yield* store.updateTitle(agent.makeSessionId(sid), title);
      }).pipe(Logger.withMinimumLogLevel(LogLevel.None)),
      tuiLayer as any,
    ) as unknown as Effect.Effect<void, never, never>,
  );
}

/**
 * 本地规则提取 3-6 字简写标题。
 * 优先提取中文字符，其次英文实词。
 */
export function extractLocalTitle(
  userInput: string,
  assistantResponse: string,
): string | undefined {
  const text = userInput.trim() || assistantResponse.trim();
  if (!text) return undefined;

  // 优先提取中文字符（3-6 字）
  const chineseChars = text.replace(/[^\u4e00-\u9fa5]/g, '');
  if (chineseChars.length >= 3) {
    return chineseChars.slice(0, Math.min(6, chineseChars.length));
  }

  // 英文/数字：取前 1-3 个实词
  const words = text.split(/\s+/).filter((w) => /[a-zA-Z0-9]/.test(w));
  if (words.length > 0) {
    const title = words.slice(0, 3).join(' ');
    return title.length > 24 ? title.slice(0, 24) : title;
  }

  return undefined;
}

/**
 * 异步生成简写标题（本地规则优先，失败时调用轻量 LLM）。
 * 返回 undefined 表示生成失败，调用方应保留临时标题。
 */
export async function generateConciseTitle(
  userInput: string,
  assistantResponse: string,
  app: AppRuntime,
  tuiLayer: unknown,
): Promise<string | undefined> {
  const local = extractLocalTitle(userInput, assistantResponse);
  if (local) return local;

  try {
    const provider = await Effect.runPromise(
      makeRunnerProvider(
        {
          type: app.config.providerType,
          apiKey: app.config.apiKey,
          baseUrl: app.config.baseUrl,
        } as ProviderConfig,
        {
          model: app.config.model,
          provider: app.config.providerName,
          maxTokens: 32,
          temperature: 0.3,
        },
      ).pipe(Logger.withMinimumLogLevel(LogLevel.None)),
    );
    const stream = await Effect.runPromise(
      provider.stream({
        messages: [
          {
            role: 'user',
            content: `User: ${userInput}\nAssistant: ${assistantResponse}`,
          },
        ],
        systemPrompt:
          '根据对话生成 3-6 字中文或英文标题，只返回标题，不要解释、不要标点。',
        tools: [],
      }).pipe(Logger.withMinimumLogLevel(LogLevel.None)),
    );
    let collected = '';
    await Effect.runPromise(
      stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            if (ev.type === 'text_delta') collected += ev.text;
          }),
        ),
        Logger.withMinimumLogLevel(LogLevel.None),
      ),
    );
    const cleaned = collected
      .replace(/["'"]/g, '')
      .replace(/[，。！？、：；""''（）【】《》]/g, '')
      .trim();
    const chinese = cleaned.replace(/[^\u4e00-\u9fa5]/g, '');
    if (chinese.length >= 2 && chinese.length <= 6) return chinese;
    const english = cleaned.split(/\s+/).filter(Boolean);
    if (english.length > 0) {
      const title = english.slice(0, 4).join(' ');
      return title.length > 24 ? title.slice(0, 24) : title;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
