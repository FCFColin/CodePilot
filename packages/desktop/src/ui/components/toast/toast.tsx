/**
 * Toast 组件 — 临时消息提示（基于 @kobalte/core/toast）。
 *
 * 设计要点：
 * - 复用 Kobalte Toast 的 Region/List/Toast/CloseButton/Title/Description 模式
 * - 抽象 toaster API（show/success/error/warning/info/dismiss/clear），对齐官方推荐模式
 * - variant: default | success | error | warning | info
 * - 通过 Show 控制可选 Title/Description
 * - CSS 变量驱动主题，与 button.css 一致
 *
 * 使用模式：
 * 1. 应用根部挂载 <ToastRegion /> 提供 toast 容器
 * 2. 业务代码调用 toast.success("保存成功") 等方法显示
 */

import { Show, type Component, type JSX } from "solid-js"
import { Toast as KobalteToast, toaster } from "@kobalte/core/toast"
import "./toast.css"

/** Toast 视觉变体。 */
export type ToastVariant = "default" | "success" | "error" | "warning" | "info"

/** Toast 组件属性。 */
export interface ToastProps {
  /** 由 toaster.show 回调注入的 toast id。 */
  readonly toastId: number
  /** 视觉变体，默认 default。 */
  readonly variant?: ToastVariant
  /** 标题。 */
  readonly title?: JSX.Element
  /** 描述内容。 */
  readonly description?: JSX.Element
  /** 子内容（覆盖 description 的简单文本场景）。 */
  readonly children?: JSX.Element
  /** 是否显示关闭按钮，默认 true。 */
  readonly closable?: boolean
  /** 追加 class。 */
  readonly class?: string
}

/** Toast 区域属性。 */
export interface ToastRegionProps {
  /** 同时可见的最大数量，默认 3。 */
  readonly limit?: number
  /** 悬停/聚焦时是否暂停关闭计时，默认 true。 */
  readonly pauseOnInteraction?: boolean
  /** 页面失焦时是否暂停关闭计时，默认 false。 */
  readonly pauseOnPageIdle?: boolean
  /** 滑动关闭方向，默认 right。 */
  readonly swipeDirection?: "up" | "down" | "left" | "right"
  /** 追加 class。 */
  readonly class?: string
}

function buildToastClass(variant: ToastVariant, extra?: string): string {
  return ["cp-toast", `cp-toast--${variant}`, extra].filter(Boolean).join(" ")
}

/**
 * 单个 Toast 组件。通常由 toast.* 方法内部使用，也可直接组合。
 *
 * @example
 * <Toast toastId={id} variant="success" title="保存成功" description="数据已更新" />
 */
export const Toast: Component<ToastProps> = (props) => {
  const variant = (): ToastVariant => props.variant ?? "default"

  return (
    <KobalteToast
      toastId={props.toastId}
      class={buildToastClass(variant(), props.class)}
    >
      <div class="cp-toast__content">
        <Show when={props.title}>
          <KobalteToast.Title class="cp-toast__title">
            {props.title}
          </KobalteToast.Title>
        </Show>
        <Show when={props.description}>
          <KobalteToast.Description class="cp-toast__description">
            {props.description}
          </KobalteToast.Description>
        </Show>
        <Show when={props.children} fallback={null}>
          {props.children}
        </Show>
      </div>
      <Show when={props.closable ?? true}>
        <KobalteToast.CloseButton class="cp-toast__close" aria-label="关闭">
          ×
        </KobalteToast.CloseButton>
      </Show>
    </KobalteToast>
  )
}

/**
 * Toast 区域容器（应在应用根部挂载一次）。
 *
 * @example
 * <ToastRegion limit={3} pauseOnInteraction />
 */
export const ToastRegion: Component<ToastRegionProps> = (props) => {
  const limit = (): number => props.limit ?? 3
  const pauseOnInteraction = (): boolean => props.pauseOnInteraction ?? true
  const pauseOnPageIdle = (): boolean => props.pauseOnPageIdle ?? false
  const swipeDirection = (): "up" | "down" | "left" | "right" =>
    props.swipeDirection ?? "right"

  return (
    <KobalteToast.Region
      limit={limit()}
      pauseOnInteraction={pauseOnInteraction()}
      pauseOnPageIdle={pauseOnPageIdle()}
      swipeDirection={swipeDirection()}
    >
      <KobalteToast.List class="cp-toast__list" />
    </KobalteToast.Region>
  )
}

/** Toast 创建选项。 */
export interface ToastCreateOptions {
  readonly variant?: ToastVariant
  readonly title?: JSX.Element
  readonly description?: JSX.Element
  readonly duration?: number
}

/** 统一的 toast 便捷 API（基于 Kobalte toaster）。 */
export const toast = {
  /** 显示一个普通 toast。 */
  show(message: string | ToastCreateOptions): number {
    return toaster.show((p) => renderToast(p.toastId, message))
  },
  /** 成功提示。 */
  success(message: string, title?: JSX.Element): number {
    return toaster.show((p) =>
      renderToast(p.toastId, { variant: "success", description: message, title }),
    )
  },
  /** 错误提示。 */
  error(message: string, title?: JSX.Element): number {
    return toaster.show((p) =>
      renderToast(p.toastId, { variant: "error", description: message, title }),
    )
  },
  /** 警告提示。 */
  warning(message: string, title?: JSX.Element): number {
    return toaster.show((p) =>
      renderToast(p.toastId, { variant: "warning", description: message, title }),
    )
  },
  /** 信息提示。 */
  info(message: string, title?: JSX.Element): number {
    return toaster.show((p) =>
      renderToast(p.toastId, { variant: "info", description: message, title }),
    )
  },
  /** 关闭指定 toast。 */
  dismiss(id: number): void {
    toaster.dismiss(id)
  },
  /** 清空所有 toast。 */
  clear(): void {
    toaster.clear()
  },
}

function renderToast(toastId: number, opts: string | ToastCreateOptions): JSX.Element {
  const resolved: ToastCreateOptions =
    typeof opts === "string" ? { description: opts } : opts
  const variant = resolved.variant ?? "default"
  return (
    <Toast
      toastId={toastId}
      variant={variant}
      title={resolved.title}
      description={resolved.description}
    />
  )
}
