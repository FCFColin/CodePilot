/**
 * Card 组件故事（覆盖全部 variant × padding 组合 + interactive 点击态）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import type { Meta, StoryObj } from "@storybook/solid"
import { Card } from "./card"

const meta = {
  title: "Components/Card",
  component: Card,
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "elevated", "outlined", "interactive"],
      description: "视觉变体",
    },
    padding: {
      control: "select",
      options: ["none", "sm", "md", "lg"],
      description: "内边距",
    },
    onClick: { action: "clicked", description: "点击回调（interactive 生效）" },
  },
  args: {
    variant: "default",
    padding: "md",
  },
} satisfies Meta<typeof Card>

export default meta
type Story = StoryObj<typeof meta>

/** 默认卡片。 */
export const Default: Story = {
  args: {
    variant: "default",
    padding: "md",
    children: "默认卡片内容",
  },
}

/** 阴影提升卡片。 */
export const Elevated: Story = {
  args: {
    variant: "elevated",
    padding: "lg",
    children: "Elevated 卡片，带阴影层次。",
  },
}

/** 描边透明卡片。 */
export const Outlined: Story = {
  args: {
    variant: "outlined",
    padding: "md",
    children: "Outlined 卡片，透明背景。",
  },
}

/** 可点击卡片（hover 提升 + 焦点环）。 */
export const Interactive: Story = {
  args: {
    variant: "interactive",
    padding: "md",
    children: "点击我（interactive 变体）",
  },
}

/** 富内容卡片示例。 */
export const WithContent: Story = {
  args: {
    variant: "elevated",
    padding: "lg",
    children: "标题：会话概要\n这是卡片正文，可放置任意子内容。",
  },
}
