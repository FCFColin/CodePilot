export {
  MAX_VISIBLE_LINES,
  MULTILINE_TEXTAREA_KEY_BINDINGS,
  splitIntoLines,
  joinLines,
  computeTextareaHeight,
  createMultilineInputController,
  type MultilineInputController,
  type TextareaKeyBinding,
} from './multiline-input';

import { createSignal, Show, For, createMemo, onMount } from 'solid-js';
import type { InputRenderable, KeyEvent } from '@opentui/core';
import { usePromptHistory, useOpencodeKeymap, useTheme } from './context';
import type { CommandSlashEntry } from '../keymap';

export interface InputBarProps {
  readonly slashCommands?: ReadonlyArray<CommandSlashEntry>;
  readonly onSubmit?: (text: string) => void;
  readonly apiRef?: (api: { readonly setValue: (text: string) => void; readonly focus: () => void }) => void;
  /** P0-1: 数字键快速恢复会话 (首页空输入时按 1-9 触发)。 */
  readonly onQuickRestore?: (index: number) => void;
  /** P0-1: 可快速恢复的会话数量 (决定哪些数字键生效)。 */
  readonly quickRestoreCount?: number;
}

export function InputBar(props: InputBarProps = {}) {
  const history = usePromptHistory();
  const keymap = useOpencodeKeymap();
  const theme = useTheme();

  const [input, setInput] = createSignal('');
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  let inputRef: InputRenderable | undefined;

  const filteredSlashCommands = createMemo(() => {
    const text = input();
    if (!text.startsWith('/')) return [];
    const query = text.slice(1).toLowerCase();
    const cmds = props.slashCommands ?? [];
    return cmds.filter(
      (c) =>
        c.display.toLowerCase().includes(query) ||
        c.aliases?.some((a) => a.toLowerCase().includes(query)),
    );
  });

  const visibleSlashCommands = createMemo(() => filteredSlashCommands().slice(0, 5));

  const handleInputChange = (value: string) => {
    setInput(value);
    setSelectedIndex(0);
  };

  const handleKeyDown = (event: KeyEvent) => {
    // P0-1: 数字键快速恢复会话 (仅空输入、无修饰键、非 slash 菜单时)
    if (
      props.onQuickRestore &&
      input() === '' &&
      !event.ctrl &&
      !event.meta &&
      !event.shift &&
      !event.option &&
      event.number &&
      /^[1-9]$/.test(event.name)
    ) {
      const idx = parseInt(event.name, 10);
      if (idx >= 1 && idx <= (props.quickRestoreCount ?? 0)) {
        event.preventDefault();
        props.onQuickRestore(idx);
        return;
      }
    }
    const cmds = visibleSlashCommands();
    if (cmds.length === 0) return;
    if (event.name === 'up') {
      event.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : cmds.length - 1));
    } else if (event.name === 'down') {
      event.preventDefault();
      setSelectedIndex((prev) => (prev < cmds.length - 1 ? prev + 1 : 0));
    }
  };

  const handleSubmit = () => {
    const text = input().trim();
    if (!text) return;

    if (text.startsWith('/')) {
      const slashName = text.slice(1).split(/\s+/)[0] ?? '';
      const cmd = (props.slashCommands ?? []).find(
        (c) => c.display === `/${slashName}` || c.aliases?.includes(`/${slashName}`),
      );
      if (cmd) {
        const args = text.slice(slashName.length + 1).trim();
        if (args) {
          props.onSubmit?.(text);
          history.append({ input: text, parts: [{ type: 'text', text }] });
          setInput('');
          return;
        }
        cmd.onSelect();
        setInput('');
        return;
      }
    }

    props.onSubmit?.(text);
    history.append({ input: text, parts: [{ type: 'text', text }] });
    setInput('');
  };

  onMount(() => {
    inputRef?.focus();
    props.apiRef?.({ setValue: setInput, focus: () => inputRef?.focus() });
  });

  // TODO: PromptHistory 历史导航（上/下箭头）和 PromptStash（Ctrl+S/Ctrl+Shift+V）MVP 阶段暂未实现

  keymap.keymap.registerCommands([
    {
      name: 'input.submit',
      title: 'Submit input',
      category: 'Input',
      hidden: true,
      run: handleSubmit,
    },
    {
      name: 'input.backspace',
      title: 'Delete character before cursor',
      category: 'Input',
      hidden: true,
      run: () => setInput((prev) => prev.slice(0, -1)),
    },
  ]);

  // P0-4: 鼠标悬停状态 (slash command 菜单项)
  const [hoverCmdIndex, setHoverCmdIndex] = createSignal<number | null>(null);

  return (
    <box flexShrink={0} flexDirection="column" backgroundColor={theme.colors().background}>
      <box height={1} backgroundColor={theme.colors().separator} flexShrink={0} />
      <Show when={input().startsWith('/') && visibleSlashCommands().length > 0}>
        <box flexShrink={0} flexDirection="column" backgroundColor={theme.colors().background}>
          <For each={visibleSlashCommands()}>
            {(cmd, index) => {
              const selected = () => index() === selectedIndex();
              const hovered = () => hoverCmdIndex() === index();
              const active = () => selected() || hovered();
              return (
                <box
                  flexDirection="row"
                  paddingX={1}
                  paddingY={1}
                  backgroundColor={hovered() ? theme.colors().backgroundPanel : undefined}
                  onMouseOver={() => {
                    setHoverCmdIndex(index());
                    setSelectedIndex(index());
                  }}
                  onMouseOut={() => setHoverCmdIndex(null)}
                  onMouseUp={() => {
                    setInput(cmd.display + ' ');
                    inputRef?.focus();
                  }}
                >
                  <text fg={active() ? theme.colors().primary : theme.colors().textMuted}>
                    {active() ? '> ' : '  '}
                  </text>
                  <text fg={active() ? theme.colors().primary : theme.colors().textMuted}>
                    {cmd.display}
                  </text>
                  <Show when={cmd.description}>
                    <text fg={theme.colors().textMuted}> - {cmd.description}</text>
                  </Show>
                </box>
              );
            }}
          </For>
        </box>
      </Show>
      <box flexShrink={0} flexDirection="row" paddingX={1} paddingY={1}>
        <text fg={theme.colors().primary}>{'> '}</text>
        <input
          ref={inputRef}
          value={input()}
          onInput={(value: string) => handleInputChange(value)}
          on:keydown={handleKeyDown}
          on:enter={handleSubmit}
          placeholder={input() ? '' : '输入指令或问题，? 查看帮助'}
          textColor={theme.colors().text}
          placeholderColor={theme.colors().textMuted}
          flexGrow={1}
        />
      </box>
    </box>
  );
}

export function createInputBarController(initial: string = '') {
  const [input, setInput] = createSignal(initial);
  return {
    input,
    setInput,
    append: (text: string) => setInput((p) => p + text),
    backspace: () => setInput((p) => p.slice(0, -1)),
    clear: () => setInput(''),
    submit: () => {
      const text = input();
      setInput('');
      return text;
    },
  };
}

export type InputBarController = ReturnType<typeof createInputBarController>;
