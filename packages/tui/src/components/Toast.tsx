// components/Toast.tsx - Toast 通知渲染
// 设计: 从 ToastProvider 读取 toasts 列表, 渲染堆叠通知 (info/warn/error)

import { For, Show } from 'solid-js';
import { useToast, useTheme } from './context';

// Toast 显示时长 (ms), 0 = 不自动消失
export const TOAST_DEFAULT_TTL_MS = 4000;

// 最多同时显示的 toast 数量
export const TOAST_MAX_VISIBLE = 5;

// Toast variant → 前缀符号
export const TOAST_VARIANT_ICON: Readonly<Record<string, string>> = {
  info: 'ℹ',
  success: '✓',
  warn: '⚠',
  error: '✗',
};

export function Toast() {
  const toast = useToast();
  const theme = useTheme();
  const visible = () => toast.toasts().slice(0, TOAST_MAX_VISIBLE);

  const getVariantColor = (variant: string): string => {
    switch (variant) {
      case 'success':
        return theme.colors().success;
      case 'warn':
        return theme.colors().warning;
      case 'error':
        return theme.colors().error;
      case 'info':
      default:
        return theme.colors().primary;
    }
  };

  return (
    <Show when={visible().length > 0}>
      <box flexDirection="column" flexShrink={0}>
        <For each={visible()}>
          {(t) => (
            <text fg={getVariantColor(t.variant)} bg={theme.colors().backgroundPanel} padding={1}>
              {TOAST_VARIANT_ICON[t.variant] ?? '•'} {t.message}
            </text>
          )}
        </For>
      </box>
    </Show>
  );
}

/** Toast controller (用于测试, 验证 toast 队列与自动消失调度) */
export function createToastController(opts?: { ttlMs?: number }) {
  const ttl = opts?.ttlMs ?? TOAST_DEFAULT_TTL_MS;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  return {
    ttlMs: () => ttl,
    scheduleDismiss: (id: string, dismiss: () => void) => {
      if (ttl <= 0) return;
      const existing = timers.get(id);
      if (existing) clearTimeout(existing);
      const handle = setTimeout(() => {
        timers.delete(id);
        dismiss();
      }, ttl);
      timers.set(id, handle);
    },
    cancelDismiss: (id: string) => {
      const handle = timers.get(id);
      if (handle) {
        clearTimeout(handle);
        timers.delete(id);
      }
    },
    cancelAll: () => {
      for (const handle of timers.values()) clearTimeout(handle);
      timers.clear();
    },
  };
}

export type ToastController = ReturnType<typeof createToastController>;
