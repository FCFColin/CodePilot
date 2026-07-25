// packages/llm/src/route/protocols/openai-responses.ts
// Route Protocol：OpenAI Responses API（/v1/responses）
//
// 与 Chat Completions 的关键差异：
// - 请求体用 `input`（input items 数组）而非 `messages`
// - system prompt 通过顶层 `instructions` 字段传递（非 messages 项）
// - tools 用扁平结构 `{ type:"function", name, description, parameters }`（无 function 嵌套）
// - max tokens 字段名 `max_output_tokens`
// - 流式事件用 `response.*` 命名空间，事件类型丰富：
//   response.created / response.output_item.added /
//   response.output_text.delta|done /
//   response.function_call_arguments.delta|done /
//   response.reasoning_text.delta|done /
//   response.completed / response.incomplete / response.failed
//
// tool call 跨 chunk 累积：output_item.added 给出 call_id+name，
// function_call_arguments.delta 累积 arguments 字符串，
// function_call_arguments.done 标记完成，
// response.completed 一次性 flush 所有 pending tool calls。
//
// 参考：https://platform.openai.com/docs/api-reference/responses

import type { LLMRequest, ProviderResponse, ToolCall } from '../../types';
import type { Protocol } from './types';
import { parseToolArguments } from '../utils/tool-stream';

// ============================================================================
// 流式事件类型
// ============================================================================

interface ResponsesStreamEvent {
  readonly type?: string;
  readonly delta?: string;
  readonly output_index?: number;
  readonly item?: {
    readonly type?: string;
    readonly call_id?: string;
    readonly name?: string;
    readonly arguments?: string;
  };
  readonly response?: {
    readonly status?: string;
    readonly usage?: {
      readonly input_tokens?: number;
      readonly output_tokens?: number;
      readonly total_tokens?: number;
    };
  };
}

// ============================================================================
// 辅助：从 LLMRequest 构造 input items 数组
// ============================================================================

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null;

/** 将通用 Message 数组转为 Responses API input items。 */
const buildInputItems = (req: LLMRequest): unknown[] => {
  const items: unknown[] = [];
  for (const msg of req.messages) {
    if (msg.role === 'system') continue; // system 走顶层 instructions
    const content = msg.content;
    // provider-native 对象透传（已是 Responses input item 格式）
    if (isPlainObject(content) && 'type' in content) {
      items.push(content);
      continue;
    }
    // 文本消息：role=assistant 用 output_text，其余用 input_text
    const textType = msg.role === 'assistant' ? 'output_text' : 'input_text';
    items.push({
      type: 'message',
      role: msg.role,
      content: [{ type: textType, text: content }],
    });
  }
  return items;
};

/** 将 Chat Completions 格式 tools 转为 Responses API 扁平格式。 */
const buildResponsesTools = (tools: ReadonlyArray<unknown>): unknown[] =>
  tools.map((t) => {
    const tool = t as {
      readonly type?: string;
      readonly function?: {
        readonly name?: string;
        readonly description?: string;
        readonly parameters?: unknown;
      };
    };
    if (tool.type === 'function' && tool.function) {
      return {
        type: 'function',
        name: tool.function.name ?? '',
        description: tool.function.description ?? '',
        parameters: tool.function.parameters,
      };
    }
    return t; // 已是 Responses 格式或其他形状 → 透传
  });

// ============================================================================
// 流式 chunk parser 路由表
// ----------------------------------------------------------------------------
// Task 7.4：将原 parseStreamChunk 中的 switch/case（CC=38）拆为 per-event-type
// 独立小函数 + 路由表查表分发，使 parseStreamChunk 退化为 ≤2 行查表调用，
// 整体 CC 降至 ≤20。每个 parser 接收事件与 pending Map（per-instance 状态），
// 返回该 chunk 产出的 Partial<ProviderResponse>[]（空数组表示无产出）。
// ============================================================================

/** chunk parser 共享上下文：持有 per-instance pending tool call 累积状态。 */
interface ChunkParserContext {
  readonly pending: Map<number, { id: string; name: string; arguments: string }>;
}

/** 单 event type 的 chunk parser：返回该 chunk 产出的 partials。 */
type ChunkParser = (
  ev: ResponsesStreamEvent,
  ctx: ChunkParserContext,
) => Partial<ProviderResponse>[];

// ── 文本增量 ──
const parseTextDelta: ChunkParser = (ev) =>
  typeof ev.delta === 'string' && ev.delta ? [{ text: ev.delta }] : [];

// ── 推理增量（o1/o3/o4 系列，reasoning_text 与 reasoning_summary_text 行为一致）──
const parseReasoningDelta: ChunkParser = (ev) =>
  typeof ev.delta === 'string' && ev.delta ? [{ thinking: ev.delta }] : [];

// ── 工具调用：output item 创建（登记到 pending map）──
const parseOutputItemAdded: ChunkParser = (ev, ctx) => {
  const item = ev.item;
  if (item?.type === 'function_call') {
    const idx = ev.output_index ?? 0;
    ctx.pending.set(idx, {
      id: item.call_id ?? '',
      name: item.name ?? '',
      arguments: item.arguments ?? '',
    });
  }
  return [];
};

