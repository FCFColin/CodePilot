// components/ChatPanel.tsx - 对话面板
// 设计: 包含 MessageList + InputBar + 流式输出节流 (SSE 16ms + batch())
//
// - flush 通过 batch() 合并 signal 更新 (实际接入 SolidJS 调度)
// - 提供 onFlush 回调, 允许外部 (如 SSE 消费方) 在 flush 时点同步状态
// - home 路由显示引导文案 (非"骨架"字样), session 路由显示完整对话面板

import { Show, createMemo, onCleanup, onMount, batch, createSignal } from 'solid-js';
import { appendLog } from '../utils/logger';
import { useRoute, useTheme, useOpencodeKeymap } from './context';
import { MessageList } from './MessageList';
import { InputBar } from './InputBar';
import { ToolCallView } from './ToolCallView';
import { HomePage } from './HomePage';
import { SubagentFooter } from './SubagentFooter';
import { SubagentInspector } from './SubagentInspector';
import { createSubagentData, type SubagentData } from './subagent-data';
import { useCommandSlashes } from '../keymap';
import type { RecentSession } from '../store';

// 流式输出节流 (SSE 16ms, ~60 FPS)
const STREAM_THROTTLE_MS = 16;

export interface ChatPanelProps {
  /** 会话 ID (route 中提取, 若为 home 则为 undefined) */
  readonly sessionID?: string;
  /** flush 触发回调 (供外部同步状态, 可选) */
  readonly onFlush?: () => void;
  /**
   * P2-2.2: 用户提交输入回调, 透传给 InputBar.onSubmit.
   * 由 App.tsx 注入 (源自 tui.ts 的 onSendMessage).
   */
  readonly onSendMessage?: (text: string) => void;
  /** 首页最近会话点击回调。 */
  readonly onSessionClick?: (sessionID: string) => void;
  /** 首页清除旧会话回调。 */
  readonly onClearOldSessions?: () => void;
  /** 首页显示的最近会话列表。 */
  readonly recentSessions?: ReadonlyArray<RecentSession>;
  /** P1: 子智能体数据 (外部注入, 用于监控并行子智能体) */
  readonly subagentData?: SubagentData;
  /** P1: 点击"进入子智能体会话"回调 */
  readonly onEnterSubagentSession?: (subagentId: string) => void;
}

