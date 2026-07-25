/**
 * Select 组件故事（覆盖默认/受控/尺寸/禁用项/占位符场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import { createSignal, type Component } from "solid-js"
import type { Meta, StoryObj } from "@storybook/solid"
import { Select, type SelectOption } from "./select"

const fruits: readonly SelectOption[] = [
  { value: "apple", label: "苹果" },
  { value: "banana", label: "香蕉" },
  { value: "blueberry", label: "蓝莓" },
  { value: "grapes", label: "葡萄", disabled: true },
  { value: "pineapple", label: "菠萝" },
]

const meta = {
  title: "Components/Select",
  component: Select,
  tags: ["autodocs"],
  argTypes: {
    size: { control: "select", options: ["sm", "md", "lg"], description: "尺寸" },
    disabled: { control: "boolean", description: "全局禁用" },
    placeholder: { control: "text", description: "占位文本" },
    onChange: { action: "changed", description: "值变化回调" },
  },
  args: {
    options: fruits as SelectOption[],
    placeholder: "选择水果",
    size: "md",
  },
} satisfies Meta<typeof Select>

export default meta
type Story = StoryObj<typeof meta>

/** 默认（带占位符）。 */
export const Default: Story = {
  args: { placeholder: "选择水果", options: fruits as SelectOption[] },
}

/** 默认值。 */
export const WithDefaultValue: Story = {
  args: { defaultValue: "blueberry", options: fruits as SelectOption[] },
}

/** 受控示例。 */
const Controlled: Component = () => {
  const [value, setValue] = createSignal<string>("apple")
  return (
    <div style={{ display: "flex", "flex-direction": "column", gap: "0.5rem" }}>
      <Select
        value={value()}
        onChange={setValue}
        options={fruits as SelectOption[]}
        placeholder="选择水果"
      />
      <p style={{ "font-size": "0.875rem" }}>当前选择：{value() ?? "（未选择）"}</p>
    </div>
  )
}

export const ControlledValue: Story = {
  render: () => <Controlled />,
}

/** 尺寸对比。 */
export const Sizes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "0.75rem", "align-items": "center", "flex-wrap": "wrap" }}>
      <Select size="sm" options={fruits as SelectOption[]} placeholder="小尺寸" />
      <Select size="md" options={fruits as SelectOption[]} placeholder="中尺寸" />
      <Select size="lg" options={fruits as SelectOption[]} placeholder="大尺寸" />
    </div>
  ),
}

/** 带禁用项。 */
export const WithDisabledOption: Story = {
  render: () => (
    <Select
      options={fruits as SelectOption[]}
      placeholder="尝试选择葡萄"
      defaultValue="apple"
    />
  ),
}

/** 全局禁用。 */
export const Disabled: Story = {
  args: {
    disabled: true,
    defaultValue: "apple",
    options: fruits as SelectOption[],
  },
}
