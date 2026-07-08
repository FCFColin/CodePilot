// components/ToolCallCard.tsx — 工具调用可视化卡片 (P1-6.4)
//
// 显示: 工具名 + 参数 (JSON) + 状态 (运行中/完成/失败) + 输出
// 交互: 点击头部可折叠/展开参数与输出
// 状态图标: running (spinner) / completed (✓) / failed (✗)

import { createSignal, Show, type Component } from "solid-js"
import type { ToolCallInfo } from "../context/Agent"

export interface ToolCallCardProps {
  readonly toolCall: ToolCallInfo
}

const STATUS_ICON: Record<ToolCallInfo["status"], string> = {
  running: "⏳",
  completed: "✓",
  failed: "✗",
}

const STATUS_LABEL: Record<ToolCallInfo["status"], string> = {
  running: "运行中",
  completed: "完成",
  failed: "失败",
}

/** 格式化工具参数为 JSON 字符串 (缩进 2 空格, 截断超长值) */
function formatArgs(args: Record<string, unknown>): string {
  if (!args || Object.keys(args).length === 0) return ""
  try {
    return JSON.stringify(args, null, 2)
  } catch {
    return String(args)
  }
}

/** 截断超长输出 (避免单条结果撑爆卡片) */
function truncateOutput(text: string, max = 2000): string {
  if (text.length <= max) return text
  return text.slice(0, max) + `\n…(已截断, 共 ${text.length} 字符)`
}

export const ToolCallCard: Component<ToolCallCardProps> = (props) => {
  const [expanded, setExpanded] = createSignal(true)

  // 运行中时默认展开, 完成后默认折叠 (首次完成时折叠)
  let wasRunning = props.toolCall.status === "running"
  if (!wasRunning) {
    // 已完成的消息默认折叠参数, 但保留输出可见性切换
    // 这里保持简单: 默认展开
  }

  const toggle = () => setExpanded((v) => !v)

  return (
    <div
      class="tool-card"
      classList={{
        "tool-card--running": props.toolCall.status === "running",
        "tool-card--completed": props.toolCall.status === "completed",
        "tool-card--failed": props.toolCall.status === "failed",
      }}
    >
      <button
        type="button"
        class="tool-card__header"
        onClick={toggle}
        aria-expanded={expanded()}
      >
        <span
          class="tool-card__icon"
          classList={{
            "tool-card__icon--spin": props.toolCall.status === "running",
          }}
          aria-hidden="true"
        >
          {STATUS_ICON[props.toolCall.status]}
        </span>
        <span class="tool-card__name">{props.toolCall.name}</span>
        <span class="tool-card__status">{STATUS_LABEL[props.toolCall.status]}</span>
        <span class="tool-card__chevron" aria-hidden="true">
          {expanded() ? "▾" : "▸"}
        </span>
      </button>

      <Show when={expanded()}>
        <div class="tool-card__body">
          <Show when={formatArgs(props.toolCall.args)}>
            <div class="tool-card__section">
              <div class="tool-card__section-label">参数</div>
              <pre class="tool-card__code">{formatArgs(props.toolCall.args)}</pre>
            </div>
          </Show>
          <Show when={props.toolCall.output !== undefined}>
            <div class="tool-card__section">
              <div class="tool-card__section-label">输出</div>
              <pre
                class="tool-card__code"
                classList={{ "tool-card__code--error": props.toolCall.status === "failed" }}
              >
                {truncateOutput(props.toolCall.output ?? "")}
              </pre>
            </div>
          </Show>
          <Show
            when={props.toolCall.status === "running"}
            fallback={null}
          >
            <div class="tool-card__pending">等待结果…</div>
          </Show>
        </div>
      </Show>
    </div>
  )
}
