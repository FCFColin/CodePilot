// packages/tui/src/components/PerToolViews.tsx
// Per-tool 专用 UI 组件 — 对齐 langcli 的 per-tool 渲染
//
// 每个工具有自己的渲染逻辑：
// - BashToolView: 命令 + 输出预览 + 退出码
// - ReadToolView: 文件路径 + 行数 + 内容预览
// - WriteToolView: 文件路径 + 写入字节数
// - EditToolView: 文件路径 + diff 预览
// - GrepToolView: 搜索模式 + 匹配数 + 文件列表
// - GlobToolView: 模式 + 匹配文件列表
// - FetchToolView: URL + 状态码 + 内容预览
// - TodoToolView: 任务列表 + 进度
// - DefaultToolView: 通用渲染（fallback）

import { For, Show, createMemo, type ParentProps } from 'solid-js';
import { useTheme } from './context';
import type { ToolCall } from './ToolCallView';

// ============================================================================
// 工具特定图标
// ============================================================================

export const TOOL_ICONS: Record<string, string> = {
  bash: '⚡',
  shell: '⚡',
  power_shell: '⚡',
  read: '📖',
  read_file: '📖',
  write: '✏️',
  write_file: '✏️',
  edit: '🔧',
  edit_file: '🔧',
  glob: '🔍',
  grep: '🔎',
  search_code: '🔎',
  list_files: '📂',
  ls: '📂',
  fetch: '🌐',
  web_fetch: '🌐',
  web_search: '🔍',
  web_browser: '🌐',
  memory: '🧠',
  subagent: '🤖',
  task: '📋',
  todo: '📝',
  plan_mode: '🗺️',
  ask_user_question: '❓',
};

// ============================================================================
// PerToolView — 根据工具名分发到专用渲染器
// ============================================================================

function getToolColor(theme: ReturnType<typeof useTheme>, name: string): string {
  const n = name.toLowerCase();
  if (n === 'bash' || n === 'shell' || n === 'power_shell' || n === 'ask_user_question') return theme.colors().warning;
  if (n === 'write' || n === 'write_file' || n === 'task' || n === 'todo') return theme.colors().success;
  if (n === 'edit' || n === 'edit_file' || n === 'memory') return theme.colors().secondary;
  return theme.colors().primary;
}

export function PerToolView(props: { call: ToolCall; expanded: boolean }) {
  const theme = useTheme();
  const name = props.call.name.toLowerCase();

  return (
    <Show
      when={getToolView(name)}
      fallback={<DefaultToolView call={props.call} expanded={props.expanded} theme={theme} />}
    >
      {(Comp: (props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) => any) => (
        <Comp call={props.call} expanded={props.expanded} theme={theme} />
      )}
    </Show>
  );
}

function getToolView(name: string): ((props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) => any) | null {
  if (name === 'bash' || name === 'shell' || name === 'power_shell') return BashToolView;
  if (name === 'read' || name === 'read_file') return ReadToolView;
  if (name === 'write' || name === 'write_file') return WriteToolView;
  if (name === 'edit' || name === 'edit_file') return EditToolView;
  if (name === 'grep' || name === 'search_code') return GrepToolView;
  if (name === 'glob') return GlobToolView;
  if (name === 'list_files' || name === 'ls') return ListFilesToolView;
  if (name === 'fetch' || name === 'web_fetch') return FetchToolView;
  if (name === 'web_search') return WebSearchToolView;
  if (name === 'todo') return TodoToolView;
  if (name === 'subagent') return SubagentToolView;
  return null;
}

// ============================================================================
// BashToolView
// ============================================================================

function BashToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const command = () => String(props.call.args.command ?? props.call.args.cmd ?? '');
  const resultLines = createMemo(() => (props.call.result ?? '').split('\n'));

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'bash')}>{TOOL_ICONS.bash}</text>
        <text fg={props.theme.colors().text}> bash</text>
        <text fg={props.theme.colors().textMuted}> $ {command().slice(0, 80)}</text>
        <Show when={props.call.status === 'completed'}>
          <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={resultLines().slice(0, 15)}>{(line) => <text fg={props.theme.colors().textMuted}>{line}</text>}</For>
          <Show when={resultLines().length > 15}>
            <text fg={props.theme.colors().textMuted}>... ({resultLines().length - 15} more lines)</text>
          </Show>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// ReadToolView
