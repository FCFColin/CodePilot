// components/MessageList.tsx - 消息列表
// 设计: 流式接收 messages 数组, 每条消息渲染为 <box> + <text>
// SSE 16ms 节流 + batch() 由 ChatPanel 调度, 此处仅接收 onStreamThrottle 回调
//
// - StreamProvider 在外层注入 stream controller (appendText/appendThinking/finalize)
// - MessageList 通过 useStreamController() 读取 controller, 不再挂载到 globalThis
// - 向后兼容: 未注入 Provider 时, MessageList 内部创建本地 signal (单组件场景)

import {
  createContext,
  useContext,
  createSignal,
  For,
  Show,
  createMemo,
  batch,
  type Accessor,
  type ParentProps,
} from 'solid-js';
import type { ChatMessage, MessageRole } from '@codepilot/shared';
import { useTheme } from './context';
export type { ChatMessage, MessageRole };

export interface MessageListProps {
  readonly sessionID: string;
  /** 流式节流回调 (由 ChatPanel 调度) */
  readonly onStreamThrottle?: () => void;
}

// ---------------------------------------------------------------------------
// StreamController (T6.1: 替代 globalThis[Symbol("codepilot-tui-stream")])
// ---------------------------------------------------------------------------

/**
 * Stream controller: 流式追加 API.
 * 由 StreamProvider 通过 SolidJS Context 注入, 消费方调用 appendText/appendThinking/finalize.
 * pushUserMessage: P2-2.2 新增, 用于 onSendMessage 回调中立即把用户输入推入消息列表.
 */
export interface StreamController {
  readonly appendText: (delta: string) => void;
  readonly appendThinking: (delta: string) => void;
  readonly finalize: () => void;
  readonly pushUserMessage: (text: string) => void;
  readonly loadMessages: (msgs: ReadonlyArray<ChatMessage>) => void;
  readonly messages: Accessor<ReadonlyArray<ChatMessage>>;
  readonly streamingText: Accessor<string>;
  readonly streamingThinking: Accessor<string>;
}

export const StreamContext = createContext<StreamController>();

/**
 * StreamProvider: 在外层包裹, 提供 stream controller 给内部 MessageList 消费.
 *
 * 用法:
 *   <StreamProvider>
 *     <MessageList sessionID="abc" />
 *   </StreamProvider>
 *
 * 然后在外部通过 useStreamController() 获取 controller 引用:
 *   const stream = useStreamController()
 *   stream.appendText("hello")
 *
 * P2-2.2: 支持外部注入 controller (用于 tui.ts 创建并驱动流式更新):
 *   <StreamProvider controller={externalController}>...</StreamProvider>
 *   外部 controller 通常由 createMessageListController() 创建, tui.ts 持有引用后
 *   在 onSendMessage 回调中调用 appendText/finalize/pushUserMessage 驱动 UI 更新.
 */
export function StreamProvider(props: ParentProps<{ readonly controller?: StreamController }>) {
  const [messages, setMessages] = createSignal<ChatMessage[]>([]);
  const [streamingText, setStreamingText] = createSignal('');
  const [streamingThinking, setStreamingThinking] = createSignal('');

  // 16ms 节流（~60 FPS）：与 createMessageListController 保持一致
  const STREAM_THROTTLE_MS = 16;
  let pendingText = '';
  let pendingThinking = '';
  let lastFlush = 0;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;

  const flushPending = () => {
    lastFlush = Date.now();
    flushTimer = undefined;
    batch(() => {
      if (pendingText.length > 0) {
        setStreamingText((prev) => prev + pendingText);
        pendingText = '';
      }
      if (pendingThinking.length > 0) {
        setStreamingThinking((prev) => prev + pendingThinking);
        pendingThinking = '';
      }
    });
  };

  const scheduleFlush = () => {
    if (flushTimer) return;
    const now = Date.now();
    const elapsed = now - lastFlush;
    if (elapsed >= STREAM_THROTTLE_MS) {
      flushPending();
    } else {
      flushTimer = setTimeout(flushPending, STREAM_THROTTLE_MS - elapsed);
    }
  };

  const internalController: StreamController = {
    messages,
    streamingText,
    streamingThinking,
    appendText: (delta: string) => {
      pendingText += delta;
      scheduleFlush();
    },
    appendThinking: (delta: string) => {
      pendingThinking += delta;
      scheduleFlush();
    },
    pushUserMessage: (text: string) => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushPending();
      }
      batch(() =>
        setMessages((prev) => [
          ...prev,
          {
            id: `msg-${Date.now()}`,
            role: 'user' as const,
            content: text,
            timestamp: Date.now(),
          },
        ]),
      );
    },
    loadMessages: (msgs: ReadonlyArray<ChatMessage>) => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushPending();
      }
      batch(() => {
        setMessages(msgs.slice());
        setStreamingText('');
        setStreamingThinking('');
      });
    },
    finalize: () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushPending();
      }
      batch(() => {
        const text = streamingText();
        const thinking = streamingThinking();
        if (text || thinking) {
          setMessages((prev) => [
            ...prev,
            {
              id: `msg-${Date.now()}`,
              role: 'assistant' as const,
              content: text,
              thinking: thinking || undefined,
              timestamp: Date.now(),
            },
          ]);
        }
        setStreamingText('');
        setStreamingThinking('');
      });
    },
  };

  // P2-2.2: 优先使用外部注入的 controller, 否则使用内部创建的
  const controller = props.controller ?? internalController;

  return <StreamContext.Provider value={controller}>{props.children}</StreamContext.Provider>;
}

