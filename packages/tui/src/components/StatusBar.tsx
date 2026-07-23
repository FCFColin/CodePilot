// components/StatusBar.tsx - Claude Code 风格 pill 标签状态栏

import { createMemo, useContext, Show } from 'solid-js';
import { useRoute, useLocal, useTheme, useTuiPaths, useGoal } from './context';
import { StreamContext } from './MessageList';

const APP_VERSION = 'v0.1.0';
const GOAL_MAX_LENGTH = 20;

/** 格式化 token 数量（>=1000 显示为 x.xk）。 */
function formatTokenCount(n: number): string {
  if (n >= 1000) {
    return `${Math.round(n / 100) / 10}k`;
  }
  return `${Math.round(n)}`;
}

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

  const isHome = createMemo(() => route.data().type === 'home');
  const isSession = createMemo(() => route.data().type === 'session');
  const isStreaming = createMemo(() => (stream ? stream.streamingText().length > 0 : false));
  const isGoalActive = createMemo(() => goal.active() && isSession());

  const goalLabel = createMemo(() => {
    const desc = goal.description();
    return desc.length > GOAL_MAX_LENGTH ? `${desc.slice(0, GOAL_MAX_LENGTH)}…` : desc;
  });

  const inputTokens = createMemo(() => {
    if (!stream) return 0;
    return (
      stream.messages().reduce((sum, msg) => sum + (msg.role === 'user' ? msg.content.length : 0), 0) / 4
    );
  });

  const outputTokens = createMemo(() => {
    if (!stream) return 0;
    const fromMessages = stream
      .messages()
      .reduce((sum, msg) => sum + (msg.role === 'assistant' ? msg.content.length : 0), 0);
    const fromStreaming = isStreaming() ? stream.streamingText().length : 0;
    return (fromMessages + fromStreaming) / 4;
  });

  const tokenLabel = createMemo(() => {
    return `${formatTokenCount(inputTokens())}/${formatTokenCount(outputTokens())}`;
  });

  const rightTagBg = createMemo(() =>
    isStreaming() ? theme.colors().warning : theme.colors().tagBgBlue
  );

  const rightTagFg = createMemo(() =>
    isStreaming() ? '#000000' : theme.colors().tagText
  );

  const centerLabel = createMemo(() => {
    const model = shortModelLabel();
    const workspace = workspaceLastSegment();
    if (model && workspace) return `${model} · ${workspace}`;
    return model || workspace || '';
  });

  const rightTagContent = createMemo(() => {
    if (isStreaming()) return 'Processing…';
    if (isHome()) return `CodePilot ${APP_VERSION}`;
    return tokenLabel();
  });

  return (
    <box flexShrink={0} flexDirection="row" width="100%">
      <box justifyContent="flex-start" flexDirection="row" alignItems="center">
        <box backgroundColor={theme.colors().tagBgOrange} paddingX={2} paddingY={0}>
          <text fg={theme.colors().tagText}>{permissionMode()}</text>
        </box>
        <Show when={isSession()}>
          <text fg={theme.colors().textMuted}>{' · esc interrupt · ctrl+c stop'}</text>
        </Show>
      </box>
      <box flexGrow={1} justifyContent="center" alignItems="center">
        <Show when={isGoalActive()} fallback={<text fg={theme.colors().textMuted}>{centerLabel()}</text>}>
          <text fg={theme.colors().warning}>{goalLabel()}</text>
        </Show>
      </box>
      <box justifyContent="flex-end" alignItems="center">
        <box backgroundColor={rightTagBg()} paddingX={2} paddingY={0}>
          <text fg={rightTagFg()}>{rightTagContent()}</text>
        </box>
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
    formatTokenCount,
    truncateGoal: (desc: string, max = GOAL_MAX_LENGTH) =>
      desc.length > max ? `${desc.slice(0, max)}…` : desc,
  };
}

export type StatusBarController = ReturnType<typeof createStatusBarController>;
