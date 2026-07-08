// components/InputDialog.tsx - 输入对话框
// 对应 OpenCode packages/tui/src/ui/dialog.tsx (input dialog 变体)
// 设计: 显示提示 + 输入框 + 确认/取消按钮, 用于获取用户单行输入
//
// T6.1 (audit-v2 #44/#91): 新增组件, 逐步补齐 65+ SolidJS 组件缺口

import { Show, createMemo, createSignal } from "solid-js"

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 输入框最大宽度 (字符) */
export const INPUT_DIALOG_MAX_WIDTH = 60

/** 默认占位符 */
export const INPUT_DIALOG_DEFAULT_PLACEHOLDER = "Type here..."

// ---------------------------------------------------------------------------
// InputDialog 组件
// ---------------------------------------------------------------------------

export interface InputDialogProps {
  /** 提示文本 */
  readonly prompt: string
  /** 默认值 */
  readonly defaultValue?: string
  /** 占位符 (默认 "Type here...") */
  readonly placeholder?: string
  /** 确认按钮文本 (默认 OK) */
  readonly confirmLabel?: string
  /** 取消按钮文本 (默认 Cancel) */
  readonly cancelLabel?: string
  /** 确认回调 (传入用户输入) */
  readonly onConfirm?: (value: string) => void
  /** 取消回调 */
  readonly onCancel?: () => void
}

export function InputDialog(props: InputDialogProps) {
  const [value, setValue] = createSignal(props.defaultValue ?? "")
  const placeholder = () => props.placeholder ?? INPUT_DIALOG_DEFAULT_PLACEHOLDER
  const confirmLabel = () => props.confirmLabel ?? "OK"
  const cancelLabel = () => props.cancelLabel ?? "Cancel"
  const truncatedValue = createMemo(() => value().slice(0, INPUT_DIALOG_MAX_WIDTH))

  const handleConfirm = () => {
    const v = value().trim()
    if (v) props.onConfirm?.(v)
  }

  return (
    <box flexDirection="column" borderStyle="single" borderColor="cyan" paddingX={1}>
      <text fg="cyan">{props.prompt}</text>
      <box flexDirection="row">
        <text fg="cyan">{"❯ "}</text>
        <Show when={value()}>
          <text>{truncatedValue()}</text>
        </Show>
        <Show when={!value()}>
          <text fg="gray">{placeholder()}</text>
        </Show>
      </box>
      <box flexDirection="row">
        <text fg="cyan">[ {confirmLabel()} ]</text>
        <text> </text>
        <text fg="gray">[ {cancelLabel()} ]</text>
      </box>
    </box>
  )
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount 周期)
// ---------------------------------------------------------------------------

export interface InputDialogController {
  readonly visible: () => boolean
  readonly value: () => string
  readonly prompt: () => string
  readonly setValue: (v: string) => void
  readonly append: (s: string) => void
  readonly backspace: () => void
  readonly clear: () => void
  readonly show: (prompt: string, defaultValue?: string) => void
  readonly confirm: () => string
  readonly dismiss: () => void
}

export function createInputDialogController(): InputDialogController {
  const [visible, setVisible] = createSignal(false)
  const [value, setValueInternal] = createSignal("")
  const [prompt, setPrompt] = createSignal("")
  return {
    visible,
    value,
    prompt,
    setValue: (v: string) => setValueInternal(v),
    append: (s: string) => setValueInternal((p) => p + s),
    backspace: () => setValueInternal((p) => p.slice(0, -1)),
    clear: () => setValueInternal(""),
    show: (p: string, def?: string) => {
      setPrompt(p)
      setValueInternal(def ?? "")
      setVisible(true)
    },
    confirm: () => {
      const v = value().trim()
      setVisible(false)
      return v
    },
    dismiss: () => setVisible(false),
  }
}
