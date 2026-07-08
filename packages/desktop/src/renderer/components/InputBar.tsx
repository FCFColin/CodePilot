// components/InputBar.tsx — 输入栏 (P1-6.2)
//
// 职责:
//   - 多行文本输入 (textarea)
//   - Enter 发送 / Shift+Enter 换行
//   - 发送后调用 agent.send(prompt), 清空输入框
//   - 流式进行时禁用输入 (显示 loading 指示器)
//   - 自动调整高度 (auto-resize, 上限 200px)

import { createSignal, Show, onMount, type Component } from "solid-js"
import { useAgent } from "../context/Agent"

const MAX_HEIGHT = 200 // textarea 最大高度 (px)

export const InputBar: Component = () => {
  const agent = useAgent()
  const [text, setText] = createSignal("")
  let textareaRef: HTMLTextAreaElement | undefined

  /** 自动调整 textarea 高度 (基于 scrollHeight, 上限 MAX_HEIGHT) */
  const autoResize = () => {
    const el = textareaRef
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }

  const onInput = (e: InputEvent) => {
    setText((e.currentTarget as HTMLTextAreaElement).value)
    autoResize()
  }

  /** 发送消息: 校验非空 + 非流式中, 调用 agent.send 后清空并重置高度 */
  const submit = () => {
    const value = text().trim()
    if (!value || agent.isStreaming()) return
    void agent.send(value)
    setText("")
    if (textareaRef) {
      textareaRef.value = ""
      textareaRef.style.height = "auto"
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    // Enter 发送; Shift/Ctrl/Meta+Enter 换行
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      submit()
    }
  }

  onMount(() => {
    autoResize()
  })

  return (
    <div class="input-bar">
      <div class="input-bar__row">
        <textarea
          ref={textareaRef}
          class="input-bar__textarea"
          placeholder={
            agent.isStreaming()
              ? "AI 正在回复…"
              : "输入消息, Enter 发送, Shift+Enter 换行"
          }
          value={text()}
          onInput={onInput}
          onKeyDown={onKeyDown}
          disabled={agent.isStreaming()}
          rows={1}
          aria-label="消息输入框"
        />
        <Show
          when={!agent.isStreaming()}
          fallback={
            <div class="input-bar__loading" aria-label="加载中">
              <div class="input-bar__spinner" />
            </div>
          }
        >
          <button
            type="button"
            class="input-bar__send"
            onClick={submit}
            disabled={text().trim().length === 0}
            aria-label="发送消息"
          >
            发送
          </button>
        </Show>
      </div>
    </div>
  )
}
