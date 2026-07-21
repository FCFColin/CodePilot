// components/ProviderConfig.tsx — Provider 配置面板
//
// 从 desktop/renderer/components/ProviderConfig.tsx 迁移至 @codepilot/app。
// 改用 app 包的 usePlatform (PlatformAPI) 而非直接读 window.api。

import { Show, For, createSignal, onMount, onCleanup, type JSX } from 'solid-js';
import { usePlatform } from '../context';

interface ProviderInfo {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
}

interface TestResult {
  readonly ok: boolean;
  readonly error?: string;
}

interface ProviderState {
  testing: boolean;
  result: TestResult | null;
  settingDefault: boolean;
  setDefaultError: string | null;
  setDefaultOk: boolean;
}

interface ProviderConfigProps {
  readonly onClose: () => void;
}

export function ProviderConfig(props: ProviderConfigProps): JSX.Element {
  const platform = usePlatform();

  const [providers, setProviders] = createSignal<ProviderInfo[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [defaultId, setDefaultId] = createSignal<string | null>(null);
  const [states, setStates] = createSignal<Map<string, ProviderState>>(new Map());

  function updateState(id: string, patch: Partial<ProviderState>) {
    setStates((prev) => {
      const next = new Map(prev);
      const cur = next.get(id) ?? {
        testing: false,
        result: null,
        settingDefault: false,
        setDefaultError: null,
        setDefaultOk: false,
      };
      next.set(id, { ...cur, ...patch });
      return next;
    });
  }

  async function refreshProviders() {
    setLoading(true);
    setError(null);
    try {
      const list = (await platform.api.listProviders!()).map(
        (p: { id: string; name: string; enabled: boolean }): ProviderInfo => ({
          id: p.id,
          name: p.name,
          enabled: p.enabled,
        }),
      );
      setProviders(list);
      try {
        const cfg = (await platform.api.getConfig!('default_provider')) as
          string | null | undefined;
        setDefaultId(typeof cfg === 'string' ? cfg : null);
      } catch {
        // 忽略
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  onMount(() => {
    void refreshProviders();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', onKey);
    onCleanup(() => window.removeEventListener('keydown', onKey));
  });

  async function handleTest(id: string) {
    updateState(id, { testing: true, result: null });
    try {
      const result = await platform.api.testProvider!(id);
      updateState(id, { testing: false, result });
    } catch (err) {
      updateState(id, {
        testing: false,
        result: { ok: false, error: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  async function handleSetDefault(id: string) {
    updateState(id, { settingDefault: true, setDefaultError: null, setDefaultOk: false });
    try {
      await platform.api.setDefaultProvider!(id);
      setDefaultId(id);
      updateState(id, { settingDefault: false, setDefaultOk: true });
    } catch (err) {
      updateState(id, {
        settingDefault: false,
        setDefaultError: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <div class="provider-config-overlay" onClick={props.onClose}>
      <div class="provider-config" onClick={(e) => e.stopPropagation()}>
        <div class="provider-config__header">
          <h2 class="provider-config__title">Provider 配置</h2>
          <button class="provider-config__close" onClick={props.onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div class="provider-config__body">
          <Show when={loading()}>
            <div class="provider-config__loading">
              <div class="app-spinner" />
              <p>加载 Provider 列表…</p>
            </div>
          </Show>
          <Show when={error()}>
            <div class="provider-config__error">
              <p>加载失败: {error()}</p>
              <button class="provider-config__retry" onClick={() => void refreshProviders()}>
                重试
              </button>
            </div>
          </Show>
          <Show when={!loading() && !error()}>
            <Show
              when={providers().length > 0}
              fallback={
                <div class="provider-config__empty">
                  未配置任何 Provider。
                  <br />
                  请在配置文件中添加 Provider 后刷新。
                </div>
              }
            >
              <ul class="provider-config__list">
                <For each={providers()}>
                  {(provider) => {
                    const state = () =>
                      states().get(provider.id) ?? {
                        testing: false,
                        result: null,
                        settingDefault: false,
                        setDefaultError: null,
                        setDefaultOk: false,
                      };
                    const isDefault = () => defaultId() === provider.id;
                    return (
                      <li
                        class="provider-config__item"
                        classList={{ 'provider-config__item--disabled': !provider.enabled }}
                      >
                        <div class="provider-config__item-main">
                          <span class="provider-config__name">{provider.name}</span>
                          <span
                            class="provider-config__badge"
                            classList={{
                              'provider-config__badge--enabled': provider.enabled,
                              'provider-config__badge--disabled': !provider.enabled,
                            }}
                          >
                            {provider.enabled ? '已启用' : '已禁用'}
                          </span>
                          <Show when={isDefault()}>
                            <span class="provider-config__badge provider-config__badge--default">
                              默认
                            </span>
                          </Show>
                        </div>
                        <div class="provider-config__actions">
                          <button
                            class="provider-config__btn provider-config__btn--test"
                            disabled={state().testing}
                            onClick={() => void handleTest(provider.id)}
                          >
                            {state().testing ? '测试中…' : '测试'}
                          </button>
                          <button
                            class="provider-config__btn provider-config__btn--default"
                            disabled={state().settingDefault || isDefault()}
                            onClick={() => void handleSetDefault(provider.id)}
                          >
                            {state().settingDefault
                              ? '设置中…'
                              : isDefault()
                                ? '当前默认'
                                : '设为默认'}
                          </button>
                        </div>
                        <Show when={state().result}>
                          {(result) => (
                            <div
                              class="provider-config__result"
                              classList={{
                                'provider-config__result--ok': result().ok,
                                'provider-config__result--err': !result().ok,
                              }}
                            >
                              <span class="provider-config__result-icon">
                                {result().ok ? '✓' : '⚠'}
                              </span>
                              <span class="provider-config__result-text">
                                {result().ok ? '测试通过' : (result().error ?? '测试失败')}
                              </span>
                              <Show
                                when={
                                  !result().ok && result().error?.includes('not yet implemented')
                                }
                              >
                                <span class="provider-config__result-hint">（功能暂不可用）</span>
                              </Show>
                            </div>
                          )}
                        </Show>
                        <Show when={state().setDefaultError}>
                          {(err) => (
                            <div class="provider-config__result provider-config__result--err">
                              <span class="provider-config__result-icon">⚠</span>
                              <span class="provider-config__result-text">{err()}</span>
                            </div>
                          )}
                        </Show>
                        <Show when={state().setDefaultOk && !state().setDefaultError}>
                          <div class="provider-config__result provider-config__result--ok">
                            <span class="provider-config__result-icon">✓</span>
                            <span class="provider-config__result-text">已设为默认</span>
                          </div>
                        </Show>
                      </li>
                    );
                  }}
                </For>
              </ul>
            </Show>
          </Show>
        </div>
        <div class="provider-config__footer">
          <button
            class="provider-config__btn"
            onClick={() => void refreshProviders()}
            disabled={loading()}
          >
            刷新
          </button>
        </div>
      </div>
    </div>
  );
}
