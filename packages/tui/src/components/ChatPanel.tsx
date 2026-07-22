// components/ChatPanel.tsx - 对话面板
// 设计: 包含 MessageList + InputBar + 流式输出节流 (SSE 16ms + batch())
//
// - flush 通过 batch() 合并 signal 更新 (实际接入 SolidJS 调度)
// - 提供 onFlush 回调, 允许外部 (如 SSE 消费方) 在 flush 时点同步状态
// - home 路由显示引导文案 (非"骨架"字样), session 路由显示完整对话面板

import { Show, createMemo, onCleanup, batch } from 'solid-js';
import { useRoute, useTheme, useOpencodeKeymap, useLocal, useTuiPaths } from './context';
import { MessageList } from './MessageList';
import { InputBar } from './InputBar';
import { ToolCallView } from './ToolCallView';
import { HomePage } from './HomePage';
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
  /** 首页显示的最近会话列表。 */
  readonly recentSessions?: ReadonlyArray<RecentSession>;
}

export function ChatPanel(props: ChatPanelProps = {}) {
  const route = useRoute();
  const theme = useTheme();
  const keymap = useOpencodeKeymap();
  const local = useLocal();
  const paths = useTuiPaths();
  const slashCommands = useCommandSlashes(keymap.keymap);

  const sessionID = createMemo(() => {
    const r = route.data();
    return r.type === 'session' ? r.sessionID : undefined;
  });

  const shortModelLabel = createMemo(() => {
    const m = local.model();
    if (!m) return 'no-model';
    return m.modelID;
  });

  const shortSessionID = createMemo(() => {
    const id = sessionID();
    if (!id) return '';
    return id.length > 12 ? id.slice(0, 12) + '…' : id;
  });

  const workspaceLastSegment = createMemo(() => {
    const cwd = paths?.cwd ?? '';
    if (!cwd) return '';
    return cwd.split(/[/\\]/).filter(Boolean).pop() ?? '';
  });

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

  return (
    <box flexGrow={1} minHeight={0} flexDirection="column" backgroundColor={theme.colors().background} {...({ selectable: true } as any)}>
      <Show
        when={sessionID()}
        fallback={
          <box flexGrow={1} minHeight={0} flexDirection="column" overflow="hidden" backgroundColor={theme.colors().background} {...({ selectable: true } as any)}>
            <HomePage
              recentSessions={props.recentSessions}
              onSessionClick={props.onSessionClick}
              onTipClick={handleTipClick}
            />
          </box>
        }
      >
        <box flexGrow={1} minHeight={0} flexDirection="column" overflow="hidden" backgroundColor={theme.colors().background} {...({ selectable: true } as any)}>
          <box flexShrink={0} flexDirection="row" backgroundColor={theme.colors().backgroundPanel} paddingX={1}>
            <box flexGrow={1} flexBasis={0} justifyContent="flex-start">
              <text fg={theme.colors().primary}>{shortModelLabel()}</text>
            </box>
            <box flexGrow={1} flexBasis={0} justifyContent="center">
              <text fg={theme.colors().textMuted}>{shortSessionID()}</text>
            </box>
            <box flexGrow={1} flexBasis={0} justifyContent="flex-end">
              <text fg={theme.colors().textMuted}>{workspaceLastSegment()}</text>
            </box>
          </box>
          <MessageList sessionID={sessionID()!} onStreamThrottle={scheduleFlush} />
          <ToolCallView />
        </box>
      </Show>
      <InputBar
        slashCommands={slashCommands()}
        onSubmit={props.onSendMessage}
        apiRef={(api) => (inputApi = api)}
      />
    </box>
  );
}

/** 节流常量导出 (用于测试) */
export const CHAT_STREAM_THROTTLE_MS = STREAM_THROTTLE_MS;
