/**
 * SessionRunner LLM 类型定义 — V2 durable Session 的 LLM 调用核心类型（由 llm.ts 拆分）。
 *
 * 职责：集中导出 SessionRunner LLM 主循环所需的全部类型 / 错误 / 配置接口，
 * 供 internals / turn-attempt / session-loop / compact / promotion / tool-materialization 共享。
 *
 * 设计参考：opencode/packages/core/src/session/runner/llm.ts
 * CodePilot 化简：
 * - LLM 接入：v2-cleanup-activate-v1 阶段 1 移除对 agent/loop 的 Provider import 依赖，
 *   改为本地定义 SessionRunnerLLM 接口（结构与 V1 Provider 兼容，便于 V1 入口直接传入）。
 * - 错误用 Schema.TaggedError（AGENTS.md）
 * - 错误通道类型显式声明
 */
import { Effect, Schema, Stream } from 'effect';
import type { AgentEvent, ToolCall as AgentToolCall } from '../../../agent/types';
import type { ToolContext, ToolDefinition, ToolResult, ToolRequirements } from '../../../tool-framework';

// ============================================================================
// 本地接口定义 — 取代 agent/loop 的 Provider / ToolRegistry import
// ----------------------------------------------------------------------------
// v2-cleanup-activate-v1 阶段 1：移除 `import { Provider, ToolRegistry } from "../../agent/loop"`，
// 改为本地定义结构兼容接口。V1 Provider 实例可直接作为 SessionRunnerLLM 传入（structural typing）。
// 阶段 2 在 packages/llm/src/index.ts 改造 createProviderFromConfig 委托 makeLLMClient（Route 四轴）后，
// V1 Provider 实例由 adaptLLMProviderToRunner / adaptLLMClientToRunner 产出 — 此时 SessionRunner 实际走 Route LLM。
// ============================================================================

/**
 * SessionRunner 消费的 LLM 接口（结构与 agent/loop.Provider 兼容）。
 *
 * stream() 返回 Stream<AgentEvent>，使 LLM 输出实时到达消费者。
 * AgentLoopError 出现在 Effect 通道，流式中的 LLM 错误由适配器转为
 * AgentEvent.error 事件（不中断流）。
 *
 * 消息格式完整支持 OpenAI tool use 协议：
 * - assistant 消息可携带 toolCalls（模型产出的工具调用）
 * - tool 消息携带 toolCallId（关联到对应的 tool call）
 */
export interface SessionRunnerLLMMessage {
  readonly role: 'user' | 'assistant' | 'system' | 'tool';
  readonly content: string;
  /** role="assistant" 时携带，模型产出的工具调用 */
  readonly toolCalls?: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly arguments: Readonly<Record<string, unknown>>;
  }>;
  /** role="tool" 时携带，对应被响应的 toolCallId */
  readonly toolCallId?: string;
}

export interface SessionRunnerLLM {
  readonly stream: (params: {
    readonly messages: ReadonlyArray<SessionRunnerLLMMessage>;
    readonly systemPrompt: string;
    readonly tools: ReadonlyArray<unknown>;
  }) => Effect.Effect<Stream.Stream<AgentEvent>, never>;
  readonly formatAssistantMessage: (
    text: string,
    toolCalls: ReadonlyArray<AgentToolCall>,
  ) => string;
}

/**
 * SessionRunner 消费的工具注册表接口（结构与 agent/loop.ToolRegistry 兼容）。
 */
export interface SessionRunnerToolRegistry {
  readonly get: (name: string) => ToolDefinition | undefined;
  readonly list: () => ReadonlyArray<ToolDefinition>;
  readonly filterByPolicy: (opts: { readonly readonly: boolean }) => ReadonlyArray<ToolDefinition>;
  /** 返回 LLM 可识别的工具定义列表。 */
  readonly formatToolsForLLM: () => ReadonlyArray<unknown>;
}

// ============================================================================
// TurnTransition 错误类型（SubTask 3.4）— Schema.TaggedError
// ============================================================================

/**
 * 自动压缩完成；需从压缩后历史重建请求。
 * 在 runTurnAttempt 内通过 Effect.fail 抛出，由 runSessionLoop 的 catchTags 捕获转为 "continue"。
 */
export class ContinueAfterCompaction extends Schema.TaggedError<ContinueAfterCompaction>()(
  'ContinueAfterCompaction',
  {
    sessionId: Schema.String,
    message: Schema.String,
    step: Schema.Number,
  },
) {}

/**
 * 溢出压缩完成；需在无溢出恢复路径下重建一次。
 * 由 recoverOverflow 路径触发（本切片为 stub，不主动触发）。
 */
export class ContinueAfterOverflowCompaction extends Schema.TaggedError<ContinueAfterOverflowCompaction>()(
  'ContinueAfterOverflowCompaction',
  {
    sessionId: Schema.String,
    message: Schema.String,
    step: Schema.Number,
  },
) {}

