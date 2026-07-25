/**
 * Dialog 组件故事（覆盖默认/受控/尺寸/无触发器/带底部操作场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 */

import { createSignal, type Component } from "solid-js"
import type { Meta, StoryObj } from "@storybook/solid"
import { Dialog } from "./dialog"

const meta = {
  title: "Components/Dialog",
  component: Dialog,
  tags: ["autodocs"],
  argTypes: {
    size: { control: "select", options: ["sm", "md", "lg"], description: "尺寸" },
    modal: { control: "boolean", description: "模态（点击遮罩关闭）" },
    onOpenChange: { action: "openChanged", description: "开关变化回调" },
  },
  args: {
    title: "确认操作",
    description: "此操作将影响相关数据，请谨慎操作。",
    size: "md",
  },
} satisfies Meta<typeof Dialog>

export default meta
type Story = StoryObj<typeof meta>

/** 默认带触发器。 */
export const Default: Story = {
  args: {
    trigger: "打开对话框",
    title: "确认操作",
    description: "此操作不可撤销，是否继续？",
    children: "点击确定后，所选项目将被永久删除。",
  },
  render: (args) => (
    <Dialog {...args}>
      <p>点击确定后，所选项目将被永久删除。</p>
    </Dialog>
  ),
}

/** 受控示例。 */
const Controlled: Component = () => {
  const [open, setOpen] = createSignal(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>外部触发</button>
      <Dialog
        open={open()}
        onOpenChange={setOpen}
        title="受控对话框"
        description="通过外部状态控制开关。"
      >
        <p>当前状态：{open() ? "已打开" : "已关闭"}</p>
      </Dialog>
    </>
  )
}

export const ControlledOpen: Story = {
  render: () => <Controlled />,
}

/** 小尺寸。 */
export const Small: Story = {
  args: {
    trigger: "打开小对话框",
    size: "sm",
    title: "提示",
    children: "这是一条简短提示。",
  },
  render: (args) => (
    <Dialog {...args}>
      <p>这是一条简短提示。</p>
    </Dialog>
  ),
}

/** 大尺寸 + 底部操作。 */
export const LargeWithFooter: Story = {
  args: {
    trigger: "打开大对话框",
    size: "lg",
    title: "编辑详情",
    description: "修改后将立即生效。",
  },
  render: (args) => (
    <Dialog {...args} footer={<button>保存</button>}>
      <p>这是一个较大的对话框，适合承载复杂表单或详细内容。</p>
    </Dialog>
  ),
}

/** 无标题/描述的精简对话框。 */
export const Minimal: Story = {
  args: { trigger: "打开精简对话框" },
  render: (args) => (
    <Dialog {...args}>
      <p>仅包含主体内容的精简对话框。</p>
    </Dialog>
  ),
}
