// packages/tui/src/components/PerToolViews.tsx
// Per-tool 专用 UI 组件 — 对齐 langcli 的 per-tool 渲染
//
// 每个工具有自己的渲染逻辑（通过 ToolViewBase 共享外层结构）：
// - BashToolView: 命令 + 输出预览 + 退出码
// - ReadToolView: 文件路径 + 行数 + 内容预览
// - WriteToolView: 文件路径 + 写入字节数
// - EditToolView: 文件路径 + diff 预览
// - GrepToolView: 搜索模式 + 匹配数 + 文件列表
// - GlobToolView: 模式 + 匹配文件列表
// - FetchToolView: URL + 状态码 + 内容预览
// - TodoToolView: 任务列表 + 进度
// - DefaultToolView: 通用渲染（fallback）

import { For, Show, createMemo, type JSX, type ParentProps } from 'solid-js';
import { useTheme } from './context';
import type { ToolCall } from './ToolCallView';

// ============================================================================
// 工具特定图标
// ============================================================================

export const TOOL_ICONS: Record<string, string> = {
  bash: '●',
  shell: '●',
  power_shell: '●',
  read: '●',
  read_file: '●',
  write: '●',
  write_file: '●',
  edit: '●',
  edit_file: '●',
  glob: '●',
  grep: '●',
  search_code: '●',
  list_files: '●',
  ls: '●',
  fetch: '●',
  web_fetch: '●',
  web_search: '●',
  web_browser: '●',
  memory: '●',
  subagent: '●',
  task: '●',
  todo: '●',
  plan_mode: '●',
  ask_user_question: '●',
};

// ============================================================================
// ToolViewBase — 共享外层结构（标题行 + 展开内容区）
// ============================================================================

