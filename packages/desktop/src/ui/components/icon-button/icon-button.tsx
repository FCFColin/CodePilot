/**
 * IconButton 组件 — 图标按钮（基于 @kobalte/core Polymorphic Button）。
 *
 * 设计要点：
 * - 复用 @kobalte/core/button 的无障碍能力（焦点/键盘/disabled 语义）
 * - variant: default/ghost/outline
 * - size: sm/md/lg（方形按钮，等宽高）
 * - loading: 显示 Spinner 并禁用交互
 * - 通过 aria-label 提供无障碍名称（图标按钮必需，由消费者经 ...others 透传）
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { Show, splitProps, type Component, type JSX } from "solid-js"
import { Button as KobalteButton, type ButtonRootProps } from "@kobalte/core/button"
import { Spinner } from "../spinner"
import "./icon-button.css"

/** IconButton 视觉变体。 */
export type IconButtonVariant = "default" | "ghost" | "outline"

/** IconButton 尺寸。 */
export type IconButtonSize = "sm" | "md" | "lg"

/** IconButton 组件属性。 */
export interface IconButtonProps extends ButtonRootProps {
  /** 视觉变体，默认 default。 */
  readonly variant?: IconButtonVariant
  /** 尺寸，默认 md。 */
  readonly size?: IconButtonSize
  /** 禁用状态。 */
  readonly disabled?: boolean
  /** 加载状态（显示 Spinner 并禁用）。 */
  readonly loading?: boolean
  /** 点击回调。 */
  readonly onClick?: () => void
  /** 图标内容。 */
  readonly children?: JSX.Element
  /** 追加 class。 */
  readonly class?: string
}

/** 组合 IconButton 的 class 字符串。 */
function buildIconButtonClass(
  variant: IconButtonVariant,
  size: IconButtonSize,
  extra?: string,
): string {
  return ["cp-icon-button", `cp-icon-button--${variant}`, `cp-icon-button--${size}`, extra]
    .filter(Boolean)
    .join(" ")
}

/**
 * 基础 IconButton 组件。
 *
 * @example
 * <IconButton variant="ghost" size="md" aria-label="设置" onClick={() => openSettings()}>
 *   <GearIcon />
 * </IconButton>
 */
export const IconButton: Component<IconButtonProps> = (props) => {
  const [local, others] = splitProps(props, [
    "variant",
    "size",
    "disabled",
    "loading",
    "onClick",
    "children",
    "class",
  ])

  const variant = (): IconButtonVariant => local.variant ?? "default"
  const size = (): IconButtonSize => local.size ?? "md"

  return (
    <KobalteButton
      class={buildIconButtonClass(variant(), size(), local.class)}
      disabled={local.disabled || local.loading}
      onClick={local.onClick}
      {...others}
    >
      <Show when={local.loading} fallback={local.children}>
        <Spinner size={size()} />
      </Show>
    </KobalteButton>
  )
}
