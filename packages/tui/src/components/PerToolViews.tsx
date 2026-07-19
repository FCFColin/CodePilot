// packages/tui/src/components/PerToolViews.tsx
// Per-tool 专用 UI 组件 — 对齐 langcli 的 per-tool 渲染
//
// 每个工具有自己的渲染逻辑：
// - BashToolView: 命令 + 输出预览 + 退出码
// - ReadToolView: 文件路径 + 行数 + 内容预览
// - WriteToolView: 文件路径 + 写入字节数
// - EditToolView: 文件路径 + diff 预览
// - GrepToolView: 搜索模式 + 匹配数 + 文件列表
// - GlobToolView: 模式 + 匹配文件列表
// - FetchToolView: URL + 状态码 + 内容预览
// - TodoToolView: 任务列表 + 进度
// - DefaultToolView: 通用渲染（fallback）

import { For, Show, createMemo, type ParentProps } from "solid-js"
import type { ToolCall } from "./ToolCallView"

// ============================================================================
// 工具特定图标
// ============================================================================

export const TOOL_ICONS: Record<string, string> = {
  bash: "⚡",
  shell: "⚡",
  power_shell: "⚡",
  read: "📖",
  read_file: "📖",
  write: "✏️",
  write_file: "✏️",
  edit: "🔧",
  edit_file: "🔧",
  glob: "🔍",
  grep: "🔎",
  search_code: "🔎",
  list_files: "📂",
  ls: "📂",
  fetch: "🌐",
  web_fetch: "🌐",
  web_search: "🔍",
  web_browser: "🌐",
  memory: "🧠",
  subagent: "🤖",
  task: "📋",
  todo: "📝",
  plan_mode: "🗺️",
  ask_user_question: "❓",
}

// ============================================================================
// 工具特定颜色
// ============================================================================

export const TOOL_COLORS: Record<string, string> = {
  bash: "yellow",
  shell: "yellow",
  power_shell: "yellow",
  read: "cyan",
  read_file: "cyan",
  write: "green",
  write_file: "green",
  edit: "magenta",
  edit_file: "magenta",
  glob: "blue",
  grep: "blue",
  search_code: "blue",
  list_files: "cyan",
  ls: "cyan",
  fetch: "cyan",
  web_fetch: "cyan",
  web_search: "blue",
  web_browser: "cyan",
  memory: "magenta",
  subagent: "blue",
  task: "green",
  todo: "green",
  plan_mode: "cyan",
  ask_user_question: "yellow",
}

// ============================================================================
// PerToolView — 根据工具名分发到专用渲染器
// ============================================================================

export function PerToolView(props: { call: ToolCall; expanded: boolean }) {
  const name = props.call.name.toLowerCase()

  return (
    <Show
      when={getToolView(name)}
      fallback={<DefaultToolView call={props.call} expanded={props.expanded} />}
    >
      {(Comp: (props: { call: ToolCall; expanded: boolean }) => any) => <Comp call={props.call} expanded={props.expanded} />}
    </Show>
  )
}

function getToolView(name: string): ((props: { call: ToolCall; expanded: boolean }) => any) | null {
  if (name === "bash" || name === "shell" || name === "power_shell") return BashToolView
  if (name === "read" || name === "read_file") return ReadToolView
  if (name === "write" || name === "write_file") return WriteToolView
  if (name === "edit" || name === "edit_file") return EditToolView
  if (name === "grep" || name === "search_code") return GrepToolView
  if (name === "glob") return GlobToolView
  if (name === "list_files" || name === "ls") return ListFilesToolView
  if (name === "fetch" || name === "web_fetch") return FetchToolView
  if (name === "web_search") return WebSearchToolView
  if (name === "todo") return TodoToolView
  if (name === "subagent") return SubagentToolView
  return null
}

// ============================================================================
// BashToolView
// ============================================================================

