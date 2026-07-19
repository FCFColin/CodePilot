// message-list/index.tsx — 消息列表 (虚拟滚动 + 流式渲染, P1-3 迁移自 desktop)
//
// 职责:
//   - 使用 @tanstack/solid-virtual 虚拟滚动 (长会话不卡)
//   - 渲染 user / assistant 消息 (基于 ChatMessage 类型)
//   - assistant 文本走 MarkdownRenderer (流式 markdown)
//   - assistant 工具调用走 ToolCallCard
//   - usage / error / streaming 状态展示
//   - 自动跟随滚动 (流式输出时贴底; 用户上滚时不强拉)
//
// 纯 SolidJS 组件, 不依赖 Electron API 或 desktop 特有 context。
// 通过 props 接收 messages, 由调用方桥接 context (如 desktop 的 useAgent)。

import { For, Show, createEffect, createMemo, onMount, type Component } from "solid-js"
import { createVirtualizer } from "@tanstack/solid-virtual"
import type { ChatMessage } from "@codepilot/shared"
import { MarkdownRenderer } from "../markdown"
import { ToolCallCard } from "../tool-call-card"

export interface MessageListProps {
  /** 会话 ID (可选, 供调用方标识)。 */
  readonly sessionID?: string
  /** 消息列表 (响应式)。 */
  readonly messages: ReadonlyArray<ChatMessage>
}

// ─── 单条消息气泡 ────────────────────────────────────────────────────────

const MessageBubble: Component<{ message: () => ChatMessage | undefined }> = (props) => {
  const msg = createMemo(() => props.message())

  return (
    <Show when={msg()} fallback={null}>
      <div
        class="msg"
        classList={{
          "msg--user": msg()!.role === "user",
          "msg--assistant": msg()!.role === "assistant",
        }}
      >
        <div class="msg__role">{msg()!.role === "user" ? "你" : "AI"}</div>

        <div class="msg__content">
          {/* 用户消息: 纯文本 (保留换行) */}
          <Show when={msg()!.role === "user"}>
            <div class="msg__text msg__text--user">{msg()!.content}</div>
          </Show>

          {/* assistant 消息: 工具调用卡片 + Markdown + 状态 */}
          <Show when={msg()!.role === "assistant"}>
            <Show when={(msg()!.toolCalls?.length ?? 0) > 0}>
              <div class="msg__tools">
                <For each={msg()!.toolCalls ?? []}>
                  {(tc) => <ToolCallCard toolCall={tc} />}
                </For>
              </div>
            </Show>

            <Show
              when={msg()!.content.length > 0}
              fallback={
                <Show when={msg()!.isStreaming}>
                  <div class="msg__thinking">思考中…</div>
                </Show>
              }
            >
              <MarkdownRenderer text={msg()!.content} />
            </Show>

            <Show when={msg()!.isStreaming && msg()!.content.length > 0}>
              <span class="msg__cursor" aria-hidden="true">▋</span>
            </Show>

            <Show when={msg()!.usage}>
              <div class="msg__usage">
                <span class="msg__usage-tag">
                  ↑ {msg()!.usage!.inputTokens}
                </span>
                <span class="msg__usage-tag">
                  ↓ {msg()!.usage!.outputTokens}
                </span>
              </div>
            </Show>

            <Show when={msg()!.error}>
              <div class="msg__error">⚠ {msg()!.error}</div>
            </Show>
          </Show>
        </div>
      </div>
    </Show>
  )
}

// ─── MessageList (虚拟滚动) ──────────────────────────────────────────────

export const MessageList: Component<MessageListProps> = (props) => {
  let scrollRef: HTMLDivElement | undefined

  const virtualizer = createVirtualizer({
    get count() {
      return props.messages.length
    },
    getScrollElement: () => scrollRef ?? null,
    estimateSize: () => 120,
    overscan: 6,
  })

  // ─── 自动跟随滚动 (贴底) ──────────────────────────────────────────────
  let stickToBottom = true

  const onScroll = () => {
    if (!scrollRef) return
    const el = scrollRef
    stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  // 跟踪消息数 + 最后一条消息文本 (流式累积), 贴底时自动滚动
  createEffect(() => {
    const msgs = props.messages
    const count = msgs.length
    const last = count > 0 ? msgs[count - 1] : undefined
    // 读取 content 建立响应式依赖 (流式 delta 触发跟随)
    void (last?.content ?? "")
    if (stickToBottom) {
      queueMicrotask(() => {
        if (scrollRef) scrollRef.scrollTop = scrollRef.scrollHeight
      })
    }
  })

  onMount(() => {
    if (scrollRef) scrollRef.scrollTop = scrollRef.scrollHeight
  })

  return (
    <div class="msg-list" ref={scrollRef} onScroll={onScroll}>
      <Show
        when={props.messages.length > 0}
        fallback={
          <div class="msg-list__empty">
            <p class="msg-list__empty-title">开始对话</p>
            <p class="msg-list__empty-hint">
              在下方输入消息, 按 Enter 发送, Shift+Enter 换行
            </p>
          </div>
        }
      >
        <div
          class="msg-list__inner"
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            position: "relative",
            width: "100%",
          }}
        >
          <For each={virtualizer.getVirtualItems()}>
            {(virtualItem) => (
              <div
                ref={(el) => virtualizer.measureElement(el)}
                data-index={virtualItem.index}
                class="msg-list__item"
                style={{
                  position: "absolute",
                  top: "0",
                  left: "0",
                  width: "100%",
                  transform: `translateY(${virtualItem.start}px)`,
                }}
              >
                <MessageBubble message={() => props.messages[virtualItem.index]} />
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
