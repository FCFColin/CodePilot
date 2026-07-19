// components/InputBar.tsx - 输入栏
// 设计: <textarea> + slash 命令自动完成 + 历史导航 (PromptHistory)
// 输入历史: PromptHistoryProvider (上/下导航) + PromptStashProvider (暂存)
// FrecencyProvider 用于文件路径补全

export {
  MAX_VISIBLE_LINES,
  MULTILINE_TEXTAREA_KEY_BINDINGS,
  splitIntoLines,
  joinLines,
  computeTextareaHeight,
  createMultilineInputController,
  type MultilineInputController,
  type TextareaKeyBinding,
} from "./multiline-input"

import { createSignal, Show, For, createMemo, type Accessor } from "solid-js"
import { usePromptHistory, usePromptStash, useOpencodeKeymap } from "./context"
import type { CommandSlashEntry } from "../keymap"

export interface InputBarProps {
  /** Slash 命令列表 (来自 useCommandSlashes) */
  readonly slashCommands?: ReadonlyArray<CommandSlashEntry>
  /** 提交回调 */
  readonly onSubmit?: (text: string) => void
}

export function InputBar(props: InputBarProps = {}) {
  const history = usePromptHistory()
  const stash = usePromptStash()
  const keymap = useOpencodeKeymap()

  const [input, setInput] = createSignal("")
  const [showSlashMenu, setShowSlashMenu] = createSignal(false)

  // Slash 命令过滤 (基于当前输入)
  const filteredSlashCommands = createMemo(() => {
    const text = input()
    if (!text.startsWith("/")) return []
    const query = text.slice(1).toLowerCase()
    const cmds = props.slashCommands ?? []
    return cmds.filter((c) => c.display.toLowerCase().includes(query) || c.aliases?.some((a) => a.toLowerCase().includes(query)))
  })

  // 提交处理
  const handleSubmit = () => {
    const text = input().trim()
    if (!text) return

    // Slash 命令派发
    if (text.startsWith("/")) {
      const slashName = text.slice(1).split(/\s+/)[0] ?? ""
      const cmd = (props.slashCommands ?? []).find(
        (c) => c.display === `/${slashName}` || c.aliases?.includes(`/${slashName}`),
      )
      if (cmd) {
        // P3-2.2: 带参数的 slash 命令 (如 "/goal <描述>") 透传给宿主 onSubmit 处理,
        // 而非调用 onSelect (onSelect 不接收参数, 会丢弃描述文本)
        const args = text.slice(slashName.length + 1).trim()
        if (args) {
          props.onSubmit?.(text)
          history.append({ input: text, parts: [{ type: "text", text }] })
          setInput("")
          return
        }
        cmd.onSelect()
        setInput("")
        return
      }
    }

    // 普通文本: 调用 onSubmit + 写入历史
    props.onSubmit?.(text)
    history.append({ input: text, parts: [{ type: "text", text }] })
    setInput("")
  }

  // 历史导航 (上/下箭头)
  const handleHistoryNav = (direction: 1 | -1) => {
    const next = history.move(direction, input())
    if (next) {
      setInput(next.input)
    }
  }

  // Stash 暂存 (Ctrl+S 暂存当前输入)
  const handleStash = () => {
    if (input()) {
      stash.push({ input: input(), parts: [{ type: "text", text: input() }] })
      setInput("")
    }
  }

  // Stash 弹出 (Ctrl+Shift+V)
  const handleStashPop = () => {
    const entry = stash.pop()
    if (entry) {
      setInput(entry.input)
    }
  }

  // 暴露 keymap 命令 (用于 input.submit / input.backspace 等)
  keymap.keymap.registerCommands([
    {
      name: "input.submit",
      title: "Submit input",
      category: "Input",
      hidden: true,
      run: handleSubmit,
    },
    {
      name: "input.backspace",
      title: "Delete character before cursor",
      category: "Input",
      hidden: true,
      run: () => setInput((prev) => prev.slice(0, -1)),
    },
  ])

  return (
    <box flexShrink={0} flexDirection="column" backgroundColor="black">
      {/* Slash 命令自动完成菜单 */}
      <Show when={showSlashMenu() && filteredSlashCommands().length > 0}>
        <box flexDirection="column" borderStyle="single" borderColor="cyan">
          <For each={filteredSlashCommands().slice(0, 5)}>
            {(cmd) => (
              <text>
                {cmd.display}
                {cmd.description ? ` - ${cmd.description}` : ""}
              </text>
            )}
          </For>
        </box>
      </Show>
      {/* 输入框 */}
      <box flexDirection="row" paddingX={1}>
        <text fg="cyan">{"❯ "}</text>
        <box flexGrow={1}>
          <text>{input()}</text>
          <text bg="white">{" "}</text>
        </box>
      </box>
      <Show when={input().startsWith("/")}>
        <text>Tab 自动完成 / Enter 提交 / Esc 取消</text>
      </Show>
    </box>
  )
}

/** 暴露 controller (用于测试, 不依赖 Provider) */
export function createInputBarController(initial: string = "") {
  const [input, setInput] = createSignal(initial)
  return {
    input,
    setInput,
    append: (text: string) => setInput((p) => p + text),
    backspace: () => setInput((p) => p.slice(0, -1)),
    clear: () => setInput(""),
    submit: () => {
      const text = input()
      setInput("")
      return text
    },
  }
}

export type InputBarController = ReturnType<typeof createInputBarController>

// 解决未使用的 Accessor 类型导入
export type { Accessor }
