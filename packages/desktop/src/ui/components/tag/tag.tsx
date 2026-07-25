/**
 * Tag 组件 — 标签/标记。
 *
 * 设计要点：
 * - color: default/primary/success/warning/danger
 * - size: sm/md
 * - closable: 显示关闭按钮，点击触发 onClose
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { Show, type Component, type JSX } from "solid-js"
import "./tag.css"

/** Tag 颜色。 */
export type TagColor = "default" | "primary" | "success" | "warning" | "danger"

/** Tag 尺寸。 */
export type TagSize = "sm" | "md"

/** Tag 组件属性。 */
export interface TagProps {
  /** 颜色，默认 default。 */
  readonly color?: TagColor
  /** 尺寸，默认 md。 */
  readonly size?: TagSize
  /** 是否可关闭（显示关闭按钮）。 */
  readonly closable?: boolean
  /** 关闭回调。 */
  readonly onClose?: () => void
  /** 子内容。 */
  readonly children?: JSX.Element
  /** 追加 class。 */
  readonly class?: string
}

function buildTagClass(color: TagColor, size: TagSize, extra?: string): string {
  return ["cp-tag", `cp-tag--${color}`, `cp-tag--${size}`, extra].filter(Boolean).join(" ")
}

/**
 * 基础 Tag 组件。
 *
 * @example
 * <Tag color="primary">TypeScript</Tag>
 * <Tag color="success" closable onClose={() => remove()}>已通过</Tag>
 */
export const Tag: Component<TagProps> = (props) => {
  const color = (): TagColor => props.color ?? "default"
  const size = (): TagSize => props.size ?? "md"

  return (
    <span class={buildTagClass(color(), size(), props.class)}>
      <span class="cp-tag__content">{props.children}</span>
      <Show when={props.closable}>
        <button
          type="button"
          class="cp-tag__close"
          aria-label="关闭标签"
          onClick={props.onClose}
        >
          ×
        </button>
      </Show>
    </span>
  )
}
