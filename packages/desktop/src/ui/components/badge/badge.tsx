/**
 * Badge 组件 — 徽章/计数标记。
 *
 * 设计要点：
 * - color: default/primary/success/warning/danger
 * - dot: 显示左侧小圆点（状态徽章）
 * - count: 数值徽章，超过 max 截断为 `${max}+`
 * - size: sm/md
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { Show, type Component, type JSX } from "solid-js"
import "./badge.css"

/** Badge 颜色。 */
export type BadgeColor = "default" | "primary" | "success" | "warning" | "danger"

/** Badge 尺寸。 */
export type BadgeSize = "sm" | "md"

/** Badge 组件属性。 */
export interface BadgeProps {
  /** 颜色，默认 default。 */
  readonly color?: BadgeColor
  /** 尺寸，默认 md。 */
  readonly size?: BadgeSize
  /** 显示左侧状态点。 */
  readonly dot?: boolean
  /** 数值徽章；与 max 配合可截断。 */
  readonly count?: number
  /** 数值截断上限，超过显示 `${max}+`。默认 99。 */
  readonly max?: number
  /** 文本内容（与 count 二选一）。 */
  readonly children?: JSX.Element
  /** 追加 class。 */
  readonly class?: string
}

function buildBadgeClass(color: BadgeColor, size: BadgeSize, dot: boolean, extra?: string): string {
  return [
    "cp-badge",
    `cp-badge--${color}`,
    `cp-badge--${size}`,
    dot ? "cp-badge--dot" : null,
    extra,
  ]
    .filter(Boolean)
    .join(" ")
}

/** 格式化 count 显示文本。 */
function formatCount(count: number | undefined, max: number): string | null {
  if (count === undefined) return null
  if (count > max) return `${max}+`
  return String(count)
}

/**
 * 基础 Badge 组件。
 *
 * @example
 * <Badge color="success" dot>运行中</Badge>
 * <Badge color="danger" count={120} max={99} />
 */
export const Badge: Component<BadgeProps> = (props) => {
  const color = (): BadgeColor => props.color ?? "default"
  const size = (): BadgeSize => props.size ?? "md"
  const max = (): number => props.max ?? 99
  const text = (): string | null => formatCount(props.count, max())

  return (
    <span class={buildBadgeClass(color(), size(), Boolean(props.dot), props.class)}>
      <Show when={props.dot}>
        <span class="cp-badge__dot" />
      </Show>
      <Show when={text() !== null} fallback={props.children}>
        {text()}
      </Show>
    </span>
  )
}
