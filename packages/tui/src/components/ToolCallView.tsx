// components/ToolCallView.tsx - 工具调用展示 (T6 极简化, 对标 Claude Code)
//
// 设计 (T6 / FR-7):
// - 完全移除外层 box 的 borderStyle / backgroundColor, 整体透明
// - 折叠时: `<text>● <ToolName> <brief></text>` + 灰色 `(click to expand)` 提示
// - 圆点 ● 颜色按工具类型:
//   - Read / Write / Edit: text
//   - Bash / Shell: primary
//   - Grep / Glob: secondary
//   - WebFetch / WebSearch: warning
//   - 其他: textMuted
// - 展开后: 调用 PerToolView, 纯缩进文本, 无背景色块
//
// - ToolCallProvider 在外层注入 tool call controller (calls/addCall/updateCall/removeCall/clearCalls)
// - ToolCallView 组件优先通过 useContext 获取 controller, 无 Provider 时使用内部 signal
// - createToolCallController() 工厂函数供外部创建 controller 注入

import {
  createSignal,
  createContext,
  useContext,
  For,
  Show,
  createMemo,
  batch,
  type ParentProps,
  type Accessor,
} from 'solid-js';
import { useTheme } from './context';
import { PerToolView } from './PerToolViews';

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly result?: string;
  readonly success?: boolean;
  readonly status: 'pending' | 'running' | 'completed' | 'failed';
}

export interface ToolCallViewProps {
  /** 工具调用列表 (默认为 signal 内部维护或从 Context 获取) */
  readonly toolCalls?: ReadonlyArray<ToolCall>;
}

// ---------------------------------------------------------------------------
// ToolCallController Context (T6.1: 替代 globalThis.__codepilotToolCallView)
// ---------------------------------------------------------------------------

export interface ToolCallController {
  readonly calls: Accessor<ReadonlyArray<ToolCall>>;
  readonly addCall: (call: ToolCall) => void;
  readonly updateCall: (id: string, updates: Partial<ToolCall>) => void;
  readonly removeCall: (id: string) => void;
  readonly clearCalls: () => void;
}

const ToolCallContext = createContext<ToolCallController>();

/**
 * ToolCallProvider: 在外层包裹, 提供 tool call controller 给内部组件消费。
 *
 * P2-2.2: 支持外部注入 controller (类似 StreamProvider 模式),
 * 外部 controller 通常由 createToolCallController() 创建。
 */
export function ToolCallProvider(props: ParentProps<{ readonly controller?: ToolCallController }>) {
  const [internalCalls, setInternalCalls] = createSignal<ToolCall[]>([]);

  const internalController: ToolCallController = {
    calls: internalCalls,
    addCall: (call: ToolCall) =>
      batch(() =>
        setInternalCalls((prev) => {
          if (prev.some((c) => c.id === call.id)) return prev;
          return [...prev, call];
        }),
      ),
    updateCall: (id: string, updates: Partial<ToolCall>) =>
      batch(() =>
        setInternalCalls((prev) =>
          prev.map((c) => (c.id === id ? { ...c, ...updates } : c)),
        ),
      ),
    removeCall: (id: string) =>
      batch(() => setInternalCalls((prev) => prev.filter((c) => c.id !== id))),
    clearCalls: () => batch(() => setInternalCalls([])),
  };

  const controller = props.controller ?? internalController;

  return <ToolCallContext.Provider value={controller}>{props.children}</ToolCallContext.Provider>;
}

/**
 * useToolCallController: 获取 ToolCallProvider 注入的 controller。
 * 必须在 <ToolCallProvider> 内部调用, 否则抛错。
 */
export function useToolCallController(): ToolCallController {
  const value = useContext(ToolCallContext);
  if (!value) {
    throw new Error('useToolCallController must be used within a <ToolCallProvider>');
  }
  return value;
}

// ---------------------------------------------------------------------------
// 工具圆点颜色映射 (FR-7 / T6 极简样式)
// ---------------------------------------------------------------------------

/**
 * 工具圆点颜色映射 — Claude Code 风格:
 * - Read/Write/Edit: text (中性)
 * - Bash/Shell: primary
 * - Grep/Glob: secondary
 * - WebFetch/WebSearch: warning
 * - 其他/未知: textMuted
 */
