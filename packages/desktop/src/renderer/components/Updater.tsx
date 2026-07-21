// components/Updater.tsx — 自动更新通知组件
//
// 从 desktop/renderer/components/Updater.tsx 迁移至 @codepilot/app。
// 改用 app 包的 usePlatform (PlatformAPI) 而非直接读 window.api。

import { Show, createMemo, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { usePlatform } from '../context';

/** 更新状态类型 (与 desktop/updater.ts 对齐, 内联以避免跨包导入) */
type UpdateStatus =
  | { readonly state: 'idle' }
  | { readonly state: 'checking' }
  | { readonly state: 'available'; readonly version: string }
  | { readonly state: 'not-available' }
  | { readonly state: 'downloading'; readonly percent: number }
  | { readonly state: 'downloaded'; readonly version: string }
  | { readonly state: 'error'; readonly message: string };

function isAvailable(s: UpdateStatus): s is Extract<UpdateStatus, { state: 'available' }> {
  return s.state === 'available';
}
function isDownloading(s: UpdateStatus): s is Extract<UpdateStatus, { state: 'downloading' }> {
  return s.state === 'downloading';
}
function isDownloaded(s: UpdateStatus): s is Extract<UpdateStatus, { state: 'downloaded' }> {
  return s.state === 'downloaded';
}
function isError(s: UpdateStatus): s is Extract<UpdateStatus, { state: 'error' }> {
  return s.state === 'error';
}

export function Updater(): JSX.Element {
  const platform = usePlatform();
  const [status, setStatus] = createSignal<UpdateStatus>({ state: 'idle' });
  const [dismissed, setDismissed] = createSignal(false);

  onMount(() => {
    const unsubscribe = platform.api.onUpdaterStatus!((raw: unknown) => {
      setStatus(raw as UpdateStatus);
      setDismissed(false);
    });
    onCleanup(unsubscribe);

    void platform.api.updaterCheck!().catch((err: unknown) => {
      console.warn('[Updater] updaterCheck failed', err);
    });
  });

  const visible = createMemo(() => {
    const s = status();
    if (dismissed()) return false;
    return isAvailable(s) || isDownloading(s) || isDownloaded(s) || isError(s);
  });

  async function handleDownload() {
    try {
      await platform.api.updaterDownload!();
    } catch (err: unknown) {
      console.warn('[Updater] updaterDownload failed', err);
    }
  }

  function handleInstall() {
    void platform.api.updaterInstall!();
  }

  function handleDismiss() {
    setDismissed(true);
  }

  return (
    <Show when={visible()} fallback={null}>
      <div class="updater" role="status" aria-live="polite">
        <Show when={isAvailable(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: 'available' }>;
            return (
              <div class="updater__card updater__card--info">
                <div class="updater__body">
                  <div class="updater__title">发现新版本</div>
                  <div class="updater__version">v{s.version}</div>
                </div>
                <button class="updater__btn updater__btn--primary" onClick={handleDownload}>
                  下载并安装
                </button>
                <button
                  class="updater__btn updater__btn--ghost"
                  onClick={handleDismiss}
                  aria-label="关闭"
                >
                  ×
                </button>
              </div>
            );
          }}
        </Show>

        <Show when={isDownloading(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: 'downloading' }>;
            return (
              <div class="updater__card updater__card--info">
                <div class="updater__body">
                  <div class="updater__title">正在下载更新…</div>
                  <div class="updater__progress">
                    <div class="updater__progress-bar" style={{ width: `${s.percent}%` }} />
                  </div>
                  <div class="updater__percent">{s.percent}%</div>
                </div>
              </div>
            );
          }}
        </Show>

        <Show when={isDownloaded(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: 'downloaded' }>;
            return (
              <div class="updater__card updater__card--success">
                <div class="updater__body">
                  <div class="updater__title">下载完成</div>
                  <div class="updater__version">v{s.version}</div>
                </div>
                <button class="updater__btn updater__btn--primary" onClick={handleInstall}>
                  立即重启安装
                </button>
              </div>
            );
          }}
        </Show>

        <Show when={isError(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: 'error' }>;
            return (
              <div class="updater__card updater__card--error">
                <div class="updater__body">
                  <div class="updater__title">更新失败</div>
                  <div class="updater__msg">{s.message}</div>
                </div>
                <button
                  class="updater__btn updater__btn--ghost"
                  onClick={handleDismiss}
                  aria-label="关闭"
                >
                  ×
                </button>
              </div>
            );
          }}
        </Show>
      </div>
    </Show>
  );
}
