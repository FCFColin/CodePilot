/**
 * Spinner 组件 — 加载指示器。
 *
 * 设计要点：
 * - size: sm/md/lg
 * - variant: default（环形旋转）/ dots（三点跳动）/ bars（条形波动）
 * - 可访问性：渲染时附带 aria-label，role="status"
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { For, type Component } from "solid-js"
import "./spinner.css"

/** Spinner 尺寸。 */
export type SpinnerSize = "sm" | "md" | "lg"

/** Spinner 视觉变体。 */
export type SpinnerVariant = "default" | "dots" | "bars"

/** Spinner 组件属性。 */
export interface SpinnerProps {
  /** 尺寸，默认 md。 */
  readonly size?: SpinnerSize
  /** 视觉变体，默认 default。 */
  readonly variant?: SpinnerVariant
  /** 无障碍标签，默认 "Loading"。 */
  readonly label?: string
  /** 追加 class。 */
  readonly class?: string
}

function buildSpinnerClass(size: SpinnerSize, variant: SpinnerVariant, extra?: string): string {
  return ["cp-spinner", `cp-spinner--${variant}`, `cp-spinner--${size}`, extra]
    .filter(Boolean)
    .join(" ")
}

/**
 * 基础 Spinner 组件。
 *
 * @example
 * <Spinner size="md" />
 * <Spinner variant="dots" label="正在加载会话" />
 */
export const Spinner: Component<SpinnerProps> = (props) => {
  const size = (): SpinnerSize => props.size ?? "md"
  const variant = (): SpinnerVariant => props.variant ?? "default"
  const label = (): string => props.label ?? "Loading"

  return (
    <span
      class={buildSpinnerClass(size(), variant(), props.class)}
      role="status"
      aria-label={label()}
    >
      {variant() === "default" && <span class="cp-spinner__ring" />}
      {variant() === "dots" && (
        <For each={[0, 1, 2]}>{(i) => <span class="cp-spinner__dot" style={{ "animation-delay": `${i * 0.16}s` }} />}</For>
      )}
      {variant() === "bars" && (
        <For each={[0, 1, 2, 3]}>{(i) => <span class="cp-spinner__bar" style={{ "animation-delay": `${i * 0.12}s` }} />}</For>
      )}
    </span>
  )
}
