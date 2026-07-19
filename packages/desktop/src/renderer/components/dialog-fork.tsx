// components/dialog-fork.tsx — 会话分叉对话框 (P5-1)
//
// 职责:
//   - 模态对话框: 列出当前会话的消息供用户选择分叉点
//   - 选中某条消息后, "确认分叉" 按钮调用 onConfirm(messageId)
//   - "取消" 按钮调用 onClose
//
// 设计:
//   - 使用 @kobalte/core/dialog 实现无障碍模态 (焦点陷阱 / ESC 关闭 / ARIA)
//   - 使用 @kobalte/core/radio-group 实现单选 (键盘导航 / ARIA)
//   - 默认选中最后一条用户消息 (常见分叉场景: 从最近的用户提问重新开始)
//   - 空状态: 无可分叉消息时显示提示 + 禁用确认按钮
//   - 组件纯展示, 不直接调用 core fork — 由调用方在 onConfirm 中执行 fork
//
// 依赖:
//   - @kobalte/core/dialog, @kobalte/core/radio-group (已装, P1-1)
//   - solid-js (createSignal / Show / For)
//   - ./dialog-utils (类型 + 纯逻辑)
//
// 约束:
//   - 不修改 app.tsx; 装配由主智能体统一处理

import { Dialog } from "@kobalte/core/dialog"
import { RadioGroup } from "@kobalte/core/radio-group"
import { createSignal, For, Show, type JSX } from "solid-js"
import {
  formatMessagePreview,
  filterForkableMessages,
  type ForkMessage,
} from "./dialog-utils"

/** ForkDialog 组件属性。 */
export interface ForkDialogProps {
  /** 当前会话 ID (用于标题显示)。 */
  readonly sessionId: string
  /** 会话消息列表 (按 seq 升序)。 */
  readonly messages: readonly ForkMessage[]
  /** 确认分叉 — 传入选中的消息 ID, 调用方据此执行 core fork。 */
  readonly onConfirm: (messageId: string) => void
  /** 关闭对话框 (ESC / 取消按钮 / 外部点击时触发)。 */
  readonly onClose: () => void
}

/**
 * 会话分叉对话框 — 选择分叉点 + 确认。
 *
 * 用户从消息列表中选择一条消息, 确认后调用 onConfirm(messageId)。
 * 调用方 (TUI command / desktop 层) 在 onConfirm 中调用
 * `SessionForkRevertService.fork({ sourceSessionId, fromMessageId })`。
 *
 * 组件由父级条件渲染控制生命周期: 父级 `<Show when={open()}><ForkDialog .../></Show>`。
 * 对话框内部 ESC / 外部点击 → onOpenChange(false) → onClose() → 父级卸载。
 *
 * @example
 * ```tsx
 * <ForkDialog
 *   sessionId="sess-1"
 *   messages={msgs}
 *   onConfirm={(msgId) => { void forkSession(msgId); setOpen(false) }}
 *   onClose={() => setOpen(false)}
 * />
 * ```
 */
export function ForkDialog(props: ForkDialogProps): JSX.Element {
  // 可分叉消息 (过滤 tool 角色 + 空内容)
  const forkable = (): ForkMessage[] => filterForkableMessages(props.messages)

  // 默认选中最后一条用户消息; 无用户消息时选首条; 空列表时 undefined
  const defaultSelectedId = (): string | undefined => {
    const list = forkable()
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]!.role === "user") return list[i]!.id
    }
    return list.length > 0 ? list[0]!.id : undefined
  }

  const [selected, setSelected] = createSignal<string | undefined>(
    defaultSelectedId(),
  )

  const handleConfirm = (): void => {
    const id = selected()
    if (id !== undefined) {
      props.onConfirm(id)
    }
  }

  return (
    <Dialog
      defaultOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) props.onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="fork-dialog__overlay" />
        <Dialog.Content class="fork-dialog__content">
          <Dialog.Title class="fork-dialog__title">分叉会话</Dialog.Title>
          <Dialog.Description class="fork-dialog__description">
            选择一条消息作为分叉点, 将从此消息开始创建新会话并复制历史。
          </Dialog.Description>

          <Show
            when={forkable().length > 0}
            fallback={
              <div class="fork-dialog__empty" role="status">
                当前会话无可分叉的消息。
              </div>
            }
          >
            <RadioGroup
              value={selected() ?? ""}
              onChange={setSelected}
              class="fork-dialog__list"
              aria-label="选择分叉点"
            >
              <For each={forkable()}>
                {(msg) => (
                  <RadioGroup.Item
                    value={msg.id}
                    class="fork-dialog__item"
                  >
                    <RadioGroup.ItemInput />
                    <RadioGroup.ItemControl class="fork-dialog__item-control" />
                    <RadioGroup.ItemLabel class="fork-dialog__item-label">
                      <span
                        class="fork-dialog__item-seq"
                        aria-hidden="true"
                      >
                        #{msg.seq}
                      </span>
                      <span class="fork-dialog__item-text">
                        {formatMessagePreview(msg)}
                      </span>
                    </RadioGroup.ItemLabel>
                  </RadioGroup.Item>
                )}
              </For>
            </RadioGroup>
          </Show>

          <div class="fork-dialog__actions">
            <button
              type="button"
              class="fork-dialog__btn fork-dialog__btn--cancel"
              onClick={() => props.onClose()}
            >
              取消
            </button>
            <button
              type="button"
              class="fork-dialog__btn fork-dialog__btn--confirm"
              onClick={handleConfirm}
              disabled={selected() === undefined}
            >
              确认分叉
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  )
}
