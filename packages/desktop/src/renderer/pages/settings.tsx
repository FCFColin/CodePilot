// pages/settings.tsx — 设置页骨架 (P3-5)
//
// 职责:
//   - 展示应用设置入口 (主题切换 / 平台信息 / 返回首页)
//   - 复用 ThemeProvider (P3-3) 的命名主题列表, 提供下拉切换
//   - 占位: Provider 配置 (P1-8) / Settings 5 层合并 (P7-6) 待后续任务实现
//
// 路由: /settings (由 app.tsx 装配)
//
// 设计:
//   - 纯展示骨架, 不引入新依赖
//   - 依赖 useTheme (必须在 ThemeProvider 内, app.tsx 已装配)
//   - 依赖 usePlatform (展示平台种类)
//   - 使用 @solidjs/router 的 A 组件提供返回首页链接

import { For, Show, type JSX } from "solid-js"
import { A } from "@solidjs/router"
import { usePlatform, useTheme } from "../context"

/**
 * 设置页 — 应用设置入口骨架。
 *
 * 当前功能:
 *   - 主题切换 (命名主题下拉, 复用 ThemeProvider)
 *   - 平台信息展示
 *   - 返回首页链接
 *
 * 占位 (后续任务实现):
 *   - Provider 配置 (P1-8)
 *   - Settings 5 层合并 (P7-6)
 */
export function SettingsPage(): JSX.Element {
  const platform = usePlatform()
  const theme = useTheme()

  return (
    <section class="settings-page" aria-label="设置">
      <header class="settings-page__header">
        <h1 class="settings-page__title">设置</h1>
        <A href="/" class="settings-page__back">
          ← 返回首页
        </A>
      </header>

      <div class="settings-page__sections">
        {/* ─── 主题 ─────────────────────────────────────────────── */}
        <section class="settings-page__section" aria-label="主题">
          <h2 class="settings-page__section-title">主题</h2>
          <p class="settings-page__hint">
            当前主题: <strong>{theme.currentThemeName()}</strong>
            {" "}
            (模式: {theme.mode()})
          </p>
          <label class="settings-page__field">
            <span class="settings-page__label">切换主题</span>
            <select
              class="settings-page__select"
              value={theme.currentThemeName()}
              onChange={(e) => {
                const name = e.currentTarget.value
                theme.setTheme(name)
              }}
            >
              <For each={theme.themes()}>
                {(t) => (
                  <option value={t.name}>
                    {t.displayName}
                    {t.builtin ? "" : " (自定义)"}
                  </option>
                )}
              </For>
            </select>
          </label>
          <button
            class="settings-page__button"
            onClick={() => theme.toggleMode()}
          >
            切换暗/亮模式
          </button>
        </section>

        {/* ─── 平台信息 ─────────────────────────────────────────── */}
        <section class="settings-page__section" aria-label="平台信息">
          <h2 class="settings-page__section-title">平台信息</h2>
          <dl class="settings-page__info">
            <dt>平台种类</dt>
            <dd>{platform.kind}</dd>
          </dl>
        </section>

        {/* ─── 占位: Provider 配置 (P1-8) ──────────────────────── */}
        <section class="settings-page__section" aria-label="Provider 配置">
          <h2 class="settings-page__section-title">Provider 配置</h2>
          <Show
            when={false}
            fallback={
              <p class="settings-page__placeholder">
                Provider 配置将在 P1-8 实现。
              </p>
            }
          >
            {/* P1-8: Provider 列表 / 编辑表单 */}
            {null}
          </Show>
        </section>

        {/* ─── 占位: 高级设置 (P7-6) ───────────────────────────── */}
        <section class="settings-page__section" aria-label="高级设置">
          <h2 class="settings-page__section-title">高级设置</h2>
          <p class="settings-page__placeholder">
            Settings 5 层合并将在 P7-6 实现。
          </p>
        </section>
      </div>
    </section>
  )
}
