// pages/session.tsx — 会话页面骨架 (P1-4) + 多 Tab 集成 (P3-1)
//
// 职责:
//   - 渲染当前会话的消息列表 (MessageList from components/)
//   - 渲染输入栏 (InputBar from components/)
//   - 通过 useAgent() 获取消息 / 流式状态 / send()
//   - 通过 useSession() 获取当前会话 id
//   - (P3-1) 通过 useTabsOptional() 集成多 Tab: 确保对应 session 的 Tab 存在
//     并激活, 同步标题; 无 TabsProvider 时降级为原行为

import { createMemo, createEffect, Show, type JSX } from "solid-js"
import { useParams, useSearchParams, useNavigate } from "@solidjs/router"
import type { ChatMessage } from "@codepilot/shared"
import { MessageList } from "../../shared/message-list"
import { InputBar } from "../../shared/input-bar"
import { useSession, useAgent, useTabsOptional, type Message } from "../context"

/**
 * 将 app 包的 Message 桥接为 shared ChatMessage。
 */
function toChatMessage(m: Message): ChatMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.text,
    toolCalls: m.toolCalls,
    isStreaming: m.isStreaming,
    usage: m.usage,
    error: m.error,
    timestamp: 0,
  }
}

/**
 * 会话页面 — 消息列表 + 输入栏。
 */
export function SessionPage(): JSX.Element {
  const params = useParams()
  const session = useSession()
  const agent = useAgent()
  const tabs = useTabsOptional()

  const currentId = createMemo(() => {
    const id = params.id
    if (id && id !== session.currentSessionId()) {
      session.selectSession(id)
    }
    return id
  })

  createEffect(() => {
    const id = currentId()
    if (!id || !tabs) return
    const title =
      session.sessions().find((s) => s.id === id)?.title ?? "新会话"
    const tabId = tabs.openTab(id, title)
    tabs.updateTabTitle(tabId, title)
  })

  // 桥接消息列表
  const chatMessages = createMemo<ReadonlyArray<ChatMessage>>(
    () => agent.messages().map(toChatMessage),
  )

  return (
    <section class="session-page" aria-label="会话">
      <Show when={currentId()} fallback={<SessionEmpty />}>
        <div class="session-page__messages">
          <MessageList messages={chatMessages()} />
        </div>
        <div class="session-page__input">
          <InputBar
            onSubmit={(text) => void agent.send(text)}
            isStreaming={agent.isStreaming()}
          />
        </div>
      </Show>
    </section>
  )
}

/** 无活动会话时的空状态。 */
function SessionEmpty(): JSX.Element {
  const session = useSession()
  return (
    <div class="session-page__empty" role="status">
      <p>未选择会话</p>
      <button onClick={() => void session.createSession()}>开始新会话</button>
    </div>
  )
}

// ─── 新会话页面 (草稿路由 /new-session?draftId=) (P3-1) ─────────────────

export function NewSessionPage(): JSX.Element {
  const [search] = useSearchParams<{ draftId?: string }>()
  const tabs = useTabsOptional()
  const session = useSession()
  const navigate = useNavigate()

  createEffect(() => {
    const draftId = search.draftId
    if (!draftId || !tabs) return
    const existing = tabs.tabs().find((t) => t.draftId === draftId)
    if (existing) {
      tabs.setActiveTab(existing.id)
    }
  })

  const startSession = async (): Promise<void> => {
    await session.createSession()
    const id = session.currentSessionId()
    if (id) navigate(`/session/${id}`)
  }

  return (
    <section class="new-session-page" aria-label="新会话">
      <div class="new-session-page__empty" role="status">
        <p>新会话</p>
        <button onClick={() => void startSession()}>开始会话</button>
      </div>
    </section>
  )
}