export function getToolDotColor(
  theme: ReturnType<typeof useTheme>,
  name: string,
): string {
  const n = name.toLowerCase();
  const colors = theme.colors();
  if (n === 'read' || n === 'read_file') return colors.text;
  if (n === 'write' || n === 'write_file' || n === 'create_file') return colors.text;
  if (n === 'edit' || n === 'edit_file' || n === 'replace' || n === 'multi_edit' || n === 'multiedit')
    return colors.text;
  if (n === 'bash' || n === 'shell' || n === 'power_shell') return colors.primary;
  if (n === 'grep' || n === 'search_code' || n === 'glob') return colors.secondary;
  if (
    n === 'fetch' ||
    n === 'web_fetch' ||
    n === 'web_search' ||
    n === 'web_browser'
  )
    return colors.warning;
  return colors.textMuted;
}

/**
 * 工具简短描述 — 对齐 Claude Code 风格 (例: "Read 1 file", "Searched for 2 patterns")。
 * 仅在折叠态作为 `● <brief>` 的一部分使用。
 */
export function briefToolDescription(call: ToolCall): string {
  const name = call.name.toLowerCase();
  const args = call.args ?? {};
  const result = call.result ?? '';

  switch (name) {
    case 'read':
    case 'read_file': {
      const path = String(args.path ?? args.file ?? args.file_path ?? '');
      const lineCount = result ? result.split('\n').filter(Boolean).length : 0;
      return path
        ? `Read ${truncatePath(path)}`
        : lineCount > 0
          ? `Read 1 file (${lineCount} lines)`
          : 'Read 1 file';
    }
    case 'write':
    case 'write_file':
    case 'create_file': {
      const path = String(args.path ?? args.file ?? args.file_path ?? '');
      return path ? `Wrote ${truncatePath(path)}` : 'Wrote file';
    }
    case 'edit':
    case 'edit_file':
    case 'replace': {
      const path = String(args.path ?? args.file ?? args.file_path ?? '');
      return path ? `Edited ${truncatePath(path)}` : 'Edited file';
    }
    case 'multi_edit':
    case 'multiedit': {
      const path = String(args.path ?? args.file ?? args.file_path ?? '');
      const edits = Array.isArray(args.edits) ? args.edits.length : 0;
      return edits > 0
        ? `Edited ${truncatePath(path)} (${edits} edits)`
        : `Edited ${truncatePath(path)}`;
    }
    case 'bash':
    case 'shell':
    case 'power_shell': {
      const cmd = String(args.command ?? args.cmd ?? '');
      return `Ran ${truncateMid(cmd, 60)}`;
    }
    case 'grep':
    case 'search_code': {
      const pattern = String(args.pattern ?? args.query ?? '');
      const matches = result ? result.split('\n').filter(Boolean).length : 0;
      return `Searched for ${truncateMid(pattern, 30)} (${matches} matches)`;
    }
    case 'glob': {
      const pattern = String(args.pattern ?? '');
      const files = result ? result.split('\n').filter(Boolean).length : 0;
      return `Globbed ${truncateMid(pattern, 30)} (${files} files)`;
    }
    case 'list_files':
    case 'ls': {
      const path = String(args.path ?? args.directory ?? '.');
      const items = result ? result.split('\n').filter(Boolean).length : 0;
      return `Listed ${truncatePath(path)} (${items} items)`;
    }
    case 'fetch':
    case 'web_fetch': {
      const url = String(args.url ?? '');
      return `Fetched ${truncateMid(url, 50)}`;
    }
    case 'web_search':
    case 'web_browser': {
      const query = String(args.query ?? args.url ?? '');
      return `Searched ${truncateMid(query, 50)}`;
    }
    case 'todo': {
      try {
        const todos = JSON.parse(result) as Array<{ status: string }>;
        const done = todos.filter((t) => t.status === 'completed').length;
        return `Todo (${done}/${todos.length} done)`;
      } catch {
        return 'Todo updated';
      }
    }
    case 'subagent': {
      const task = String(args.task ?? args.prompt ?? '');
      return `Subagent: ${truncateMid(task, 50)}`;
    }
    default: {
      const firstArg = Object.values(args)[0];
      if (typeof firstArg === 'string') return `${call.name} ${truncateMid(firstArg, 50)}`;
      return call.name;
    }
  }
}

function truncatePath(p: string, max = 40): string {
  if (p.length <= max) return p;
  return '…' + p.slice(p.length - max + 1);
}