// ── 工具调用：arguments 增量累积 ──
const parseFunctionCallArgsDelta: ChunkParser = (ev, ctx) => {
  const idx = ev.output_index ?? 0;
  const cur = ctx.pending.get(idx);
  if (cur && typeof ev.delta === 'string') {
    cur.arguments += ev.delta;
  }
  return [];
};

// ── 工具调用：arguments 完成（覆盖累积值，确保最终准确）──
const parseFunctionCallArgsDone: ChunkParser = (ev, ctx) => {
  const idx = ev.output_index ?? 0;
  const cur = ctx.pending.get(idx);
  if (cur && typeof ev.item?.arguments === 'string') {
    cur.arguments = ev.item.arguments;
  }
  return [];
};

// ── 响应完成 / 不完整：flush tool calls + usage + stopReason ──
const parseCompleted: ChunkParser = (ev, ctx) => {
  const partials: Partial<ProviderResponse>[] = [];
  const indices = Array.from(ctx.pending.keys()).sort((a, b) => a - b);
  const hadToolCalls = indices.length > 0;
  if (hadToolCalls) {
    const toolCalls: ToolCall[] = indices.map((idx) => {
      const tc = ctx.pending.get(idx)!;
      return {
        id: tc.id,
        name: tc.name,
        arguments: parseToolArguments(tc.arguments),
      };
    });
    partials.push({ toolCalls });
  }
  ctx.pending.clear();

  const usage = ev.response?.usage;
  if (usage) {
    partials.push({
      usage: {
        inputTokens: usage.input_tokens ?? 0,
        outputTokens: usage.output_tokens ?? 0,
      },
    });
  }

  const status = ev.response?.status;
  const stopReason =
    ev.type === 'response.incomplete' || status === 'incomplete'
      ? 'length'
      : hadToolCalls
        ? 'tool_calls'
        : 'stop';
  partials.push({ stopReason });
  return partials;
};

// ── 响应失败 ──
const parseFailed: ChunkParser = () => [{ stopReason: 'stop' }];

/**
 * Event type → chunk parser 路由表。
 *
 * 同一 parser 可挂多个 event type（如 reasoning_text.delta 与
 * reasoning_summary_text.delta 行为一致；completed 与 incomplete 共享 flush 逻辑，
 * 区别仅在 stopReason 由 ev.type 判定）。未挂载的 event type 落到 parseStreamChunk
 * 的默认分支返回空数组。
 */
export const chunkParsers: Readonly<Record<string, ChunkParser>> = {
  'response.output_text.delta': parseTextDelta,
  'response.reasoning_text.delta': parseReasoningDelta,
  'response.reasoning_summary_text.delta': parseReasoningDelta,
  'response.output_item.added': parseOutputItemAdded,
  'response.function_call_arguments.delta': parseFunctionCallArgsDelta,
  'response.function_call_arguments.done': parseFunctionCallArgsDone,
  'response.completed': parseCompleted,
  'response.incomplete': parseCompleted,
  'response.failed': parseFailed,
};

// ============================================================================
// Protocol 工厂
// ============================================================================

/**
 * 创建 OpenAI Responses API 协议实例。
 *
 * 含 per-instance 流式 tool call 累积状态（按 output_index 索引），
 * 每次工厂调用返回新实例，确保并发流间状态隔离。
 */
export const makeOpenAIResponsesProtocol = (): Protocol => {
  // per-instance 状态：function_call 跨 chunk 累积 arguments
  const pending = new Map<number, { id: string; name: string; arguments: string }>();

  return {
    type: 'openai-responses',

    formatRequest: (req) => {
      const body: Record<string, unknown> = {
        model: req.model.model,
        input: buildInputItems(req),
        stream: req.stream,
        temperature: req.temperature,
      };
      if (req.maxTokens && req.maxTokens > 0) body.max_output_tokens = req.maxTokens;
      if (req.systemPrompt) body.instructions = req.systemPrompt;
      if (req.tools.length > 0) body.tools = buildResponsesTools(req.tools);
      return body;
    },

    parseStreamChunk: (chunk) => {
      // 先对原始 unknown 做 isPlainObject 守卫，再 cast 为具体接口。
      // 若对 cast 后的变量做守卫，会得到 `ResponsesStreamEvent & Record<string, unknown>`
      // 交集，导致 ev.item / ev.response 等嵌套属性被解析为 {} 而丢失字段类型。
      if (!isPlainObject(chunk)) return [];
      const ev = chunk as unknown as ResponsesStreamEvent;
      if (typeof ev.type !== 'string') return [];
      // 路由表查表分发：未挂载的 event type 落到默认空数组分支
      const parser = chunkParsers[ev.type];
      return parser ? parser(ev, { pending }) : [];
    },

    parseToolCall: (raw) => {
      // Responses API function_call item: { type:"function_call", call_id, name, arguments }
      const item = raw as {
        readonly type?: string;
        readonly call_id?: string;
        readonly name?: string;
        readonly arguments?: string;
      };
      return [
        {
          id: item.call_id ?? '',
          name: item.name ?? '',
          arguments: parseToolArguments(item.arguments ?? '{}'),
        },
      ];
    },

    supportsStreaming: true,
    supportsToolCalls: true,
    supportsImages: true,
  };
};
