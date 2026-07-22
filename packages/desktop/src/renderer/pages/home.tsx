// pages/home.tsx — Opencode 风格首页 V2
//
// 布局:
//   - 左侧边栏: 会话列表（今天/昨天/更早分组）+ 底部导航（设置/帮助）
//   - 右侧主区域: 中央输入框（保留原有 watermark + 输入栏）
//
// 与 opencode 对齐:
//   - 左侧会话列表按时间分组
//   - 搜索框过滤会话
//   - 点击会话直接打开
//   - 底部设置/帮助入口

import { For, Show, createSignal, onMount, createEffect, createMemo, type JSX } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { useSession } from '../context/Session';
import { useAgent } from '../context/Agent';
import { useTabs } from '../context/tabs';
import { usePlatform } from '../context/Platform';

interface ProviderInfo {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
}

interface SessionGroup {
  readonly id: 'today' | 'yesterday' | 'older';
  readonly title: string;
  readonly sessions: Array<{
    readonly id: string;
    readonly title: string;
    readonly updatedAt?: number | string;
  }>;
}

export function HomePage(): JSX.Element {
  const platform = usePlatform();
  const session = useSession();
  const agent = useAgent();
  const tabs = useTabs();
  const navigate = useNavigate();
  const [text, setText] = createSignal('');
  const [providers, setProviders] = createSignal<ProviderInfo[]>([]);
  const [currentProviderId, setCurrentProviderId] = createSignal<string | null>(null);
  const [isSending, setIsSending] = createSignal(false);
  const [sendError, setSendError] = createSignal<string | null>(null);
  const [showModelDropdown, setShowModelDropdown] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal('');
  let textareaRef: HTMLTextAreaElement | undefined;

  const hasProviders = () => providers().length > 0 && currentProviderId() !== null;
  const currentProviderName = () => {
    const id = currentProviderId();
    if (!id) return '';
    const p = providers().find((x) => x.id === id);
    return p ? p.name : id;
  };

  const autoResize = () => {
    const el = textareaRef;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  };

  const handleInput = (e: InputEvent) => {
    setText((e.currentTarget as HTMLTextAreaElement).value);
    setSendError(null);
    autoResize();
  };

  const handleProviderSelect = async (id: string) => {
    setShowModelDropdown(false);
    if (id === currentProviderId()) return;
    try {
      await platform.api.setDefaultProvider!(id);
      setCurrentProviderId(id);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    }
  };

  const submit = async () => {
    const value = text().trim();
    if (!value || agent.isStreaming() || isSending()) return;

    if (!hasProviders()) {
      setSendError('请先配置模型 Provider（点击下方"打开设置"按钮）');
      return;
    }

    setText('');
    setSendError(null);
    setIsSending(true);
    if (textareaRef) {
      textareaRef.value = '';
      textareaRef.style.height = 'auto';
    }

    try {
      await session.createSession();
      const id = session.currentSessionId();
      if (!id) {
        throw new Error('创建会话失败：未能获取会话ID');
      }
      const title = value.length > 30 ? value.slice(0, 30) + '...' : value;
      tabs.activateDraftAsSession(id, title);
      navigate(`/session/${id}`);
      await agent.send(value);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSendError(msg);
      window.alert(`发送失败：${msg}`);
    } finally {
      setIsSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void submit();
    }
  };

  const loadProviders = async () => {
    if (!platform.api.listProviders || !platform.api.getConfig || !platform.api.setDefaultProvider) {
      return;
    }
    try {
      const list = await platform.api.listProviders();
      setProviders(list.filter((p) => p.enabled));
      const cfg = await platform.api.getConfig('provider');
      const isValidProvider =
        typeof cfg === 'string' &&
        cfg.length > 0 &&
        list.some((p) => p.enabled && p.id === cfg);
      if (isValidProvider) {
        setCurrentProviderId(cfg);
      } else if (list.length > 0) {
        const firstEnabled = list.find((p) => p.enabled);
        if (firstEnabled) {
          try {
            await platform.api.setDefaultProvider(firstEnabled.id);
          } catch (err) {
            console.warn('[Home] setDefaultProvider fallback failed', err);
          }
          setCurrentProviderId(firstEnabled.id);
        }
      }
    } catch (err) {
      console.warn('[Home] loadProviders failed', err);
    }
  };

  onMount(() => {
    autoResize();
    textareaRef?.focus();
    void (async () => {
      try {
        await platform.api.awaitInitialization?.();
      } catch {}
      await loadProviders();
    })();
  });

  createEffect(() => {
    document.title = 'CodePilot';
  });

  // ─── 会话分组逻辑 ──────────────────────────────────────────────────────

  const filteredSessions = createMemo(() => {
    const query = searchQuery().trim().toLowerCase();
    const list = session.sessions();
    if (!query) return list;
    return list.filter((s) => s.title.toLowerCase().includes(query));
  });

  const sessionGroups = createMemo((): SessionGroup[] => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;

    const list = filteredSessions();
    const today: typeof list = [];
    const yesterday: typeof list = [];
    const older: typeof list = [];

    for (const s of list) {
      const t = s.updatedAt
        ? typeof s.updatedAt === 'number'
          ? s.updatedAt
          : Date.parse(s.updatedAt)
        : 0;
      if (t >= todayStart) {
        today.push(s);
      } else if (t >= yesterdayStart) {
        yesterday.push(s);
      } else {
        older.push(s);
      }
    }

    const groups: SessionGroup[] = [];
    if (today.length > 0) groups.push({ id: 'today', title: '今天', sessions: today });
    if (yesterday.length > 0) groups.push({ id: 'yesterday', title: '昨天', sessions: yesterday });
    if (older.length > 0) groups.push({ id: 'older', title: '更早', sessions: older });
    return groups;
  });

  const handleOpenSession = (id: string) => {
    tabs.openTab(id);
    navigate(`/session/${id}`);
  };

  const handleNewSession = () => {
    const tabId = tabs.openTab();
    const tab = tabs.tabs().find((t) => t.id === tabId);
    if (tab?.draftId) {
      navigate(`/new-session?draftId=${tab.draftId}`);
    }
  };

  return (
    <section class="home-page-v2">
      {/* 左侧边栏 */}
      <aside class="home-sidebar">
        <div class="home-sidebar__header">
          <div class="home-sidebar__search">
            <span class="home-sidebar__search-icon">🔍</span>
            <input
              class="home-sidebar__search-input"
              type="text"
              placeholder="搜索会话..."
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
            />
            <Show when={searchQuery()}>
              <button
                class="home-sidebar__search-clear"
                onClick={() => setSearchQuery('')}
              >
                ×
              </button>
            </Show>
          </div>
          <button
            class="home-sidebar__new-btn"
            onClick={handleNewSession}
            title="新建会话"
          >
            <span>+</span>
            <span>新会话</span>
          </button>
        </div>

        <div class="home-sidebar__content">
          <Show when={session.isLoading()}>
            <div class="home-sidebar__loading" style={{ padding: '1rem', 'text-align': 'center', opacity: '0.6', 'font-size': '0.875rem' }}>
              <span style={{ 'margin-right': '0.5rem' }}>⏳</span>正在加载会话...
            </div>
          </Show>
          <Show
            when={!session.isLoading() && sessionGroups().length > 0}
            fallback={
              <Show when={!session.isLoading()}>
                <div class="home-sidebar__empty">
                  <p>暂无会话</p>
                  <p class="home-sidebar__empty-hint">在右侧输入框开始对话</p>
                </div>
              </Show>
            }
          >
            <For each={sessionGroups()}>
              {(group) => (
                <div class="home-session-group">
                  <div class="home-session-group__header">{group.title}</div>
                  <div class="home-session-group__list">
                    <For each={group.sessions}>
                      {(s) => (
                        <button
                          class="home-session-row"
                          onClick={() => handleOpenSession(s.id)}
                          title={s.title}
                        >
                          <span class="home-session-row__title">{s.title}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>

        <div class="home-sidebar__footer">
          <button class="home-sidebar__footer-btn" onClick={() => navigate('/settings')}>
            <span>⚙</span>
            <span>设置</span>
          </button>
          <button
            class="home-sidebar__footer-btn"
            onClick={() =>
              window.open('https://codepilot.dev/docs', '_blank', 'noopener')
            }
          >
            <span>❓</span>
            <span>帮助</span>
          </button>
        </div>
      </aside>

      {/* 右侧主区域 */}
      <main class="home-main">
        <h1 class="home-page__watermark">CodePilot</h1>
        <div class="home-page__input-container">
          <div class="home-page__input-bar">
            <div class="home-page__input-row">
              <div style={{ position: 'relative' }}>
                <button
                  class="home-page__model-btn"
                  onClick={() => {
                    if (hasProviders()) {
                      setShowModelDropdown(!showModelDropdown());
                    } else {
                      navigate('/settings');
                    }
                  }}
                >
                  <span>{hasProviders() ? currentProviderName() : '未配置模型'}</span>
                  <span style={{ 'font-size': '9px' }}>{hasProviders() ? '▼' : '⚙'}</span>
                </button>
                <Show when={showModelDropdown() && hasProviders()}>
                  <div class="model-dropdown">
                    <For each={providers()}>
                      {(provider) => (
                        <button
                          class={`model-dropdown__item${provider.id === currentProviderId() ? ' model-dropdown__item--active' : ''}`}
                          onClick={() => void handleProviderSelect(provider.id)}
                        >
                          {provider.name}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
              <textarea
                ref={textareaRef}
                class="home-page__textarea"
                placeholder={hasProviders() ? 'Ask anything, / for commands, @ for context...' : '请先配置模型'}
                value={text()}
                onInput={handleInput}
                onKeyDown={onKeyDown}
                rows={1}
                disabled={!hasProviders()}
              />
              <button
                class="home-page__send-btn"
                onClick={() => void submit()}
                disabled={!hasProviders() || text().trim().length === 0 || agent.isStreaming() || isSending()}
                aria-label="发送"
              >
                ➤
              </button>
            </div>
          </div>
          <Show
            when={hasProviders()}
            fallback={
              <p class="home-page__hint" style={{ color: '#f59e0b', 'font-weight': '500' }}>
                ⚠ 请先在设置中配置模型 Provider
              </p>
            }
          >
            <p class="home-page__hint">Enter 发送, Shift+Enter 换行</p>
          </Show>
          <Show when={sendError()}>
            <div class="home-page__error">
              <p class="home-page__hint" style={{ color: '#ef4444', 'margin-bottom': '8px' }}>
                {sendError()}
              </p>
              <Show when={!hasProviders()}>
                <button
                  class="home-page__settings-btn"
                  onClick={() => navigate('/settings')}
                >
                  打开设置
                </button>
              </Show>
            </div>
          </Show>
        </div>
      </main>
    </section>
  );
}
