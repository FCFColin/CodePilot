// components/ToolCallView.tsx - 工具调用展示
// 对应 OpenCode packages/tui/src/routes/session.tsx 中 tool call 渲染
// 设计: 显示工具名 + 参数 + 结果 (折叠/展开)
//
// T6.1 重构: 移除 globalThis 污染, 改为 SolidJS Context API
// - ToolCallProvider 在外层注入 tool call controller (addCall/updateCall)
// - useToolCallController() 通过 Context 读取 controller
// - 向后兼容: createToolCallController() 保留供测试/外部使用

import { createSignal, createContext, useContext, For, Show, createMemo, batch, type ParentProps } from "solid-js"

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly args: Record<string, unknown>
  readonly result?: string
  readonly success?: boolean
  readonly status: "pending" | "running" | "completed" | "failed"
}

export interface ToolCallViewProps {
  /** 工具调用列表 (默认为 signal 内部维护) */
  readonly toolCalls?: ReadonlyArray<ToolCall>
}

// ---------------------------------------------------------------------------
// ToolCallController Context (T6.1: 替代 globalThis.__codepilotToolCallView)
// ---------------------------------------------------------------------------

export interface ToolCallControllerValue {
  readonly addCall: (call: ToolCall) => void
  readonly updateCall: (id: string, updates: Partial<ToolCall>) => void
}

const ToolCallContext = createContext<ToolCallControllerValue>()

/**
 * ToolCallProvider: 在外层包裹, 提供 tool call controller 给内部组件消费。
 */
export function ToolCallProvider(props: ParentProps) {
  const [internalCalls, setInternalCalls] = createSignal<ToolCall[]>([])

  const controller: ToolCallControllerValue = {
    addCall: (call: ToolCall) =>
      batch(() => setInternalCalls((prev) => [...prev, call])),
    updateCall: (id: string, updates: Partial<ToolCall>) =>
      batch(() =>
        setInternalCalls((prev) =>
          prev.map((c) => (c.id === id ? { ...c, ...updates } : c)),
        ),
      ),
  }

  return (
    <ToolCallContext.Provider value={controller}>
      {props.children}
    </ToolCallContext.Provider>
  )
}

/**
 * useToolCallController: 获取 ToolCallProvider 注入的 controller。
 * 必须在 <ToolCallProvider> 内部调用, 否则抛错。
 */
export function useToolCallController(): ToolCallControllerValue {
  const value = useContext(ToolCallContext)
  if (!value) {
    throw new Error("useToolCallController must be used within a <ToolCallProvider>")
  }
  return value
}

// ---------------------------------------------------------------------------
// ToolCallView 组件
// ---------------------------------------------------------------------------

export function ToolCallView(props: ToolCallViewProps = {}) {
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set())
  const [internalCalls, setInternalCalls] = createSignal<ToolCall[]>([])

  const toolCalls = createMemo(() => props.toolCalls ?? internalCalls())

  const STATUS_COLOR: Record<string, string> = {
    completed: "green",
    failed: "red",
    running: "yellow",
  }
  const STATUS_ICON: Record<string, string> = {
    running: "⏳",
    completed: "✓",
    failed: "✗",
  }

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const addCall = (call: ToolCall) => {
    batch(() => {
      setInternalCalls((prev) => [...prev, call])
    })
  }

  const updateCall = (id: string, updates: Partial<ToolCall>) => {
    batch(() => {
      setInternalCalls((prev) =>
        prev.map((c) => (c.id === id ? { ...c, ...updates } : c)),
      )
    })
  }

  return (
    <Show when={toolCalls().length > 0}>
      <box flexDirection="column" borderStyle="single" borderColor="yellow" paddingX={1}>
        <For each={toolCalls()}>
          {(call) => (
            <box flexDirection="column">
              <box flexDirection="row">
                <text
                  fg={STATUS_COLOR[call.status] ?? "white"}
                  onMouseDown={() => toggleExpand(call.id)}
                >
                  {STATUS_ICON[call.status] ?? "…"}{" "}
                  {call.name}({formatArgs(call.args)})
                </text>
              </box>
              <Show when={expanded().has(call.id) && call.result}>
                <box flexDirection="column" paddingLeft={2}>
                  <text fg={call.success ? "green" : "red"} bg="black">
                    {call.result}
                  </text>
                </box>
              </Show>
            </box>
          )}
        </For>
      </box>
    </Show>
  )
}

/** 格式化工具参数 */
export function formatArgs(args: Record<string, unknown>): string {
  if (!args || Object.keys(args).length === 0) return ""
  const parts: string[] = []
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string") {
      const display = value.length <= 40 ? value : value.slice(0, 37) + "..."
      parts.push(`${key}="${display}"`)
    } else if (typeof value === "number" || typeof value === "boolean") {
      parts.push(`${key}=${value}`)
    } else if (value === null || value === undefined) {
      parts.push(`${key}=None`)
    } else {
      const json = JSON.stringify(value)
      const display = json.length <= 60 ? json : json.slice(0, 57) + "..."
      parts.push(`${key}=${display}`)
    }
  }
  return parts.join(", ")
}

/** 控制器 (用于测试) */
export function createToolCallController() {
  const [calls, setCalls] = createSignal<ToolCall[]>([])
  return {
    calls,
    add: (call: ToolCall) => setCalls((prev) => [...prev, call]),
    update: (id: string, updates: Partial<ToolCall>) =>
      setCalls((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c))),
    remove: (id: string) => setCalls((prev) => prev.filter((c) => c.id !== id)),
    clear: () => setCalls([]),
  }
}

export type ToolCallController = ReturnType<typeof createToolCallController>
