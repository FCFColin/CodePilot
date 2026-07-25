/**
 * Badge 组件故事（覆盖 color × size × dot × count 场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import type { Meta, StoryObj } from "@storybook/solid"
import { Badge } from "./badge"

const meta = {
  title: "Components/Badge",
  component: Badge,
  tags: ["autodocs"],
  argTypes: {
    color: {
      control: "select",
      options: ["default", "primary", "success", "warning", "danger"],
      description: "颜色",
    },
    size: { control: "select", options: ["sm", "md"], description: "尺寸" },
    dot: { control: "boolean", description: "显示状态点" },
    count: { control: "number", description: "数值徽章" },
    max: { control: "number", description: "数值截断上限" },
  },
  args: {
    color: "default",
    size: "md",
  },
} satisfies Meta<typeof Badge>

export default meta
type Story = StoryObj<typeof meta>

/** 默认徽章。 */
export const Default: Story = {
  args: { color: "default", size: "md", children: "默认" },
}

/** 颜色变体对比。 */
export const Variants: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "0.5rem", "align-items": "center" }}>
      <Badge color="default">默认</Badge>
      <Badge color="primary">主要</Badge>
      <Badge color="success">成功</Badge>
      <Badge color="warning">警告</Badge>
      <Badge color="danger">危险</Badge>
    </div>
  ),
}

/** 状态点徽章。 */
export const WithDot: Story = {
  args: { color: "success", dot: true, children: "运行中" },
}

/** 数值徽章。 */
export const Count: Story = {
  args: { color: "danger", count: 8 },
}

/** 数值超限截断。 */
export const CountOverflow: Story = {
  args: { color: "primary", count: 120, max: 99 },
}

/** 小尺寸。 */
export const Small: Story = {
  args: { color: "primary", size: "sm", count: 3 },
}