function BashToolView(props: { call: ToolCall; expanded: boolean }) {
  const command = () => String(props.call.args.command ?? props.call.args.cmd ?? "")
  const resultLines = createMemo(() => (props.call.result ?? "").split("\n"))

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.bash}>{TOOL_ICONS.bash}</text>
        <text fg="white"> bash</text>
        <text fg="gray"> $ {command().slice(0, 80)}</text>
        <Show when={props.call.status === "completed"}>
          <text fg={props.call.success ? "green" : "red"}>
            {" "}{props.call.success ? "✓" : "✗"}
          </text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={resultLines().slice(0, 15)}>
            {(line) => <text fg="gray">{line}</text>}
          </For>
          <Show when={resultLines().length > 15}>
            <text fg="darkGray">... ({resultLines().length - 15} more lines)</text>
          </Show>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// ReadToolView
// ============================================================================

function ReadToolView(props: { call: ToolCall; expanded: boolean }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? "")
  const lines = createMemo(() => (props.call.result ?? "").split("\n"))

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.read}>{TOOL_ICONS.read}</text>
        <text fg="white"> read</text>
        <text fg="cyan"> {path().slice(0, 60)}</text>
        <Show when={props.call.status === "completed" && props.call.result}>
          <text fg="gray"> ({lines().length} lines)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={lines().slice(0, 10)}>
            {(line) => <text fg="gray">{line.slice(0, 120)}</text>}
          </For>
          <Show when={lines().length > 10}>
            <text fg="darkGray">... ({lines().length - 10} more lines)</text>
          </Show>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// WriteToolView
// ============================================================================

function WriteToolView(props: { call: ToolCall; expanded: boolean }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? "")
  const content = () => String(props.call.args.content ?? "")
  const bytes = createMemo(() => {
    const c = content()
    return c.length
  })

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.write}>{TOOL_ICONS.write}</text>
        <text fg="white"> write</text>
        <text fg="green"> {path().slice(0, 60)}</text>
        <Show when={props.call.status === "completed"}>
          <text fg="gray"> ({bytes()} bytes)</text>
          <text fg={props.call.success ? "green" : "red"}>
            {" "}{props.call.success ? "✓" : "✗"}
          </text>
        </Show>
      </box>
      <Show when={props.expanded && content()}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={content().split("\n").slice(0, 5)}>
            {(line) => <text fg="darkGray">{line.slice(0, 120)}</text>}
          </For>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// EditToolView
// ============================================================================

function EditToolView(props: { call: ToolCall; expanded: boolean }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? "")

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.edit}>{TOOL_ICONS.edit}</text>
        <text fg="white"> edit</text>
        <text fg="magenta"> {path().slice(0, 60)}</text>
        <Show when={props.call.status === "completed"}>
          <text fg={props.call.success ? "green" : "red"}>
            {" "}{props.call.success ? "✓" : "✗"}
          </text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg="gray">{props.call.result?.slice(0, 200)}</text>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// GrepToolView
// ============================================================================

function GrepToolView(props: { call: ToolCall; expanded: boolean }) {
  const pattern = () => String(props.call.args.pattern ?? props.call.args.query ?? "")
  const matches = createMemo(() => (props.call.result ?? "").split("\n").filter(Boolean))

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.grep}>{TOOL_ICONS.grep}</text>
        <text fg="white"> grep</text>
        <text fg="blue"> /{pattern().slice(0, 40)}/</text>
        <Show when={props.call.status === "completed" && props.call.result}>
          <text fg="gray"> ({matches().length} matches)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={matches().slice(0, 10)}>
            {(match) => <text fg="gray">{match.slice(0, 120)}</text>}
          </For>
          <Show when={matches().length > 10}>
            <text fg="darkGray">... ({matches().length - 10} more matches)</text>
          </Show>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// GlobToolView
// ============================================================================

function GlobToolView(props: { call: ToolCall; expanded: boolean }) {
  const pattern = () => String(props.call.args.pattern ?? "")
  const files = createMemo(() => (props.call.result ?? "").split("\n").filter(Boolean))

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.glob}>{TOOL_ICONS.glob}</text>
        <text fg="white"> glob</text>
        <text fg="blue"> {pattern().slice(0, 40)}</text>
        <Show when={props.call.status === "completed" && props.call.result}>
          <text fg="gray"> ({files().length} files)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={files().slice(0, 10)}>
            {(file) => <text fg="cyan">{file.slice(0, 120)}</text>}
          </For>
          <Show when={files().length > 10}>
            <text fg="darkGray">... ({files().length - 10} more files)</text>
          </Show>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// ListFilesToolView