function ToolViewBase(props: {
  icon: string;
  name: string;
  iconColor: string;
  theme: ReturnType<typeof useTheme>;
  expanded: boolean;
  showContent: boolean;
  children: JSX.Element;
  content: JSX.Element;
}) {
  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <text fg={props.iconColor}>{props.icon}</text>
        <text fg={props.theme.colors().text}> {props.name}</text>
        {props.children}
      </box>
      <Show when={props.expanded && props.showContent}>
        <box flexDirection="column" paddingLeft={2}>
          {props.content}
        </box>
      </Show>
    </box>
  );
}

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
    <ToolViewBase
      icon={TOOL_ICONS.bash}
      name="bash"
      iconColor={getToolColor(props.theme, 'bash')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={
        <>
          <For each={resultLines().slice(0, 15)}>{(line) => <text fg={props.theme.colors().textMuted}>{line}</text>}</For>
          <Show when={resultLines().length > 15}>
            <text fg={props.theme.colors().textMuted}>... ({resultLines().length - 15} more lines)</text>
          </Show>
        </>
      }
    >
      <text fg={props.theme.colors().textMuted}> $ {command().slice(0, 80)}</text>
      <Show when={props.call.status === 'completed'}>
        <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// ReadToolView
// ============================================================================

function ReadToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? '');
  const lines = createMemo(() => (props.call.result ?? '').split('\n'));

  return (
    <ToolViewBase
      icon={TOOL_ICONS.read}
      name="read"
      iconColor={getToolColor(props.theme, 'read')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={
        <>
          <For each={lines().slice(0, 10)}>
            {(line) => <text fg={props.theme.colors().textMuted}>{line.slice(0, 120)}</text>}
          </For>
          <Show when={lines().length > 10}>
            <text fg={props.theme.colors().textMuted}>... ({lines().length - 10} more lines)</text>
          </Show>
        </>
      }
    >
      <text fg={props.theme.colors().primary}> {path().slice(0, 60)}</text>
      <Show when={props.call.status === 'completed' && props.call.result}>
        <text fg={props.theme.colors().textMuted}> ({lines().length} lines)</text>
      </Show>
    </ToolViewBase>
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
    <ToolViewBase
      icon={TOOL_ICONS.write}
      name="write"
      iconColor={getToolColor(props.theme, 'write')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!content()}
      content={
        <For each={content().split('\n').slice(0, 5)}>
          {(line) => <text fg={props.theme.colors().textMuted}>{line.slice(0, 120)}</text>}
        </For>
      }
    >
      <text fg={props.theme.colors().success}> {path().slice(0, 60)}</text>
      <Show when={props.call.status === 'completed'}>
        <text fg={props.theme.colors().textMuted}> ({bytes()} bytes)</text>
        <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// EditToolView
// ============================================================================

function EditToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const path = () => String(props.call.args.path ?? props.call.args.file ?? '');

  return (
    <ToolViewBase
      icon={TOOL_ICONS.edit}
      name="edit"
      iconColor={getToolColor(props.theme, 'edit')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={<text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 200)}</text>}
    >
      <text fg={props.theme.colors().secondary}> {path().slice(0, 60)}</text>
      <Show when={props.call.status === 'completed'}>
        <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// GrepToolView
// ============================================================================

function GrepToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const pattern = () => String(props.call.args.pattern ?? props.call.args.query ?? '');
  const matches = createMemo(() => (props.call.result ?? '').split('\n').filter(Boolean));

  return (
    <ToolViewBase
      icon={TOOL_ICONS.grep}
      name="grep"
      iconColor={getToolColor(props.theme, 'grep')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={
        <>
          <For each={matches().slice(0, 10)}>
            {(match) => <text fg={props.theme.colors().textMuted}>{match.slice(0, 120)}</text>}
          </For>
          <Show when={matches().length > 10}>
            <text fg={props.theme.colors().textMuted}>... ({matches().length - 10} more matches)</text>
          </Show>
        </>
      }
    >
      <text fg={props.theme.colors().primary}> /{pattern().slice(0, 40)}/</text>
      <Show when={props.call.status === 'completed' && props.call.result}>
        <text fg={props.theme.colors().textMuted}> ({matches().length} matches)</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// GlobToolView
// ============================================================================

function GlobToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const pattern = () => String(props.call.args.pattern ?? '');
  const files = createMemo(() => (props.call.result ?? '').split('\n').filter(Boolean));

  return (
    <ToolViewBase
      icon={TOOL_ICONS.glob}
      name="glob"
      iconColor={getToolColor(props.theme, 'glob')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={
        <>
          <For each={files().slice(0, 10)}>
            {(file) => <text fg={props.theme.colors().primary}>{file.slice(0, 120)}</text>}
          </For>
          <Show when={files().length > 10}>
            <text fg={props.theme.colors().textMuted}>... ({files().length - 10} more files)</text>
          </Show>
        </>
      }
    >
      <text fg={props.theme.colors().primary}> {pattern().slice(0, 40)}</text>
      <Show when={props.call.status === 'completed' && props.call.result}>
        <text fg={props.theme.colors().textMuted}> ({files().length} files)</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// ListFilesToolView
// ============================================================================

function ListFilesToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const path = () => String(props.call.args.path ?? props.call.args.directory ?? '.');
  const entries = createMemo(() => (props.call.result ?? '').split('\n').filter(Boolean));

  return (
    <ToolViewBase
      icon={TOOL_ICONS.list_files}
      name="ls"
      iconColor={getToolColor(props.theme, 'ls')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={
        <For each={entries().slice(0, 15)}>
          {(entry) => <text fg={props.theme.colors().textMuted}>{entry.slice(0, 120)}</text>}
        </For>
      }
    >
      <text fg={props.theme.colors().primary}> {path().slice(0, 60)}</text>
      <Show when={props.call.status === 'completed' && props.call.result}>
        <text fg={props.theme.colors().textMuted}> ({entries().length} items)</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// FetchToolView
// ============================================================================

function FetchToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const url = () => String(props.call.args.url ?? '');

  return (
    <ToolViewBase
      icon={TOOL_ICONS.fetch}
      name="fetch"
      iconColor={getToolColor(props.theme, 'fetch')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={<text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>}
    >
      <text fg={props.theme.colors().primary}> {url().slice(0, 60)}</text>
      <Show when={props.call.status === 'completed'}>
        <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// WebSearchToolView
// ============================================================================

function WebSearchToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const query = () => String(props.call.args.query ?? '');

  return (
    <ToolViewBase
      icon={TOOL_ICONS.web_search}
      name="search"
      iconColor={getToolColor(props.theme, 'web_search')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={<text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>}
    >
      <text fg={props.theme.colors().primary}> "{query().slice(0, 50)}"</text>
    </ToolViewBase>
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
    <ToolViewBase
      icon={TOOL_ICONS.todo}
      name="todo"
      iconColor={getToolColor(props.theme, 'todo')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={todos().length > 0}
      content={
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
              {todo.status === 'completed' ? '✓' : todo.status === 'in_progress' ? '●' : '○'}{' '}
              {todo.content.slice(0, 80)}
            </text>
          )}
        </For>
      }
    >
      <Show when={props.call.status === 'completed' && todos().length > 0}>
        <text fg={props.theme.colors().success}>
          {' '}
          {completed()}/{todos().length} done
        </text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// SubagentToolView
// ============================================================================

function SubagentToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const task = () => String(props.call.args.task ?? props.call.args.prompt ?? '');

  return (
    <ToolViewBase
      icon={TOOL_ICONS.subagent}
      name="subagent"
      iconColor={getToolColor(props.theme, 'subagent')}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={<text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>}
    >
      <text fg={props.theme.colors().primary}> {task().slice(0, 50)}</text>
      <Show when={props.call.status === 'completed'}>
        <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().error}> {props.call.success ? '✓' : '✗'}</text>
      </Show>
    </ToolViewBase>
  );
}

// ============================================================================
// DefaultToolView (fallback)
// ============================================================================

function DefaultToolView(props: { call: ToolCall; expanded: boolean; theme: ReturnType<typeof useTheme> }) {
  const icon = TOOL_ICONS[props.call.name.toLowerCase()] ?? '●';
  const color = getToolColor(props.theme, props.call.name);
  const STATUS_ICON: Record<string, string> = {
    running: '…',
    completed: '✓',
    failed: '✗',
    pending: ' ',
  };

  return (
    <ToolViewBase
      icon={icon}
      name={props.call.name}
      iconColor={color}
      theme={props.theme}
      expanded={props.expanded}
      showContent={!!props.call.result}
      content={<text fg={props.theme.colors().textMuted}>{props.call.result?.slice(0, 300)}</text>}
    >
      <Show when={props.call.status !== 'pending'}>
        <text fg={props.call.success ? props.theme.colors().success : props.theme.colors().warning}>
          {' '}
          {STATUS_ICON[props.call.status] ?? '…'}
        </text>
      </Show>
    </ToolViewBase>
  );
}
