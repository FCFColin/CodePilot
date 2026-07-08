// components/Logo.tsx - ASCII Logo 显示
// 对应 OpenCode packages/tui/src/component/logo.tsx
// 设计: CodePilot ASCII art + 版本号 + 副标题, 启动时短暂展示
//
// T6.1 (audit-v2 #44/#91): 新增组件, 逐步补齐 65+ SolidJS 组件缺口

import { For, Show } from "solid-js"

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** CodePilot ASCII art (4 行, 与 banner.ts buildBanner 一致) */
export const LOGO_ASCII = [
  "  ___           _  _       _  _         _     ___           _     ",
  " / __| ___ __  | || | ___ | || |_  _ __| |_  | _ \\_ _ _____(_)___ ",
  "| (_ |/ -_) _\\ | __ / _ \\| __ \\ || / _|  _| |  _/ '_/ _ \\ \\ / / _ \\",
  " \\___|\\___\\__| |_||_\\___/|_||_\\_,_\\__|\\__| |_| |_| \\___/_\\_\\_\\___/",
] as const

export const LOGO_VERSION = "0.1.0"
export const LOGO_SUBTITLE = "AI Coding Assistant (TS Migration)"

/** Logo 颜色 (默认 cyan) */
export const LOGO_DEFAULT_COLOR = "cyan"

// ---------------------------------------------------------------------------
// Logo 组件
// ---------------------------------------------------------------------------

export interface LogoProps {
  /** 颜色 (默认 cyan) */
  readonly color?: string
  /** 是否显示版本号 (默认 true) */
  readonly showVersion?: boolean
  /** 是否显示副标题 (默认 true) */
  readonly showSubtitle?: boolean
  /** 自定义版本号 (默认 LOGO_VERSION) */
  readonly version?: string
}

export function Logo(props: LogoProps = {}) {
  const color = () => props.color ?? LOGO_DEFAULT_COLOR
  const version = () => props.version ?? LOGO_VERSION
  return (
    <box flexDirection="column" paddingX={1}>
      <For each={LOGO_ASCII}>
        {(line) => <text fg={color()}>{line}</text>}
      </For>
      <Show when={props.showVersion !== false}>
        <text fg={color()}>v{version()}</text>
      </Show>
      <Show when={props.showSubtitle !== false}>
        <text fg="white">{LOGO_SUBTITLE}</text>
      </Show>
    </box>
  )
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount 周期)
// ---------------------------------------------------------------------------

export interface LogoController {
  readonly lines: ReadonlyArray<string>
  readonly version: string
  readonly subtitle: string
  readonly formatVersion: () => string
  readonly formatLine: (index: number) => string | undefined
}

export function createLogoController(opts: { version?: string } = {}): LogoController {
  const version = opts.version ?? LOGO_VERSION
  return {
    lines: [...LOGO_ASCII],
    version,
    subtitle: LOGO_SUBTITLE,
    formatVersion: () => `v${version}`,
    formatLine: (index: number) => LOGO_ASCII[index],
  }
}
