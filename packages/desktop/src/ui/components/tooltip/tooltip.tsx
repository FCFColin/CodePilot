/**
 * Tooltip 组件 — 悬浮提示（基于 @kobalte/core/tooltip）。
 *
 * 设计要点：
 * - 复用 Kobalte Tooltip 的 WAI-ARIA 模式（Trigger/Portal/Content/Arrow）
 * - open/defaultOpen/onOpenChange 受控与非受控
 * - openDelay/closeDelay 控制显示/隐藏延迟
 * - placement: top/right/bottom/left 及其变体
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { Show, type Component, type JSX } from "solid-js"
import { Tooltip as KobalteTooltip } from "@kobalte/core/tooltip"
import "./tooltip.css"

/** Tooltip 位置。 */
export type TooltipPlacement =
  | "top"
  | "top-start"
  | "top-end"
  | "right"
  | "right-start"
  | "right-end"
  | "bottom"
  | "bottom-start"
  | "bottom-end"
  | "left"
  | "left-start"
  | "left-end"

/** Tooltip 组件属性。 */
export interface TooltipProps {
  /** 受控打开状态。 */
  readonly open?: boolean
  /** 非受控默认打开。 */
  readonly defaultOpen?: boolean
  /** 打开/关闭变化回调。 */
  readonly onOpenChange?: (open: boolean) => void
  /** 显示延迟（毫秒），默认 500。 */
  readonly openDelay?: number
  /** 隐藏延迟（毫秒），默认 100。 */
  readonly closeDelay?: number
  /** 位置，默认 top。 */
  readonly placement?: TooltipPlacement
  /** 触发器内容。 */
  readonly children?: JSX.Element
  /** 提示内容。 */
  readonly content?: JSX.Element
  /** 是否显示箭头，默认 true。 */
  readonly withArrow?: boolean
  /** 禁用状态。 */
  readonly disabled?: boolean
  /** 追加 class。 */
  readonly class?: string
}

function buildTooltipClass(extra?: string): string {
  return ["cp-tooltip", extra].filter(Boolean).join(" ")
}

/**
 * 基础 Tooltip 组件。
 *
 * @example
 * <Tooltip content="保存修改" placement="top">
 *   <Button>保存</Button>
 * </Tooltip>
 */
export const Tooltip: Component<TooltipProps> = (props) => {
  const placement = (): TooltipPlacement => props.placement ?? "top"
  const openDelay = (): number => props.openDelay ?? 500
  const closeDelay = (): number => props.closeDelay ?? 100

  return (
    <KobalteTooltip
      open={props.open}
      defaultOpen={props.defaultOpen}
      onOpenChange={props.onOpenChange}
      openDelay={openDelay()}
      closeDelay={closeDelay()}
      placement={placement()}
      disabled={props.disabled}
    >
      <KobalteTooltip.Trigger class="cp-tooltip__trigger">
        {props.children}
      </KobalteTooltip.Trigger>
      <KobalteTooltip.Portal>
        <KobalteTooltip.Content class={buildTooltipClass(props.class)}>
          <Show when={props.content}>{props.content}</Show>
          <Show when={props.withArrow ?? true}>
            <KobalteTooltip.Arrow class="cp-tooltip__arrow" />
          </Show>
        </KobalteTooltip.Content>
      </KobalteTooltip.Portal>
    </KobalteTooltip>
  )
}
