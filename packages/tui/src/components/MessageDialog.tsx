// components/MessageDialog.tsx - 消息对话框 (信息/警告/错误)
// 对应 OpenCode packages/tui/src/ui/dialog.tsx (message dialog 变体)
// 设计: 显示标题 + 消息 + 确认按钮, 支持 info/warn/error 三种变体
//
// T6.1 (audit-v2 #44/#91): 新增组件, 逐步补齐 65+ SolidJS 组件缺口

import { Show, createSignal } from "solid-js"

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

export type MessageDialogVariant = "info" | "warn" | "error"

export const MESSAGE_VARIANT_COLOR: Record<MessageDialogVariant, string> = {
  info: "cyan",
  warn: "yellow",
  error: "red",
}

export const MESSAGE_VARIANT_ICON: Record<MessageDialogVariant, string> = {
  info: "ℹ",
  warn: "⚠",
  error: "✗",
}

export const MESSAGE_VARIANT_PREFIX: Record<MessageDialogVariant, string> = {
  info: "INFO",
  warn: "WARN",
  error: "ERROR",
}

// ---------------------------------------------------------------------------
// MessageDialog 组件
// ---------------------------------------------------------------------------

export interface MessageDialogProps {
  /** 标题 */
  readonly title: string
  /** 消息内容 */
  readonly message: string
  /** 变体 (默认 info) */
  readonly variant?: MessageDialogVariant
  /** 确认按钮文本 (默认 OK) */
  readonly confirmLabel?: string
  /** 确认回调 */
  readonly onConfirm?: () => void
}

export function MessageDialog(props: MessageDialogProps) {
  const variant = () => props.variant ?? "info"
  const color = () => MESSAGE_VARIANT_COLOR[variant()]
  const icon = () => MESSAGE_VARIANT_ICON[variant()]
  const prefix = () => MESSAGE_VARIANT_PREFIX[variant()]
  const confirmLabel = () => props.confirmLabel ?? "OK"

  return (
    <box flexDirection="column" borderStyle="single" borderColor={color()} paddingX={1}>
      <text fg={color()}>
        {icon()} {prefix()}: {props.title}
      </text>
      <text>{props.message}</text>
      <text fg={color()}>[ {confirmLabel()} ]</text>
    </box>
  )
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount 周期)
// ---------------------------------------------------------------------------

export interface MessageDialogController {
  readonly visible: () => boolean
  readonly title: () => string
  readonly message: () => string
  readonly variant: () => MessageDialogVariant
  readonly show: (title: string, message: string, variant?: MessageDialogVariant) => void
  readonly dismiss: () => void
}

export function createMessageDialogController(): MessageDialogController {
  const [visible, setVisible] = createSignal(false)
  const [title, setTitle] = createSignal("")
  const [message, setMessage] = createSignal("")
  const [variant, setVariant] = createSignal<MessageDialogVariant>("info")
  return {
    visible,
    title,
    message,
    variant,
    show: (t: string, m: string, v?: MessageDialogVariant) => {
      setTitle(t)
      setMessage(m)
      if (v) setVariant(v)
      setVisible(true)
    },
    dismiss: () => setVisible(false),
  }
}
