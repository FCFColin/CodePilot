// components/MarkdownRenderer.tsx - Markdown 渲染组件 (TUI/OpenTUI 端)
// 设计:
// - 共享类型 + 纯函数 (parseMarkdown / parseInline / highlightCodeStreaming) 已抽取到
//   @codepilot/shared (Task 4.1, D3 选项 A 保守抽取)
// - 本文件保留 TUI 特有: OpenTUI `<text>/<box>` 原语渲染 + HEADING_COLOR 映射
// - 复杂 Markdown (表格/HTML) 退化为纯文本显示
//
// 向后兼容: 通过 re-export 暴露从 shared 迁出的类型/函数, 保持
//   - 测试文件 import { parseMarkdown, highlightCodeStreaming } from '../MarkdownRenderer'
//   - components/index.ts re-export { parseMarkdown, parseInline, type MarkdownToken, ... }

import { For, Show, createMemo, type Accessor } from 'solid-js';
import { useTheme } from './context';
import { parseMarkdown, parseInline } from '@codepilot/shared';

// Re-export: shared 中抽取的类型 + 纯函数 (保持 TUI 包外/包内 import 路径不变)
// - 测试文件: import { parseMarkdown, highlightCodeStreaming } from '../MarkdownRenderer'
// - components/index.ts: re-export { parseMarkdown, parseInline, type MarkdownToken, ... }
export {
  parseMarkdown,
  parseInline,
  highlightCodeStreaming,
  type MarkdownToken,
  type MarkdownTokenType,
  type InlineSegment,
  type HighlightedToken,
  type HighlightedLine,
} from '@codepilot/shared';

// ---------------------------------------------------------------------------
// MarkdownRenderer 组件 (TUI OpenTUI 原语渲染)
// ---------------------------------------------------------------------------

export interface MarkdownRendererProps {
  /** Markdown 文本 */
  readonly content: string;
  /** 是否启用行号 (代码块) */
  readonly showLineNumbers?: boolean;
}

export function MarkdownRenderer(props: MarkdownRendererProps) {
  const theme = useTheme();
  const tokens = createMemo(() => parseMarkdown(props.content));

  const getHeadingColor = (type: string): string => {
    switch (type) {
      case 'heading1':
        return theme.colors().secondary;
      case 'heading2':
        return theme.colors().primary;
      case 'heading3':
        return theme.colors().primary;
      case 'heading4':
        return theme.colors().success;
      case 'heading5':
        return theme.colors().warning;
      case 'heading6':
      default:
        return theme.colors().text;
    }
  };

  return (
    <box flexDirection="column" paddingX={1}>
      <For each={tokens()}>
        {(token) => (
          <Show when={token.type !== 'blankLine'}>
            <Show when={token.type.startsWith('heading')}>
              <text fg={getHeadingColor(token.type)}>{token.text}</text>
            </Show>
            <Show when={token.type === 'paragraph'}>
              <InlineText text={token.text} />
            </Show>
            <Show when={token.type === 'codeBlock'}>
              <box flexDirection="column" backgroundColor={theme.colors().backgroundPanel} paddingX={1}>
                <For each={token.text.split('\n')}>
                  {(codeLine, idx) => (
                    <text fg={theme.colors().text}>
                      {props.showLineNumbers ? `${idx() + 1} ` : ''}
                      {codeLine}
                    </text>
                  )}
                </For>
              </box>
            </Show>
            <Show when={token.type === 'unorderedList'}>
              <For each={token.items ?? []}>
                {(item) => (
                  <text fg={theme.colors().text}>
                    {'• '}
                    <InlineText text={item} />
                  </text>
                )}
              </For>
            </Show>
            <Show when={token.type === 'orderedList'}>
              <For each={token.items ?? []}>
                {(item, idx) => (
                  <text fg={theme.colors().text}>
                    {`${idx() + 1}. `}
                    <InlineText text={item} />
                  </text>
                )}
              </For>
            </Show>
            <Show when={token.type === 'blockquote'}>
              <text fg={theme.colors().textMuted}>
                {'│ '}
                {token.text}
              </text>
            </Show>
            <Show when={token.type === 'hr'}>
              <text fg={theme.colors().border}>{'─'.repeat(40)}</text>
            </Show>
          </Show>
        )}
      </For>
    </box>
  );
}

function InlineText(props: { text: string }) {
  const theme = useTheme();
  const segments = createMemo(() => parseInline(props.text));
  return (
    <text>
      <For each={segments()}>
        {(seg) => (
          <Show
            when={seg.code}
            fallback={
              <text fg={seg.link ? theme.colors().primary : theme.colors().text}>
                {seg.link ? `${seg.text} (${seg.link})` : seg.text}
              </text>
            }
          >
            <text fg={theme.colors().warning} bg={theme.colors().backgroundElement}>
              {seg.text}
            </text>
          </Show>
        )}
      </For>
    </text>
  );
}

export type { Accessor };
