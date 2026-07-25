/**
 * Tabs 组件 — 选项卡（基于 @kobalte/core/tabs）。
 *
 * 设计要点：
 * - 复用 Kobalte Tabs 的 WAI-ARIA 模式（List/Trigger/Indicator/Content）
 * - 支持 value/defaultValue/onChange 受控与非受控
 * - orientation: horizontal | vertical
 * - activationMode: automatic | manual
 * - disabled 全局禁用
 * - CSS 变量驱动主题，与 button.css 一致
 */

import { For, type Component, type JSX } from "solid-js"
import { Tabs as KobalteTabs } from "@kobalte/core/tabs"
import "./tabs.css"

/** Tabs 选项卡条目定义。 */
export interface TabItem {
  /** 选项值（必须唯一）。 */
  readonly value: string
  /** 触发器展示内容。 */
  readonly label: JSX.Element
  /** 对应面板内容。 */
  readonly content: JSX.Element
  /** 该项是否禁用。 */
  readonly disabled?: boolean
}

/** Tabs 方向。 */
export type TabsOrientation = "horizontal" | "vertical"

/** Tabs 激活模式。 */
export type TabsActivationMode = "automatic" | "manual"

/** Tabs 组件属性。 */
export interface TabsProps {
  /** 受控当前值。 */
  readonly value?: string
  /** 非受控默认值。 */
  readonly defaultValue?: string
  /** 值变化回调。 */
  readonly onChange?: (value: string) => void
  /** 方向，默认 horizontal。 */
  readonly orientation?: TabsOrientation
  /** 激活模式，默认 automatic。 */
  readonly activationMode?: TabsActivationMode
  /** 全局禁用。 */
  readonly disabled?: boolean
  /** 选项卡条目列表。 */
  readonly items: readonly TabItem[]
  /** 追加 class。 */
  readonly class?: string
}

function buildTabsClass(extra?: string): string {
  return ["cp-tabs", extra].filter(Boolean).join(" ")
}

/**
 * 基础 Tabs 组件。
 *
 * @example
 * <Tabs
 *   defaultValue="profile"
 *   items={[
 *     { value: "profile", label: "Profile", content: <ProfilePanel /> },
 *     { value: "settings", label: "Settings", content: <SettingsPanel /> },
 *   ]}
 * />
 */
export const Tabs: Component<TabsProps> = (props) => {
  const orientation = (): TabsOrientation => props.orientation ?? "horizontal"
  const activationMode = (): TabsActivationMode => props.activationMode ?? "automatic"

  return (
    <KobalteTabs
      class={buildTabsClass(props.class)}
      value={props.value}
      defaultValue={props.defaultValue}
      onChange={props.onChange}
      orientation={orientation()}
      activationMode={activationMode()}
      disabled={props.disabled}
    >
      <KobalteTabs.List class="cp-tabs__list">
        <For each={props.items}>
          {(item) => (
            <KobalteTabs.Trigger
              class="cp-tabs__trigger"
              value={item.value}
              disabled={item.disabled}
            >
              {item.label}
            </KobalteTabs.Trigger>
          )}
        </For>
        <KobalteTabs.Indicator class="cp-tabs__indicator" />
      </KobalteTabs.List>
      <For each={props.items}>
        {(item) => (
          <KobalteTabs.Content class="cp-tabs__content" value={item.value}>
            {item.content}
          </KobalteTabs.Content>
        )}
      </For>
    </KobalteTabs>
  )
}
