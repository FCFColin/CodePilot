/**
 * Toast 组件故事（覆盖各变体与 toast API 调用场景）。
 *
 * 主题上下文由 .storybook/preview.tsx 的 decorator 全局提供。
 * 注意：每个 Story 内部挂载 ToastRegion 以便预览效果。
 */

import { For, type Component, type JSX } from "solid-js"
import type { Meta, StoryObj } from "@storybook/solid"
import { Toast, ToastRegion, toast, type ToastVariant } from "./toast"

const meta = {
  title: "Components/Toast",
  component: Toast,
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "success", "error", "warning", "info"],
      description: "视觉变体",
    },
    title: { control: "text", description: "标题" },
    description: { control: "text", description: "描述" },
    closable: { control: "boolean", description: "显示关闭按钮" },
  },
  args: {
    variant: "default",
    title: "通知",
    description: "操作已完成。",
    closable: true,
  },
} satisfies Meta<typeof Toast>

export default meta
type Story = StoryObj<typeof meta>

/** 区域容器预览。 */
export const Region: Story = {
  render: () => <ToastRegion />,
}

/** 各变体对比（静态展示，未通过 toaster）。 */
export const Variants: Story = {
  render: () => {
    const variants: readonly ToastVariant[] = [
      "default",
      "success",
      "error",
      "warning",
      "info",
    ]
    return (
      <div style={{ display: "flex", "flex-direction": "column", gap: "0.5rem", "max-width": "22rem" }}>
        <For each={variants}>
          {(v) => (
            <Toast toastId={0} variant={v} title={`${v}`} description="这是一个 toast 示例。" />
          )}
        </For>
      </div>
    )
  },
}

/** 通过 toast API 触发（含 Region）。 */
const WithApi: Component = () => {
  const trigger = (variant: ToastVariant): void => {
    const messages: Record<ToastVariant, string> = {
      default: "这是一条普通消息",
      success: "保存成功",
      error: "操作失败，请重试",
      warning: "请检查输入内容",
      info: "系统将于今晚维护",
    }
    const titles: Record<ToastVariant, string> = {
      default: "通知",
      success: "成功",
      error: "错误",
      warning: "警告",
      info: "信息",
    }
    switch (variant) {
      case "default":
        toast.show({ variant, title: titles[variant], description: messages[variant] })
        return
      case "success":
        toast.success(messages[variant], titles[variant])
        return
      case "error":
        toast.error(messages[variant], titles[variant])
        return
      case "warning":
        toast.warning(messages[variant], titles[variant])
        return
      case "info":
        toast.info(messages[variant], titles[variant])
        return
    }
  }
  const buttonStyle: JSX.CSSProperties = {
    padding: "0.375rem 0.75rem",
    "font-size": "0.875rem",
    "border-radius": "6px",
    border: "1px solid var(--border-base, #2a2a2a)",
    "background-color": "var(--background-surface, #141414)",
    color: "var(--foreground-base, #ededed)",
    cursor: "pointer",
  }
  return (
    <div>
      <div style={{ display: "flex", gap: "0.5rem", "margin-bottom": "1rem", "flex-wrap": "wrap" }}>
        <button style={buttonStyle} onClick={() => trigger("default")}>Default</button>
        <button style={buttonStyle} onClick={() => trigger("success")}>Success</button>
        <button style={buttonStyle} onClick={() => trigger("error")}>Error</button>
        <button style={buttonStyle} onClick={() => trigger("warning")}>Warning</button>
        <button style={buttonStyle} onClick={() => trigger("info")}>Info</button>
        <button style={buttonStyle} onClick={() => toast.clear()}>清空</button>
      </div>
      <ToastRegion limit={5} pauseOnInteraction />
    </div>
  )
}

export const WithApiTrigger: Story = {
  render: () => <WithApi />,
}

/** 仅标题。 */
export const TitleOnly: Story = {
  args: { variant: "info", title: "仅标题的 toast", description: undefined },
  render: (args) => <Toast toastId={0} {...args} />,
}

/** 仅描述。 */
export const DescriptionOnly: Story = {
  args: { variant: "success", title: undefined, description: "仅描述内容的 toast。" },
  render: (args) => <Toast toastId={0} {...args} />,
}

/** 无关闭按钮。 */
export const WithoutClose: Story = {
  args: { variant: "warning", title: "不可关闭", closable: false },
  render: (args) => <Toast toastId={0} {...args} />,
}