/** 单轮 provider turn 的流转结果。 */
export type TurnOutcome = 'continue' | 'stop' | 'goal_achieved';

/** Promotion 投递类型（steer 立即提升 / queue FIFO 等待）。 */
export type Promotion = 'steer' | 'queue' | undefined;

// ============================================================================
// SessionRunnerError — 内部错误（index.ts 映射为 RunError）
// ============================================================================

/** SessionRunner 内部错误（聚合所有非控制流失败，供 index.ts 映射为 RunError）。 */
export class SessionRunnerError extends Schema.TaggedError<SessionRunnerError>()(
  'SessionRunnerError',
  {
    message: Schema.String,
    sessionId: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

// ============================================================================
// 配置与依赖类型
// ============================================================================

/**
 * SessionRunner 配置（由 makeSessionRunnerLive 注入）。
 *
 * - `provider`: LLM 接口（本地 SessionRunnerLLM，结构与 V1 Provider 兼容；
 *   P2-3 后由 adaptLLMClientToRunner（V2 LLMClient 直接路径）或 adaptLLMProviderToRunner（registry 延迟解析路径）产出）。
 * - `toolRegistry`: 工具注册表（本地 SessionRunnerToolRegistry，formatToolsForLLM + get ToolDefinition）。
 * - `executeTool`: 工具执行闭包（R=ToolRequirements，由调用方环境提供安全 Service）；
 *   ToolRequirements 流经 SessionRunner.run 的 R 通道，由 AgentLoopService.run 的
 *   调用环境提供（SandboxService / PinnedDnsService / McpClientService 等）。
 * - `defaultModelId` / `defaultVariant`: 默认模型解析（SessionInfo 暂无 model 字段）。
 * - `maxSessionTokens`: compactIfNeeded 阈值（默认 100k）。
 * - `maxSteps`: 单次 run 的最大步数（防压缩循环导致死循环，默认 50）。
 * - `toolSearch`: Task P1-3 — 可选 ToolSearchService 句柄。注入后 SessionRunner
 *   在 runTurnAttempt 的 prompt 准备阶段调用 shouldAutoSearch，若触发则把
 *   deferred pool 中 top-N 相关工具元数据（带 `defer_loading: true` 标记）
 *   合并到 LLM request 的 tools 数组。缺失则保持原行为（全部工具 upfront）。
 */
export interface SessionRunnerConfig {
  readonly provider: SessionRunnerLLM;
  readonly toolRegistry: SessionRunnerToolRegistry;
  readonly executeTool: (
    def: ToolDefinition,
    input: unknown,
    ctx: ToolContext,
  ) => Effect.Effect<ToolResult, never, ToolRequirements>;
  readonly defaultModelId?: string;
  readonly defaultVariant?: string;
  readonly maxSessionTokens?: number;
  readonly maxSteps?: number;
  /**
   * 工作目录（ADR-009: 透传到 ToolContext.workdir，避免回退到 process.cwd()
   * 破坏 V2 Location 语义）。缺失时工具层回退到 process.cwd()。
   */
  readonly workdir?: string;
  /**
   * Task P1-3: 可选 ToolSearchService 句柄。
   *
   * 注入策略（由 makeAgentLoopLive 决定）：
   * - 调用方通过 Effect.serviceOption(ToolSearchService) 解析；
   * - 若 Some(svc)，传入 { search: svc }；
   * - 若 None，传入 undefined（保持原行为）。
   *
   * 这样 SessionRunner 的 R 通道不强制包含 ToolSearchService，
   * 避免破坏 SessionRunnerConfig 的现有依赖图。
   *
   * 注：search 字段类型为 ToolSearchServiceInterface（非 Tag 本身），
   * 否则 TS 无法解析方法签名（Tag 类型不直接暴露 interface 方法）。
   */
  readonly toolSearch?: {
    readonly search: import('../../../tools/tool-search').ToolSearchServiceInterface;
  };
  /**
   * Goal Mode: enable goal-driven mode (continues until GOAL_ACHIEVED_MARKER detected).
   *
   * - true: continue across turns until marker detected or maxSteps exceeded.
   * - false / undefined: original behavior (single turn when no tool calls).
   */
  readonly goalMode?: boolean;
  /** Goal description (injected via buildGoalSystemPromptSuffix when goalMode=true). */
  readonly goal?: string;
}

/** buildSessionRunnerInternals 产出的运行时句柄。 */
export interface SessionRunnerInternals {
  readonly run: (opts: {
    readonly sessionID: string;
    readonly force?: boolean;
    /** 透传 goalMode（覆盖 config.goalMode，支持 per-run 控制）。 */
    readonly goalMode?: boolean;
    /** 透传 goal（覆盖 config.goal，支持 per-run 控制）。 */
    readonly goal?: string;
  }) => Effect.Effect<void, SessionRunnerError, ToolRequirements>;
}