export function ChatPanel(props: ChatPanelProps = {}) {
  const _instanceId = Math.random().toString(36).slice(2, 8);
  onMount(() => appendLog('debug', `ChatPanel mounted: ${_instanceId}`));
  onCleanup(() => appendLog('debug', `ChatPanel unmounted: ${_instanceId}`));
  const route = useRoute();
  const theme = useTheme();
  const keymap = useOpencodeKeymap();
  const slashCommands = useCommandSlashes(keymap.keymap);

  // Bug-A fix: fallback 只创建一次, 避免每次响应式更新都创建新 SubagentData 实例
  const fallbackSubagentData = createSubagentData();
  const subagentData = createMemo(() => props.subagentData ?? fallbackSubagentData);
  const [showInspector, setShowInspector] = createSignal(false);

  const sessionID = createMemo(() => {
    const r = route.data();
    return r.type === 'session' ? r.sessionID : undefined;
  });

  // P0-1: 首页数字键快速恢复会话 (仅 home 路由且有最近会话时启用)
  const quickRestoreHandler = createMemo<((index: number) => void) | undefined>(() => {
    if (sessionID()) return undefined;
    if (!props.onSessionClick) return undefined;
    const list = props.recentSessions ?? [];
    if (list.length === 0) return undefined;
    return (index: number) => {
      const target = list[index - 1];
      if (target) props.onSessionClick?.(target.id);
    };
  });
  const quickRestoreCount = createMemo(() => Math.min(props.recentSessions?.length ?? 0, 5));

  // 流式输出节流: 16ms 内的多次更新合并为一次 batch()
  // T6.1: flush 实际通过 batch() 触发 SolidJS signal 合并 (避免每次 SSE 触发重渲染)
  let lastFlush = 0;
  let pendingFlush: ReturnType<typeof setTimeout> | undefined;
  let pendingMutations: Array<() => void> = [];

  const flush = () => {
    lastFlush = Date.now();
    pendingFlush = undefined;
    // T6.1: batch() 由 SolidJS 提供, 合并 signal 更新 (避免每次 SSE 触发重渲染)
    // 收集到的 mutations 在一次 batch 中执行, SolidJS 只触发一次重渲染
    const captured = pendingMutations;
    pendingMutations = [];
    if (captured.length > 0) {
      batch(() => {
        for (const fn of captured) {
          try {
            fn();
          } catch {
            // 单条 mutation 失败不阻断 batch
          }
        }
      });
    }
    props.onFlush?.();
  };

  const scheduleFlush = () => {
    if (pendingFlush) return;
    const now = Date.now();
    const elapsed = now - lastFlush;
    if (elapsed >= STREAM_THROTTLE_MS) {
      flush();
    } else {
      pendingFlush = setTimeout(flush, STREAM_THROTTLE_MS - elapsed);
    }
  };

  onCleanup(() => {
    if (pendingFlush) clearTimeout(pendingFlush);
    pendingMutations = [];
  });

  let inputApi: { setValue(text: string): void; focus(): void } | undefined;
  const handleTipClick = (text: string) => {
    inputApi?.setValue(text);
    inputApi?.focus();
  };

  // Bug-E fix: 显式追踪 size, 避免 Map 引用变化误触发重挂载
  const hasSubagents = createMemo(() => {
    const data = subagentData();
    const tabs = data.tabs();
    return tabs.size > 0;
  });

  return (
    <box flexGrow={1} minHeight={0} flexDirection="column" backgroundColor={theme.colors().background}>
      {/* P0-1: 唯一滚动区 — MessageList 的 scrollbox 是唯一 flexGrow=1 元素
          其他元素 (ToolCallView / InputBar) 必须 flexShrink=0, 防止被挤压 */}
      <Show
        when={sessionID()}
        fallback={
          <HomePage
            recentSessions={props.recentSessions}
            onSessionClick={props.onSessionClick}
            onClearOldSessions={props.onClearOldSessions}
            onTipClick={handleTipClick}
          />
        }
      >
        {/* 会话内容区: scrollbox (flexGrow=1) + ToolCallView (flexShrink=0) */}
        <MessageList sessionID={sessionID()!} onStreamThrottle={scheduleFlush} />
        <box flexShrink={0} flexDirection="column">
          <ToolCallView />
        </box>
      </Show>

      {/* P1: 子智能体 Inspector (可折叠) */}
      <Show when={hasSubagents() && showInspector()}>
        <SubagentInspector
          data={subagentData()}
          maxHeight={10}
          onClose={() => setShowInspector(false)}
          onEnterSession={props.onEnterSubagentSession}
        />
      </Show>

      {/* P1: 子智能体 Footer 标签栏 */}
      <Show when={hasSubagents()}>
        <SubagentFooter
          data={subagentData()}
          onTabClick={() => setShowInspector(true)}
          onNavigateParent={() => setShowInspector(false)}
        />
      </Show>

      {/* 输入栏 — 固定倒数第二行 (flexShrink=0 保证不被挤压) */}
      <InputBar
        slashCommands={slashCommands()}
        onSubmit={props.onSendMessage}
        apiRef={(api) => (inputApi = api)}
        onQuickRestore={quickRestoreHandler()}
        quickRestoreCount={quickRestoreCount()}
      />
    </box>
  );
}

/** 节流常量导出 (用于测试) */
export const CHAT_STREAM_THROTTLE_MS = STREAM_THROTTLE_MS;
