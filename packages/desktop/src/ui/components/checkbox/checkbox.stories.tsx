/**
 * Checkbox 组件故事（覆盖 checked / indeterminate / disabled / label 场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import { createSignal, type Component } from "solid-js"
import type { Meta, StoryObj } from "@storybook/solid"
import { Checkbox } from "./checkbox"

const meta = {
  title: "Components/Checkbox",
  component: Checkbox,
  tags: ["autodocs"],
  argTypes: {
    checked: { control: "boolean", description: "受控选中状态" },
    defaultChecked: { control: "boolean", description: "非受控默认选中" },
    indeterminate: { control: "boolean", description: "半选状态" },
    disabled: { control: "boolean", description: "禁用状态" },
    label: { control: "text", description: "标签内容" },
    onChange: { action: "changed", description: "变化回调" },
  },
  args: { label: "同意条款" },
} satisfies Meta<typeof Checkbox>

export default meta
type Story = StoryObj<typeof meta>

/** 受控复选框示例。 */
const Controlled: Component = () => {
  const [checked, setChecked] = createSignal(false)
  return <Checkbox checked={checked()} onChange={setChecked} label="订阅周报" />
}

/** 默认（受控交互）。 */
export const Default: Story = {
  render: () => <Controlled />,
}

/** 默认选中。 */
export const Checked: Story = {
  args: { defaultChecked: true, label: "已选中" },
}

/** 半选状态。 */
export const Indeterminate: Story = {
  args: { indeterminate: true, label: "部分选中" },
}

/** 禁用状态。 */
export const Disabled: Story = {
  args: { disabled: true, defaultChecked: true, label: "不可更改" },
}

/** 带标签的默认态。 */
export const WithLabel: Story = {
  args: { label: "我已阅读并同意服务条款" },
}
