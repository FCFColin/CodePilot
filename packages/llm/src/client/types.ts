// packages/llm/src/client/types.ts
// LLM Client 类型定义：LLMRequest / LLMMessage / LLMTool / LLMToolCall / LLMResponse / LLMStreamPart
//
// V1/V2 双轨说明（ADR-009 阶段 2）：
// - V1 LLMRequest：packages/llm/src/types.ts 中的 Schema.Struct 形式，model 为
//   ProviderModel 对象（{provider, model}），由 V1 Provider（anthropic.ts /
//   openai-compat.ts / ...）的 stream 方法消费；adaptLLMProvider 在 V1→Provider
//   适配路径上构造此类型。
// - V2 LLMRequest：此处 interface 形式（client/types.ts），model 为 string
//   （纯 model id，provider 信息由 Route 持有），由 V2 LLMClient / LLM Service
//   消费；Protocol.formatRequest 内部通过 toProviderRequest 适配为 V1 形式
//   （client/client.ts:73-88）以复用 7 个已实现的 protocol。
//
// 关系：V2 client 用 string model，Protocol.formatRequest 内部适配为 V1 ProviderModel
// 对象（provider 字段填空字符串，因 protocol 不依赖该字段）；V1 types.ts 用
// ProviderModel 对象，由 adaptLLMProvider 构造。两者在 `export *` 时 TypeScript
// 静默忽略同名歧义，client 内部使用相对导入避免歧义。

// LLMError 类定义在 service.ts（避免 types.ts 与 service.ts 互相运行时依赖），
// 此处仅以 `import type` 引用类型，编译期擦除，不产生运行时循环依赖。
import type { LLMError } from './service';

// ============================================================================
// LLMRequest — V2 LLM Service 消费的请求类型（model 为 string，非 ProviderModel 对象）
// ============================================================================

export interface LLMRequest {
  readonly model: string;
  readonly messages: readonly LLMMessage[];
  readonly systemPrompt?: string;
  readonly tools?: readonly LLMTool[];
  readonly toolChoice?:
    'auto' | 'required' | 'none' | { readonly type: 'tool'; readonly name: string };
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly stream?: boolean;
  readonly signal?: AbortSignal;
}

// ============================================================================
// LLMRequestInput — LLM.request() 的输入，比 LLMRequest 更宽松
// ============================================================================

export interface LLMRequestInput {
  readonly model: string;
  readonly systemPrompt?: string;
  /** prompt 捷径：若提供，等价于追加一条 {role:"user", content:prompt} 消息 */
  readonly prompt?: string;
  readonly messages?: readonly LLMMessage[];
  readonly tools?: readonly LLMTool[];
  readonly toolChoice?:
    'auto' | 'required' | 'none' | { readonly type: 'tool'; readonly name: string };
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly stream?: boolean;
  readonly signal?: AbortSignal;
}

// ============================================================================
// LLMMessage / LLMContentPart
// ============================================================================

export interface LLMMessage {
  readonly role: 'user' | 'assistant' | 'system' | 'tool';
  readonly content: string | readonly LLMContentPart[];
  /** role="tool" 时携带，对应被响应的 toolCallId */
  readonly toolCallId?: string;
  /** role="assistant" 时携带，模型产出的工具调用 */
  readonly toolCalls?: readonly LLMToolCall[];
}

export type LLMContentPart =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly url: string; readonly mimeType?: string }
  | { readonly type: 'tool-call'; readonly toolCallId: string; readonly args: unknown }
  | {
      readonly type: 'tool-result';
      readonly toolCallId: string;
      readonly result: unknown;
    };

// ============================================================================
// LLMTool / LLMToolCall
// ============================================================================

export interface LLMTool {
  readonly name: string;
  readonly description: string;
  /** JSON Schema 描述工具入参 */
  readonly inputSchema: unknown;
}

export interface LLMToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: unknown;
}

// ============================================================================
// LLMResponse — generate 一次性返回
// ============================================================================

export interface LLMResponse {
  readonly content: string;
  readonly toolCalls: readonly LLMToolCall[];
  readonly usage: {
    readonly promptTokens: number;
    readonly completionTokens: number;
  };
  readonly finishReason: 'stop' | 'length' | 'tool-calls' | 'content-filter';
}

// ============================================================================
// LLMStreamPart — stream 流式增量
// ============================================================================

export type LLMStreamPart =
  | { readonly type: 'text-delta'; readonly text: string }
  | { readonly type: 'tool-call'; readonly toolCall: LLMToolCall }
  | {
      readonly type: 'finish';
      readonly finishReason: 'stop' | 'length' | 'tool-calls';
    }
  | { readonly type: 'error'; readonly error: LLMError }
  | {
      readonly type: 'usage';
      readonly usage: { readonly promptTokens: number; readonly completionTokens: number };
    };
