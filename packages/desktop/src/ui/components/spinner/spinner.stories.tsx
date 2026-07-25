/**
 * Spinner 组件故事（覆盖 size × variant 组合）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import type { Meta, StoryObj } from "@storybook/solid"
import { Spinner } from "./spinner"

const meta = {
  title: "Components/Spinner",
  component: Spinner,
  tags: ["autodocs"],
  argTypes: {
    size: { control: "select", options: ["sm", "md", "lg"], description: "尺寸" },
    variant: {
      control: "select",
      options: ["default", "dots", "bars"],
      description: "视觉变体",
    },
    label: { control: "text", description: "无障碍标签" },
  },
  args: { size: "md", variant: "default" },
} satisfies Meta<typeof Spinner>

export default meta
type Story = StoryObj<typeof meta>

/** 默认环形旋转。 */
export const Default: Story = {
  args: { size: "md", variant: "default" },
}

/** 三点跳动。 */
export const Dots: Story = {
  args: { size: "md", variant: "dots" },
}

/** 条形波动。 */
export const Bars: Story = {
  args: { size: "md", variant: "bars" },
}

/** 尺寸对比。 */
export const Sizes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "1rem", "align-items": "center" }}>
      <Spinner size="sm" />
      <Spinner size="md" />
      <Spinner size="lg" />
    </div>
  ),
}

/** 变体对比。 */
export const Variants: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "1.5rem", "align-items": "center" }}>
      <Spinner variant="default" />
      <Spinner variant="dots" />
      <Spinner variant="bars" />
    </div>
  ),
}
