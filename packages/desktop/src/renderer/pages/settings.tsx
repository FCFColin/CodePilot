// pages/settings.tsx — 设置页骨架 (P3-5)
//
// 职责:
//   - 展示应用设置入口 (主题切换 / 平台信息 / 返回首页)
//   - 复用 ThemeProvider (P3-3) 的命名主题列表, 提供下拉切换
//   - Provider 配置 UI (Task 7): 列表 + 新增/编辑表单 + 删除确认
//   - 占位: Settings 5 层合并 (P7-6) 待后续任务实现
//
// 路由: /settings (由 app.tsx 装配)
//
// 设计:
//   - 依赖 useTheme (必须在 ThemeProvider 内, app.tsx 已装配)
//   - 依赖 usePlatform (展示平台种类 + Provider 配置 CRUD)
//   - 使用 @solidjs/router 的 A 组件提供返回首页链接

import { For, Show, createEffect, createSignal, onMount, type JSX } from 'solid-js';
import { A } from '@solidjs/router';
import { usePlatform, useTheme } from '../context';
import { ProviderFormDialog } from '../components/ProviderFormDialog';

/**
 * 设置页 — 应用设置入口骨架。
 *
 * 当前功能:
 *   - 主题切换 (命名主题下拉, 复用 ThemeProvider)
 *   - 平台信息展示
 *   - 返回首页链接
 *   - Provider 配置 UI (Task 7: 列表 + 新增/编辑表单 + 删除确认)
 *
 * 占位 (后续任务实现):
 *   - Settings 5 层合并 (P7-6)
 */