// ============================================================================

function ReadToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? '');
  const lines = createMemo(() => (props.call.result ?? '').split('\n'));

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'read')}>{TOOL_ICONS.read}</text>
        <text fg={props.theme.colors().text}> read</text>
        <text fg={props.theme.colors().primary}> {path().slice(0, 60)}</text>
        <Show when={props.call.status === 'completed' && props.call.result}>
          <text fg={props.theme.colors().textMuted}> ({lines().length} lines)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={lines().slice(0, 10)}>
            {(line) => <text fg={props.theme.colors().textMuted}>{line.slice(0, 120)}</text>}
          </For>
          <Show when={lines().length > 10}>
            <text fg={props.theme.colors().textMuted}>... ({lines().length - 10} more lines)</text>
          </Show>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// WriteToolView
// ============================================================================

function WriteToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? '');
  const content = () => String(props.call.args.content ?? '');
  const bytes = createMemo(() => {
    const c = content();
    return c.length;
  });

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'write')}>{TOOL_ICONS.write}</text>
        <text fg={props.theme.colors().text}> write</text>
        <text fg={props.theme.colors().success}> {path().slice(0, 60)}</text>
        <Show when={props.call.status === 'completed'}>
          <text fg={props.theme.colors().textMuted}> ({bytes()} bytes)</text>
          <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
        </Show>
      </box>
      <Show when={props.expanded && content()}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={content().split('\n').slice(0, 5)}>
            {(line) => <text fg={props.theme.colors().textMuted}>{line.slice(0, 120)}</text>}
          </For>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// EditToolView
// ============================================================================

function EditToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? '');

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'edit')}>{TOOL_ICONS.edit}</text>
        <text fg={props.theme.colors().text}> edit</text>
        <text fg={props.theme.colors().secondary}> {path().slice(0, 60)}</text>
        <Show when={props.call.status === 'completed'}>
          <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 200)}</text>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// GrepToolView
// ============================================================================

function GrepToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const pattern = () => String(props.call.args.pattern ?? props.call.args.query ?? '');
  const matches = createMemo(() => (props.call.result ?? '').split('\n').filter(Boolean));

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'grep')}>{TOOL_ICONS.grep}</text>
        <text fg={props.theme.colors().text}> grep</text>
        <text fg={props.theme.colors().primary}> /{pattern().slice(0, 40)}/</text>
        <Show when={props.call.status === 'completed' && props.call.result}>
          <text fg={props.theme.colors().textMuted}> ({matches().length} matches)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={matches().slice(0, 10)}>
            {(match) => <text fg={props.theme.colors().textMuted}>{match.slice(0, 120)}</text>}
          </For>
          <Show when={matches().length > 10}>
            <text fg={props.theme.colors().textMuted}>... ({matches().length - 10} more matches)</text>
          </Show>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// GlobToolView
// ============================================================================

function GlobToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const pattern = () => String(props.call.args.pattern ?? '');
  const files = createMemo(() => (props.call.result ?? '').split('\n').filter(Boolean));

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'glob')}>{TOOL_ICONS.glob}</text>
        <text fg={props.theme.colors().text}> glob</text>
        <text fg={props.theme.colors().primary}> {pattern().slice(0, 40)}</text>
        <Show when={props.call.status === 'completed' && props.call.result}>
          <text fg={props.theme.colors().textMuted}> ({files().length} files)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={files().slice(0, 10)}>
            {(file) => <text fg={props.theme.colors().primary}>{file.slice(0, 120)}</text>}
          </For>
          <Show when={files().length > 10}>
            <text fg={props.theme.colors().textMuted}>... ({files().length - 10} more files)</text>
          </Show>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// ListFilesToolView
