// packages/desktop/src/renderer/components/WindowsAppMenu.tsx
// Windows 平台自绘菜单栏（Task 5）
// macOS 不渲染此组件（由 menu.ts 的 Menu.setApplicationMenu 渲染原生菜单栏）

import { createSignal, For, Show, onCleanup, onMount, createEffect } from 'solid-js';
import { Portal } from 'solid-js/web';
import { DESKTOP_MENU, type DeskMenuItem } from './desktop-menu';
import { usePlatform } from '../context/Platform';
import { useElectronAPI } from '../platform-adapter';

export function WindowsAppMenu() {
  const platform = usePlatform();
  const electronAPI = useElectronAPI();
  const [openMenu, setOpenMenu] = createSignal<string | null>(null);
  const [dropdownPos, setDropdownPos] = createSignal<{ top: number; left: number }>({ top: 0, left: 0 });
  let activeButtonRef: HTMLButtonElement | null = null;

  // 仅 Windows 平台渲染
  const isWindows = typeof navigator !== 'undefined'
    && navigator.platform.toLowerCase().includes('win');
  if (!isWindows) return null;

  const toggleOpen = (id: string, buttonEl: HTMLButtonElement) => {
    activeButtonRef = buttonEl;
    setOpenMenu((prev) => (prev === id ? null : id));
  };

  const closeMenu = () => setOpenMenu(null);

  const handleOutsideClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    if (!target.closest('.windows-app-menu') && !target.closest('.windows-app-menu__dropdown')) {
      closeMenu();
    }
  };

  onMount(() => {
    window.addEventListener('mousedown', handleOutsideClick);
  });
  onCleanup(() => {
    window.removeEventListener('mousedown', handleOutsideClick);
  });

  // 当 openMenu 变化时更新 dropdown 坐标
  createEffect(() => {
    const id = openMenu();
    if (id && activeButtonRef) {
      const rect = activeButtonRef.getBoundingClientRect();
      setDropdownPos({ top: rect.bottom, left: rect.left });
    }
  });

  const handleItemClick = (item: DeskMenuItem) => {
    if (item.disabled) return;
    if (item.type === 'separator') return;
    console.log('[WindowsAppMenu] handleItemClick:', { action: item.action, role: item.role, label: item.label });
    try {
      if (item.href) {
        electronAPI.openLink(item.href);
      } else if (item.action) {
        if (typeof platform.api.runDesktopMenuAction !== 'function') {
          console.error('[WindowsAppMenu] runDesktopMenuAction is not available on platform.api');
        } else {
          void platform.api.runDesktopMenuAction(item.action).catch((err) => {
            console.error('[WindowsAppMenu] runDesktopMenuAction failed for action:', item.action, err);
          });
        }
      } else if (item.role) {
        const roleAction = `edit.${item.role === 'selectAll' ? 'select-all' : item.role}`;
        console.log('[WindowsAppMenu] mapped role to action:', { role: item.role, roleAction });
        if (typeof platform.api.runDesktopMenuAction !== 'function') {
          console.error('[WindowsAppMenu] runDesktopMenuAction is not available on platform.api');
        } else {
          void platform.api.runDesktopMenuAction(roleAction).catch((err) => {
            console.error('[WindowsAppMenu] runDesktopMenuAction failed for roleAction:', roleAction, err);
          });
        }
      }
    } catch (err) {
      console.error('[WindowsAppMenu] handleItemClick error:', err);
    }
    closeMenu();
  };

  return (
    <div class="windows-app-menu">
      <For each={DESKTOP_MENU}>
        {(menu) => (
          <div class="windows-app-menu__item">
            <button
              class="windows-app-menu__title"
              classList={{ 'windows-app-menu__title--open': openMenu() === menu.id }}
              onClick={(e) => {
                e.stopPropagation();
                toggleOpen(menu.id, e.currentTarget);
              }}
            >
              {menu.label}
            </button>
            <Show when={openMenu() === menu.id && menu.submenu}>
              <Portal mount={document.body}>
                <div
                  class="windows-app-menu__dropdown"
                  style={{
                    position: 'fixed',
                    top: `${dropdownPos().top}px`,
                    left: `${dropdownPos().left}px`,
                    'z-index': '10000',
                  }}
                >
                  <For each={menu.submenu}>
                    {(item) => (
                      <Show
                        when={item.type !== 'separator'}
                        fallback={<div class="windows-app-menu__separator" />}
                      >
                        <button
                          class="windows-app-menu__dropdown-item"
                          disabled={item.disabled}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleItemClick(item);
                          }}
                        >
                          <span>{item.label}</span>
                          <Show when={item.accelerator}>
                            <span class="windows-app-menu__shortcut">{item.accelerator}</span>
                          </Show>
                        </button>
                      </Show>
                    )}
                  </For>
                </div>
              </Portal>
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}
