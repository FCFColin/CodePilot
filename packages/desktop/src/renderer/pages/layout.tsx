// pages/layout.tsx — Opencode 风格顶部 Tab 栏布局

import { For, Show, onMount, onCleanup, type JSX, type ParentProps } from 'solid-js';
import { A, useNavigate, useLocation } from '@solidjs/router';
import { useTabs, tabHref, draftHref, type TabInfo } from '../context/tabs';
import { WindowsAppMenu } from '../components/WindowsAppMenu';
import { useElectronAPI } from '../platform-adapter';

function TabBar(): JSX.Element {
  const tabs = useTabs();
  const navigate = useNavigate();
  const location = useLocation();

  const handleNewTab = () => {
    const tabId = tabs.openTab();
    const tab = tabs.tabs().find((t) => t.id === tabId);
    if (tab?.draftId) {
      navigate(draftHref(tab.draftId));
    }
  };

  const handleCloseTab = (e: MouseEvent, tab: TabInfo) => {
    e.stopImmediatePropagation();
    e.stopPropagation();
    e.preventDefault();
    const doClose = async () => {
      const closed = await tabs.closeTab(tab.id);
      if (closed) {
        const active = tabs.activeTabId();
        if (active) {
          const activeTab = tabs.tabs().find((t) => t.id === active);
          if (activeTab) {
            navigate(tabHref(activeTab));
          }
        } else {
          navigate('/');
        }
      }
    };
    void doClose();
  };

  const isTabActive = (tab: TabInfo): boolean => {
    const href = tabHref(tab);
    return location.pathname + location.search === href;
  };

  const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');

  return (
    <div
      class="app-tab-bar"
      data-tauri-drag-region
      style={isMac ? { 'padding-left': '84px' } as any : undefined}
    >
      <Show when={typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('win')}>
        <WindowsAppMenu />
      </Show>
      <div
        class="app-tab-bar__tabs"
        style={{ 'app-region': 'no-drag' } as any}
      >
        <For each={tabs.tabs()}>
          {(tab) => (
            <div
              class="app-tab-bar__tab"
              classList={{ 'app-tab-bar__tab--active': isTabActive(tab) }}
            >
              <A
                href={tabHref(tab)}
                class="app-tab-bar__tab-link"
              >
                <span class="app-tab-bar__tab-title">{tab.title}</span>
              </A>
              <button
                class="app-tab-bar__tab-close"
                onClick={(e) => handleCloseTab(e, tab)}
              >
                ×
              </button>
            </div>
          )}
        </For>
      </div>
      <div
        class="app-tab-bar__actions"
        style={{ 'app-region': 'no-drag' } as any}
      >
        <button
          class="app-tab-bar__new-btn"
          onClick={handleNewTab}
          title="新建会话"
        >
          +
        </button>
      </div>
    </div>
  );
}

export function AppLayout(props: ParentProps): JSX.Element {
  const navigate = useNavigate();
  const electronAPI = useElectronAPI();

  // 订阅 main 进程的 menu-command 事件 (CodePilot → Settings... / File → Open Folder 等)
  onMount(() => {
    const unsubscribe = electronAPI.onMenuCommand((id: string) => {
      switch (id) {
        case 'settings':
          navigate('/settings');
          break;
        case 'file.open-folder':
          // TODO: 后续实现文件夹选择对话框
          console.log('[menu] file.open-folder triggered (not yet implemented)');
          break;
        default:
          console.debug('[menu] unhandled menu-command:', id);
      }
    });
    onCleanup(unsubscribe);
  });

  return (
    <div class="app-root">
      <TabBar />
      <main class="app-main">
        {props.children}
      </main>
    </div>
  );
}
