// components/CommandPalette.tsx - 命令面板 (30+11 命令)
// 对应 OpenCode packages/tui/src/component/command-palette.tsx
// 设计:
// - 30 palette 命令 (PALETTE_COMMANDS) + 11 input 命令 (INPUT_COMMANDS) = 41 总命令
// - 模糊搜索 (fuzzy filter)
// - 上下箭头导航 + Enter 派发
// - 通过 keymap.dispatchCommand 派发

import { createSignal, createMemo, For, Show, batch, createEffect, type Accessor } from "solid-js"
import { useOpencodeKeymap, useDialog } from "./context"
import {
  PALETTE_COMMANDS,
  INPUT_COMMANDS,
  COMMAND_PALETTE_COMMAND,
  type Command,
} from "../keymap"

// ---------------------------------------------------------------------------
// 命令面板 Props
// ---------------------------------------------------------------------------

export interface CommandPaletteProps {
  /** 是否显示 (受控) */
  readonly open?: boolean
  /** 关闭回调 */
  readonly onClose?: () => void
  /** 自定义命令列表 (默认使用 keymap 中的命令) */
  readonly commands?: ReadonlyArray<Command>
}

// ---------------------------------------------------------------------------
// 模糊搜索 (简化版, 不依赖 fuzzysort)
// ---------------------------------------------------------------------------

export function fuzzyMatch(query: string, target: string): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  const t = target.toLowerCase()
  if (t.includes(q)) return true
  // 简单的字符顺序匹配 (subsequence)
  let qi = 0
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++
  }
  return qi === q.length
}

export function fuzzyScore(query: string, target: string): number {
  if (!query) return 0
  const q = query.toLowerCase()
  const t = target.toLowerCase()
  // 完全匹配: 100
  if (t === q) return 100
  // 开头匹配: 50
  if (t.startsWith(q)) return 50
  // 包含: 25
  if (t.includes(q)) return 25
  // subsequence: 10
  let qi = 0
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++
  }
  return qi === q.length ? 10 : -1
}

// ---------------------------------------------------------------------------
// CommandPalette 组件
// ---------------------------------------------------------------------------

export function CommandPalette(props: CommandPaletteProps = {}) {
  const keymap = useOpencodeKeymap()
  const dialog = useDialog()

  const [query, setQuery] = createSignal("")
  const [selectedIdx, setSelectedIdx] = createSignal(0)

  // 命令列表: palette 命令 + input 命令 (转换格式)
  const allCommands = createMemo<ReadonlyArray<Command>>(() => {
    const custom = props.commands
    if (custom) return custom
    // 默认: 从 keymap 读取 + INPUT_COMMANDS (作为虚拟命令)
    const palette = keymap.keymap.commands()
    const inputCmds: Command[] = INPUT_COMMANDS.map((name) => ({
      name,
      title: name.split(".").pop() ?? name,
      category: "Input" as const,
      hidden: true,
      run: () => keymap.keymap.dispatchCommand(name),
    }))
    return [...palette, ...inputCmds]
  })

  // 过滤后的可见命令 (隐藏的不显示, 除非 query 包含)
  const filteredCommands = createMemo(() => {
    const q = query()
    return allCommands()
      .filter((c) => {
        // palette.show 命令本身不显示
        if (c.name === COMMAND_PALETTE_COMMAND) return false
        if (c.hidden && !q) return false
        return true
      })
      .filter((c) => {
        const target = `${c.name} ${c.title} ${c.slashName ?? ""} ${(c.slashAliases ?? []).join(" ")}`
        return fuzzyMatch(q, target)
      })
      .map((c) => ({ command: c, score: fuzzyScore(q, `${c.name} ${c.title}`) }))
      .sort((a, b) => b.score - a.score || a.command.name.localeCompare(b.command.name))
      .map((entry) => entry.command)
      .slice(0, 20)
  })

  const selectNext = () => {
    setSelectedIdx((prev) => Math.min(prev + 1, filteredCommands().length - 1))
  }

  const selectPrev = () => {
    setSelectedIdx((prev) => Math.max(prev - 1, 0))
  }

  // 重置选中索引当 query 变化
  let lastQuery = ""
  createEffect(() => {
    const q = query()
    if (q !== lastQuery) {
      lastQuery = q
      setSelectedIdx(0)
    }
  })

  const handleSubmit = () => {
    const cmd = filteredCommands()[selectedIdx()]
    if (!cmd) return
    batch(() => {
      keymap.keymap.dispatchCommand(cmd.name)
      setQuery("")
      setSelectedIdx(0)
      props.onClose?.()
      dialog.clear()
    })
  }

  return (
    <Show when={props.open ?? true}>
      <box
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        backgroundColor="black"
        flexDirection="column"
      >
        <box border="single" borderColor="cyan" paddingX={1}>
          <text color="cyan">❯ </text>
          <text>{query()}</text>
          <text backgroundColor="white"> </text>
        </box>
        <Show when={filteredCommands().length === 0}>
          <text color="dim" paddingX={1}>
            No matching commands
          </text>
        </Show>
        <box flexDirection="column" flexGrow={1}>
          <For each={filteredCommands()}>
            {(cmd, idx) => (
              <box
                backgroundColor={idx() === selectedIdx() ? "blue" : "black"}
                color={idx() === selectedIdx() ? "white" : "default"}
                paddingX={1}
                flexDirection="row"
              >
                <text>{cmd.title}</text>
                <Show when={cmd.slashName}>
                  <text color="dim"> ({cmd.slashName})</text>
                </Show>
                <text color="dim"> [{cmd.category}]</text>
              </box>
            )}
          </For>
        </box>
        <text color="dim" paddingX={1}>
          ↑↓ Navigate · Enter Select · Esc Close
        </text>
      </box>
    </Show>
  )
}

// ---------------------------------------------------------------------------
// 工具函数 (用于测试)
// ---------------------------------------------------------------------------

/** 计算可见 palette 命令数 (排除隐藏和 COMMAND_PALETTE_COMMAND) */
export function countVisiblePaletteCommands(): number {
  return PALETTE_COMMANDS.filter((c) => !c.hidden && c.name !== COMMAND_PALETTE_COMMAND).length
}

/** 计算总命令数 (palette + input) */
export function getTotalCommandCount(): { palette: number; input: number; total: number } {
  return {
    palette: PALETTE_COMMANDS.length,
    input: INPUT_COMMANDS.length,
    total: PALETTE_COMMANDS.length + INPUT_COMMANDS.length,
  }
}
