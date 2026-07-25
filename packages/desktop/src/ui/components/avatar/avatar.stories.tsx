/**
 * Avatar 组件故事（覆盖 size × status 组合 + 图片/回退场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import type { Meta, StoryObj } from "@storybook/solid"
import { Avatar } from "./avatar"

const meta = {
  title: "Components/Avatar",
  component: Avatar,
  tags: ["autodocs"],
  argTypes: {
    size: {
      control: "select",
      options: ["sm", "md", "lg"],
      description: "尺寸",
    },
    status: {
      control: "select",
      options: ["online", "offline", "busy"],
      description: "在线状态",
    },
    name: { control: "text", description: "用户名（用于 alt 与首字母回退）" },
    src: { control: "text", description: "头像图片地址" },
  },
  args: {
    name: "Alice Lee",
    size: "md",
  },
} satisfies Meta<typeof Avatar>

export default meta
type Story = StoryObj<typeof meta>

/** 默认头像（首字母回退）。 */
export const Default: Story = {
  args: { name: "Alice Lee", size: "md" },
}

/** 带图片的头像。 */
export const WithImage: Story = {
  args: {
    name: "Alice Lee",
    src: "https://i.pravatar.cc/100?img=1",
    size: "md",
  },
}

/** 在线状态。 */
export const Online: Story = {
  args: { name: "Alice Lee", size: "md", status: "online" },
}

/** 忙碌状态。 */
export const Busy: Story = {
  args: { name: "Alice Lee", size: "md", status: "busy" },
}

/** 离线状态。 */
export const Offline: Story = {
  args: { name: "Alice Lee", size: "md", status: "offline" },
}

/** 尺寸对比。 */
export const Sizes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "1rem", "align-items": "center" }}>
      <Avatar name="Alice Lee" size="sm" />
      <Avatar name="Alice Lee" size="md" />
      <Avatar name="Alice Lee" size="lg" />
    </div>
  ),
}
