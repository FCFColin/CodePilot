// SubagentInspector.tsx — 子智能体内嵌预览 (对标 Kilo CLI subagent inspector)
//
// 设计:
// - 显示当前 active 子智能体的实时消息流和工具调用
// - 使用 scrollbox 支持滚轮滚动
// - 显示进度条、Token 使用、错误计数
// - 鼠标悬停高亮消息和工具调用

import { For, Show, createSignal, createMemo } from 'solid-js';
import { useTheme } from './context';
import type { SubagentData, SubagentDetail, SubagentMessage, SubagentToolCall } from './subagent-data';

export interface SubagentInspectorProps {
  readonly data: SubagentData;
  /** 最大高度 (行数) */
  readonly maxHeight?: number;
  /** 点击关闭回调 */
  readonly onClose?: () => void;
  /** 点击"进入完整会话"回调 */
  readonly onEnterSession?: (id: string) => void;
}

export function SubagentInspector(props: SubagentInspectorProps) {
  const theme = useTheme();
  const [hoverMsgIdx, setHoverMsgIdx] = createSignal<number | null>(null);
  const [hoverToolIdx, setHoverToolIdx] = createSignal<number | null>(null);
  const [expandedTools, setExpandedTools] = createSignal<Set<string>>(new Set());

  const activeDetail = createMemo(() => {
    const id = props.data.activeTabId();
    if (!id) return undefined;
    return props.data.details().get(id);
  });

  const toggleTool = (toolId: string) => {
    setExpandedTools((prev) => {
      const next = new Set(prev);
      if (next.has(toolId)) next.delete(toolId);
      else next.add(toolId);
      return next;
    });
  };

  const maxH = () => props.maxHeight ?? 12;

  return (
    <Show when={activeDetail()}>
      {(detailAccessor: () => SubagentDetail) => {
        const detail = () => detailAccessor();
        return (
        <box
          flexShrink={0}
          flexDirection="column"
          backgroundColor={theme.colors().backgroundPanel}
          paddingY={1}
          maxHeight={maxH()}
        >
          {/* 头部 */}
          <box flexDirection="row" paddingX={1} paddingY={1}>
            <text fg={theme.colors().primary}>▸ {detail().name}</text>
            <box flexGrow={1} />
            <Show when={detail().status === 'running'}>
              <text fg={theme.colors().primary}>Running</text>
            </Show>
            <Show when={detail().status === 'completed'}>
              <text fg={theme.colors().success}>Done</text>
            </Show>
            <Show when={detail().status === 'failed'}>
              <text fg={theme.colors().error}>Failed</text>
            </Show>
            <text fg={theme.colors().textMuted}> | {detail().tokenCount}t</text>
            <Show when={detail().errorCount > 0}>
              <text fg={theme.colors().error}> | {detail().errorCount} err</text>
            </Show>
            <Show when={props.onEnterSession}>
              <box
                paddingX={1}
                onMouseUp={() => props.onEnterSession?.(detail().id)}
              >
                <text fg={theme.colors().primary}>[Open]</text>
              </box>
            </Show>
            <Show when={props.onClose}>
              <box
                paddingX={1}
                onMouseUp={() => props.onClose?.()}
              >
                <text fg={theme.colors().textMuted}>[Close]</text>
              </box>
            </Show>
          </box>

          {/* 进度条 */}
          <Show when={detail().status === 'running'}>
            <box flexDirection="row" paddingX={1} paddingBottom={1}>
              <text fg={theme.colors().textMuted}>Progress: </text>
              <text fg={theme.colors().primary}>{'█'.repeat(Math.floor(detail().progress / 10))}</text>
              <text fg={theme.colors().textMuted}>{'░'.repeat(10 - Math.floor(detail().progress / 10))}</text>
              <text fg={theme.colors().textMuted}> {detail().progress}%</text>
            </box>
          </Show>

          {/* 消息流 */}
          <scrollbox
            flexGrow={1}
            flexDirection="column"
            paddingX={1}
            maxHeight={maxH() - 4}
            scrollbarOptions={{ visible: true }}
          >
            <For each={detail().messages}>
              {(msg, idx) => (
                <box
                  flexDirection="column"
                  paddingY={1}
                  paddingX={1}
                  backgroundColor={hoverMsgIdx() === idx() ? theme.colors().backgroundElement : undefined}
                  onMouseOver={() => setHoverMsgIdx(idx())}
                  onMouseOut={() => setHoverMsgIdx(null)}
                >
                  <text fg={msg.role === 'assistant' ? theme.colors().accentCyan : msg.role === 'system' ? theme.colors().warning : theme.colors().textMuted}>
                    [{msg.role}]
                  </text>
                  <text fg={theme.colors().text}>{msg.content.slice(0, 200)}{msg.content.length > 200 ? '...' : ''}</text>
                </box>
              )}
            </For>

            {/* 工具调用 */}
            <For each={detail().toolCalls}>
              {(tool, idx) => {
                const expanded = () => expandedTools().has(tool.id);
                return (
                  <box
                    flexDirection="column"
                    paddingY={1}
                    paddingX={1}
                    backgroundColor={hoverToolIdx() === idx() ? theme.colors().backgroundElement : undefined}
                    onMouseOver={() => setHoverToolIdx(idx())}
                    onMouseOut={() => setHoverToolIdx(null)}
                    onMouseUp={() => toggleTool(tool.id)}
                  >
                    <box flexDirection="row">
                      <text fg={tool.status === 'completed' ? theme.colors().success : tool.status === 'failed' ? theme.colors().error : theme.colors().primary}>
                        ● {tool.name}
                      </text>
                      <Show when={!expanded()}>
                        <text fg={theme.colors().textMuted}> (click to expand)</text>
                      </Show>
                    </box>
                    <Show when={expanded()}>
                      <box flexDirection="column" paddingLeft={2}>
                        <text fg={theme.colors().textMuted}>args: {JSON.stringify(tool.args).slice(0, 100)}</text>
                        <Show when={tool.result}>
                          <text fg={theme.colors().text}>result: {tool.result!.slice(0, 150)}{tool.result!.length > 150 ? '...' : ''}</text>
                        </Show>
                      </box>
                    </Show>
                  </box>
                );
              }}
            </For>
          </scrollbox>
        </box>
        );
      }}
    </Show>
  );
}
