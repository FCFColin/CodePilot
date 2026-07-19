// tool-call-card/index.tsx — 工具调用可视化卡片 (P1-3 迁移自 desktop)
//
// 显示: 工具名 + 参数 (JSON) + 状态 (运行中/完成/失败) + 输出
// 交互: 点击头部可折叠/展开参数与输出
// 状态图标: running (spinner) / completed (✓) / failed (✗)
//
// 纯 SolidJS 组件, 不依赖 Electron API 或 desktop 特有 context。
// 使用 @codepilot/shared 共享类型 (ToolCallInfo) 和工具函数 (formatArgs/truncateOutput/STATUS_ICON/STATUS_LABEL)。

import { createSignal, Show, type Component } from "solid-js"
import type { ToolCallInfo } from "@codepilot/shared"
import {
  formatArgs,
  truncateOutput,
  STATUS_ICON,
  STATUS_LABEL,
} from "@codepilot/shared"

export interface ToolCallCardProps {
  readonly toolCall: ToolCallInfo
}

export const ToolCallCard: Component<ToolCallCardProps> = (props) => {
  const [expanded, setExpanded] = createSignal(true)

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
