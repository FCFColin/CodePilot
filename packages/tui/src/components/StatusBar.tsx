// components/StatusBar.tsx - Claude Code 风格 pill 标签状态栏 (扩展为多行 Footer)

import { createMemo, useContext, Show, createSignal, For, onMount, onCleanup } from 'solid-js';
import { appendLog } from '../utils/logger';
import { useRoute, useLocal, useTheme, useTuiPaths, useGoal } from './context';
import { StreamContext } from './MessageList';
import { getGitInfo } from './project-context';

const APP_VERSION = 'v0.1.0';
const GOAL_MAX_LENGTH = 20;
// P3-8: 模型上下文上限 (sensenova-6.7-flash-lite ≈ 128k). Token 用量暂 mock 为 0, 预留接口。
const CONTEXT_LIMIT_TOKENS = 128_000;
// P2-5: auto 模式绿色背景 (主题无 tagBgGreen, 用语义绿色字面量)
const MODE_GREEN_BG = '#16a34a';

/** 格式化 token 数量（>=1000 显示为 x.xk）。 */
function formatTokenCount(n: number): string {
  if (n >= 1000) {
    return `${Math.round(n / 100) / 10}k`;
  }
  return `${Math.round(n)}`;
}

export function StatusBar() {
  const _instanceId = Math.random().toString(36).slice(2, 8);
  onMount(() => appendLog('debug', `StatusBar mounted: ${_instanceId}`));
  onCleanup(() => appendLog('debug', `StatusBar unmounted: ${_instanceId}`));
  const route = useRoute();
  const local = useLocal();
  const theme = useTheme();
  const paths = useTuiPaths();
  const stream = useContext(StreamContext);
  const goal = useGoal();

  const permissionMode = createMemo(() => local.permissionMode());

  // P2-5: 模式标签大写 + 按模式变色 (manual=黄/橙, auto=绿, plan=蓝[前向兼容])
  const modeStyle = createMemo(() => {
    const styles: Record<'manual' | 'auto' | 'plan', { bg: string; label: string }> = {
      manual: { bg: theme.colors().tagBgOrange, label: '[MANUAL]' },
      auto: { bg: MODE_GREEN_BG, label: '[AUTO]' },
      plan: { bg: theme.colors().tagBgBlue, label: '[PLAN]' },
    };
    return styles[permissionMode()] ?? styles.manual;
  });

  // P3-8: 当前 git 分支 (复用 project-context 的 cwd 缓存)
  const gitBranch = createMemo(() => {
    const cwd = paths?.cwd ?? '';
    if (!cwd) return null;
    return getGitInfo(cwd)?.branch ?? null;
  });

  const shortModelLabel = createMemo(() => {
    const m = local.model();
    if (!m) return 'no-model';
    return m.modelID;
  });

  const isSession = createMemo(() => route.data().type === 'session');
  const isStreaming = createMemo(() => (stream ? stream.streamingText().length > 0 : false));
  const isGoalActive = createMemo(() => goal.active() && isSession());

  const goalLabel = createMemo(() => {
    const desc = goal.description();
    return desc.length > GOAL_MAX_LENGTH ? `${desc.slice(0, GOAL_MAX_LENGTH)}…` : desc;
  });

  const rightTagBg = createMemo(() =>
    isStreaming() ? theme.colors().warning : theme.colors().tagBgBlue
  );

  const rightTagFg = createMemo(() =>
    isStreaming() ? '#000000' : theme.colors().tagText
  );

  const rightTagContent = createMemo(() => {
    if (isStreaming()) return 'Processing…';
    return `CodePilot ${APP_VERSION}`;
  });

  // P3-8: 中段文本 · ⎇ branch · model · 🎯 Tokens: 0/128k
  const middleText = createMemo(() => {
    const parts: string[] = [];
    const branch = gitBranch();
    if (branch) parts.push(`⎇ ${branch}`);
    parts.push(shortModelLabel());
    parts.push(`🎯 Tokens: 0/${formatTokenCount(CONTEXT_LIMIT_TOKENS)}`);
    return ' · ' + parts.join(' · ');
  });

  // P3-1: 鼠标悬停状态 (快捷提示按钮)
  const [hoverHint, setHoverHint] = createSignal<string | null>(null);

  const hints = [
    { key: 'Esc', desc: 'Interrupt' },
    { key: 'Ctrl+C', desc: 'Stop' },
    { key: 'Ctrl+P', desc: 'Palette' },
    { key: 'Ctrl+M', desc: 'Model' },
    { key: '↑↓', desc: 'History' },
  ];

  return (
    <box flexShrink={0} flexDirection="column" width="100%">
      {/* 主状态行: [MODE] · ⎇ branch · model · 🎯 Tokens · CodePilot v0.1.0 */}
      <box flexShrink={0} flexDirection="row" width="100%">
        <box justifyContent="flex-start" flexDirection="row" alignItems="center">
          <box backgroundColor={modeStyle().bg} paddingX={2} paddingY={0}>
            <text fg={theme.colors().tagText}>{modeStyle().label}</text>
          </box>
          <text fg={theme.colors().textMuted}>{middleText()}</text>
        </box>
        <box flexGrow={1} justifyContent="center" alignItems="center">
          <Show when={isGoalActive()}>
            <text fg={theme.colors().warning}>{goalLabel()}</text>
          </Show>
        </box>
        <box justifyContent="flex-end" alignItems="center">
          <box backgroundColor={rightTagBg()} paddingX={2} paddingY={0}>
            <text fg={rightTagFg()}>{rightTagContent()}</text>
          </box>
        </box>
      </box>

      {/* P3-1: 快捷提示行 (带鼠标悬停高亮) */}
      <Show when={isSession()}>
        <box flexDirection="row" paddingX={1} paddingY={1} backgroundColor={theme.colors().backgroundPanel}>
          <text fg={theme.colors().textMuted}>Shortcuts: </text>
          <For each={hints}>
            {(hint) => (
              <box
                flexDirection="row"
                paddingX={1}
                marginRight={1}
                backgroundColor={hoverHint() === hint.key ? theme.colors().backgroundElement : undefined}
                onMouseOver={() => setHoverHint(hint.key)}
                onMouseOut={() => setHoverHint(null)}
              >
                <text fg={theme.colors().primary}>{hint.key}</text>
                <text fg={theme.colors().textMuted}>=</text>
                <text fg={theme.colors().text}>{hint.desc}</text>
              </box>
            )}
          </For>
        </box>
      </Show>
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
