// components/Spinner.tsx - 加载指示器
// 对应 OpenCode packages/tui/src/component/spinner.tsx
// 设计:
// - 8 帧动画 (⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏ braille 字符)
// - 帧间隔 80ms (与 OpenCode SPINNER_INTERVAL_MS 一致)
// - 可定制 label / color
// - 通过 createSpinnerController 暴露无 Provider 测试入口

import { createSignal, onCleanup, onMount, Show, type Accessor } from "solid-js"

// ---------------------------------------------------------------------------
// 常量 (与 OpenCode spinner.tsx 对齐)
// ---------------------------------------------------------------------------

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const
export const SPINNER_INTERVAL_MS = 80

export interface SpinnerProps {
  /** 加载提示文本 */
  readonly label?: string
  /** 颜色 (默认 cyan) */
  readonly color?: string
  /** 是否运行 (默认 true) */
  readonly active?: boolean
  /** 帧间隔 (默认 80ms) */
  readonly intervalMs?: number
}

// ---------------------------------------------------------------------------
// Spinner 组件
// ---------------------------------------------------------------------------

export function Spinner(props: SpinnerProps = {}) {
  const [frame, setFrame] = createSignal(0)

  let timer: ReturnType<typeof setInterval> | undefined
  onMount(() => {
    if (props.active === false) return
    timer = setInterval(() => {
      setFrame((prev) => (prev + 1) % SPINNER_FRAMES.length)
    }, props.intervalMs ?? SPINNER_INTERVAL_MS)
  })

  onCleanup(() => {
    if (timer) clearInterval(timer)
  })

  return (
    <box flexDirection="row">
      <text fg={props.color ?? "cyan"}>{SPINNER_FRAMES[frame()]}</text>
      <Show when={props.label}>
        <text> {props.label}</text>
      </Show>
    </box>
  )
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount 周期)
// ---------------------------------------------------------------------------

export interface SpinnerController {
  readonly frame: Accessor<number>
  readonly tick: () => void
  readonly reset: () => void
  readonly currentChar: () => string
}

export function createSpinnerController(): SpinnerController {
  const [frame, setFrame] = createSignal(0)
  return {
    frame,
    tick: () => setFrame((prev) => (prev + 1) % SPINNER_FRAMES.length),
    reset: () => setFrame(0),
    currentChar: () => SPINNER_FRAMES[frame()],
  }
}

export type { Accessor }
