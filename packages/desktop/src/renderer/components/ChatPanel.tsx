// components/ChatPanel.tsx — 聊天面板布局 (P1-6.1)
//
// 布局: flex column
//   - 上方: MessageList (flex-1, overflow-auto, 虚拟滚动)
//   - 底部: InputBar (固定底部, 多行输入)
//
// 组合 MessageList + InputBar, 由 AppContent 引用。

import { Show, type Component } from "solid-js"
import { useAgent } from "../context/Agent"
import { MessageList } from "./MessageList"
import { InputBar } from "./InputBar"

export const ChatPanel: Component = () => {
  const agent = useAgent()

  return (
    <div class="chat-panel">
      <div class="chat-panel__messages">
        <MessageList />
      </div>
      <Show when={agent.error()}>
        <div class="chat-panel__error" role="alert">
          ⚠ {agent.error()}
        </div>
      </Show>
      <div class="chat-panel__input">
        <InputBar />
      </div>
    </div>
  )
}
