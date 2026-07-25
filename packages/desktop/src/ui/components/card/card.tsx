/**
 * Card 组件 — 通用卡片容器。
 *
 * 设计要点：
 * - variant: default/elevated/outlined/interactive（对齐 spec 变体约定）
 * - padding: none/sm/md/lg
 * - interactive 变体提供 hover 提升与焦点态，语义上可点击
 * - 通过 class 组合应用样式，CSS 变量驱动主题（与 button.css 一致）
 */

import { type Component, type JSX } from "solid-js"
import "./card.css"

/** Card 视觉变体。 */
export type CardVariant = "default" | "elevated" | "outlined" | "interactive"

/** Card 内边距。 */
export type CardPadding = "none" | "sm" | "md" | "lg"

/** Card 组件属性。 */
export interface CardProps {
  /** 视觉变体，默认 default。 */
  readonly variant?: CardVariant
  /** 内边距，默认 md。 */
  readonly padding?: CardPadding
  /** 子内容。 */
  readonly children?: JSX.Element
  /** 追加 class（与内部 class 合并）。 */
  readonly class?: string
  /** 点击回调（interactive 变体下生效）。 */
  readonly onClick?: () => void
}

/** 组合 Card 的 class 字符串。 */
function buildCardClass(variant: CardVariant, padding: CardPadding, extra?: string): string {
  return [
    "cp-card",
    `cp-card--${variant}`,
    padding !== "none" ? `cp-card--pad-${padding}` : null,
    extra,
  ]
    .filter(Boolean)
    .join(" ")
}

/**
 * 基础 Card 组件。
 *
 * @example
 * <Card variant="elevated" padding="lg">内容</Card>
 * <Card variant="interactive" onClick={() => open()}>可点击卡片</Card>
 */
export const Card: Component<CardProps> = (props) => {
  const variant = (): CardVariant => props.variant ?? "default"
  const padding = (): CardPadding => props.padding ?? "md"

  return (
    <div
      class={buildCardClass(variant(), padding(), props.class)}
      onClick={props.onClick}
      role={variant() === "interactive" && props.onClick ? "button" : undefined}
      tabIndex={variant() === "interactive" && props.onClick ? 0 : undefined}
    >
      {props.children}
    </div>
  )
}
