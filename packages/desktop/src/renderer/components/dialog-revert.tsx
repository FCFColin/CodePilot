// components/dialog-revert.tsx — 会话回滚对话框 (P5-2)
//
// 职责:
//   - 模态对话框: 列出历史检查点供用户选择
//   - 选中某个检查点后, "确认回滚" 按钮调用 onConfirm(checkpointId)
//   - "取消" 按钮调用 onClose
//
// 设计:
//   - 使用 @kobalte/core/dialog + radio-group 实现无障碍模态单选
//   - 默认选中最新检查点 (列表最后一项)
//   - 空状态: 无检查点时显示提示 + 禁用确认按钮
//   - 组件纯展示, 不直接调用 core revert — 由调用方在 onConfirm 中执行 revert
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
  formatCheckpointLabel,
  type RevertCheckpoint,
} from "./dialog-utils"

/** RevertDialog 组件属性。 */
export interface RevertDialogProps {
  /** 当前会话 ID (用于标题显示)。 */
  readonly sessionId: string
  /** 历史检查点列表 (按时间升序, 最新在后)。 */
  readonly checkpoints: readonly RevertCheckpoint[]
  /** 确认回滚 — 传入选中的检查点 ID, 调用方据此执行 core revert。 */
  readonly onConfirm: (checkpointId: string) => void
  /** 关闭对话框 (ESC / 取消按钮 / 外部点击时触发)。 */
  readonly onClose: () => void
}

/**
 * 会话回滚对话框 — 选择检查点 + 确认。
 *
 * 用户从检查点列表中选择一个, 确认后调用 onConfirm(checkpointId)。
 * 调用方 (TUI command / desktop 层) 在 onConfirm 中调用
 * `SessionForkRevertService.revert({ sessionId, messageId })`。
 *
 * 注意: onConfirm 传入的是 checkpointId, 调用方需据此查找对应的 messageId
 * (检查点的 messageId 才是 revert API 真正需要的参数)。
 *
 * 组件由父级条件渲染控制生命周期: 父级 `<Show when={open()}><RevertDialog .../></Show>`。
 * 对话框内部 ESC / 外部点击 → onOpenChange(false) → onClose() → 父级卸载。
 *
 * @example
 * ```tsx
 * <RevertDialog
 *   sessionId="sess-1"
 *   checkpoints={cps}
 *   onConfirm={(cpId) => { void revertSession(cpId); setOpen(false) }}
 *   onClose={() => setOpen(false)}
 * />
 * ```
 */
export function RevertDialog(props: RevertDialogProps): JSX.Element {
  // 默认选中最新检查点 (列表最后一项); 空列表时 undefined
  const defaultSelectedId = (): string | undefined => {
    const list = props.checkpoints
    return list.length > 0 ? list[list.length - 1]!.id : undefined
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
        <Dialog.Overlay class="revert-dialog__overlay" />
        <Dialog.Content class="revert-dialog__content">
          <Dialog.Title class="revert-dialog__title">回滚会话</Dialog.Title>
          <Dialog.Description class="revert-dialog__description">
            选择一个检查点, 会话将回滚到该检查点之前的状态。回滚后的消息保留, 可通过 unrevert 恢复。
          </Dialog.Description>

          <Show
            when={props.checkpoints.length > 0}
            fallback={
              <div class="revert-dialog__empty" role="status">
                当前会话无可回滚的检查点。
              </div>
            }
          >
            <RadioGroup
              value={selected() ?? ""}
              onChange={setSelected}
              class="revert-dialog__list"
              aria-label="选择检查点"
            >
              <For each={props.checkpoints}>
                {(cp) => (
                  <RadioGroup.Item
                    value={cp.id}
                    class="revert-dialog__item"
                  >
                    <RadioGroup.ItemInput />
                    <RadioGroup.ItemControl class="revert-dialog__item-control" />
                    <RadioGroup.ItemLabel class="revert-dialog__item-label">
                      {formatCheckpointLabel(cp)}
                    </RadioGroup.ItemLabel>
                  </RadioGroup.Item>
                )}
              </For>
            </RadioGroup>
          </Show>

          <div class="revert-dialog__actions">
            <button
              type="button"
              class="revert-dialog__btn revert-dialog__btn--cancel"
              onClick={() => props.onClose()}
            >
              取消
            </button>
            <button
              type="button"
              class="revert-dialog__btn revert-dialog__btn--confirm"
              onClick={handleConfirm}
              disabled={selected() === undefined}
            >
              确认回滚
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  )
}
