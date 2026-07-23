import { For, Show, createMemo, type ParentProps } from 'solid-js';
import { useLocal, useTuiPaths, useTheme, useDimensions } from './context';
import type { RecentSession } from '../store';

const MAX_RECENT_SESSIONS = 5;
const WIDE_LAYOUT_COLUMNS = 100;

const GHOST_ASCII = [
  '    .-"-.   ',
  '   / o o \  ',
  '  |   <   | ',
  '   \  ~  /  ',
  '    `---´   ',
] as const;

function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diffSec = Math.floor((now - timestamp) / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'just now';
  if (diffMin < 60) return `${diffMin}m`;
  if (diffHour < 24) return `${diffHour}h`;
  if (diffDay === 1) return 'yesterday';
  if (diffDay < 7) return `${diffDay}d`;
  return new Date(timestamp).toLocaleDateString();
}

function formatSessionTitle(session: RecentSession): string {
  const title = session.title?.trim();
  if (!title || /^Session\s+\d+(\s*…)?$/i.test(title)) return 'Untitled session';
  return title;
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, Math.max(0, maxLen - 1)) + '…';
}

export interface HomePageProps {
  readonly recentSessions?: ReadonlyArray<RecentSession>;
  readonly onSessionClick?: (sessionID: string) => void;
  readonly onTipClick?: (text: string) => void;
  readonly onClearOldSessions?: () => void;
}

export function HomePage(props: HomePageProps) {
  const local = useLocal();
  const paths = useTuiPaths();
  const theme = useTheme();
  const dimensions = useDimensions();

  const userName = process.env.USER || process.env.USERNAME || 'User';
  const isWide = createMemo(() => dimensions.width() >= WIDE_LAYOUT_COLUMNS);

  const modelDisplay = createMemo(() => {
    const m = local.model();
    if (!m) return 'Not configured';
    return m.modelID || m.providerID;
  });

  const recentSessions = createMemo(() =>
    (props.recentSessions ?? []).slice(0, MAX_RECENT_SESSIONS),
  );

  const cwdDisplay = createMemo(() => {
    const home = paths.home;
    const cwd = paths.cwd;
    if (cwd.startsWith(home)) {
      return '~' + cwd.slice(home.length);
    }
    return cwd;
  });

  const handleTipClick = (text: string) => {
    props.onTipClick?.(text);
  };

  return (
    <box
      flexGrow={1}
      minHeight={0}
      flexDirection="column"
      overflow="hidden"
    >
      <box
        flexGrow={1}
        minHeight={0}
        flexDirection={isWide() ? 'row' : 'column'}
        overflow="hidden"
      >
        {/* Left column: welcome + ASCII + info */}
        <box
          flexGrow={isWide() ? 3 : 1}
          flexShrink={0}
          flexDirection="column"
          alignItems="center"
          justifyContent="center"
          paddingX={1}
          paddingY={0}
        >
          <text fg={theme.colors().text}>Welcome back, {userName}!</text>

          <box flexDirection="column" alignItems="center" marginY={0}>
            <For each={GHOST_ASCII}>
              {(line) => <text fg={theme.colors().accentCyan}>{line}</text>}
            </For>
          </box>

          <box flexDirection="column" alignItems="center">
            <text fg={theme.colors().textMuted}>{modelDisplay()}</text>
            <Show when={isWide()}>
              <text fg={theme.colors().textMuted}>{cwdDisplay()}</text>
            </Show>
            <Show when={!isWide()}>
              <box flexDirection="row">
                <text fg={theme.colors().textMuted}>{truncate(cwdDisplay(), 40)}</text>
              </box>
            </Show>
          </box>
        </box>

        {/* Right column: tips + recent activity */}
        <box
          flexGrow={isWide() ? 2 : 1}
          flexShrink={0}
          flexDirection="column"
          paddingX={1}
          paddingY={0}
          overflow="hidden"
        >
          <Section title="Tips for getting started" theme={theme} titleColor={theme.colors().textMuted}>
            <box flexDirection="row" marginBottom={1} onMouseDown={() => handleTipClick('/init')}>
              <text fg={theme.colors().textMuted}>Run </text>
              <text fg={theme.colors().primary}>/init</text>
              <text fg={theme.colors().textMuted}> to create CLAUDE.md</text>
            </box>
            <box flexDirection="row" marginBottom={1} onMouseDown={() => handleTipClick('/plan')}>
              <text fg={theme.colors().textMuted}>Use </text>
              <text fg={theme.colors().primary}>/plan</text>
              <text fg={theme.colors().textMuted}> to enter plan mode</text>
            </box>
            <box flexDirection="row" marginBottom={1} onMouseDown={() => handleTipClick('?')}>
              <text fg={theme.colors().textMuted}>Press </text>
              <text fg={theme.colors().primary}>?</text>
              <text fg={theme.colors().textMuted}> for help</text>
            </box>
          </Section>

          <Section title="Recent activity" theme={theme} titleColor={theme.colors().accentCyan}>
            <Show
              when={recentSessions().length > 0}
              fallback={<text fg={theme.colors().textMuted}>No recent activity</text>}
            >
              <For each={recentSessions()}>
                {(session) => {
                  const time = formatRelativeTime(session.updatedAt);
                  const title = formatSessionTitle(session);
                  return (
                    <box
                      flexDirection="row"
                      width="100%"
                      onMouseDown={() => props.onSessionClick?.(session.id)}
                    >
                      <text fg={theme.colors().textMuted}>{time}</text>
                      <text fg={theme.colors().textMuted}> · </text>
                      <text fg={theme.colors().primary}>{truncate(title, 30)}</text>
                    </box>
                  );
                }}
              </For>
            </Show>
          </Section>

          <Show when={props.onClearOldSessions}>
            <box
              flexDirection="row"
              width="100%"
              marginTop={1}
              onMouseDown={() => props.onClearOldSessions?.()}
            >
              <text fg={theme.colors().textMuted}>Clear old sessions</text>
            </box>
          </Show>
        </box>
      </box>
    </box>
  );
}

function Section(props: ParentProps<{
  title: string;
  theme: ReturnType<typeof useTheme>;
  titleColor?: string;
}>) {
  return (
    <box flexDirection="column" marginBottom={1}>
      <text fg={props.titleColor ?? props.theme.colors().text}>{props.title}</text>
      {props.children}
    </box>
  );
}
