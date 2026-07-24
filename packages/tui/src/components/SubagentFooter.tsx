// SubagentFooter.tsx — 子智能体底部标签栏 (对标 Kilo CLI footer.subagent)
//
// 设计:
// - 水平排列的子智能体标签 (类似浏览器标签页)
// - 每个标签显示: 名称 + 状态圆点 + Token 数 + 错误数
// - 鼠标悬停高亮, 点击切换 activeTab
// - 支持 Parent/Prev/Next 导航按钮

import { For, Show, createSignal, onMount, onCleanup } from 'solid-js';
import { appendLog } from '../utils/logger';
import { useTheme } from './context';
import type { SubagentTab, SubagentData, SubagentStatus } from './subagent-data';

export interface SubagentFooterProps {
  readonly data: SubagentData;
  /** 点击标签回调 */
  readonly onTabClick?: (id: string) => void;
  /** 关闭标签回调 */
  readonly onTabClose?: (id: string) => void;
  /** 导航到父智能体回调 */
  readonly onNavigateParent?: () => void;
  /** 导航到上一个子智能体 */
  readonly onNavigatePrev?: () => void;
  /** 导航到下一个子智能体 */
  readonly onNavigateNext?: () => void;
}

/** 状态颜色映射 */
function statusColor(status: SubagentStatus, theme: ReturnType<typeof useTheme>): string {
  const c = theme.colors();
  switch (status) {
    case 'pending': return c.textMuted;
    case 'running': return c.primary;
    case 'completed': return c.success;
    case 'failed': return c.error;
  }
}

/** 状态符号映射 */
function statusSymbol(status: SubagentTab['status']): string {
  switch (status) {
    case 'pending': return '○';
    case 'running': return '◐';
    case 'completed': return '●';
    case 'failed': return '✕';
  }
}

export function SubagentFooter(props: SubagentFooterProps) {
  const _instanceId = Math.random().toString(36).slice(2, 8);
  onMount(() => appendLog('debug', `SubagentFooter mounted: ${_instanceId}`));
  onCleanup(() => appendLog('debug', `SubagentFooter unmounted: ${_instanceId}`));
  const theme = useTheme();
  const [hoverTabId, setHoverTabId] = createSignal<string | null>(null);

  const tabs = () => Array.from(props.data.tabs().values());
  const activeId = () => props.data.activeTabId();

  const handleTabClick = (id: string) => {
    props.data.setActiveTabId(id);
    props.onTabClick?.(id);
  };

  return (
    <box
      flexShrink={0}
      flexDirection="column"
      backgroundColor={theme.colors().backgroundPanel}
      paddingY={1}
    >
      {/* 导航栏 */}
      <box flexDirection="row" paddingX={1} paddingY={1}>
        <Show when={props.onNavigateParent}>
          <box
            paddingX={1}
            paddingY={0}
            backgroundColor={hoverTabId() === '__parent' ? theme.colors().backgroundElement : undefined}
            onMouseOver={() => setHoverTabId('__parent')}
            onMouseOut={() => setHoverTabId(null)}
            onMouseUp={() => props.onNavigateParent?.()}
          >
            <text fg={theme.colors().primary}>↑ Parent</text>
          </box>
        </Show>
        <Show when={props.onNavigatePrev}>
          <box
            paddingX={1}
            paddingY={0}
            backgroundColor={hoverTabId() === '__prev' ? theme.colors().backgroundElement : undefined}
            onMouseOver={() => setHoverTabId('__prev')}
            onMouseOut={() => setHoverTabId(null)}
            onMouseUp={() => props.onNavigatePrev?.()}
          >
            <text fg={theme.colors().primary}>← Prev</text>
          </box>
        </Show>
        <Show when={props.onNavigateNext}>
          <box
            paddingX={1}
            paddingY={0}
            backgroundColor={hoverTabId() === '__next' ? theme.colors().backgroundElement : undefined}
            onMouseOver={() => setHoverTabId('__next')}
            onMouseOut={() => setHoverTabId(null)}
            onMouseUp={() => props.onNavigateNext?.()}
          >
            <text fg={theme.colors().primary}>Next →</text>
          </box>
        </Show>
        <box flexGrow={1} />
        <text fg={theme.colors().textMuted}>
          {tabs().length} subagent{tabs().length !== 1 ? 's' : ''}
        </text>
      </box>

      {/* 标签栏 */}
      <box flexDirection="row" paddingX={1} paddingBottom={1} overflow="hidden">
        <For each={tabs()}>
          {(tab) => {
            const isActive = () => activeId() === tab.id;
            const isHover = () => hoverTabId() === tab.id;
            return (
              <box
                flexDirection="row"
                paddingX={2}
                paddingY={1}
                marginRight={1}
                backgroundColor={isActive() ? theme.colors().backgroundElement : isHover() ? theme.colors().background : undefined}
                borderStyle={isActive() ? 'single' : undefined}
                borderColor={isActive() ? theme.colors().borderActive : undefined}
                onMouseOver={() => setHoverTabId(tab.id)}
                onMouseOut={() => setHoverTabId(null)}
                onMouseUp={() => handleTabClick(tab.id)}
              >
                <text fg={statusColor(tab.status, theme)}>{statusSymbol(tab.status)} </text>
                <text fg={isActive() ? theme.colors().text : theme.colors().textMuted}>{tab.name}</text>
                <Show when={tab.tokenCount > 0}>
                  <text fg={theme.colors().textMuted}> {tab.tokenCount}t</text>
                </Show>
                <Show when={tab.errorCount > 0}>
                  <text fg={theme.colors().error}> {tab.errorCount}✕</text>
                </Show>
                <Show when={props.onTabClose}>
                  <text
                    fg={isHover() ? theme.colors().error : theme.colors().textMuted}
                    onMouseUp={(e: { stopPropagation?: () => void }) => {
                      e.stopPropagation?.();
                      props.onTabClose?.(tab.id);
                    }}
                  >
                    {' ×'}
                  </text>
                </Show>
              </box>
            );
          }}
        </For>
      </box>
    </box>
  );
}
