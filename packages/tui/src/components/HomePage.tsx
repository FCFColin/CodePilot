// HomePage.tsx — TUI 首页 (T4: 视觉重设计)
//
// 设计目标:
// - 替换厚重 ASCII/Block Logo 为克制文字 Logo
// - 左右分栏: 左 = Welcome + Logo + Model + CWD, 右 = Tips + Recent activity + What's new
// - 动态分隔线高度与内容对齐
// - 最近会话显示相对时间，默认 Session ID 改写为 Untitled session

import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { useLocal, useTuiPaths, useTheme } from './context';
import type { RecentSession } from '../store';

// ---------------------------------------------------------------------------
// 克制文字 Logo
// ---------------------------------------------------------------------------
const LOGO_TEXT = 'CodePilot';

// ---------------------------------------------------------------------------
// Tips / What's new
// ---------------------------------------------------------------------------
const TIPS = [
  'Run /help for commands',
  'Type a message to start',
  'Press ? for shortcuts',
] as const;

const WHATS_NEW = [
  'TUI redesigned to match Claude Code',
  'New goal mode: /goal <desc>',
  'Run /help for all commands',
] as const;

// ---------------------------------------------------------------------------
// 布局常量
// ---------------------------------------------------------------------------
const LEFT_CONTENT_ROWS = 6;
const RIGHT_TIPS_ROWS = 3;
const WHATS_NEW_ROWS = WHATS_NEW.length;
const TERMINAL_RESERVE_ROWS = 4; // status bar + input bar + version bar + margins
const COLUMN_WIDTH = 38;

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

/** 文本过长时按中点压缩，总长不超过 maxLen */
function truncateMiddle(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const half = Math.floor((maxLen - 3) / 2);
  return `${text.slice(0, half)}...${text.slice(-half)}`;
}

/** 返回相对时间描述，如 just now / 2m ago / 1h ago / yesterday / locale date */
function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diffSec = Math.floor((now - timestamp) / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay === 1) return 'yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

/** 返回会话显示标题，空标题或默认 Session ID 标题回退到 Untitled session */
function formatSessionTitle(session: RecentSession): string {
  const title = session.title?.trim();
  if (!title || /^Session\s+\d+(\s*…)?$/i.test(title)) return 'Untitled session';
  return title;
}

/** 组合相对时间和会话标题，整体截断到 maxLen */
function formatRecentSessionLine(session: RecentSession, maxLen: number): string {
  const time = formatRelativeTime(session.updatedAt);
  const title = formatSessionTitle(session);
  const prefix = `${time} · `;
  const maxTitleLen = Math.max(0, maxLen - prefix.length);
  const displayTitle =
    title.length > maxTitleLen
      ? title.slice(0, Math.max(0, maxTitleLen - 1)) + '…'
      : title;
  return `${prefix}${displayTitle}`;
}

/** 从提示文本中提取可点击命令（/xxx 或 ?） */
function extractCommand(line: string): string | undefined {
  const match = line.match(/\/[a-z0-9_-]+/i);
  if (match) return match[0];
  if (line.includes('?')) return '?';
  return undefined;
}

// ---------------------------------------------------------------------------
// HomePage 组件
// ---------------------------------------------------------------------------

export interface HomePageProps {
  readonly recentSessions?: ReadonlyArray<RecentSession>;
  readonly onSessionClick?: (sessionID: string) => void;
  readonly onTipClick?: (text: string) => void;
}

