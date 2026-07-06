// components/ToolCallView.tsx - 工具调用展示
// 对应 OpenCode packages/tui/src/routes/session.tsx 中 tool call 渲染
// 设计: 显示工具名 + 参数 + 结果 (折叠/展开)

import { createSignal, For, Show, createMemo, batch } from "solid-js"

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

export function ToolCallView(props: ToolCallViewProps = {}) {
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set())
  const [internalCalls, setInternalCalls] = createSignal<ToolCall[]>([])

  const toolCalls = createMemo(() => props.toolCalls ?? internalCalls())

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

  // 暴露给外部 (用于测试)
  if (typeof globalThis !== "undefined") {
    const g = globalThis as unknown as {
      __codepilotToolCallView?: { addCall: typeof addCall; updateCall: typeof updateCall }
    }
    g.__codepilotToolCallView = { addCall, updateCall }
  }

  return (
    <Show when={toolCalls().length > 0}>
      <box flexDirection="column" border="single" borderColor="yellow" paddingX={1}>
        <For each={toolCalls()}>
          {(call) => (
            <box flexDirection="column">
              <box flexDirection="row">
                <text
                  color={
                    call.status === "completed"
                      ? "green"
                      : call.status === "failed"
                        ? "red"
                        : call.status === "running"
                          ? "yellow"
                          : "dim"
                  }
                  onClick={() => toggleExpand(call.id)}
                >
                  {call.status === "running" ? "⏳" : call.status === "completed" ? "✓" : call.status === "failed" ? "✗" : "…"}{" "}
                  {call.name}({formatArgs(call.args)})
                </text>
              </box>
              <Show when={expanded().has(call.id) && call.result}>
                <box flexDirection="column" paddingLeft={2}>
                  <text color={call.success ? "green" : "red"} backgroundColor="black">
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

/** 格式化工具参数 (与 legacy-ui panels.ts formatArguments 对齐) */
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
