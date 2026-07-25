/**
 * Avatar 组件 — 用户头像。
 *
 * 设计要点：
 * - size: sm/md/lg
 * - 优先渲染 src 图片，失败或缺失时回退到 fallback 文本（取 name 首字母）
 * - status: online/offline/busy 在右下角显示状态点
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { createSignal, type Component, type JSX } from "solid-js"
import "./avatar.css"

/** Avatar 尺寸。 */
export type AvatarSize = "sm" | "md" | "lg"

/** Avatar 在线状态。 */
export type AvatarStatus = "online" | "offline" | "busy"

/** Avatar 组件属性。 */
export interface AvatarProps {
  /** 用户名（用于 alt 与 fallback 首字母）。 */
  readonly name: string
  /** 头像图片地址。 */
  readonly src?: string
  /** 尺寸，默认 md。 */
  readonly size?: AvatarSize
  /** 在线状态，缺省不显示状态点。 */
  readonly status?: AvatarStatus
  /** 自定义回退内容。 */
  readonly fallback?: JSX.Element
  /** 追加 class。 */
  readonly class?: string
}

/** 取 name 首字母（最多 2 个字符）作为 fallback。 */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase()
}

function buildAvatarClass(size: AvatarSize, status: AvatarStatus | undefined, extra?: string): string {
  return ["cp-avatar", `cp-avatar--${size}`, status ? `cp-avatar--${status}` : null, extra]
    .filter(Boolean)
    .join(" ")
}

/**
 * 基础 Avatar 组件。
 *
 * @example
 * <Avatar name="Alice Lee" src="/a.png" size="lg" status="online" />
 * <Avatar name="Bob" />
 */
export const Avatar: Component<AvatarProps> = (props) => {
  const size = (): AvatarSize => props.size ?? "md"
  const [failed, setFailed] = createSignal(false)
  const showImage = (): boolean => Boolean(props.src) && !failed()

  return (
    <span class={buildAvatarClass(size(), props.status, props.class)}>
      {showImage() ? (
        <img
          class="cp-avatar__img"
          src={props.src}
          alt={props.name}
          onError={() => setFailed(true)}
        />
      ) : (
        <span class="cp-avatar__fallback">{props.fallback ?? initialsOf(props.name)}</span>
      )}
      {props.status && <span class="cp-avatar__status" aria-label={`status: ${props.status}`} />}
    </span>
  )
}
