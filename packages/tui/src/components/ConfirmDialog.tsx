// components/ConfirmDialog.tsx - 确认对话框 (yes/no)
// 设计: 渲染问题文本 + 选项, 接收键盘 y/n/esc; controller 维护确认状态

import { createSignal, Show } from 'solid-js';
import { useDialog, useTheme } from './context';

// 默认确认选项 (与 Python legacy security/approval.py 对齐)
export const DEFAULT_CONFIRM_OPTIONS = ['Yes', 'No', 'Cancel'] as const;
export type ConfirmChoice = 'yes' | 'no' | 'cancel';

export interface ConfirmDialogProps {
  readonly title?: string;
  readonly message: string;
  readonly options?: ReadonlyArray<string>;
  readonly defaultChoice?: ConfirmChoice;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const dialog = useDialog();
  const theme = useTheme();
  const [selected, setSelected] = createSignal<number>(0);
  const opts = () => props.options ?? DEFAULT_CONFIRM_OPTIONS;

  return (
    <box flexDirection="column" borderStyle="rounded" borderColor={theme.colors().warning} backgroundColor={theme.colors().backgroundPanel} padding={1}>
      <Show when={props.title}>
        <text fg={theme.colors().warning} bg={theme.colors().backgroundPanel}>
          {props.title}
        </text>
      </Show>
      <text fg={theme.colors().text}>{props.message}</text>
      <box flexDirection="row">
        {opts().map((opt, i) => (
          <text
            padding={1}
            fg={i === selected() ? theme.colors().text : theme.colors().textMuted}
            bg={i === selected() ? theme.colors().backgroundElement : undefined}
          >
            [{i + 1}] {opt}
          </text>
        ))}
      </box>
      <text fg={theme.colors().textMuted}>↑↓ 选择, Enter 确认, Esc 取消</text>
    </box>
  );
}

/** ConfirmDialog controller (用于测试, 维护选择状态机) */
export function createConfirmDialogController(initial?: {
  options?: ReadonlyArray<string>;
  defaultIndex?: number;
}) {
  const options = initial?.options ?? DEFAULT_CONFIRM_OPTIONS;
  const [selected, setSelected] = createSignal<number>(initial?.defaultIndex ?? 0);
  const [resolved, setResolved] = createSignal<ConfirmChoice | undefined>(undefined);

  return {
    options,
    selected,
    resolved,
    move: (direction: 1 | -1) => {
      if (resolved() !== undefined) return;
      setSelected((prev) => {
        const n = options.length;
        return (prev + direction + n) % n;
      });
    },
    confirm: (): ConfirmChoice => {
      const idx = selected();
      const choice = idx === 0 ? 'yes' : idx === 1 ? 'no' : 'cancel';
      setResolved(choice);
      return choice;
    },
    cancel: (): 'cancel' => {
      setResolved('cancel');
      return 'cancel';
    },
    reset: () => {
      setSelected(initial?.defaultIndex ?? 0);
      setResolved(undefined);
    },
  };
}

export type ConfirmDialogController = ReturnType<typeof createConfirmDialogController>;
