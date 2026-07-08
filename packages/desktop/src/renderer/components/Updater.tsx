// components/Updater.tsx — 自动更新通知组件 (P1-11)
//
// 设计:
//   - 启动后自动调用 window.api.updaterCheck() 检查更新
//   - 订阅 window.api.onUpdaterStatus(cb) 实时更新 UI
//   - 状态分支:
//       idle / checking / not-available → 静默 (不显示)
//       available                       → 通知条: 版本号 + "下载并安装"
//       downloading                     → 进度条 + 百分比
//       downloaded                      → "立即重启安装" 按钮
//       error                           → 错误条 + 关闭
//   - 作为右下角通知条悬浮显示 (不阻塞主界面)
//
// 参考: spec.md §更新器 UI Requirement (line 242-256)
//       updater.ts UpdateStatus 类型定义

import { Show, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import { usePlatform } from "../context/Platform"
import type { UpdateStatus } from "../../updater"

// ---------------------------------------------------------------------------
// 类型守卫 — 区分 UpdateStatus 各分支
// ---------------------------------------------------------------------------

function isAvailable(s: UpdateStatus): s is Extract<UpdateStatus, { state: "available" }> {
  return s.state === "available"
}
function isDownloading(s: UpdateStatus): s is Extract<UpdateStatus, { state: "downloading" }> {
  return s.state === "downloading"
}
function isDownloaded(s: UpdateStatus): s is Extract<UpdateStatus, { state: "downloaded" }> {
  return s.state === "downloaded"
}
function isError(s: UpdateStatus): s is Extract<UpdateStatus, { state: "error" }> {
  return s.state === "error"
}

// ---------------------------------------------------------------------------
// Updater — 通知条组件
// ---------------------------------------------------------------------------

export function Updater(): JSX.Element {
  const platform = usePlatform()
  const [status, setStatus] = createSignal<UpdateStatus>({ state: "idle" })
  // 用户手动关闭错误条时隐藏 (下次状态变化重新显示)
  const [dismissed, setDismissed] = createSignal(false)

  // 启动时订阅状态 + 触发首次检查
  onMount(() => {
    const unsubscribe = platform.api.onUpdaterStatus((raw) => {
      // 主进程推送的 status 形状与 UpdateStatus 一致 (updater.ts notify 调用)
      setStatus(raw as UpdateStatus)
      // 状态切换时重置 dismissed, 让新错误/新版本可以再次显示
      setDismissed(false)
    })
    onCleanup(unsubscribe)

    // 自动检查更新 (异步触发, 不阻塞 UI; 失败由 status=error 体现)
    void platform.api.updaterCheck().catch((err: unknown) => {
      // onUpdaterStatus 应已推送 error 状态; 这里兜底避免 unhandled rejection
      console.warn("[Updater] updaterCheck failed", err)
    })
  })

  // 是否需要显示通知条 (idle/checking/not-available 静默)
  const visible = createMemo(() => {
    const s = status()
    if (dismissed()) return false
    return (
      isAvailable(s) ||
      isDownloading(s) ||
      isDownloaded(s) ||
      isError(s)
    )
  })

  async function handleDownload() {
    try {
      await platform.api.updaterDownload()
    } catch (err: unknown) {
      console.warn("[Updater] updaterDownload failed", err)
    }
  }

  function handleInstall() {
    // updaterInstall 触发 quitAndInstall, 应用会立即退出
    void platform.api.updaterInstall()
  }

  function handleDismiss() {
    setDismissed(true)
  }

  return (
    <Show when={visible()} fallback={null}>
      <div class="updater" role="status" aria-live="polite">
        <Show when={isAvailable(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: "available" }>
            return (
              <div class="updater__card updater__card--info">
                <div class="updater__body">
                  <div class="updater__title">发现新版本</div>
                  <div class="updater__version">v{s.version}</div>
                </div>
                <button
                  class="updater__btn updater__btn--primary"
                  onClick={handleDownload}
                >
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
            )
          }}
        </Show>

        <Show when={isDownloading(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: "downloading" }>
            return (
              <div class="updater__card updater__card--info">
                <div class="updater__body">
                  <div class="updater__title">正在下载更新…</div>
                  <div class="updater__progress">
                    <div
                      class="updater__progress-bar"
                      style={{ width: `${s.percent}%` }}
                    />
                  </div>
                  <div class="updater__percent">{s.percent}%</div>
                </div>
              </div>
            )
          }}
        </Show>

        <Show when={isDownloaded(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: "downloaded" }>
            return (
              <div class="updater__card updater__card--success">
                <div class="updater__body">
                  <div class="updater__title">下载完成</div>
                  <div class="updater__version">v{s.version}</div>
                </div>
                <button
                  class="updater__btn updater__btn--primary"
                  onClick={handleInstall}
                >
                  立即重启安装
                </button>
              </div>
            )
          }}
        </Show>

        <Show when={isError(status())} fallback={null}>
          {(_unused) => {
            const s = status() as Extract<UpdateStatus, { state: "error" }>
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
            )
          }}
        </Show>
      </div>
    </Show>
  )
}
