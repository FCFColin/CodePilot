// context/agent.tsx — Agent Provider (流式状态管理, P1-4 迁移自 desktop)
//
// 职责 (与 desktop 原版一致):
//   - 维护消息列表 (user + assistant) 的响应式 store
//   - 流式状态 (idle / streaming / error)
//   - 事件分发: 订阅 onAgentStreamDelta / onAgentStreamEnd / onAgentStreamError
//   - send(prompt): 追加 user 消息 + 创建空 assistant 消息, 调用 agentStreamStart
//   - 按事件类型累积消息:
//       text_delta  → 追加文本到当前 assistant 消息
//       tool_call   → 添加工具调用卡片 (客户端生成 id)
//       tool_result → 按 name 匹配最近的 running 工具调用并更新状态
//       usage       → 记录 token 用量
//       turn_end    → 标记当前消息完成
//       error       → 设置错误并结束当前消息
//
// 与 desktop 原版差异:
//   - 类型从 ElectronAPI 改为 PlatformAPI (平台无关)
//   - ToolCallInfo 来自 @codepilot/shared (P3-3 统一)
//   - Message / AgentContextValue 在 app 包本地定义
//     (后续 P1-7 可与 @codepilot/shared 的 ChatMessage 桥接)
//   - 其余逻辑 1:1 迁移
//
// 注意: AgentEvent.tool_call 不含 id (见 packages/core/src/agent/types.ts),
//       故在客户端生成 id, 并通过 name 匹配 tool_result (取最近一个 running 同名调用)。

import {
  createSignal,
  createContext,
  useContext,
  createEffect,
  onMount,
  onCleanup,
  batch,
  type ParentProps,
} from 'solid-js';
import { createStore } from 'solid-js/store';
// @codepilot/core 将 agent 模块作为命名空间导出 (export * as agent)。
// 其 dts 仅在命名空间内导出 AgentEvent 的值 (构造器对象), 未导出类型联合,
// 故从构造器返回类型派生 AgentEvent 类型。
import { agent } from '@codepilot/core';
import { usePlatform } from './Platform';
import { useSession } from './Session';
import type { AgentStatus, ToolCallInfo } from '@codepilot/shared';
// Re-export AgentStatus from shared (canonical source)
export type { AgentStatus } from '@codepilot/shared';

/** Agent 流式事件类型 (从 core 的 AgentEvent 构造器返回类型派生)。 */
type AgentEvent = ReturnType<typeof agent.AgentEvent.textDelta>;

// ─── 类型定义 ───────────────────────────────────────────────────────────

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  toolCalls: ToolCallInfo[];
  isStreaming?: boolean;
  usage?: { inputTokens: number; outputTokens: number };
  error?: string;
}

export interface AgentContextValue {
  /** 所有消息 (user + assistant)。 */
  readonly messages: () => Message[];
  /** Agent 状态。 */
  readonly status: () => AgentStatus;
  /** 是否正在流式输出。 */
  readonly isStreaming: () => boolean;
  /** 错误信息 (无错误时为 null)。 */
  readonly error: () => string | null;
  /** 发送消息: 追加 user 消息并触发流式 AI 回复。 */
  readonly send: (prompt: string) => Promise<void>;
}

const AgentContext = createContext<AgentContextValue>();

/**
 * 获取 Agent 上下文。
 * 必须在 AgentProvider 内部调用, 否则抛错。
 */
export function useAgent(): AgentContextValue {
  const ctx = useContext(AgentContext);
  if (!ctx) {
    throw new Error('useAgent must be used within AgentProvider');
  }
  return ctx;
}

// ─── id 生成 (客户端, 单调递增) ─────────────────────────────────────────

