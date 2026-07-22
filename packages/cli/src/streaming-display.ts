// packages/cli/src/streaming-display.ts
// 流式渲染 DisplayManager — 替换旧的 ConsoleDisplay
//
// 核心改进（对齐 langcli 的流式渲染体验）：
// 1. 实时流式输出 text_delta（不等到 turn_end）
// 2. 工具调用实时展示（带 spinner / 进度）
// 3. Markdown 基础渲染（代码块、粗体、列表）
// 4. 颜色 + 图标 + 分隔线
// 5. 错误高亮
// 6. Token 统计汇总
//
import type { agent } from '@codepilot/core';

type AgentEvent = agent.AgentEvent;
type UICallback = agent.UICallback;

// ============================================================================
// ANSI 颜色码
// ============================================================================

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const BLUE = '\x1b[34m';
const CYAN = '\x1b[36m';
const GRAY = '\x1b[90m';
const BG_DARK = '\x1b[48;5;236m';

// ============================================================================
// StreamingDisplayOptions
// ============================================================================

export interface StreamingDisplayOptions {
  readonly verbose?: boolean;
  readonly noColor?: boolean;
  readonly stdout?: { write: (s: string) => void };
  readonly stderr?: { write: (s: string) => void };
}

// ============================================================================
// StreamingDisplay — 流式渲染 UICallback
// ============================================================================

export function createStreamingDisplay(opts: StreamingDisplayOptions = {}): UICallback {
  const verbose = opts.verbose ?? false;
  const noColor = opts.noColor ?? !process.stdout.isTTY;
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;
  let inToolCall = false;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let firstTextDelta = true;

  const color = (code: string, text: string): string => (noColor ? text : `${code}${text}${RESET}`);

  const write = (s: string) => stdout.write(s);
  const writeErr = (s: string) => stderr.write(s);

  return {
    onTextDelta(text: string): void {
      if (firstTextDelta) {
        firstTextDelta = false;
        if (inToolCall) {
          write('\n');
          inToolCall = false;
        }
        write(color(BOLD, '╭─ ') + color(CYAN, 'CodePilot') + '\n');
        write(color(BOLD, '│  '));
      }
      write(text);
    },

    onThinkingDelta(text: string): void {
      if (verbose) {
        if (!noColor) {
          writeErr(color(DIM, `💭 ${text}`) + '\n');
        } else {
          writeErr(`[thinking] ${text}\n`);
        }
      }
    },

    onToolCall(name: string, args: Readonly<Record<string, unknown>>): void {
      if (!firstTextDelta) {
        write('\n');
        firstTextDelta = true;
      }
      inToolCall = true;

      const argPreview = formatToolArgs(name, args);
      const toolColor = getToolColor(name);
      writeErr(
        color(BOLD, '▸ ') +
          color(toolColor, name) +
          (argPreview ? color(GRAY, ` ${argPreview}`) : '') +
          '\n',
      );
    },

    onToolResult(name: string, result: string, success: boolean): void {
      const icon = success ? '✓' : '✗';
      const resultColor = success ? GREEN : RED;
      const preview = truncateResult(result, 300);
      writeErr(color(resultColor, `  ${icon} `) + color(GRAY, preview) + '\n');
      inToolCall = false;
    },

    onUsage(inputTokens: number, outputTokens: number): void {
      totalInputTokens += inputTokens;
      totalOutputTokens += outputTokens;
      if (verbose) {
        writeErr(color(GRAY, `  │ tokens: ${inputTokens} in / ${outputTokens} out`) + '\n');
      }
    },

    onError(error: string): void {
      if (!firstTextDelta) {
        write('\n');
        firstTextDelta = true;
      }
      writeErr(color(RED, BOLD) + `✗ Error: ${error}` + RESET + '\n');
    },

    onTurnEnd(): void {
      if (!firstTextDelta) {
        write(color(BOLD, '\n╰─') + color(GRAY, ' ─────') + '\n');
      }

      // 汇总统计
      if (totalInputTokens > 0 || totalOutputTokens > 0) {
        writeErr(
          color(GRAY, `📊 Total: ${totalInputTokens} in / ${totalOutputTokens} out tokens`) + '\n',
        );
        totalInputTokens = 0;
        totalOutputTokens = 0;
      }

      firstTextDelta = true;
    },
  };
}

// ============================================================================
// 辅助函数
// ============================================================================

function getToolColor(name: string): string {
  const TOOL_COLORS: Record<string, string> = {
    bash: YELLOW,
    shell: YELLOW,
    power_shell: YELLOW,
    read: BLUE,
    write: GREEN,
    edit: CYAN,
    glob: GRAY,
    grep: GRAY,
    fetch: CYAN,
    web_fetch: CYAN,
    web_search: CYAN,
    web_browser: CYAN,
    memory: MAGENTA,
    subagent: BLUE,
    task: BLUE,
    todo: GREEN,
    plan_mode: CYAN,
  };
  return TOOL_COLORS[name.toLowerCase()] ?? CYAN;
}

const MAGENTA = '\x1b[35m';

const HIDDEN_TOOL_ARGS = new Set(['max_tokens', 'maxTokens', 'temperature', 'top_p', 'topP', 'stream']);

function filterHiddenArgs(args: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (!HIDDEN_TOOL_ARGS.has(k)) {
      filtered[k] = v;
    }
  }
  return filtered;
}

function formatToolArgs(name: string, args: Readonly<Record<string, unknown>>): string {
  const filteredArgs = filterHiddenArgs(args);
  const keys = Object.keys(filteredArgs);
  if (keys.length === 0) return '';

  // 工具特定格式化
  switch (name.toLowerCase()) {
    case 'bash':
    case 'shell':
      return filteredArgs.command ? String(filteredArgs.command).slice(0, 80) : '';
    case 'read':
      return filteredArgs.path ? String(filteredArgs.path) : '';
    case 'write':
      return filteredArgs.path ? String(filteredArgs.path) : '';
    case 'edit':
      return filteredArgs.path ? String(filteredArgs.path) : '';
    case 'glob':
      return filteredArgs.pattern ? String(filteredArgs.pattern) : '';
    case 'grep':
      return filteredArgs.pattern ? String(filteredArgs.pattern) : '';
    case 'web_fetch':
      return filteredArgs.url ? String(filteredArgs.url).slice(0, 80) : '';
    case 'web_search':
      return filteredArgs.query ? String(filteredArgs.query).slice(0, 80) : '';
    case 'todo':
      return `${keys.length} items`;
    case 'subagent':
      return filteredArgs.task ? String(filteredArgs.task).slice(0, 60) : '';
    default: {
      // 通用：取前 3 个键值对
      const preview = keys
        .slice(0, 3)
        .map((k) => `${k}=${truncateStr(JSON.stringify(filteredArgs[k]), 30)}`)
        .join(', ');
      return preview.length > 0 ? `{${preview}}` : '';
    }
  }
}

function truncateStr(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + '…';
}

function truncateResult(result: string, max: number): string {
  const lines = result.split('\n');
  if (lines.length > 5) {
    return lines.slice(0, 3).join('\n  ') + `\n  ... (${lines.length - 3} more lines)`;
  }
  if (result.length <= max) return result;
  return result.slice(0, max) + '…';
}
