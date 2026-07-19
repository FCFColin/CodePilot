// dialog.tsx — WSL 发行版管理对话框 (P8-2)
//
// 职责:
//   - WslDialog: 显示发行版列表 + 启动/停止按钮
//   - 显示 WSL 检测状态 (未安装 / 无发行版 / 加载中)
//   - 支持手动刷新发行版列表
//
// 设计:
//   - 依赖 useWsl() 获取 WSL 状态与操作
//   - 纯展示组件, 通过 props.open 控制显隐
//   - 非 Windows 平台显示 "不支持" 提示
//   - 使用 SolidJS For/Show 渲染列表与条件 UI
//
// 参考: components/dialog-session-diff.tsx (对话框组件模式)

import { For, Show, type JSX } from "solid-js"
import { useWsl } from "./context"
import type { WslDistro } from "./types"

// ─── WslDialog 组件 ───────────────────────────────────────────────────

/** WslDialog 属性。 */
export interface WslDialogProps {
  /** 对话框是否打开。 */
  readonly open: boolean
  /** 关闭回调。 */
  readonly onClose: () => void
}

/**
 * WslDialog — WSL 发行版管理对话框。
 *
 * 功能:
 *   - 检测状态: 未安装 / 加载中 / 就绪
 *   - 发行版列表: 名称 / 状态 / 版本 / 默认标记
 *   - 操作: 启动 (Stopped → Running) / 停止 (Running → Stopped)
 *   - 刷新按钮: 手动重新加载列表
 *
 * 必须在 WslProvider 内部使用。
 */
export function WslDialog(props: WslDialogProps): JSX.Element {
  const wsl = useWsl()

  /** 判断发行版是否可启动 (Stopped 状态)。 */
  function canStart(distro: WslDistro): boolean {
    return distro.state === "Stopped"
  }

  /** 判断发行版是否可停止 (Running 状态)。 */
  function canStop(distro: WslDistro): boolean {
    return distro.state === "Running"
  }

  /** 状态标签 CSS class。 */
  function stateClass(state: WslDistro["state"]): string {
    switch (state) {
      case "Running":
        return "wsl-state--running"
      case "Stopped":
        return "wsl-state--stopped"
      default:
        return "wsl-state--unknown"
    }
  }

  return (
    <Show when={props.open}>
      <div class="wsl-dialog-overlay" onClick={props.onClose}>
        <div
          class="wsl-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="WSL 发行版管理"
          onClick={(e) => e.stopPropagation()}
        >
          {/* ─── 头部 ─────────────────────────────────────────────── */}
          <header class="wsl-dialog__header">
            <h2 class="wsl-dialog__title">WSL 发行版</h2>
            <button
              class="wsl-dialog__close"
              onClick={props.onClose}
              aria-label="关闭"
            >
              ✕
            </button>
          </header>

          {/* ─── 内容区 ───────────────────────────────────────────── */}
          <div class="wsl-dialog__body">
            {/* 不支持提示 (非 Windows) */}
            <Show when={!wsl.supported}>
              <p class="wsl-dialog__unsupported">
                WSL 仅在 Windows 平台可用。当前平台不支持 WSL 管理。
              </p>
            </Show>

            {/* 加载中 */}
            <Show when={wsl.supported && wsl.loading()}>
              <p class="wsl-dialog__loading">正在检测 WSL...</p>
            </Show>

            {/* 未安装 */}
            <Show
              when={
                wsl.supported &&
                !wsl.loading() &&
                !wsl.detection().installed
              }
            >
              <div class="wsl-dialog__not-installed">
                <p>WSL 未安装或未启用。</p>
                <Show when={wsl.detection().error}>
                  <pre class="wsl-dialog__error">
                    {wsl.detection().error}
                  </pre>
                </Show>
              </div>
            </Show>

            {/* 错误 */}
            <Show when={wsl.error()}>
              <div class="wsl-dialog__error-banner">
                <p>操作失败: {wsl.error()}</p>
              </div>
            </Show>

            {/* 发行版列表 */}
            <Show
              when={
                wsl.supported &&
                wsl.detection().installed &&
                !wsl.loading()
              }
            >
              <Show
                when={wsl.distros().length > 0}
                fallback={
                  <p class="wsl-dialog__empty">未发现已安装的 WSL 发行版。</p>
                }
              >
                <table class="wsl-dialog__table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>状态</th>
                      <th>版本</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={wsl.distros()}>
                      {(distro) => (
                        <tr class="wsl-dialog__row">
                          <td class="wsl-dialog__name">
                            {distro.defaultDistro ? "★ " : ""}
                            {distro.name}
                          </td>
                          <td>
                            <span
                              class={`wsl-state ${stateClass(distro.state)}`}
                            >
                              {distro.state}
                            </span>
                          </td>
                          <td class="wsl-dialog__version">
                            WSL {distro.version}
                          </td>
                          <td class="wsl-dialog__actions">
                            <Show when={canStart(distro)}>
                              <button
                                class="wsl-dialog__btn wsl-dialog__btn--start"
                                onClick={() => void wsl.startDistro(distro.name)}
                              >
                                启动
                              </button>
                            </Show>
                            <Show when={canStop(distro)}>
                              <button
                                class="wsl-dialog__btn wsl-dialog__btn--stop"
                                onClick={() => void wsl.stopDistro(distro.name)}
                              >
                                停止
                              </button>
                            </Show>
                            <Show
                              when={!canStart(distro) && !canStop(distro)}
                            >
                              <span class="wsl-dialog__no-action">
                                —
                              </span>
                            </Show>
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </Show>

              {/* 刷新按钮 */}
              <div class="wsl-dialog__footer">
                <button
                  class="wsl-dialog__refresh"
                  onClick={() => void wsl.refresh()}
                  disabled={wsl.loading()}
                >
                  刷新列表
                </button>
              </div>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}
