/**
 * Tabs 组件故事（覆盖默认值/受控/方向/激活模式/禁用场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import { createSignal, type Component, type JSX } from "solid-js"
import type { Meta, StoryObj } from "@storybook/solid"
import { Tabs, type TabItem } from "./tabs"

const baseItems: readonly TabItem[] = [
  { value: "profile", label: "Profile", content: "Profile details" },
  { value: "dashboard", label: "Dashboard", content: "Dashboard details" },
  { value: "settings", label: "Settings", content: "Settings details" },
  { value: "contact", label: "Contact", content: "Contact details" },
]

const meta = {
  title: "Components/Tabs",
  component: Tabs,
  tags: ["autodocs"],
  argTypes: {
    orientation: {
      control: "select",
      options: ["horizontal", "vertical"],
      description: "方向",
    },
    activationMode: {
      control: "select",
      options: ["automatic", "manual"],
      description: "激活模式",
    },
    disabled: { control: "boolean", description: "全局禁用" },
    onChange: { action: "changed", description: "值变化回调" },
  },
  args: { items: baseItems as TabItem[], defaultValue: "dashboard" },
} satisfies Meta<typeof Tabs>

export default meta
type Story = StoryObj<typeof meta>

/** 默认（带 defaultValue）。 */
export const Default: Story = {
  args: { defaultValue: "dashboard", items: baseItems as TabItem[] },
}

/** 受控示例。 */
const Controlled: Component = () => {
  const [value, setValue] = createSignal("settings")
  return (
    <div>
      <Tabs value={value()} onChange={setValue} items={baseItems as TabItem[]} />
      <p style={{ "margin-top": "0.5rem", "font-size": "0.875rem" }}>
        Selected tab: {value()}
      </p>
    </div>
  )
}

export const ControlledValue: Story = {
  render: () => <Controlled />,
}

/** 垂直方向。 */
export const Vertical: Story = {
  args: {
    orientation: "vertical",
    defaultValue: "profile",
    items: baseItems as TabItem[],
  },
  render: (args) => (
    <div style={{ height: "10rem" }}>
      <Tabs {...args} />
    </div>
  ),
}

/** 手动激活模式。 */
export const ManualActivation: Story = {
  args: {
    activationMode: "manual",
    defaultValue: "dashboard",
    items: baseItems as TabItem[],
  },
}

/** 带禁用项。 */
export const WithDisabledItem: Story = {
  render: () => (
    <Tabs
      defaultValue="profile"
      items={
        [
          { value: "profile", label: "Profile", content: "Profile details" },
          { value: "dashboard", label: "Dashboard", content: "Dashboard details", disabled: true },
          { value: "settings", label: "Settings", content: "Settings details" },
        ] as TabItem[]
      }
    />
  ),
}