/**
 * useStreamController: 获取 StreamProvider 注入的 controller.
 * 必须在 <StreamProvider> 内部调用, 否则抛错.
 */
export function useStreamController(): StreamController {
  const value = useContext(StreamContext);
  if (!value) {
    throw new Error('useStreamController must be used within a <StreamProvider>');
  }
  return value;
}

// ---------------------------------------------------------------------------
// MessageList 组件
// ---------------------------------------------------------------------------

export function MessageList(props: MessageListProps) {
  // 优先使用 StreamProvider 注入的 controller; 未注入时使用本地 signal (向后兼容)
  const injected = useContext(StreamContext);
  const localMessages = createSignal<ChatMessage[]>([]);
  const localStreamingText = createSignal('');
  const localStreamingThinking = createSignal('');

  const messages = () => (injected ? injected.messages() : localMessages[0]());
  const streamingText = () => (injected ? injected.streamingText() : localStreamingText[0]());
  const streamingThinking = () =>
    injected ? injected.streamingThinking() : localStreamingThinking[0]();

  // 流式追加 (仅本地模式调用; 注入模式由外部通过 controller 驱动)
  const appendText = (delta: string) => {
    batch(() => localStreamingText[1]((prev) => prev + delta));
    props.onStreamThrottle?.();
  };
  const appendThinking = (delta: string) => {
    batch(() => localStreamingThinking[1]((prev) => prev + delta));
    props.onStreamThrottle?.();
  };
  const pushUserMessage = (text: string) => {
    batch(() =>
      localMessages[1]((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}`,
          role: 'user' as const,
          content: text,
          timestamp: Date.now(),
        },
      ]),
    );
  };
  const loadMessages = (msgs: ReadonlyArray<ChatMessage>) => {
    batch(() => {
      localMessages[1](msgs.slice());
      localStreamingText[1]('');
      localStreamingThinking[1]('');
    });
  };
  const finalize = () => {
    batch(() => {
      const text = localStreamingText[0]();
      const thinking = localStreamingThinking[0]();
      if (text || thinking) {
        localMessages[1]((prev) => [
          ...prev,
          {
            id: `msg-${Date.now()}`,
            role: 'assistant' as const,
            content: text,
            thinking: thinking || undefined,
            timestamp: Date.now(),
          },
        ]);
      }
      localStreamingText[1]('');
      localStreamingThinking[1]('');
    });
  };

  // 暴露本地 controller 到 globalThis (T6.1: 仅在未注入 Provider 时启用, 标注 deprecated)
  // 这样既保持向后兼容 (旧测试代码可通过 globalThis 访问), 又优先使用 Context API
  if (!injected && typeof globalThis !== 'undefined') {
    const TUI_STREAM_KEY = Symbol('codepilot-tui-stream');
    const g = globalThis as unknown as {
      [TUI_STREAM_KEY]?: StreamController;
    };
    g[TUI_STREAM_KEY] = {
      messages: localMessages[0],
      streamingText: localStreamingText[0],
      streamingThinking: localStreamingThinking[0],
      appendText,
      appendThinking,
      pushUserMessage,
      loadMessages,
      finalize,
    };
  }

  const visibleMessages = createMemo(() => messages());
  const theme = useTheme();

  return (
    <box flexGrow={1} minHeight={0} flexDirection="column" overflow="hidden" backgroundColor={theme.colors().background} paddingX={1}>
      <Show when={visibleMessages().length === 0 && !streamingText() && !streamingThinking()}>
        <box flexGrow={1} justifyContent="center" alignItems="center">
          <text fg={theme.colors().textMuted}>Type a message to start</text>
        </box>
      </Show>
      <For each={visibleMessages()}>
        {(msg, index) => (
          <box flexDirection="column" marginTop={index() === 0 ? 0 : 1}>
            <box flexDirection="row" marginBottom={1}>
              <Show when={msg.role === 'user'}>
                <text fg={theme.colors().primary}>{'[You]'}</text>
              </Show>
              <Show when={msg.role === 'assistant'}>
                <text fg={theme.colors().accentCyan}>{'[Assistant]'}</text>
              </Show>
              <Show when={msg.role === 'system'}>
                <text fg={theme.colors().warning}>{'[System]'}</text>
              </Show>
              <Show when={msg.role === 'tool'}>
                <text fg={theme.colors().secondary}>{'[Tool]'}</text>
              </Show>
            </box>
            <Show when={msg.role === 'user'}>
              <text fg={theme.colors().text}>{msg.content}</text>
            </Show>
            <Show when={msg.role === 'assistant'}>
              <Show when={msg.thinking}>
                <text fg={theme.colors().textMuted}>{`  ${msg.thinking}`}</text>
              </Show>
              <text fg={theme.colors().text}>{msg.content}</text>
            </Show>
            <Show when={msg.role === 'system'}>
              <text fg={theme.colors().warning}>{msg.content}</text>
            </Show>
            <Show when={msg.role === 'tool'}>
              <text fg={theme.colors().text}>{msg.content}</text>
            </Show>
          </box>
        )}
      </For>
      <Show when={streamingText() || streamingThinking()}>
        <box flexDirection="column" marginTop={visibleMessages().length === 0 ? 0 : 1}>
          <box flexDirection="row" marginBottom={1}>
            <text fg={theme.colors().accentCyan}>{'[Assistant]'}</text>
          </box>
          <Show when={streamingThinking()}>
            <text fg={theme.colors().textMuted}>{`  ${streamingThinking()}`}</text>
          </Show>
          <text fg={theme.colors().text}>{streamingText()}</text>
        </box>
      </Show>
    </box>
  );
}

/** 直接暴露 signal-based 控制器 (用于测试, 以及 tui.ts 外部驱动流式更新) */
export function createMessageListController() {
  const [messages, setMessages] = createSignal<ChatMessage[]>([]);
  const [streamingText, setStreamingText] = createSignal('');
  const [streamingThinking, setStreamingThinking] = createSignal('');

  // 16ms 节流（~60 FPS）：高频 text_delta 累积后批量更新 signal，避免 OpenTUI 渲染过载
  const STREAM_THROTTLE_MS = 16;
  let pendingText = '';
  let pendingThinking = '';
  let lastFlush = 0;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;

  const flushPending = () => {
    lastFlush = Date.now();
    flushTimer = undefined;
    batch(() => {
      if (pendingText.length > 0) {
        setStreamingText((p) => p + pendingText);
        pendingText = '';
      }
      if (pendingThinking.length > 0) {
        setStreamingThinking((p) => p + pendingThinking);
        pendingThinking = '';
      }
    });
  };

  const scheduleFlush = () => {
    if (flushTimer) return;
    const now = Date.now();
    const elapsed = now - lastFlush;
    if (elapsed >= STREAM_THROTTLE_MS) {
      flushPending();
    } else {
      flushTimer = setTimeout(flushPending, STREAM_THROTTLE_MS - elapsed);
    }
  };

  return {
    messages,
    streamingText,
    streamingThinking,
    appendText: (delta: string) => {
      pendingText += delta;
      scheduleFlush();
    },
    appendThinking: (delta: string) => {
      pendingThinking += delta;
      scheduleFlush();
    },
    pushUserMessage: (text: string) => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushPending();
      }
      batch(() =>
        setMessages((prev) => [
          ...prev,
          { id: `msg-${Date.now()}`, role: 'user' as const, content: text, timestamp: Date.now() },
        ]),
      );
    },
    finalize: () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushPending();
      }
      batch(() => {
        const text = streamingText();
        const thinking = streamingThinking();
        if (text || thinking) {
          setMessages((prev) => [
            ...prev,
            {
              id: `msg-${Date.now()}`,
              role: 'assistant' as const,
              content: text,
              thinking: thinking || undefined,
              timestamp: Date.now(),
            },
          ]);
        }
        setStreamingText('');
        setStreamingThinking('');
      });
    },
    reset: () => {
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = undefined;
      pendingText = '';
      pendingThinking = '';
      batch(() => {
        setMessages([]);
        setStreamingText('');
        setStreamingThinking('');
      });
    },
    loadMessages: (msgs: ReadonlyArray<ChatMessage>) => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushPending();
      }
      batch(() => {
        setMessages(msgs.slice());
        setStreamingText('');
        setStreamingThinking('');
      });
    },
  };
}

export type MessageListController = ReturnType<typeof createMessageListController>;

// 解决未使用的 Accessor 类型导入
export type { Accessor };
