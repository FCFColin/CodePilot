import { For, Show, createMemo } from 'solid-js';
import { useLocal, useTuiPaths, useTheme } from './context';
import type { RecentSession } from '../store';

const MAX_RECENT_SESSIONS = 5;

const ROBOT_ASCII = [
  '   *         *',
  ' *             *',
  '    ┌─────┐',
  '    │ ● ● │',
  '    │  ─  │',
  '    └──┬──┘',
  '      ││',
  '     ─┘└─',
  ' *             *',
  '   *         *',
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
}

export function HomePage(props: HomePageProps) {
  const local = useLocal();
  const paths = useTuiPaths();
  const theme = useTheme();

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

  return (
    <box
      flexGrow={1}
      flexDirection="column"
      paddingLeft={2}
      paddingRight={2}
      {...({ selectable: true } as any)}
    >
      <box flexDirection="row" alignItems="baseline">
        <text fg={theme.colors().primary}>CodePilot</text>
        <text fg={theme.colors().textMuted}> v0.1.0</text>
      </box>

      <box
        height={1}
        width="100%"
        backgroundColor={theme.colors().primary}
        marginTop={1}
        marginBottom={1}
      />

      <box
        flexGrow={1}
        borderStyle="single"
        borderColor={theme.colors().primary}
        padding={2}
        flexDirection="row"
      >
        <box
          flexGrow={3}
          flexDirection="column"
          alignItems="center"
          justifyContent="center"
        >
          <text fg={theme.colors().text}>Welcome back!</text>

          <box height={1} />

          <For each={ROBOT_ASCII}>
            {(line) => (
              <text fg={theme.colors().accentCyan}>{line}</text>
            )}
          </For>

          <box height={2} />

          <box flexDirection="row">
            <text fg={theme.colors().textMuted}>{truncate(modelDisplay(), 25)}</text>
            <text fg={theme.colors().textMuted}> · </text>
            <text fg={theme.colors().textMuted}>{truncate(cwdDisplay(), 40)}</text>
          </box>
        </box>

        <box
          width={1}
          backgroundColor={theme.colors().border}
        />

        <box
          flexGrow={2}
          flexDirection="column"
          paddingLeft={2}
        >
          <text fg={theme.colors().primary}>Tips for getting started</text>
          <box height={1} />

          <box flexDirection="row">
            <text fg={theme.colors().textMuted}>Type </text>
            <text
              fg={theme.colors().primary}
              onMouseDown={() => props.onTipClick?.('/help')}
            >
              /help
            </text>
            <text fg={theme.colors().textMuted}> for commands</text>
          </box>

          <box flexDirection="row">
            <text fg={theme.colors().textMuted}>Press </text>
            <text
              fg={theme.colors().primary}
              onMouseDown={() => props.onTipClick?.('?')}
            >
              ?
            </text>
            <text fg={theme.colors().textMuted}> for shortcuts</text>
          </box>

          <box height={1} />

          <box
            height={1}
            width="100%"
            backgroundColor={theme.colors().border}
          />

          <box height={1} />

          <text fg={theme.colors().primary}>Recent activity</text>
          <box height={1} />

          <Show
            when={recentSessions().length > 0}
            fallback={<text fg={theme.colors().textMuted}>No recent activity</text>}
          >
            <For each={recentSessions()}>
              {(session) => {
                const time = formatRelativeTime(session.updatedAt);
                const title = formatSessionTitle(session);
                return (
                  <box flexDirection="row">
                    <text fg={theme.colors().textMuted}>{time} · </text>
                    <text
                      fg={theme.colors().primary}
                      onMouseDown={() => props.onSessionClick?.(session.id)}
                    >
                      {truncate(title, 30)}
                    </text>
                  </box>
                );
              }}
            </For>
          </Show>
        </box>
      </box>
    </box>
  );
}
