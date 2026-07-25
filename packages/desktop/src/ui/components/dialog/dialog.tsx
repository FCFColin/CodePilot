/**
 * Dialog 组件 — 模态对话框（基于 @kobalte/core/dialog）。
 *
 * 设计要点：
 * - 复用 Kobalte Dialog 的 WAI-ARIA 模式（Trigger/Portal/Overlay/Content/CloseButton/Title/Description）
 * - open/defaultOpen/onOpenChange 受控与非受控
 * - size: sm | md | lg
 * - 通过 Show 控制可选 Title/Description/Footer
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { Show, type Component, type JSX } from "solid-js"
import { Dialog as KobalteDialog } from "@kobalte/core/dialog"
import "./dialog.css"

/** Dialog 尺寸。 */
export type DialogSize = "sm" | "md" | "lg"

/** Dialog 组件属性。 */
export interface DialogProps {
  /** 受控打开状态。 */
  readonly open?: boolean
  /** 非受控默认打开。 */
  readonly defaultOpen?: boolean
  /** 打开/关闭变化回调。 */
  readonly onOpenChange?: (open: boolean) => void
  /** 触发器内容（通常为按钮）。 */
  readonly trigger?: JSX.Element
  /** 标题。 */
  readonly title?: JSX.Element
  /** 描述文本。 */
  readonly description?: JSX.Element
  /** 主体内容。 */
  readonly children?: JSX.Element
  /** 底部操作区。 */
  readonly footer?: JSX.Element
  /** 尺寸，默认 md。 */
  readonly size?: DialogSize
  /** 是否为模态对话框（阻塞页面交互），默认 true。 */
  readonly modal?: boolean
  /** 追加 class。 */
  readonly class?: string
}

function buildDialogClass(size: DialogSize, extra?: string): string {
  return ["cp-dialog", `cp-dialog--${size}`, extra].filter(Boolean).join(" ")
}

/**
 * 基础 Dialog 组件。
 *
 * @example
 * <Dialog
 *   trigger={<Button>打开</Button>}
 *   title="确认删除"
 *   description="此操作不可撤销"
 *   footer={<Button variant="danger">删除</Button>}
 * >
 *   <p>确定要删除该项吗？</p>
 * </Dialog>
 */
export const Dialog: Component<DialogProps> = (props) => {
  const size = (): DialogSize => props.size ?? "md"

  return (
    <KobalteDialog
      open={props.open}
      defaultOpen={props.defaultOpen}
      onOpenChange={props.onOpenChange}
      modal={props.modal ?? true}
    >
      <Show when={props.trigger}>
        <KobalteDialog.Trigger class="cp-dialog__trigger">
          {props.trigger}
        </KobalteDialog.Trigger>
      </Show>
      <KobalteDialog.Portal>
        <KobalteDialog.Overlay class="cp-dialog__overlay" />
        <KobalteDialog.Content class={buildDialogClass(size(), props.class)}>
          <Show when={props.title}>
            <KobalteDialog.Title class="cp-dialog__title">
              {props.title}
            </KobalteDialog.Title>
          </Show>
          <Show when={props.description}>
            <KobalteDialog.Description class="cp-dialog__description">
              {props.description}
            </KobalteDialog.Description>
          </Show>
          <Show when={props.children}>
            <div class="cp-dialog__body">{props.children}</div>
          </Show>
          <Show when={props.footer}>
            <div class="cp-dialog__footer">{props.footer}</div>
          </Show>
          <KobalteDialog.CloseButton class="cp-dialog__close" aria-label="关闭">
            ×
          </KobalteDialog.CloseButton>
        </KobalteDialog.Content>
      </KobalteDialog.Portal>
    </KobalteDialog>
  )
}
