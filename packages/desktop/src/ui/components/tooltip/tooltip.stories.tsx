/**
 * Tooltip 组件故事（覆盖位置/延迟/受控/箭头/禁用场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import { createSignal, type Component } from "solid-js"
import type { Meta, StoryObj } from "@storybook/solid"
import { Tooltip } from "./tooltip"

const meta = {
  title: "Components/Tooltip",
  component: Tooltip,
  tags: ["autodocs"],
  argTypes: {
    placement: {
      control: "select",
      options: [
        "top",
        "top-start",
        "top-end",
        "right",
        "right-start",
        "right-end",
        "bottom",
        "bottom-start",
        "bottom-end",
        "left",
        "left-start",
        "left-end",
      ],
      description: "位置",
    },
    openDelay: { control: "number", description: "显示延迟（毫秒）" },
    closeDelay: { control: "number", description: "隐藏延迟（毫秒）" },
    withArrow: { control: "boolean", description: "显示箭头" },
    disabled: { control: "boolean", description: "禁用" },
    onOpenChange: { action: "openChanged", description: "开关变化回调" },
  },
  args: {
    content: "这是一个提示",
    placement: "top",
    withArrow: true,
  },
} satisfies Meta<typeof Tooltip>

export default meta
type Story = StoryObj<typeof meta>

/** 默认悬浮提示。 */
export const Default: Story = {
  render: () => (
    <Tooltip content="保存当前修改">
      <button>悬停查看</button>
    </Tooltip>
  ),
}

/** 顶部位置。 */
export const Top: Story = {
  args: { placement: "top", content: "顶部提示" },
  render: (args) => (
    <Tooltip {...args}>
      <button>Top</button>
    </Tooltip>
  ),
}

/** 不同位置对比。 */
export const Placements: Story = {
  render: () => (
    <div
      style={{
        display: "grid",
        "grid-template-columns": "repeat(2, max-content)",
        gap: "1.5rem",
        padding: "2rem",
      }}
    >
      <Tooltip placement="top" content="顶部提示">
        <button>Top</button>
      </Tooltip>
      <Tooltip placement="right" content="右侧提示">
        <button>Right</button>
      </Tooltip>
      <Tooltip placement="bottom" content="底部提示">
        <button>Bottom</button>
      </Tooltip>
      <Tooltip placement="left" content="左侧提示">
        <button>Left</button>
      </Tooltip>
    </div>
  ),
}

/** 无箭头。 */
export const WithoutArrow: Story = {
  args: { withArrow: false, content: "无箭头提示" },
  render: (args) => (
    <Tooltip {...args}>
      <button>无箭头</button>
    </Tooltip>
  ),
}

/** 受控示例。 */
const Controlled: Component = () => {
  const [open, setOpen] = createSignal(false)
  return (
    <div style={{ display: "flex", gap: "0.75rem", "align-items": "center" }}>
      <button onClick={() => setOpen((v) => !v)}>切换显示</button>
      <Tooltip open={open()} onOpenChange={setOpen} content="由按钮控制显示">
        <button>悬停或点击切换</button>
      </Tooltip>
    </div>
  )
}

export const ControlledOpen: Story = {
  render: () => <Controlled />,
}
