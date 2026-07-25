/**
 * Agent 模块类型定义。
 *
 * 聚合所有 agent 子模块对外暴露的契约类型：
 * - AgentRequest / AgentEvent: AgentLoopService 输入输出
 * - ToolCall / ToolResult: 工具调用相关
 * - ModeConfig / AgentMode / AgentRole: 角色与模式
 * - UICallback: UI 回调接口（可选）
 *
 * 注意：TS 中所有引用符号均显式 import，修复 Python 版 loop.py 的未导入符号问题。
 */

import { Schema } from 'effect';
import type { ProviderResponse } from '@codepilot/llm';

// ============================================================================
// Agent 标识与角色
// ============================================================================

/** Agent 标识符（branded string，运行时为普通 string）。 */
declare const AgentIdBrand: unique symbol;
export type AgentId = string & { readonly [AgentIdBrand]: true };

/** AgentId 构造器：将普通 string 标记为 AgentId（无运行时开销）。 */
export function makeAgentId(s: string): AgentId {
  return s as AgentId;
}

/** Agent 模式名：code（默认）/ plan（只读规划）/ ask（只读问答）。 */
export type AgentModeName = 'code' | 'plan' | 'ask';

/** Agent 角色：决定 system prompt、可用工具集、单轮工具调用上限。 */
export interface AgentRole {
  readonly name: AgentModeName;
  readonly description: string;
  readonly onlyReadonly: boolean;
  readonly maxToolCallsPerTurn: number;
}

// ============================================================================
// 工具调用相关类型（与 providers 模块对接）
// ============================================================================

/** LLM 请求的工具调用。 */
export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

/** 单个工具调用的执行结果。 */
export interface ToolResult {
  readonly toolCallId: string;
  readonly name: string;
  readonly content: string;
  readonly success: boolean;
  readonly durationMs: number;
}

// ProviderResponse 统一定义在 @codepilot/llm/types.ts（单一来源）
export type { ProviderResponse } from '@codepilot/llm';

/** Provider 调用结果（含可能的错误）。 */
export type ProviderCallResult =
  | { readonly _tag: 'success'; readonly response: ProviderResponse }
  | { readonly _tag: 'error'; readonly errorMsg: string }
  | { readonly _tag: 'loop_detected' };

// ============================================================================
// AgentRequest / AgentEvent: AgentLoopService 的输入输出
// ============================================================================

/** AgentLoopService 的输入请求。 */
export interface AgentRequest {
  /** 用户输入文本。 */
  readonly userInput: string;
  /** 当前会话 ID（必须存在）。 */
  readonly sessionId: string;
  /** 模式名，默认 "code"。 */
  readonly mode?: AgentModeName;
  /** 是否启用 Goal Mode（持续循环直到目标完成）。 */
  readonly goalMode?: boolean;
  /** Goal 描述（goalMode=true 时必填）。 */
  readonly goal?: string;
  /**
   * Vision 图像附件（Task P1-9）。
   *
   * 由 usePasteHandler 收集，经 adaptLLMProviderToRunner 透传至 V1 LLMRequest.images
   * （注：V2 LLMRequest 无 images 字段，当前 V2 路径暂不支持 vision，后续扩展）。
   * data = base64 字符串（不含 data: 前缀），mediaType = "image/png" 等。
   * Provider 不支持 vision 时自动忽略。
   */
  readonly images?: ReadonlyArray<{ readonly data: string; readonly mediaType: string }>;
}

/** Agent 流式事件标签。 */
export type AgentEventTag =
  | 'text_delta'
  | 'thinking_delta'
  | 'tool_call'
  | 'tool_result'
  | 'usage'
  | 'error'
  | 'turn_end'
  | 'goal_achieved';

/** AgentLoopService.run 返回的流事件。 */
export type AgentEvent =
  | { readonly type: 'text_delta'; readonly text: string }
  | { readonly type: 'thinking_delta'; readonly text: string }
  | {
      readonly type: 'tool_call';
      readonly name: string;
      readonly arguments: Readonly<Record<string, unknown>>;
      /** 工具调用的原始 provider id，用于 UI 去重与追踪。 */
      readonly id?: string;
    }
  | {
      readonly type: 'tool_result';
      readonly name: string;
      readonly result: string;
      readonly success: boolean;
    }
  | { readonly type: 'usage'; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: 'error'; readonly error: string }
  | { readonly type: 'turn_end' }
  | { readonly type: 'goal_achieved'; readonly text: string };

