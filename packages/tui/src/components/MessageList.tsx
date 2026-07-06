// components/MessageList.tsx - 消息列表
// 对应 OpenCode packages/tui/src/routes/session.tsx 消息渲染部分
// 设计: 流式接收 messages 数组, 每条消息渲染为 <box> + <text>
// SSE 16ms 节流 + batch() 由 ChatPanel 调度, 此处仅接收 onStreamThrottle 回调

import { createSignal, For, Show, createMemo, batch, type Accessor } from "solid-js"

// 消息角色 (与 OpenCode schema/llm.ts 对齐)
export type MessageRole = "user" | "assistant" | "system" | "tool"

export interface ChatMessage {
  readonly id: string
  readonly role: MessageRole
  readonly content: string
  readonly thinking?: string
  readonly toolCalls?: ReadonlyArray<{ name: string; args: unknown }>
  readonly timestamp: number
}

export interface MessageListProps {
  readonly sessionID: string
  /** 流式节流回调 (由 ChatPanel 调度) */
  readonly onStreamThrottle?: () => void
}

export function MessageList(props: MessageListProps) {
  // 消息列表 signal (流式追加)
  const [messages, setMessages] = createSignal<ChatMessage[]>([])
  // 当前流式 assistant 消息 (增量累积)
  const [streamingText, setStreamingText] = createSignal("")
  const [streamingThinking, setStreamingThinking] = createSignal("")

  // 流式追加文本 (节流由 ChatPanel 触发, 这里直接更新 signal)
  // SolidJS batch() 合并多次 signal 更新为一次重渲染
  const appendText = (delta: string) => {
    batch(() => {
      setStreamingText((prev) => prev + delta)
    })
    props.onStreamThrottle?.()
  }

  const appendThinking = (delta: string) => {
    batch(() => {
      setStreamingThinking((prev) => prev + delta)
    })
    props.onStreamThrottle?.()
  }

  // 完成当前流式消息 (turn end), 提交到 messages
  const finalize = () => {
    batch(() => {
      const text = streamingText()
      const thinking = streamingThinking()
      if (text || thinking) {
        setMessages((prev) => [
          ...prev,
          {
            id: `msg-${Date.now()}`,
            role: "assistant" as const,
            content: text,
            thinking: thinking || undefined,
            timestamp: Date.now(),
          },
        ])
      }
      setStreamingText("")
      setStreamingThinking("")
    })
  }

  // 暴露给上层 (用于 stream 注入) - 暂时挂在 window 上方便测试
  // 实际由 SDK Provider 通过 event 注入
  if (typeof globalThis !== "undefined") {
    const g = globalThis as unknown as {
      __codepilotTuiStream?: { appendText: typeof appendText; appendThinking: typeof appendThinking; finalize: typeof finalize }
    }
    g.__codepilotTuiStream = { appendText, appendThinking, finalize }
  }

  const visibleMessages = createMemo(() => messages())

  return (
    <box flexGrow={1} minHeight={0} flexDirection="column" overflow="hidden">
      <For each={visibleMessages()}>
        {(msg) => (
          <box flexDirection="column" paddingX={1} paddingY={0}>
            <Show when={msg.role === "user"}>
              <text color="cyan" backgroundColor="black">
                {"❯ "}
                {msg.content}
              </text>
            </Show>
            <Show when={msg.role === "assistant"}>
              <Show when={msg.thinking}>
                <text color="dim italic" backgroundColor="black">
                  {msg.thinking}
                </text>
              </Show>
              <text backgroundColor="black">{msg.content}</text>
            </Show>
            <Show when={msg.role === "system"}>
              <text color="yellow" backgroundColor="black">
                {msg.content}
              </text>
            </Show>
          </box>
        )}
      </For>
      {/* 当前流式消息 */}
      <Show when={streamingText() || streamingThinking()}>
        <box flexDirection="column" paddingX={1}>
          <Show when={streamingThinking()}>
            <text color="dim italic">{streamingThinking()}</text>
          </Show>
          <text>{streamingText()}</text>
        </box>
      </Show>
    </box>
  )
}

/** 直接暴露 signal-based 控制器 (用于测试) */
export function createMessageListController() {
  const [messages, setMessages] = createSignal<ChatMessage[]>([])
  const [streamingText, setStreamingText] = createSignal("")
  const [streamingThinking, setStreamingThinking] = createSignal("")

  return {
    messages,
    streamingText,
    streamingThinking,
    appendText: (delta: string) => batch(() => setStreamingText((p) => p + delta)),
    appendThinking: (delta: string) => batch(() => setStreamingThinking((p) => p + delta)),
    finalize: () =>
      batch(() => {
        const text = streamingText()
        if (text) {
          setMessages((prev) => [
            ...prev,
            { id: `msg-${Date.now()}`, role: "assistant", content: text, timestamp: Date.now() },
          ])
        }
        setStreamingText("")
        setStreamingThinking("")
      }),
    reset: () =>
      batch(() => {
        setMessages([])
        setStreamingText("")
        setStreamingThinking("")
      }),
  }
}

export type MessageListController = ReturnType<typeof createMessageListController>

// 解决未使用的 Accessor 类型导入
export type { Accessor }
