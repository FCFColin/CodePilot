// packages/llm/src/route/utils/tool-stream.ts
// OpenAI tool_call 流式累积器（共享 utils，Task P1-19）
//
// 提取自 stream.ts:parseOpenAIFrame 与 route/protocol.ts:makeOpenAIChatProtocolImpl
// 中重复的 pending tool call 状态机：跨多个 stream delta 累积 arguments JSON 字符串，
// 在 finish_reason 到达时一次性 flush 为 ToolCall 事件。
//
// 目标：让 stream.ts / route/protocol.ts / 未来 OpenAI-compat provider
// 共用同一份累积逻辑，协议级 bug fix 一次提交传播到所有调用方。
//
// 注意：与 OpenCode 的 protocols/utils/tool-stream.ts 设计不同 —— OpenCode 使用
// 事件级 lifecycle（tool-input-delta + tool-call 配对事件），CodePilot 的事件
// 模型更简单（ToolCall 是终结事件，无 start/delta 配对），故此处仅提供
// 累积器与一次性 flush 函数。

import { repairJson, tryParseJson, type ToolCall } from '../../types';

// ============================================================================
// 类型定义
// ============================================================================

/** 一个待完成（流式累积中）的 tool call。 */
export interface PendingToolCall {
  id: string;
  name: string;
  /** 累积中的原始 JSON 字符串（尚未解析） */
  arguments: string;
}

/** OpenAI tool_call delta 形状（流式增量）。 */
export interface OpenAIToolCallDelta {
  readonly index?: number;
  readonly id?: string;
  readonly function?: { readonly name?: string; readonly arguments?: string };
}

/**
 * 流式 tool call 累积状态。
 *
 * key 是 stream-local tool index（OpenAI Chat / Anthropic 都用数字，
 * OpenAI Responses 用字符串 item_id —— 此处只覆盖数字 key 的 OpenAI Chat 家族，
 * 字符串 key 的协议保留各自的 per-instance 状态）。
 */
export type ToolStreamState = Map<number, PendingToolCall>;

// ============================================================================
// 状态机
// ============================================================================

/**
 * 创建空状态。
 *
 * 每次新流（即每个请求）必须新建一个实例 —— 流式 tool call 累积状态
 * 在每条 Route 间隔离，避免并发流互相污染。
 */
export function createToolStreamState(): ToolStreamState {
  return new Map<number, PendingToolCall>();
}

/**
 * 追加一个 tool_call delta 到状态。
 * - 若 index 已存在：累积 arguments 文本，覆盖 id/name（若 delta 携带）
 * - 若 index 不存在：创建新 pending entry
 *
 * 对应 OpenAI Chat 的 `delta.tool_calls[]` 形状：
 * `{ index, id?, function?: { name?, arguments? } }`
 */
export function appendToolCallDelta(state: ToolStreamState, delta: OpenAIToolCallDelta): void {
  const idx = delta.index ?? 0;
  const cur = state.get(idx) ?? { id: '', name: '', arguments: '' };
  state.set(idx, {
    id: delta.id ?? cur.id,
    name: delta.function?.name ?? cur.name,
    arguments: cur.arguments + (delta.function?.arguments ?? ''),
  });
}

/**
 * 解析累积的 JSON 参数字符串。
 * - 空字符串 → `{}`
 * - 先 tryParseJson（容错 trimmed/补尾）
 * - 失败时尝试 repairJson + JSON.parse
 * - 全部失败 → 携带 `_error` + `_raw` 标记的对象（与 stream.ts 现有行为一致）
 *
 * 此函数与 route/protocol.ts 中的 parseToolArguments 行为完全一致，
 * 后续 route/protocol.ts 改造时可改为 import 此函数。
 */
export function parseToolArguments(argsStr: string): Record<string, unknown> {
  if (!argsStr) return {};
  const parsed = tryParseJson(argsStr);
  if (parsed) return parsed;
  try {
    return JSON.parse(repairJson(argsStr)) as Record<string, unknown>;
  } catch {
    return { _error: 'invalid JSON', _raw: argsStr.slice(0, 500) };
  }
}

/**
 * 完成（flush）单个 pending tool call：解析 JSON 并返回 ToolCall。
 * 不修改 state —— 调用方负责 `state.delete(idx)`。
 *
 * 若 idx 不存在则返回 null（部分 provider 在 finish_reason 到达时
 * 可能 flush 已被清空的 index，调用方需 null 检查）。
 */
export function finishToolCall(state: ToolStreamState, idx: number): ToolCall | null {
  const tc = state.get(idx);
  if (!tc) return null;
  return {
    id: tc.id,
    name: tc.name,
    arguments: parseToolArguments(tc.arguments),
  };
}

/**
 * 完成所有 pending tool calls，按 index 升序输出。
 * 清空 state 并返回 ToolCall 数组。
 *
 * 对应 OpenAI Chat 的 `finish_reason === "tool_calls"` 终结语义：
 * OpenAI Chat 不为每个 tool call 发独立 stop 事件，所有累积调用
 * 在 choice 收到终结 finish_reason 时一次性 flush。
 */
export function finishAllToolCalls(state: ToolStreamState): ToolCall[] {
  const indices = Array.from(state.keys()).sort((a, b) => a - b);
  const toolCalls: ToolCall[] = [];
  for (const idx of indices) {
    const tc = finishToolCall(state, idx);
    if (tc) toolCalls.push(tc);
  }
  state.clear();
  return toolCalls;
}

// ============================================================================
// 命名空间导出（对应 OpenCode 的 `ToolStream` 风格，便于整体 import）
// ============================================================================

export const ToolStream = {
  empty: createToolStreamState,
  append: appendToolCallDelta,
  finishOne: finishToolCall,
  finishAll: finishAllToolCalls,
  parseArguments: parseToolArguments,
};
