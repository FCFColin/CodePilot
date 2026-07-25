// pages/settings.tsx — Opencode V2 风格设置页
//
// 职责:
//   - 左侧垂直导航栏（通用 / 提供商 / 高级设置）
//   - 右侧内容面板，使用 SettingsList + SettingsRow 行布局
//   - Provider 配置：已连接 / 热门 / 自定义 provider 分区
//   - 主题切换、平台信息、返回首页

import { For, Show, createEffect, createSignal, onMount, type JSX } from 'solid-js';
import { A } from '@solidjs/router';
import { usePlatform, useTheme } from '../context';
import { ProviderFormDialog } from '../components/ProviderFormDialog';

type SettingsTab = 'general' | 'providers' | 'advanced';

interface NavItem {
  readonly id: SettingsTab;
  readonly label: string;
  readonly icon: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'general', label: '通用', icon: '⚙' },
  { id: 'providers', label: '提供商', icon: '🔌' },
  { id: 'advanced', label: '高级设置', icon: '🔧' },
];

// ─── SettingsRow 组件 ──────────────────────────────────────────────────

interface SettingsRowProps {
  readonly title: string;
  readonly description?: string;
  readonly children: JSX.Element;
}

function SettingsRow(props: SettingsRowProps): JSX.Element {
  return (
    <div class="settings-row">
      <div class="settings-row__text">
        <span class="settings-row__title">{props.title}</span>
        <Show when={props.description}>
          <span class="settings-row__description">{props.description}</span>
        </Show>
      </div>
      <div class="settings-row__control">{props.children}</div>
    </div>
  );
}

// ─── SettingsList 组件 ─────────────────────────────────────────────────

function SettingsList(props: { readonly children: JSX.Element }): JSX.Element {
  return <div class="settings-list">{props.children}</div>;
}

// ─── SettingsPage 主组件 ───────────────────────────────────────────────