// ============================================================================

function ListFilesToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const path = () => String(props.call.args.path ?? props.call.args.directory ?? '.');
  const entries = createMemo(() => (props.call.result ?? '').split('\n').filter(Boolean));

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'ls')}>{TOOL_ICONS.list_files}</text>
        <text fg={props.theme.colors().text}> ls</text>
        <text fg={props.theme.colors().primary}> {path().slice(0, 60)}</text>
        <Show when={props.call.status === 'completed' && props.call.result}>
          <text fg={props.theme.colors().textMuted}> ({entries().length} items)</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={entries().slice(0, 15)}>
            {(entry) => <text fg={props.theme.colors().textMuted}>{entry.slice(0, 120)}</text>}
          </For>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// FetchToolView
// ============================================================================

function FetchToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const url = () => String(props.call.args.url ?? '');

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'fetch')}>{TOOL_ICONS.fetch}</text>
        <text fg={props.theme.colors().text}> fetch</text>
        <text fg={props.theme.colors().primary}> {url().slice(0, 60)}</text>
        <Show when={props.call.status === 'completed'}>
          <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// WebSearchToolView
// ============================================================================

function WebSearchToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const query = () => String(props.call.args.query ?? '');

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'web_search')}>{TOOL_ICONS.web_search}</text>
        <text fg={props.theme.colors().text}> search</text>
        <text fg={props.theme.colors().primary}> "{query().slice(0, 50)}"</text>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// TodoToolView
// ============================================================================

function TodoToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const todos = createMemo(() => {
    try {
      return JSON.parse(props.call.result ?? '[]') as Array<{ content: string; status: string }>;
    } catch {
      return [];
    }
  });
  const completed = createMemo(() => todos().filter((t) => t.status === 'completed').length);

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'todo')}>{TOOL_ICONS.todo}</text>
        <text fg={props.theme.colors().text}> todo</text>
        <Show when={props.call.status === 'completed' && todos().length > 0}>
          <text fg={props.theme.colors().success}>
            {' '}
            {completed()}/{todos().length} done
          </text>
        </Show>
      </box>
      <Show when={props.expanded && todos().length > 0}>
        <box flexDirection="column" paddingLeft={2}>
          <For each={todos()}>
            {(todo) => (
              <text
                fg={
                  todo.status === 'completed'
                    ? props.theme.colors().success
                    : todo.status === 'in_progress'
                      ? props.theme.colors().warning
                      : props.theme.colors().textMuted
                }
              >
                {todo.status === 'completed' ? '✓' : todo.status === 'in_progress' ? '▸' : '○'}{' '}
                {todo.content.slice(0, 80)}
              </text>
            )}
          </For>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// SubagentToolView
// ============================================================================

function SubagentToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const task = () => String(props.call.args.task ?? props.call.args.prompt ?? '');

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={getToolColor(props.theme, 'subagent')}>{TOOL_ICONS.subagent}</text>
        <text fg={props.theme.colors().text}> subagent</text>
        <text fg={props.theme.colors().primary}> {task().slice(0, 50)}</text>
        <Show when={props.call.status === 'completed'}>
          <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  );
}

// ============================================================================
// DefaultToolView (fallback)
// ============================================================================

function DefaultToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const icon = TOOL_ICONS[props.call.name.toLowerCase()] ?? '▸';
  const color = getToolColor(props.theme, props.call.name);
  const STATUS_ICON: Record<string, string> = {
    running: '⏳',
    completed: '✓',
    failed: '✗',
    pending: '…',
  };

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={color}>{icon}</text>
        <text fg={props.theme.colors().text}> {props.call.name}</text>
        <Show when={props.call.status !== 'pending'}>
          <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().warning}>
            {' '}
            {STATUS_ICON[props.call.status] ?? '…'}
          </text>
        </Show>
      </box>
      <Show when={props.expanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>
        </box>
      </Show>
    </box>
  );
}
