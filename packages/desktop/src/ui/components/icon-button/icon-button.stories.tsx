/**
 * IconButton 组件故事（覆盖 variant × size × disabled/loading 场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import type { Meta, StoryObj } from "@storybook/solid"
import { IconButton } from "./icon-button"

/** 示例图标（齿轮 SVG）。 */
const GearIcon = () => (
  <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
)

const meta = {
  title: "Components/IconButton",
  component: IconButton,
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "ghost", "outline"],
      description: "视觉变体",
    },
    size: { control: "select", options: ["sm", "md", "lg"], description: "尺寸" },
    disabled: { control: "boolean", description: "禁用状态" },
    loading: { control: "boolean", description: "加载状态" },
    onClick: { action: "clicked", description: "点击回调" },
  },
  args: {
    variant: "default",
    size: "md",
    disabled: false,
    loading: false,
    "aria-label": "设置",
  },
} satisfies Meta<typeof IconButton>

export default meta
type Story = StoryObj<typeof meta>

/** 默认图标按钮。 */
export const Default: Story = {
  args: { variant: "default", size: "md", "aria-label": "设置", children: <GearIcon /> },
}

/** 变体对比。 */
export const Variants: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "0.75rem", "align-items": "center" }}>
      <IconButton variant="default" aria-label="设置"><GearIcon /></IconButton>
      <IconButton variant="ghost" aria-label="设置"><GearIcon /></IconButton>
      <IconButton variant="outline" aria-label="设置"><GearIcon /></IconButton>
    </div>
  ),
}

/** 尺寸对比。 */
export const Sizes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "0.75rem", "align-items": "center" }}>
      <IconButton size="sm" aria-label="设置"><GearIcon /></IconButton>
      <IconButton size="md" aria-label="设置"><GearIcon /></IconButton>
      <IconButton size="lg" aria-label="设置"><GearIcon /></IconButton>
    </div>
  ),
}

/** 禁用状态。 */
export const Disabled: Story = {
  args: { variant: "default", size: "md", disabled: true, "aria-label": "设置", children: <GearIcon /> },
}

/** 加载状态（显示 Spinner）。 */
export const Loading: Story = {
  args: { variant: "default", size: "md", loading: true, "aria-label": "设置", children: <GearIcon /> },
}
