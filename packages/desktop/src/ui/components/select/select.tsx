/**
 * Select 组件 — 下拉选择（基于 @kobalte/core/select）。
 *
 * 设计要点：
 * - 复用 Kobalte Select 的 WAI-ARIA Listbox 模式（Trigger/Value/Icon/Portal/Content/Listbox/Item）
 * - options 接收 SelectOption[]，由 optionValue/optionTextValue/optionDisabled 提取字段
 * - value/defaultValue/onChange 受控与非受控
 * - size: sm | md | lg
 * - placeholder / disabled / aria-label
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { type Component } from "solid-js"
import { Select as KobalteSelect } from "@kobalte/core/select"
import "./select.css"

/** Select 选项定义。 */
export interface SelectOption {
  /** 选项值（必须唯一）。 */
  readonly value: string
  /** 展示标签。 */
  readonly label: string
  /** 是否禁用。 */
  readonly disabled?: boolean
}

/** Select 尺寸。 */
export type SelectSize = "sm" | "md" | "lg"

/** Select 组件属性。 */
export interface SelectProps {
  /** 受控当前值。 */
  readonly value?: string
  /** 非受控默认值。 */
  readonly defaultValue?: string
  /** 值变化回调。 */
  readonly onChange?: (value: string) => void
  /** 选项列表。 */
  readonly options: readonly SelectOption[]
  /** 占位文本。 */
  readonly placeholder?: string
  /** 尺寸，默认 md。 */
  readonly size?: SelectSize
  /** 全局禁用。 */
  readonly disabled?: boolean
  /** 无障碍标签。 */
  readonly ariaLabel?: string
  /** 追加 class。 */
  readonly class?: string
}

function buildSelectClass(size: SelectSize, extra?: string): string {
  return ["cp-select", `cp-select--${size}`, extra].filter(Boolean).join(" ")
}

/**
 * 基础 Select 组件。
 *
 * @example
 * <Select
 *   options={[
 *     { value: "apple", label: "苹果" },
 *     { value: "banana", label: "香蕉", disabled: true },
 *   ]}
 *   placeholder="选择水果"
 *   onChange={(v) => console.log(v)}
 * />
 */
export const Select: Component<SelectProps> = (props) => {
  const size = (): SelectSize => props.size ?? "md"

  // 本组件对外暴露 string 形式的 value/onChange，而 Kobalte Select<Option>
  // 以完整 Option 对象作为 value/onChange 载荷，这里在两者间做转换。
  const findOption = (value: string | undefined): SelectOption | undefined =>
    value === undefined ? undefined : props.options.find((o) => o.value === value)

  return (
    <KobalteSelect<SelectOption>
      class={buildSelectClass(size(), props.class)}
      options={props.options as SelectOption[]}
      optionValue={(option) => option.value}
      optionTextValue={(option) => option.label}
      optionDisabled={(option) => option.disabled ?? false}
      value={findOption(props.value)}
      defaultValue={findOption(props.defaultValue)}
      onChange={(option: SelectOption | null) => {
        if (option !== null) props.onChange?.(option.value)
      }}
      placeholder={props.placeholder}
      disabled={props.disabled}
      aria-label={props.ariaLabel}
      itemComponent={(itemProps) => (
        <KobalteSelect.Item item={itemProps.item} class="cp-select__item">
          <KobalteSelect.ItemLabel class="cp-select__item-label">
            {itemProps.item.rawValue.label}
          </KobalteSelect.ItemLabel>
          <KobalteSelect.ItemIndicator class="cp-select__item-indicator">
            ✓
          </KobalteSelect.ItemIndicator>
        </KobalteSelect.Item>
      )}
    >
      <KobalteSelect.Trigger class="cp-select__trigger" aria-label={props.ariaLabel}>
        <KobalteSelect.Value<SelectOption>>
          {(state: { selectedOption: () => SelectOption | undefined }) =>
            state.selectedOption()?.label ?? props.placeholder ?? ""}
        </KobalteSelect.Value>
        <KobalteSelect.Icon class="cp-select__icon">
          <svg width="0.75rem" height="0.75rem" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 4l4 4 4-4" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </KobalteSelect.Icon>
      </KobalteSelect.Trigger>
      <KobalteSelect.Portal>
        <KobalteSelect.Content class="cp-select__content">
          <KobalteSelect.Listbox class="cp-select__listbox" />
        </KobalteSelect.Content>
      </KobalteSelect.Portal>
    </KobalteSelect>
  )
}
