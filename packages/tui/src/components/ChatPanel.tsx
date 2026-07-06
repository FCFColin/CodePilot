// components/ChatPanel.tsx - 对话面板
// 对应 OpenCode packages/tui/src/routes/session.tsx 主面板
// 设计: 包含 MessageList + InputBar + 流式输出节流 (SSE 16ms + batch())

import { Show, createMemo, onCleanup } from "solid-js"
import { useRoute } from "./context"
import { MessageList } from "./MessageList"
import { InputBar } from "./InputBar"
import { ToolCallView } from "./ToolCallView"
import { useCommandSlashes } from "../keymap"
import { useOpencodeKeymap } from "./context"

// 流式输出节流 (SSE 16ms, ~60 FPS)
const STREAM_THROTTLE_MS = 16

export interface ChatPanelProps {
  /** 会话 ID (route 中提取, 若为 home 则为 undefined) */
  readonly sessionID?: string
}

export function ChatPanel(_props: ChatPanelProps = {}) {
  const route = useRoute()
  const keymap = useOpencodeKeymap()
  const slashCommands = useCommandSlashes(keymap.keymap)

  // 流式输出节流: 16ms 内的多次更新合并为一次 batch()
  let lastFlush = 0
  let pendingFlush: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    lastFlush = Date.now()
    pendingFlush = undefined
    // batch() 由 SolidJS 提供, 合并 signal 更新 (避免每次 SSE 触发重渲染)
    // 实际接入由 MessageList 内部的 createSignal 触发
  }

  const scheduleFlush = () => {
    if (pendingFlush) return
    const now = Date.now()
    const elapsed = now - lastFlush
    if (elapsed >= STREAM_THROTTLE_MS) {
      flush()
    } else {
      pendingFlush = setTimeout(flush, STREAM_THROTTLE_MS - elapsed)
    }
  }

  onCleanup(() => {
    if (pendingFlush) clearTimeout(pendingFlush)
  })

  const sessionID = createMemo(() =>
    route.data().type === "session" ? route.data().sessionID : undefined,
  )

  return (
    <box flexGrow={1} minHeight={0} flexDirection="column" backgroundColor="black">
      <Show
        when={sessionID()}
        fallback={
          <box flexDirection="column" padding={1}>
            <text color="cyan">CodePilot TUI (Phase 4 骨架)</text>
            <text dim>输入消息开始对话, /help 查看命令</text>
          </box>
        }
      >
        <MessageList sessionID={sessionID()!} onStreamThrottle={scheduleFlush} />
        <ToolCallView />
      </Show>
      <InputBar slashCommands={slashCommands()} />
    </box>
  )
}

/** 节流常量导出 (用于测试) */
export const CHAT_STREAM_THROTTLE_MS = STREAM_THROTTLE_MS