export function HomePage(props: HomePageProps) {
  const local = useLocal();
  const paths = useTuiPaths();
  const theme = useTheme();

  const modelDisplay = () => {
    const m = local.model();
    if (!m) return 'Not configured';
    return m.modelID || m.providerID;
  };

  // 监听终端尺寸变化，用于动态计算中间分隔线高度
  const [terminalHeight, setTerminalHeight] = createSignal(process.stdout.rows ?? 24);
  onMount(() => {
    const handleResize = () => setTerminalHeight(process.stdout.rows ?? 24);
    process.stdout.on('resize', handleResize);
    handleResize();
    onCleanup(() => process.stdout.off('resize', handleResize));
  });

  const recentCount = createMemo(() =>
    Math.min(3, Math.max(1, props.recentSessions?.length ?? 0)),
  );

  const rightContentRows = createMemo(() => {
    // Tips heading + tips + spacer + Recent heading + recent items + spacer + What's new heading + items
    return 1 + RIGHT_TIPS_ROWS + 1 + 1 + recentCount() + 1 + 1 + WHATS_NEW_ROWS;
  });

  const contentRows = createMemo(() => Math.max(LEFT_CONTENT_ROWS, rightContentRows()));

  const availableRows = createMemo(() =>
    Math.max(8, terminalHeight() - TERMINAL_RESERVE_ROWS),
  );

  // 分隔线高度：与内容对齐，至少 8 行，不超过终端可用行数
  const separatorRows = createMemo(() =>
    Math.max(8, Math.min(availableRows(), contentRows())),
  );

  const separatorLines = createMemo(() =>
    Array.from({ length: separatorRows() }, () => '│'),
  );

  return (
    <box
      flexGrow={1}
      minHeight={0}
      flexDirection="column"
      justifyContent="center"
      alignItems="center"
      backgroundColor={theme.colors().background}
    >
      {/* 顶部版本栏 */}
      <box flexShrink={0} flexDirection="row" marginBottom={1}>
        <text fg={theme.colors().textMuted}>─ CodePilot v0.1.0 ─</text>
      </box>

      {/* 主体：左栏 + 分隔线 + 右栏 */}
      <box flexDirection="row" flexGrow={0} flexShrink={1}>
        {/* 左栏 */}
        <box flexDirection="column" width={COLUMN_WIDTH}>
          <text fg={theme.colors().primary}>Welcome back!</text>
          <text> </text>
          <text fg={theme.colors().primary}>{LOGO_TEXT}</text>
          <text> </text>
          <text fg={theme.colors().textMuted}>
            Model  {truncateMiddle(modelDisplay(), 31)}
          </text>
          <text fg={theme.colors().textMuted}>
            CWD    {truncateMiddle(paths.cwd, 31)}
          </text>
        </box>

        {/* 中间分隔线 */}
        <box width={1} flexDirection="column" flexShrink={0}>
          <For each={separatorLines()}>
            {(_ch) => <text fg={theme.colors().border}>│</text>}
          </For>
        </box>

        {/* 右栏 */}
        <box flexDirection="column" width={COLUMN_WIDTH}>
          <text fg={theme.colors().warning}>Tips for getting started</text>
          <For each={TIPS}>
            {(line) => {
              const command = extractCommand(line);
              if (!command || !props.onTipClick) {
                return <text fg={theme.colors().textMuted}>{line}</text>;
              }
              const idx = line.indexOf(command);
              const before = line.slice(0, idx);
              const after = line.slice(idx + command.length);
              return (
                <box flexDirection="row">
                  <text fg={theme.colors().textMuted}>{before}</text>
                  <text fg={theme.colors().primary} onMouseDown={() => props.onTipClick?.(command)}>
                    {command}
                  </text>
                  <text fg={theme.colors().textMuted}>{after}</text>
                </box>
              );
            }}
          </For>
          <text> </text>
          <text fg={theme.colors().warning}>Recent activity</text>
          <Show
            when={props.recentSessions && props.recentSessions.length > 0}
            fallback={<text fg={theme.colors().textMuted}>No recent activity</text>}
          >
            <For each={props.recentSessions!.slice(0, 3)}>
              {(session) => (
                <text
                  fg={theme.colors().textMuted}
                  onMouseDown={() => props.onSessionClick?.(session.id)}
                >
                  {formatRecentSessionLine(session, COLUMN_WIDTH)}
                </text>
              )}
            </For>
          </Show>
          <text> </text>
          <text fg={theme.colors().warning}>What's new</text>
          <For each={WHATS_NEW}>
            {(line) => <text fg={theme.colors().textMuted}>{line}</text>}
          </For>
        </box>
      </box>
    </box>
  );
}