export function SettingsPage(): JSX.Element {
  const platform = usePlatform();
  const theme = useTheme();

  // ─── Provider 配置状态 (Task 7) ──────────────────────────────
  const [providers, setProviders] = createSignal<Record<string, Record<string, unknown>>>({});
  const [loadingProviders, setLoadingProviders] = createSignal(true);
  const [providerError, setProviderError] = createSignal<string | null>(null);
  const [showForm, setShowForm] = createSignal(false);
  const [editingProvider, setEditingProvider] = createSignal<{
    id: string;
    config: Record<string, unknown>;
  } | null>(null);
  const [deletingProvider, setDeletingProvider] = createSignal<{
    id: string;
    name: string;
  } | null>(null);

  createEffect(() => {
    document.title = '设置 - CodePilot';
  });

  /** 加载 provider 配置列表（listProviderConfigs 返回 Record<id, ProviderConfig>）。 */
  async function refreshProviders() {
    if (!platform.api.listProviderConfigs) {
      setLoadingProviders(false);
      return;
    }
    setLoadingProviders(true);
    setProviderError(null);
    try {
      const list = await platform.api.listProviderConfigs();
      setProviders(list);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingProviders(false);
    }
  }

  onMount(() => {
    void refreshProviders();
  });

  /** 已存在的 provider ID 列表（用于新增模式唯一性校验）。 */
  const existingIds = () => Object.keys(providers());

  /** 点击"新增 Provider"按钮。 */
  function handleAdd() {
    setEditingProvider(null);
    setShowForm(true);
  }

  /** 点击"编辑"按钮。 */
  function handleEdit(id: string) {
    const config = providers()[id];
    if (!config) return;
    setEditingProvider({ id, config });
    setShowForm(true);
  }

  /** 表单保存成功后回调（刷新列表 + 关闭表单）。 */
  function handleFormSaved() {
    setShowForm(false);
    setEditingProvider(null);
    void refreshProviders();
  }

  /** 表单取消。 */
  function handleFormCancel() {
    setShowForm(false);
    setEditingProvider(null);
  }

  /** 点击"删除"按钮（打开确认对话框）。 */
  function handleDeleteClick(id: string) {
    setDeletingProvider({ id, name: id });
  }

  /** 确认删除。 */
  async function handleDeleteConfirm() {
    const target = deletingProvider();
    if (!target) return;
    try {
      await platform.api.deleteProvider!(target.id);
      setDeletingProvider(null);
      void refreshProviders();
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : String(err));
      setDeletingProvider(null);
    }
  }

  /** 取消删除。 */
  function handleDeleteCancel() {
    setDeletingProvider(null);
  }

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
            当前主题: <strong>{theme.currentThemeName()}</strong> (模式: {theme.mode()})
          </p>
          <label class="settings-page__field">
            <span class="settings-page__label">切换主题</span>
            <select
              class="settings-page__select"
              value={theme.currentThemeName()}
              onChange={(e) => {
                const name = e.currentTarget.value;
                theme.setTheme(name);
              }}
            >
              <For each={theme.themes()}>
                {(t) => (
                  <option value={t.name}>
                    {t.displayName}
                    {t.builtin ? '' : ' (自定义)'}
                  </option>
                )}
              </For>
            </select>
          </label>
          <button class="settings-page__button" onClick={() => theme.toggleMode()}>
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

        {/* ─── Provider 配置 (Task 7) ──────────────────────────── */}
        <section class="settings-page__section" aria-label="Provider 配置">
          <h2 class="settings-page__section-title">Provider 配置</h2>
          <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '12px' }}>
            <p class="settings-page__hint" style={{ margin: '0' }}>
              管理已配置的 Provider（新增/编辑/删除，写回 ~/.config/codepilot/config.json）
            </p>
            <button
              class="settings-page__button"
              onClick={handleAdd}
              style={{ background: 'var(--accent)', color: '#fff', 'border-color': 'var(--accent)' }}
            >
              + 新增 Provider
            </button>
          </div>

          <Show when={loadingProviders()}>
            <p class="settings-page__placeholder">加载 Provider 列表…</p>
          </Show>

          <Show when={providerError()}>
            <p class="provider-form-error" style={{ 'margin-bottom': '8px' }}>
              {providerError()}
            </p>
          </Show>

          <Show when={!loadingProviders() && !providerError()}>
            <Show
              when={existingIds().length > 0}
              fallback={
                <p class="settings-page__placeholder">
                  暂无 Provider，点击"新增 Provider"添加。
                </p>
              }
            >
              <div class="provider-list">
                <For each={Object.entries(providers())}>
                  {([id, config]) => (
                    <div class="provider-card">
                      <div class="provider-card__info">
                        <span class="provider-card__name">{id}</span>
                        <span class="provider-card__meta">
                          {String(config.type ?? '-')} · {String(config.model || config.base_url || '-')}
                        </span>
                      </div>
                      <div class="provider-card__actions">
                        <button
                          class="settings-page__button"
                          onClick={() => handleEdit(id)}
                        >
                          编辑
                        </button>
                        <button
                          class="settings-page__button"
                          onClick={() => handleDeleteClick(id)}
                          style={{ color: 'var(--error)', 'border-color': 'var(--error)' }}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </section>

        {/* ─── 占位: 高级设置 (P7-6) ───────────────────────────── */}
        <section class="settings-page__section" aria-label="高级设置">
          <h2 class="settings-page__section-title">高级设置</h2>
          <p class="settings-page__placeholder">Settings 5 层合并将在 P7-6 实现。</p>
        </section>
      </div>

      {/* ─── Provider 表单对话框 (Task 7) ──────────────────────── */}
      <Show when={showForm()}>
        <ProviderFormDialog
          initial={editingProvider() ?? undefined}
          existingIds={existingIds()}
          onSaved={handleFormSaved}
          onCancel={handleFormCancel}
        />
      </Show>

      {/* ─── Provider 删除确认对话框 (Task 7) ─────────────────── */}
      <Show when={deletingProvider()}>
        {(target) => (
          <div
            class="provider-delete-dialog"
            onClick={(e) => {
              if (e.target === e.currentTarget) handleDeleteCancel();
            }}
          >
            <div class="provider-delete-dialog__content">
              <h2 class="settings-page__section-title">确认删除 Provider</h2>
              <p class="settings-page__hint" style={{ margin: '0 0 16px 0' }}>
                确认要删除 Provider <strong>{target().name}</strong> 吗？此操作将写回配置文件，无法撤销。
              </p>
              <div class="provider-form-actions">
                <button class="settings-page__button" onClick={handleDeleteCancel}>
                  取消
                </button>
                <button
                  class="settings-page__button"
                  onClick={() => void handleDeleteConfirm()}
                  style={{ background: 'var(--error)', color: '#fff', 'border-color': 'var(--error)' }}
                >
                  确认删除
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>
    </section>
  );
}
