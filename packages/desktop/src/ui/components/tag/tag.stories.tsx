/**
 * Tag 组件故事（覆盖 color × size × closable 场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import type { Meta, StoryObj } from "@storybook/solid"
import { Tag } from "./tag"

const meta = {
  title: "Components/Tag",
  component: Tag,
  tags: ["autodocs"],
  argTypes: {
    color: {
      control: "select",
      options: ["default", "primary", "success", "warning", "danger"],
      description: "颜色",
    },
    size: { control: "select", options: ["sm", "md"], description: "尺寸" },
    closable: { control: "boolean", description: "可关闭" },
    onClose: { action: "closed", description: "关闭回调" },
  },
  args: { color: "default", size: "md" },
} satisfies Meta<typeof Tag>

export default meta
type Story = StoryObj<typeof meta>

/** 默认标签。 */
export const Default: Story = {
  args: { color: "default", size: "md", children: "默认标签" },
}

/** 颜色变体对比。 */
export const Variants: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "0.5rem", "align-items": "center", flex-wrap: "wrap" }}>
      <Tag color="default">默认</Tag>
      <Tag color="primary">主要</Tag>
      <Tag color="success">成功</Tag>
      <Tag color="warning">警告</Tag>
      <Tag color="danger">危险</Tag>
    </div>
  ),
}

/** 可关闭标签。 */
export const Closable: Story = {
  args: { color: "primary", closable: true, children: "TypeScript" },
}

/** 小尺寸。 */
export const Small: Story = {
  args: { color: "success", size: "sm", children: "已通过" },
}

/** 标签组示例。 */
export const TagGroup: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "0.5rem", "align-items": "center", flex-wrap: "wrap" }}>
      <Tag color="primary" size="sm">Effect-TS</Tag>
      <Tag color="success" size="sm">SolidJS</Tag>
      <Tag color="warning" size="sm">Bun</Tag>
      <Tag color="default" size="sm" closable>可移除</Tag>
    </div>
  ),
}
