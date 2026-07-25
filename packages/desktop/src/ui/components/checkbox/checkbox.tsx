/**
 * Checkbox 组件 — 复选框（基于 @kobalte/core/checkbox）。
 *
 * 设计要点：
 * - 复用 Kobalte Checkbox 的无障碍能力（原生 input + ARIA）
 * - checked/defaultChecked/onChange 支持受控与非受控
 * - indeterminate 半选态，disabled 禁用态
 * - label 作为 Checkbox.Label 渲染，与控件语义关联
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { Show, type Component, type JSX } from "solid-js"
import { Checkbox as KobalteCheckbox } from "@kobalte/core/checkbox"
import "./checkbox.css"

/** Checkbox 组件属性。 */
export interface CheckboxProps {
  /** 受控选中状态。 */
  readonly checked?: boolean
  /** 非受控默认选中状态。 */
  readonly defaultChecked?: boolean
  /** 半选状态。 */
  readonly indeterminate?: boolean
  /** 禁用状态。 */
  readonly disabled?: boolean
  /** 选中状态变化回调。 */
  readonly onChange?: (checked: boolean) => void
  /** 标签内容。 */
  readonly label?: JSX.Element
  /** 表单字段名。 */
  readonly name?: string
  /** 追加 class。 */
  readonly class?: string
}

function buildCheckboxClass(extra?: string): string {
  return ["cp-checkbox", extra].filter(Boolean).join(" ")
}

/**
 * 基础 Checkbox 组件。
 *
 * @example
 * <Checkbox checked={agreed()} onChange={setAgreed} label="同意条款" />
 * <Checkbox indeterminate label="部分选中" />
 */
export const Checkbox: Component<CheckboxProps> = (props) => {
  return (
    <KobalteCheckbox
      class={buildCheckboxClass(props.class)}
      checked={props.checked}
      defaultChecked={props.defaultChecked}
      indeterminate={props.indeterminate}
      disabled={props.disabled}
      onChange={props.onChange}
      name={props.name}
    >
      <KobalteCheckbox.Input />
      <KobalteCheckbox.Control class="cp-checkbox__control">
        <KobalteCheckbox.Indicator class="cp-checkbox__indicator">
          <Show when={props.indeterminate} fallback={<span class="cp-checkbox__check">✓</span>}>
            <span class="cp-checkbox__dash">−</span>
          </Show>
        </KobalteCheckbox.Indicator>
      </KobalteCheckbox.Control>
      <Show when={props.label}>
        <KobalteCheckbox.Label class="cp-checkbox__label">{props.label}</KobalteCheckbox.Label>
      </Show>
    </KobalteCheckbox>
  )
}