/** AgentEvent 构造器（便于流中 emit）。 */
export const AgentEvent = {
  textDelta: (text: string): AgentEvent => ({ type: 'text_delta', text }),
  thinkingDelta: (text: string): AgentEvent => ({ type: 'thinking_delta', text }),
  toolCall: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    id?: string,
  ): AgentEvent => ({
    type: 'tool_call',
    name,
    arguments: args,
    ...(id ? { id } : {}),
  }),
  toolResult: (name: string, result: string, success: boolean): AgentEvent => ({
    type: 'tool_result',
    name,
    result,
    success,
  }),
  usage: (inputTokens: number, outputTokens: number): AgentEvent => ({
    type: 'usage',
    inputTokens,
    outputTokens,
  }),
  error: (error: string): AgentEvent => ({ type: 'error', error }),
  turnEnd: (): AgentEvent => ({ type: 'turn_end' }),
  goalAchieved: (text: string): AgentEvent => ({ type: 'goal_achieved', text }),
} as const;

// ============================================================================
// 事件分级（P0-A）：critical vs best-effort
// ============================================================================
//
// AgentEvent 按 _tag (实现字段名为 `type`) 分为两类：
// - CriticalAgentEvent: 生命周期/状态机关键事件，必须送达消费者，不可丢弃
//   （turn_end / error / goal_achieved / tool_call / tool_result / usage）
// - BestEffortAgentEvent: 流式文本片段，可丢弃（dropping 策略）
//   （text_delta / thinking_delta）
//
// P2-1: tool_call 从 best-effort 移入 critical，与 tool_result 配对，
// 确保 UI 状态机始终完整一致（避免「结果凭空出现」的 UI 异常）。

/** 关键事件：必须送达，走背压队列（bounded 64），不丢弃。 */
export type CriticalAgentEvent = Extract<
  AgentEvent,
  { readonly type: 'turn_end' | 'error' | 'goal_achieved' | 'tool_call' | 'tool_result' | 'usage' }
>;

/** 尽力而为事件：流式文本片段，走 dropping 队列（满则丢弃 + 计数）。 */
export type BestEffortAgentEvent = Extract<
  AgentEvent,
  { readonly type: 'text_delta' | 'thinking_delta' }
>;

/**
 * 类型守卫：判断事件是否为 critical（`publish` 内部据此路由到 critical 背压队列）。
 *
 * Critical events（bounded queue，背压，不丢弃）:
 *   - 影响会话状态机的终止条件：turn_end, error, goal_achieved
 *   - 配对事件（缺失导致 UI 状态不一致）：tool_call, tool_result
 *   - 计费相关：usage
 *
 * Best-effort events（dropping queue，丢弃可接受）:
 *   - 流式文本片段（高频，丢失不影响最终结果）：text_delta, thinking_delta
 */
export function isCriticalEvent(event: AgentEvent): event is CriticalAgentEvent {
  return (
    event.type === 'turn_end' ||
    event.type === 'error' ||
    event.type === 'goal_achieved' ||
    event.type === 'tool_call' ||
    event.type === 'tool_result' ||
    event.type === 'usage'
  );
}

// ============================================================================
// 模式配置（pipeline.ts 使用）
// ============================================================================

/** 模式配置：决定 Agent 行为。 */
export interface ModeConfig {
  readonly name: AgentModeName;
  readonly systemPrompt: string;
  readonly onlyReadonly: boolean;
  readonly maxToolCallsPerTurn: number;
}

// ============================================================================
// UICallback（可选；与 AgentEvent 流并行）
// ============================================================================

/**
 * UI 回调接口（可选）。
 *
 * 由 DisplayManager 实现，AgentLoopService 在 emit AgentEvent 时同步触发。
 * 所有方法返回 void，异常会被静默吞掉，不影响主流程。
 */
export interface UICallback {
  onTextDelta(text: string): void;
  onThinkingDelta(text: string): void;
  onToolCall(name: string, args: Readonly<Record<string, unknown>>): void;
  onToolResult(name: string, result: string, success: boolean): void;
  onUsage(inputTokens: number, outputTokens: number): void;
  onError(error: string): void;
  onTurnEnd(): void;
}

// ============================================================================
// 内部错误类型
// ============================================================================

/** Agent 循环错误（用 Effect.fail 抛出，被 Stream 捕获并转为 error 事件）。 */
export class AgentLoopError extends Schema.TaggedError<AgentLoopError>()('AgentLoopError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

/** 工具执行错误。 */
export class ToolExecutionError extends Schema.TaggedError<ToolExecutionError>()(
  'ToolExecutionError',
  {
    toolName: Schema.String,
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}