export function SettingsPage(): JSX.Element {
  const platform = usePlatform();
  const theme = useTheme();
  const [activeTab, setActiveTab] = createSignal<SettingsTab>('general');

  // Provider 配置状态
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

  // 遥测配置状态 (P3-A-3, ADR-001: Desktop opt-in OTLP)
  const [telemetryEnabled, setTelemetryEnabled] = createSignal(false);
  const [telemetryEndpoint, setTelemetryEndpoint] = createSignal('');
  const [telemetrySaving, setTelemetrySaving] = createSignal(false);
  const [telemetryMsg, setTelemetryMsg] = createSignal<string | null>(null);

  createEffect(() => {
    document.title = '设置 - CodePilot';
  });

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

  // 遥测配置加载/保存 (P3-A-3): namespace="telemetry", keys="enabled"/"endpoint"
  async function loadTelemetry() {
    if (!platform.api.storeGet) return;
    try {
      const enabledRaw = await platform.api.storeGet('telemetry', 'enabled');
      setTelemetryEnabled(enabledRaw === '1' || enabledRaw === 'true');
      const endpoint = await platform.api.storeGet('telemetry', 'endpoint');
      setTelemetryEndpoint(endpoint ?? '');
    } catch {
      // 读取失败时保持默认值 (关闭 + 空 endpoint)
    }
  }

  async function saveTelemetry() {
    if (!platform.api.storeSet) return;
    setTelemetrySaving(true);
    setTelemetryMsg(null);
    try {
      await platform.api.storeSet('telemetry', 'enabled', telemetryEnabled() ? '1' : '0');
      await platform.api.storeSet('telemetry', 'endpoint', telemetryEndpoint().trim());
      setTelemetryMsg('已保存 (重启应用后生效)');
    } catch (err) {
      setTelemetryMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTelemetrySaving(false);
    }
  }

  onMount(() => {
    void refreshProviders();
    void loadTelemetry();
  });

  const existingIds = () => Object.keys(providers());

  function handleAdd() {
    setEditingProvider(null);
    setShowForm(true);
  }

  function handleEdit(id: string) {
    const config = providers()[id];
    if (!config) return;
    setEditingProvider({ id, config });
    setShowForm(true);
  }

  function handleFormSaved() {
    setShowForm(false);
    setEditingProvider(null);
    void refreshProviders();
  }

  function handleFormCancel() {
    setShowForm(false);
    setEditingProvider(null);
  }

  function handleDeleteClick(id: string) {
    setDeletingProvider({ id, name: id });
  }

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

  function handleDeleteCancel() {
    setDeletingProvider(null);
  }

  // ─── 通用设置面板 ──────────────────────────────────────────────────────

  const GeneralPanel = (): JSX.Element => (
    <div class="settings-panel">
      <h2 class="settings-panel__title">通用</h2>

      <div class="settings-panel__section">
        <h3 class="settings-panel__section-title">外观</h3>
        <SettingsList>
          <SettingsRow title="主题" description={`当前: ${theme.currentThemeName()} (模式: ${theme.mode()})`}>
            <select
              class="settings-page__select"
              value={theme.currentThemeName()}
              onChange={(e) => theme.setTheme(e.currentTarget.value)}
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
          </SettingsRow>
          <SettingsRow title="颜色模式" description="切换暗色/亮色模式">
            <button class="settings-page__button" onClick={() => theme.toggleMode()}>
              切换暗/亮模式
            </button>
          </SettingsRow>
        </SettingsList>
      </div>

      <div class="settings-panel__section">
        <h3 class="settings-panel__section-title">平台</h3>
        <SettingsList>
          <SettingsRow title="平台种类" description="当前运行平台">
            <span class="settings-row__value">{platform.kind}</span>
          </SettingsRow>
        </SettingsList>
      </div>
    </div>
  );

  // ─── 提供商设置面板 ────────────────────────────────────────────────────

  const ProvidersPanel = (): JSX.Element => (
    <div class="settings-panel">
      <div class="settings-panel__header">
        <h2 class="settings-panel__title">提供商</h2>
        <button
          class="settings-page__button settings-page__button--primary"
          onClick={handleAdd}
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
        {/* 已连接的提供商 */}
        <div class="settings-panel__section">
          <h3 class="settings-panel__section-title">已连接的提供商</h3>
          <Show
            when={existingIds().length > 0}
            fallback={
              <SettingsList>
                <SettingsRow title="暂无提供商" description="点击下方按钮添加自定义提供商">
                  <span />
                </SettingsRow>
              </SettingsList>
            }
          >
            <SettingsList>
              <For each={Object.entries(providers())}>
                {([id, config]) => (
                  <SettingsRow
                    title={id}
                    description={`${String(config.type ?? '-')} · ${String(config.model || config.base_url || '-')}`}
                  >
                    <div class="provider-card__actions">
                      <button class="settings-page__button" onClick={() => handleEdit(id)}>
                        编辑
                      </button>
                      <button
                        class="settings-page__button settings-page__button--danger"
                        onClick={() => handleDeleteClick(id)}
                      >
                        删除
                      </button>
                    </div>
                  </SettingsRow>
                )}
              </For>
            </SettingsList>
          </Show>
        </div>

        {/* 热门提供商（占位，后续可对接真实 provider registry） */}
        <div class="settings-panel__section">
          <h3 class="settings-panel__section-title">热门提供商</h3>
          <SettingsList>
            <SettingsRow title="OpenAI" description="使用 GPT-4o / GPT-4o-mini 或 API 密钥连接">
              <button class="settings-page__button" onClick={handleAdd}>
                + 连接
              </button>
            </SettingsRow>
            <SettingsRow title="Anthropic" description="使用 Claude 3.5 Sonnet / Opus 或 API 密钥连接">
              <button class="settings-page__button" onClick={handleAdd}>
                + 连接
              </button>
            </SettingsRow>
            <SettingsRow title="DeepSeek" description="使用 DeepSeek-V3 / DeepSeek-R1 或 API 密钥连接">
              <button class="settings-page__button" onClick={handleAdd}>
                + 连接
              </button>
            </SettingsRow>
          </SettingsList>
        </div>

        {/* 自定义提供商 */}
        <div class="settings-panel__section">
          <h3 class="settings-panel__section-title">自定义提供商</h3>
          <SettingsList>
            <SettingsRow
              title="OpenAI 兼容"
              description="配置与 OpenAI 兼容的自定义提供商"
            >
              <button class="settings-page__button" onClick={handleAdd}>
                + 连接
              </button>
            </SettingsRow>
          </SettingsList>
        </div>
      </Show>
    </div>
  );

  // ─── 高级设置面板 ──────────────────────────────────────────────────────

  const AdvancedPanel = (): JSX.Element => (
    <div class="settings-panel">
      <h2 class="settings-panel__title">高级设置</h2>
      <SettingsList>
        <SettingsRow
          title="配置文件路径"
          description="Provider 配置写回 ~/.config/codepilot/config.json"
        >
          <span class="settings-row__value">~/.config/codepilot/</span>
        </SettingsRow>
      </SettingsList>

      <div class="settings-panel__section">
        <h3 class="settings-panel__section-title">遥测 (OTLP)</h3>
        <SettingsList>
          <SettingsRow
            title="启用 OTLP 遥测"
            description="opt-in: 默认关闭。启用后将通过 OTLP/HTTP 上报 span/metric 到指定 endpoint (ADR-001)"
          >
            <input
              type="checkbox"
              checked={telemetryEnabled()}
              onChange={(e) => setTelemetryEnabled(e.currentTarget.checked)}
            />
          </SettingsRow>
          <SettingsRow
            title="OTLP Endpoint"
            description="OTLP/HTTP 端点，如 http://your-collector:4318 (不含 /v1/traces 后缀)"
          >
            <input
              type="text"
              class="settings-page__input"
              placeholder="http://collector:4318"
              value={telemetryEndpoint()}
              onInput={(e) => setTelemetryEndpoint(e.currentTarget.value)}
              disabled={!telemetryEnabled()}
            />
          </SettingsRow>
          <SettingsRow title="" description="">
            <button
              class="settings-page__button settings-page__button--primary"
              onClick={() => void saveTelemetry()}
              disabled={telemetrySaving()}
            >
              {telemetrySaving() ? '保存中…' : '保存遥测配置'}
            </button>
          </SettingsRow>
          <Show when={telemetryMsg()}>
            <p class="settings-page__hint" style={{ margin: '0 0 8px 0' }}>
              {telemetryMsg()}
            </p>
          </Show>
        </SettingsList>
      </div>
    </div>
  );

  return (
    <section class="settings-page-v2" aria-label="设置">
      {/* 左侧导航栏 */}
      <aside class="settings-nav">
        <div class="settings-nav__header">
          <A href="/" class="settings-nav__back">
            ← 返回首页
          </A>
        </div>
        <nav class="settings-nav__items" aria-label="设置导航">
          <For each={NAV_ITEMS}>
            {(item) => (
              <button
                class="settings-nav__item"
                classList={{ 'settings-nav__item--active': activeTab() === item.id }}
                onClick={() => setActiveTab(item.id)}
                aria-current={activeTab() === item.id ? 'page' : undefined}
              >
                <span class="settings-nav__icon">{item.icon}</span>
                <span class="settings-nav__label">{item.label}</span>
              </button>
            )}
          </For>
        </nav>
        <div class="settings-nav__footer">
          <span>CodePilot Desktop</span>
        </div>
      </aside>

      {/* 右侧内容面板 */}
      <div class="settings-content">
        <Show when={activeTab() === 'general'}>
          <GeneralPanel />
        </Show>
        <Show when={activeTab() === 'providers'}>
          <ProvidersPanel />
        </Show>
        <Show when={activeTab() === 'advanced'}>
          <AdvancedPanel />
        </Show>
      </div>

      {/* Provider 表单对话框 */}
      <Show when={showForm()}>
        <ProviderFormDialog
          initial={editingProvider() ?? undefined}
          existingIds={existingIds()}
          onSaved={handleFormSaved}
          onCancel={handleFormCancel}
        />
      </Show>

      {/* Provider 删除确认对话框 */}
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
                  class="settings-page__button settings-page__button--danger"
                  onClick={() => void handleDeleteConfirm()}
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
