/**
 * Switch 组件 — 开关（基于 @kobalte/core/switch）。
 *
 * 设计要点：
 * - 复用 Kobalte Switch 的无障碍能力（原生 input + ARIA switch 模式）
 * - checked/defaultChecked/onChange 支持受控与非受控
 * - disabled/loading 禁用交互；loading 在控件内显示 Spinner
 * - 通过 class 组合应用样式，CSS 变量驱动主题（与 button.css 一致）
 */

import { Show, type Component, type JSX } from "solid-js"
import { Switch as KobalteSwitch } from "@kobalte/core/switch"
import { Spinner } from "../spinner"
import "./switch.css"

/** Switch 组件属性。 */
export interface SwitchProps {
  /** 受控选中状态。 */
  readonly checked?: boolean
  /** 非受控默认选中状态。 */
  readonly defaultChecked?: boolean
  /** 禁用状态。 */
  readonly disabled?: boolean
  /** 加载状态（禁用交互并显示 Spinner）。 */
  readonly loading?: boolean
  /** 选中状态变化回调。 */
  readonly onChange?: (checked: boolean) => void
  /** 标签内容。 */
  readonly label?: JSX.Element
  /** 表单字段名。 */
  readonly name?: string
  /** 追加 class。 */
  readonly class?: string
}

function buildSwitchClass(loading: boolean, extra?: string): string {
  return ["cp-switch", loading ? "cp-switch--loading" : null, extra].filter(Boolean).join(" ")
}

/**
 * 基础 Switch 组件。
 *
 * @example
 * <Switch checked={on()} onChange={setOn} label="启用通知" />
 */
export const Switch: Component<SwitchProps> = (props) => {
  return (
    <KobalteSwitch
      class={buildSwitchClass(Boolean(props.loading), props.class)}
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      disabled={props.disabled || props.loading}
      onChange={props.onChange}
      name={props.name}
    >
      <KobalteSwitch.Input />
      <KobalteSwitch.Control class="cp-switch__control">
        <Show when={props.loading}>
          <Spinner size="sm" class="cp-switch__spinner" />
        </Show>
        <KobalteSwitch.Thumb class="cp-switch__thumb" />
      </KobalteSwitch.Control>
      <Show when={props.label}>
        <KobalteSwitch.Label class="cp-switch__label">{props.label}</KobalteSwitch.Label>
      </Show>
    </KobalteSwitch>
  )
}
