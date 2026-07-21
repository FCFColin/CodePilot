// components/dialog-session-diff.tsx — 会话差异对比对话框 (P5-5)
//
// 职责:
//   - 模态对话框: 对比两个会话的消息列表差异 (消息级别)
//   - 通过 loadMessages 注入加载会话消息的能力 (调用方桥接 core SessionStore.context)
//   - 复用 desktop shared/diff 的 DiffViewer (DOM 版) 渲染 unified diff
//
// 设计:
//   - 使用 @kobalte/core/dialog 实现无障碍模态 (焦点陷阱 / ESC 关闭 / ARIA)
//   - createResource 并行加载两个会话的消息列表 (sessionId 变化时自动重新加载)
//   - 消息级别 diff 策略: 每条消息格式化为一行 (formatMessagesForDiff),
//     再由 DiffViewer 内部调用 generateUnifiedDiff (LCS, P2-5) 生成 unified diff
//   - 三态 UI: loading (加载中) / error (加载失败) / loaded (含空差异提示)
//   - 组件不直接调用 core Effect 服务 — 由调用方注入 loadMessages, 保持可测试性
//     (与 ForkDialog / RevertDialog 一致的纯展示 + 回调模式)
//
// 依赖:
//   - @kobalte/core/dialog (已装, P1-1)
//   - solid-js (createResource / Show / createMemo)
//   - ../../shared/diff (DiffViewer)
//   - ./dialog-utils (DiffMessage + formatMessagesForDiff)
//
// 约束:
//   - 不修改 app.tsx; 装配由主智能体统一处理

import { Dialog } from '@kobalte/core/dialog';
import { createResource, Show, createMemo, type JSX } from 'solid-js';
import { DiffViewer } from '../../shared/diff';
import { formatMessagesForDiff, type DiffMessage } from './dialog-utils';

/** SessionDiffDialog 组件属性。 */
export interface SessionDiffDialogProps {
  /** 会话 A ID (基准 / 旧版本, diff 的 "old" 侧)。 */
  readonly sessionIdA: string;
  /** 会话 B ID (对比 / 新版本, diff 的 "new" 侧)。 */
  readonly sessionIdB: string;
  /** 关闭对话框 (ESC / 关闭按钮 / 外部点击时触发)。 */
  readonly onClose: () => void;
  /**
   * 加载会话消息列表 (由调用方注入)。
   *
   * 调用方在内部桥接 core `SessionStore.context(sessionId)`, 将 SessionMessage
   * 映射为 DiffMessage 后返回。组件不直接依赖 Effect 运行时, 便于测试与跨平台复用。
   *
   * 抛出的错误会被 createResource 捕获并进入 error 状态 (不影响对方会话加载)。
   */
  readonly loadMessages: (sessionId: string) => Promise<readonly DiffMessage[]>;
}

/**
 * 会话差异对比对话框 — 加载两个会话 + 消息级别 diff 展示。
 *
 * 流程:
 * 1. createResource 并行加载 sessionIdA / sessionIdB 的消息列表
 * 2. formatMessagesForDiff 将消息列表转为 diff 文本 (每条消息一行)
 * 3. DiffViewer 内部调用 generateUnifiedDiff (LCS, P2-5) 计算 unified diff 并渲染
 *
 * diff 策略 (消息级别):
 * - 以 "每条消息" 为最小比较单元 (而非字符/行级)
 * - 行格式: `#{seq} [角色] 内容预览` (内容超 100 字符截断)
 * - 两会话消息相同 → 无差异; 序列/角色/内容不同 → 对应行 added/removed
 *
 * 组件由父级条件渲染控制生命周期: 父级 `<Show when={open()}><SessionDiffDialog .../></Show>`。
 * 对话框内部 ESC / 外部点击 → onOpenChange(false) → onClose() → 父级卸载。
 *
 * @example
 * ```tsx
 * <SessionDiffDialog
 *   sessionIdA="sess-1"
 *   sessionIdB="sess-2"
 *   loadMessages={(id) => loadSessionMessagesFromCore(id)}
 *   onClose={() => setOpen(false)}
 * />
 * ```
 */
export function SessionDiffDialog(props: SessionDiffDialogProps): JSX.Element {
  // 并行加载两个会话的消息; source 为 sessionId, 变化时自动重新加载
  const [messagesA] = createResource(
    () => props.sessionIdA,
    (id) => props.loadMessages(id),
  );
  const [messagesB] = createResource(
    () => props.sessionIdB,
    (id) => props.loadMessages(id),
  );

  // 消息列表 → diff 文本 (每条消息一行)
  const textA = createMemo(() => {
    const msgs = messagesA();
    return msgs ? formatMessagesForDiff(msgs) : '';
  });
  const textB = createMemo(() => {
    const msgs = messagesB();
    return msgs ? formatMessagesForDiff(msgs) : '';
  });

  // 两文本不同即存在差异 (等价于 generateUnifiedDiff 非空, 但避免重复计算)
  const hasDiff = createMemo(() => textA() !== textB());

  const loading = createMemo(() => messagesA.loading || messagesB.loading);
  const error = createMemo(() => messagesA.error ?? messagesB.error);
  const ready = createMemo(
    () => !loading() && !error() && messagesA() !== undefined && messagesB() !== undefined,
  );

  return (
    <Dialog
      defaultOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="session-diff-dialog__overlay" />
        <Dialog.Content class="session-diff-dialog__content">
          <Dialog.Title class="session-diff-dialog__title">会话差异对比</Dialog.Title>
          <Dialog.Description class="session-diff-dialog__description">
            对比两个会话的消息差异: <code>{props.sessionIdA}</code> →{' '}
            <code>{props.sessionIdB}</code>
          </Dialog.Description>

          <Show when={loading()}>
            <div class="session-diff-dialog__loading" role="status">
              正在加载会话消息…
            </div>
          </Show>

          <Show when={error()}>
            <div class="session-diff-dialog__error" role="alert">
              加载会话消息失败: {String(error()?.message ?? error())}
            </div>
          </Show>

          <Show when={ready()}>
            <Show
              when={hasDiff()}
              fallback={
                <div class="session-diff-dialog__empty" role="status">
                  两个会话的消息内容一致, 无差异。
                </div>
              }
            >
              <DiffViewer
                oldText={textA()}
                newText={textB()}
                title={`会话 ${props.sessionIdA} → ${props.sessionIdB}`}
              />
            </Show>
          </Show>

          <div class="session-diff-dialog__actions">
            <button
              type="button"
              class="session-diff-dialog__btn session-diff-dialog__btn--close"
              onClick={() => props.onClose()}
            >
              关闭
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  );
}
