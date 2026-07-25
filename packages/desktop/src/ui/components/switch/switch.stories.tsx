/**
 * Switch 组件故事（覆盖 checked/disabled/loading/label 场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import { createSignal, type Component } from "solid-js"
import type { Meta, StoryObj } from "@storybook/solid"
import { Switch } from "./switch"

const meta = {
  title: "Components/Switch",
  component: Switch,
  tags: ["autodocs"],
  argTypes: {
    checked: { control: "boolean", description: "受控选中状态" },
    disabled: { control: "boolean", description: "禁用状态" },
    loading: { control: "boolean", description: "加载状态" },
    label: { control: "text", description: "标签" },
    onChange: { action: "changed", description: "变化回调" },
  },
  args: { label: "启用通知" },
} satisfies Meta<typeof Switch>

export default meta
type Story = StoryObj<typeof meta>

/** 受控开关示例。 */
const Controlled: Component = () => {
  const [on, setOn] = createSignal(false)
  return <Switch checked={on()} onChange={setOn} label="启用通知" />
}

/** 默认（受控交互）。 */
export const Default: Story = {
  render: () => <Controlled />,
}

/** 带标签的默认选中。 */
export const WithLabel: Story = {
  args: { defaultChecked: true, label: "自动保存" },
}

/** 禁用状态。 */
export const Disabled: Story = {
  args: { disabled: true, defaultChecked: true, label: "不可更改" },
}

/** 加载状态。 */
export const Loading: Story = {
  args: { loading: true, defaultChecked: false, label: "同步中..." },
}
