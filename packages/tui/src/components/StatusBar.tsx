// components/StatusBar.tsx - Claude Code 风格状态栏 (tui-claude-style-v3-root-cause-fix T3)
// 设计: 单行、左中右三段、删除调试字段、静态信息用 textMuted、运行态用 warning

import { createMemo, useContext } from 'solid-js';
import { useRoute, useLocal, useTheme, useTuiPaths, useGoal } from './context';
import { StreamContext } from './MessageList';

const APP_VERSION = 'v0.1.0';
const GOAL_MAX_LENGTH = 20;

export function StatusBar() {
  const route = useRoute();
  const local = useLocal();
  const theme = useTheme();
  const paths = useTuiPaths();
  const stream = useContext(StreamContext);
  const goal = useGoal();

  const permissionMode = createMemo(() => local.permissionMode());

  const shortModelLabel = createMemo(() => {
    const m = local.model();
    if (!m) return 'no-model';
    return m.modelID;
  });

  const workspaceLastSegment = createMemo(() => {
    const cwd = paths?.cwd ?? '';
    if (!cwd) return '';
    return cwd.split(/[/\\]/).filter(Boolean).pop() ?? '';
  });

  const goalLabel = createMemo(() => {
    const desc = goal.description();
    return desc.length > GOAL_MAX_LENGTH ? `${desc.slice(0, GOAL_MAX_LENGTH)}…` : desc;
  });

  const isHome = createMemo(() => route.data().type === 'home');
  const isSession = createMemo(() => route.data().type === 'session');
  const isStreaming = createMemo(() => (stream ? stream.streamingText().length > 0 : false));
  const isGoalActive = createMemo(() => goal.active() && isSession());

  const leftSection = createMemo(() => {
    if (isHome()) return permissionMode();
    const mode = permissionMode();
    return `${mode} · esc interrupt · ctrl+c stop`;
  });

  const centerSection = createMemo(() => {
    if (isGoalActive()) return goalLabel();
    if (isHome()) return shortModelLabel();
    const ws = workspaceLastSegment();
    return ws ? `${shortModelLabel()} · ${ws}` : shortModelLabel();
  });

  const rightSection = createMemo(() => {
    if (isStreaming()) return '* Processing...';
    if (isGoalActive()) return 'Auto-updating...';
    if (isHome()) return `CodePilot ${APP_VERSION}`;
    return '';
  });

  return (
    <box flexShrink={0} flexDirection="row" backgroundColor={theme.colors().background} paddingX={1}>
      <box flexGrow={1} flexBasis={0} justifyContent="flex-start">
        <text paddingX={1} fg={theme.colors().textMuted}>{leftSection()}</text>
      </box>
      <box flexGrow={1} flexBasis={0} justifyContent="center">
        <text
          paddingX={1}
          fg={isGoalActive() ? theme.colors().warning : theme.colors().textMuted}
        >
          {centerSection()}
        </text>
      </box>
      <box flexGrow={1} flexBasis={0} justifyContent="flex-end">
        <text paddingX={1} fg={isStreaming() ? theme.colors().warning : theme.colors().textMuted}>
          {rightSection()}
        </text>
      </box>
    </box>
  );
}

/** 状态栏 controller (用于测试) */
export function createStatusBarController() {
  return {
    formatShortModel: (model?: { providerID: string; modelID: string }) =>
      model ? model.modelID : 'no-model',
    formatWorkspaceLastSegment: (cwd: string) =>
      cwd ? cwd.split(/[/\\]/).filter(Boolean).pop() ?? '' : '',
    truncateGoal: (desc: string, max = GOAL_MAX_LENGTH) =>
      desc.length > max ? `${desc.slice(0, max)}…` : desc,
  };
}

export type StatusBarController = ReturnType<typeof createStatusBarController>;