let idCounter = 0;
const genId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${idCounter++}`;

// ─── Agent Provider ─────────────────────────────────────────────────────

export function AgentProvider(props: ParentProps) {
  const platform = usePlatform();
  const session = useSession();

  const [messages, setMessages] = createStore<Message[]>([]);
  const [status, setStatus] = createSignal<AgentStatus>('idle');
  const [error, setError] = createSignal<string | null>(null);

  // 当前正在流式输出的 assistant 消息 id
  let currentAssistantId: string | null = null;

  /**
   * 解析当前会话 id; 若不存在则创建新会话并设为当前。
   */
  const resolveSessionId = async (): Promise<string> => {
    const existing = session.currentSessionId();
    if (existing) return existing;
    const created = await platform.api.createSession();
    session.selectSession(created.id);
    return created.id;
  };

  /** 标记当前 assistant 消息为完成 (可选附带错误信息)。 */
  const finalizeCurrent = (errMsg?: string) => {
    if (!currentAssistantId) return;
    const id = currentAssistantId;
    currentAssistantId = null;
    const idx = messages.findIndex((m) => m.id === id);
    if (idx >= 0) {
      setMessages(idx, 'isStreaming', false);
      if (errMsg) setMessages(idx, 'error', errMsg);
    }
  };

  /** 查找当前 assistant 消息在 store 中的索引。 */
  const currentIndex = (): number => {
    if (!currentAssistantId) return -1;
    return messages.findIndex((m) => m.id === currentAssistantId);
  };

  /** 处理流式 delta 事件 (按类型更新当前 assistant 消息)。 */
  const handleDelta = (event: AgentEvent) => {
    const idx = currentIndex();
    if (idx < 0) return;

    switch (event.type) {
      case 'text_delta':
        setMessages(idx, 'text', (prev) => prev + event.text);
        break;
      case 'tool_call': {
        const tc: ToolCallInfo = {
          id: genId('tc'),
          name: event.name,
          args: { ...event.arguments },
          status: 'running',
        };
        setMessages(idx, 'toolCalls', (prev) => [...prev, tc]);
        break;
      }
      case 'tool_result': {
        // 按 name 匹配最近一个 running 的工具调用 (AgentEvent 无 id)
        setMessages(idx, 'toolCalls', (prev) => {
          for (let i = prev.length - 1; i >= 0; i--) {
            if (prev[i]!.name === event.name && prev[i]!.status === 'running') {
              return [
                ...prev.slice(0, i),
                {
                  ...prev[i]!,
                  status: event.success ? ('completed' as const) : ('failed' as const),
                  output: event.result,
                },
                ...prev.slice(i + 1),
              ];
            }
          }
          return prev;
        });
        break;
      }
      case 'usage':
        setMessages(idx, 'usage', {
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
        });
        break;
      case 'turn_end':
        finalizeCurrent();
        setStatus('idle');
        break;
      case 'error':
        setError(event.error);
        setStatus('error');
        finalizeCurrent(event.error);
        break;
      case 'goal_achieved':
        setMessages(idx, 'text', (prev) => prev + event.text);
        break;
      case 'thinking_delta':
        // 思考过程暂不展示 (保持消息简洁)
        break;
    }
  };

  const handleEnd = () => {
    finalizeCurrent();
    setStatus('idle');
  };

  const handleError = (err: string) => {
    setError(err);
    setStatus('error');
    finalizeCurrent(err);
  };

  /**
   * 发送消息:
   * 1. 追加 user 消息
   * 2. 创建空 assistant 消息 (isStreaming=true)
   * 3. 调用 platform.api.agentStreamStart({ prompt, sessionId })
   */
  const send = async (prompt: string) => {
    const trimmed = prompt.trim();
    if (!trimmed || status() === 'streaming') return;

    setError(null);
    const sessionId = await resolveSessionId();

    const assistantId = genId('a');
    currentAssistantId = assistantId;
    const userMsg: Message = {
      id: genId('u'),
      role: 'user',
      text: trimmed,
      toolCalls: [],
    };
    const assistantMsg: Message = {
      id: assistantId,
      role: 'assistant',
      text: '',
      toolCalls: [],
      isStreaming: true,
    };

    batch(() => {
      setMessages([...messages, userMsg, assistantMsg]);
      setStatus('streaming');
    });

    try {
      await platform.api.agentStreamStart({ prompt: trimmed, sessionId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setStatus('error');
      finalizeCurrent(msg);
    }
  };

  // 切换会话时清空消息列表
  let lastSessionId: string | null = null;
  createEffect(() => {
    const currentId = session.currentSessionId();
    if (lastSessionId !== null && currentId !== lastSessionId) {
      batch(() => {
        setMessages([]);
        setStatus('idle');
        setError(null);
        currentAssistantId = null;
      });
    }
    lastSessionId = currentId;
  });

  // 订阅流式事件 (onMount 确保在渲染进程挂载后注册, onCleanup 避免内存泄漏)
  onMount(() => {
    const unsubDelta = platform.api.onAgentStreamDelta(handleDelta);
    const unsubEnd = platform.api.onAgentStreamEnd(handleEnd);
    const unsubError = platform.api.onAgentStreamError(handleError);
    onCleanup(() => {
      unsubDelta();
      unsubEnd();
      unsubError();
    });
  });

  const value: AgentContextValue = {
    messages: () => messages,
    status,
    isStreaming: () => status() === 'streaming',
    error,
    send,
  };

  return <AgentContext.Provider value={value}>{props.children}</AgentContext.Provider>;
}