function truncateMid(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

// ---------------------------------------------------------------------------
// 单条工具调用项 — 子组件, 隔离每个 call 的响应式作用域
// ---------------------------------------------------------------------------

interface ToolCallItemProps {
  readonly call: ToolCall;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
}

function ToolCallItem(props: ToolCallItemProps) {
  const theme = useTheme();
  const dotColor = createMemo(() => getToolDotColor(theme, props.call.name));
  const brief = createMemo(() => briefToolDescription(props.call));
  const [hover, setHover] = createSignal(false);

  return (
    <box flexDirection="column">
      <box
        flexDirection="row"
        paddingY={1}
        paddingX={1}
        backgroundColor={hover() ? theme.colors().backgroundPanel : undefined}
        onMouseOver={() => setHover(true)}
        onMouseOut={() => setHover(false)}
        onMouseUp={props.onToggle}
        onKeyDown={(key: { name?: string }) => {
          if (key.name === 'enter') props.onToggle();
        }}
      >
        <text fg={dotColor()}>
          ● {brief()}
        </text>
        <Show when={!props.isExpanded}>
          <text fg={theme.colors().textMuted}> (click to expand)</text>
        </Show>
      </box>
      <Show when={props.isExpanded && props.call.result}>
        <box flexDirection="column" paddingLeft={2}>
          <PerToolView call={props.call} expanded={true} />
        </box>
      </Show>
    </box>
  );
}

// ---------------------------------------------------------------------------
// ToolCallView 组件 (T6 极简化)
// ---------------------------------------------------------------------------

export function ToolCallView(props: ToolCallViewProps = {}) {
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set());
  const [internalCalls, setInternalCalls] = createSignal<ToolCall[]>([]);

  // 优先使用 Context 注入的 controller; 未注入时使用本地 signal (向后兼容)
  const injected = useContext(ToolCallContext);

  const toolCalls = createMemo(() => {
    if (props.toolCalls) return props.toolCalls;
    if (injected) return injected.calls();
    return internalCalls();
  });

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 本地模式下的 add/update (注入模式由外部通过 controller 驱动)
  const addCall = (call: ToolCall) => {
    if (!injected) {
      batch(() => {
        setInternalCalls((prev) => [...prev, call]);
      });
    }
  };

  const updateCall = (id: string, updates: Partial<ToolCall>) => {
    if (!injected) {
      batch(() => {
        setInternalCalls((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
      });
    }
  };

  return (
    <Show when={toolCalls().length > 0}>
      <box flexDirection="column">
        <For each={toolCalls()}>
          {(call) => (
            <ToolCallItem
              call={call}
              isExpanded={expanded().has(call.id)}
              onToggle={() => toggleExpand(call.id)}
            />
          )}
        </For>
      </box>
    </Show>
  );
}

/** 格式化工具参数 */
const HIDDEN_TOOL_ARGS = new Set(['max_tokens', 'maxTokens', 'temperature', 'top_p', 'topP', 'stream']);

export function formatArgs(args: Record<string, unknown>): string {
  if (!args || Object.keys(args).length === 0) return '';
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (!HIDDEN_TOOL_ARGS.has(k)) {
      filtered[k] = v;
    }
  }
  if (Object.keys(filtered).length === 0) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(filtered)) {
    if (typeof value === 'string') {
      const display = value.length <= 40 ? value : value.slice(0, 37) + '...';
      parts.push(`${key}="${display}"`);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      parts.push(`${key}=${value}`);
    } else if (value === null || value === undefined) {
      parts.push(`${key}=None`);
    } else {
      const json = JSON.stringify(value);
      const display = json.length <= 60 ? json : json.slice(0, 57) + '...';
      parts.push(`${key}=${display}`);
    }
  }
  return parts.join(', ');
}

/** 工厂函数: 创建独立的 tool call controller (用于测试和外部注入) */
export function createToolCallController(): ToolCallController {
  const [calls, setCalls] = createSignal<ToolCall[]>([]);
  return {
    calls,
    addCall: (call: ToolCall) =>
      batch(() =>
        setCalls((prev) => {
          // 防御性去重：避免同一 id 被多次追加到列表（上游事件重复 emit 时的兜底）
          if (prev.some((c) => c.id === call.id)) return prev;
          return [...prev, call];
        }),
      ),
    updateCall: (id: string, updates: Partial<ToolCall>) =>
      batch(() => setCalls((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)))),
    removeCall: (id: string) => batch(() => setCalls((prev) => prev.filter((c) => c.id !== id))),
    clearCalls: () => batch(() => setCalls([])),
  };
}