// ============================================================================

function ListFilesToolView(props: { call: ToolCall; expanded: boolean }) {
  const path = () => String(props.call.args.path ?? props.call.args.directory ?? ".")
  const entries = createMemo(() => (props.call.result ?? "").split("\n").filter(Boolean))

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.ls}>{TOOL_ICONS.list_files}</text>
        <text fg="white"> ls</text>
        <text fg="cyan"> {path().slice(0, 60)}</text>
        <Show when={props.call.status === "completed" && props.call.result}>
          <text fg="gray"> ({entries().length} items)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={entries().slice(0, 15)}>
            {(entry) => <text fg="gray">{entry.slice(0, 120)}</text>}
          </For>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// FetchToolView
// ============================================================================

function FetchToolView(props: { call: ToolCall; expanded: boolean }) {
  const url = () => String(props.call.args.url ?? "")

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.fetch}>{TOOL_ICONS.fetch}</text>
        <text fg="white"> fetch</text>
        <text fg="cyan"> {url().slice(0, 60)}</text>
        <Show when={props.call.status === "completed"}>
          <text fg={props.call.success ? "green" : "red"}>
            {" "}{props.call.success ? "✓" : "✗"}
          </text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg="gray">{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// WebSearchToolView
// ============================================================================

function WebSearchToolView(props: { call: ToolCall; expanded: boolean }) {
  const query = () => String(props.call.args.query ?? "")

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.web_search}>{TOOL_ICONS.web_search}</text>
        <text fg="white"> search</text>
        <text fg="blue"> "{query().slice(0, 50)}"</text>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg="gray">{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// TodoToolView
// ============================================================================

function TodoToolView(props: { call: ToolCall; expanded: boolean }) {
  const todos = createMemo(() => {
    try {
      return JSON.parse(props.call.result ?? "[]") as Array<{ content: string; status: string }>
    } catch {
      return []
    }
  })
  const completed = createMemo(() => todos().filter((t) => t.status === "completed").length)

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.todo}>{TOOL_ICONS.todo}</text>
        <text fg="white"> todo</text>
        <Show when={props.call.status === "completed" && todos().length > 0}>
          <text fg="green"> {completed()}/{todos().length} done</text>
        </Show>
      </box>
      <Show when={props.expanded && todos().length > 0}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={todos()}>
            {(todo) => (
              <text fg={todo.status === "completed" ? "green" : todo.status === "in_progress" ? "yellow" : "gray"}>
                {todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "▸" : "○"} {todo.content.slice(0, 80)}
              </text>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// SubagentToolView
// ============================================================================

function SubagentToolView(props: { call: ToolCall; expanded: boolean }) {
  const task = () => String(props.call.args.task ?? props.call.args.prompt ?? "")

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={TOOL_COLORS.subagent}>{TOOL_ICONS.subagent}</text>
        <text fg="white"> subagent</text>
        <text fg="blue"> {task().slice(0, 50)}</text>
        <Show when={props.call.status === "completed"}>
          <text fg={props.call.success ? "green" : "red"}>
            {" "}{props.call.success ? "✓" : "✗"}
          </text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg="gray">{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  )
}

// ============================================================================
// DefaultToolView (fallback)
// ============================================================================

function DefaultToolView(props: { call: ToolCall; expanded: boolean }) {
  const icon = TOOL_ICONS[props.call.name.toLowerCase()] ?? "▸"
  const color = TOOL_COLORS[props.call.name.toLowerCase()] ?? "cyan"
  const STATUS_ICON: Record<string, string> = {
    running: "⏳",
    completed: "✓",
    failed: "✗",
    pending: "…",
  }

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={color}>{icon}</text>
        <text fg="white"> {props.call.name}</text>
        <Show when={props.call.status !== "pending"}>
          <text fg={props.call.success ? "green" : "yellow"}>
            {" "}{STATUS_ICON[props.call.status] ?? "…"}
          </text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg="gray">{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  )
}
