// src/protocol.ts
// JSON-RPC 协议定义（与 @codepilot/desktop sidecar-client.ts 保持一致）。
//
// 传输层：stdio + NDJSON（每行一个 JSON 对象）。sidecar 子进程通过
// `codepilot sidecar --stdio` 启动，stdin/stdout 交换 NDJSON 消息。
//
// 消息形状与 packages/desktop/src/sidecar-client.ts 中的
// SidecarRequest / SidecarResponse / SidecarEvent 完全对齐，便于未来
// 复用同一套 sidecar 实现与 handler 注册表。

// ============================================================================
// 消息信封
// ============================================================================

/**
 * 宿主 → sidecar：RPC 请求。
 *
 * 与 desktop SidecarRequest 一致：
 * - id: 请求唯一标识（UUID），用于匹配响应
 * - method: RPC 方法名（如 "agent:run"）
 * - params: 方法参数
 * - traceparent: 可选 W3C traceparent，用于跨进程 trace 串联
 */
export interface SidecarRequest {
  readonly id: string;
  readonly method: string;
  readonly params?: unknown;
  readonly traceparent?: string;
}

/**
 * sidecar → 宿主：RPC 响应。
 *
 * 与 desktop SidecarResponse 一致（注意使用 `ok` 布尔位而非标准 JSON-RPC
 * 的 result/error 双字段，保持与现有 sidecar 实现兼容）。
 */
export interface SidecarResponse {
  readonly id: string;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: string;
}

/**
 * sidecar → 宿主：事件通知（非 RPC，无 id）。
 *
 * 与 desktop SidecarEvent 一致。流式 AI 回复通过 `agent:delta` /
 * `agent:end` / `agent:error` 事件推送。
 */
export interface SidecarEvent {
  readonly event: string;
  readonly payload?: unknown;
}

/** sidecar → 宿主：所有入站消息的判别联合。 */
export type SidecarMessage = SidecarResponse | SidecarEvent;

// ============================================================================
// 已知 RPC 方法名
// ============================================================================

/**
 * 已知 RPC 方法名（与 sidecar-entry.ts handlers 对齐）。
 *
 * 现阶段 VSCode 扩展主要使用 `agent:run`；其余方法列出供未来 UI 扩展使用。
 */
export type SidecarMethod =
  | 'agent:run' // 流式 AI 回复（立即返回 streamStarted，事件通过 onEvent 推送）
  | 'session:list'
  | 'session:create'
  | 'session:delete'
  | 'session:update'
  | 'session:status:get'
  | 'session:status:subscribe'
  | 'config:get'
  | 'config:set'
  | 'config:reset'
  | 'provider:list'
  | 'provider:test'
  | 'provider:set-default'
  | 'tool:list'
  | 'llm:complete';

// ============================================================================
// 已知事件名
// ============================================================================

/**
 * 已知 sidecar 事件名（与 desktop SidecarEventName 一致）。
 *
 * SidecarEvent.event 为宽泛 string 以保持向后兼容；此联合类型列出当前
 * sidecar 会发送的所有事件名，便于类型收紧。
 */
export type SidecarEventName =
  | 'ready' // sidecar 启动完成（payload: { pid, time }）
  | 'error' // sidecar 致命错误（payload: { message, stack? }）
  | 'agent:delta' // AgentEvent 流式事件（payload: AgentEvent）
  | 'agent:end' // AgentEvent 流结束（无 payload）
  | 'agent:error' // AgentLoop 错误（payload: { message: string }）
  | 'session:status:change'; // 会话状态变更（payload: { sessionId, status }）

// ============================================================================
// agent:run 请求/响应
// ============================================================================

/** `agent:run` 请求参数。 */
export interface AgentRunParams {
  /** 用户输入文本。 */
  readonly userInput: string;
  /** 当前会话 ID（缺失时 sidecar 创建新会话）。 */
  readonly sessionId?: string;
  /** Agent 模式名，默认 "code"。 */
  readonly mode?: string;
  /** 工作目录（覆盖 sidecar 默认 cwd）。 */
  readonly workspace?: string;
}

/** `agent:run` 响应结果：流已启动，后续事件通过 `agent:*` 事件推送。 */
export interface AgentRunResult {
  readonly streamStarted: boolean;
  readonly sessionId: string;
}

// ============================================================================
// AgentEvent（流式事件 payload）
// ============================================================================
//
// 与 packages/core/src/agent/types.ts AgentEvent 对齐的子集。
// VSCode 扩展只需消费文本增量、工具调用、错误与轮次结束等事件，
// 完整 19 种事件类型在 core 包中定义；此处保留判别联合以支持富渲染。

/** VSCode 扩展消费的 AgentEvent 子集（与 core AgentEvent 形状一致）。 */
export type AgentEvent =
  | { readonly type: 'text_delta'; readonly text: string }
  | { readonly type: 'text_start' }
  | { readonly type: 'text_end' }
  | { readonly type: 'thinking_delta'; readonly text: string }
  | {
      readonly type: 'tool_call';
      readonly toolCallId: string;
      readonly name: string;
      readonly arguments: Readonly<Record<string, unknown>>;
    }
  | {
      readonly type: 'tool_result';
      readonly toolCallId: string;
      readonly name: string;
      readonly result: string;
      readonly success: boolean;
    }
  | { readonly type: 'tool_error'; readonly name: string; readonly error: string }
  | { readonly type: 'usage'; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: 'error'; readonly error: string }
  | { readonly type: 'turn_end' }
  | { readonly type: 'goal_achieved'; readonly text: string }
  | { readonly type: 'step_start' }
  | { readonly type: 'step_finish'; readonly reason: string };

// ============================================================================
// NDJSON 序列化辅助
// ============================================================================

/**
 * 将消息序列化为 NDJSON 行（不含尾部换行）。
 * @param message RPC 请求 / 响应 / 事件
 * @returns 单行 JSON 字符串
 */
export function serializeMessage(message: SidecarRequest | SidecarResponse | SidecarEvent): string {
  return JSON.stringify(message);
}

/**
 * 解析单行 NDJSON。
 * @param line stdout 的一行（已去除换行符）
 * @returns 解析后的消息，或 null（空行/非法 JSON）
 */
export function parseMessage(line: string): SidecarMessage | null {
  const trimmed = line.trim();
  if (trimmed.length === 0) return null;
  try {
    return JSON.parse(trimmed) as SidecarMessage;
  } catch {
    return null;
  }
}

/**
 * 判别入站消息是否为 RPC 响应（含字符串 id 字段）。
 */
export function isResponse(message: SidecarMessage): message is SidecarResponse {
  return (
    typeof (message as { id?: unknown }).id === 'string' &&
    typeof (message as { ok?: unknown }).ok === 'boolean'
  );
}

/**
 * 判别入站消息是否为事件通知（含字符串 event 字段，无 id）。
 */
export function isEvent(message: SidecarMessage): message is SidecarEvent {
  return typeof (message as { event?: unknown }).event === 'string';
}

/**
 * 类型守卫：事件 payload 是否为 AgentEvent。
 */
export function isAgentEvent(payload: unknown): payload is AgentEvent {
  if (typeof payload !== 'object' || payload === null) return false;
  return typeof (payload as { type?: unknown }).type === 'string';
}
