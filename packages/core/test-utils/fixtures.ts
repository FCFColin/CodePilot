import { Effect, Stream } from 'effect';
import type { Provider } from '../src/agent/loop';
import { AgentEvent as Ev, type AgentEvent, type ToolCall } from '../src/agent/types';
import type { ProviderResponse } from '@codepilot/llm';

/**
 * 测试 fixtures：常用样本数据 + Scripted Provider 测试 mock。
 *
 * 包含两类内容：
 * 1. 常用 fixture（sampleConfig / sampleMessages 等）— 减少测试样板代码
 * 2. makeScriptedProvider — 按预设脚本返回响应的测试 mock
 */

// ---------------------------------------------------------------------------
// 通用 fixture
// ---------------------------------------------------------------------------

/** 样本 ToolContext，用于测试 ToolService.execute。 */
export const sampleToolContext = {
  sessionID: 'test-session-001',
  agentID: 'test-agent-001',
  messageID: 'test-message-001',
  toolCallID: 'test-call-001',
  workdir: '/tmp/test-workspace',
} as const;

/** 样本配置片段（用于测试 ConfigManager）。 */
export const sampleConfig = {
  provider: 'openai',
  providers: {
    openai: {
      type: 'openai',
      model: 'gpt-4o-mini',
      baseURL: 'https://api.openai.com/v1',
      apiKeyEnv: 'OPENAI_API_KEY',
    },
  },
  maxTokens: 4096,
  temperature: 0.7,
} as const;

/** 样本对话消息（用于测试 ContextService）。 */
export const sampleMessages = [
  { role: 'system', content: 'You are a helpful assistant.' },
  { role: 'user', content: 'Hello, world!' },
  { role: 'assistant', content: 'Hi there! How can I help you?' },
] as const;

// ---------------------------------------------------------------------------
// Scripted Provider（按预设脚本返回响应的测试 mock）
// ---------------------------------------------------------------------------

/**
 * Scripted Provider 工厂 — 用于按预设脚本返回响应的测试 mock。
 *
 * 统一替代 loop.test.ts / subagent-integration.test.ts / goal-mode.test.ts
 * 三处本地 makeMockProvider 实现。支持以下能力（全部可选）：
 *
 * - `captureSystemPrompt`：捕获每次 stream() 调用传入的 systemPrompt（供断言）
 * - `raiseOnCall`：在第 N 次调用（从 0 开始）时返回 error 事件（错误注入测试）
 * - `formatAssistantMessage`：自定义 formatAssistantMessage 实现（默认 JSON）
 *
 * 返回的 Provider 上挂载以下可观察属性（供测试断言）：
 * - `capturedSystemPrompts`：捕获的 systemPrompt 列表
 * - `lastChatTools`：最近一次 stream() 调用传入的 tools 参数
 * - `callCount`：累计调用次数
 */
export interface ScriptedProviderOptions {
  /** 按顺序返回的响应列表。 */
  readonly responses: ProviderResponse[];
  /** 捕获每次 stream() 调用传入的 systemPrompt 供测试断言。 */
  readonly captureSystemPrompt?: boolean;
  /** 在第 N 次调用（从 0 开始）时返回 error 事件（错误注入）。 */
  readonly raiseOnCall?: number;
  /** 自定义 formatAssistantMessage 实现（默认 JSON）。 */
  readonly formatAssistantMessage?: (text: string, toolCalls: ReadonlyArray<ToolCall>) => string;
}

export interface ScriptedProvider extends Provider {
  /** 捕获到的 system_prompt 列表（仅当 captureSystemPrompt=true 时填充）。 */
  readonly capturedSystemPrompts: ReadonlyArray<string>;
  /** 最近一次 stream 调用传入的 tools 参数。 */
  readonly lastChatTools: ReadonlyArray<unknown>;
  /** 累计 stream() 调用次数。 */
  readonly callCount: number;
}

export function makeScriptedProvider(opts: ScriptedProviderOptions): ScriptedProvider {
  let idx = 0;
  let callCount = 0;
  const capturedSystemPrompts: string[] = [];
  let lastChatTools: ReadonlyArray<unknown> = [];

  const provider: ScriptedProvider = {
    stream: (params) =>
      Effect.gen(function* () {
        if (opts.raiseOnCall !== undefined && callCount === opts.raiseOnCall) {
          callCount++;
          return Stream.fromIterable([Ev.error('mock provider error')]);
        }
        callCount++;
        lastChatTools = params.tools;
        if (opts.captureSystemPrompt) capturedSystemPrompts.push(params.systemPrompt);
        if (idx >= opts.responses.length) {
          idx = opts.responses.length - 1;
        }
        const response = opts.responses[idx++] ?? opts.responses[opts.responses.length - 1];
        const events: AgentEvent[] = [];
        if (response.text) events.push(Ev.textDelta(response.text));
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking));
        for (const tc of response.toolCalls) {
          events.push(Ev.toolCall(tc.name, tc.arguments));
        }
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage:
      opts.formatAssistantMessage ??
      ((text, toolCalls) => JSON.stringify({ role: 'assistant', text, toolCalls })),
    capturedSystemPrompts,
    get lastChatTools() {
      return lastChatTools;
    },
    get callCount() {
      return callCount;
    },
  };
  return provider;
}
