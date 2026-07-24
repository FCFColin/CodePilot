// DialogSelect.tsx — 模糊搜索选择菜单 (对标 Kilo CLI dialog-select)
//
// 设计:
// - 支持键盘 (↑↓ Enter Esc) 和鼠标 (悬停高亮/点击确认)
// - 实时模糊过滤
// - 支持分类显示 (category header)
// - 支持空状态提示

import { createSignal, createMemo, For, Show, batch } from 'solid-js';
import { useTheme } from './context';

export interface DialogSelectOption {
  readonly id: string;
  readonly label: string;
  readonly category?: string;
  readonly description?: string;
  readonly keywords?: ReadonlyArray<string>;
  readonly disabled?: boolean;
}

export interface DialogSelectProps {
  /** 是否显示 */
  readonly open: boolean;
  /** 标题 */
  readonly title?: string;
  /** 选项列表 */
  readonly options: ReadonlyArray<DialogSelectOption>;
  /** 当前查询字符串 (受控) */
  readonly query: string;
  /** 查询变化回调 */
  readonly onQueryChange: (query: string) => void;
  /** 选中回调 */
  readonly onSelect: (option: DialogSelectOption) => void;
  /** 关闭回调 */
  readonly onClose: () => void;
  /** 最大显示行数 */
  readonly maxHeight?: number;
  /** 占位符 */
  readonly placeholder?: string;
}

function fuzzyFilter(options: ReadonlyArray<DialogSelectOption>, query: string): ReadonlyArray<DialogSelectOption> {
  if (!query.trim()) return options.filter((o) => !o.disabled);
  const q = query.toLowerCase().trim();
  return options
    .filter((o) => {
      if (o.disabled) return false;
      const label = o.label.toLowerCase();
      const desc = o.description?.toLowerCase() ?? '';
      const keywords = o.keywords?.map((k) => k.toLowerCase()) ?? [];
      if (label.includes(q)) return true;
      if (desc.includes(q)) return true;
      if (keywords.some((k) => k.includes(q))) return true;
      // 子序列匹配
      let qi = 0;
      for (let i = 0; i < label.length && qi < q.length; i++) {
        if (label[i] === q[qi]) qi++;
      }
      return qi === q.length;
    });
}

export function DialogSelect(props: DialogSelectProps) {
  const theme = useTheme();
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [hoverIndex, setHoverIndex] = createSignal<number | null>(null);

  const filtered = createMemo(() => fuzzyFilter(props.options, props.query));

  const handleSelect = (index: number) => {
    const opt = filtered()[index];
    if (!opt || opt.disabled) return;
    batch(() => {
      props.onSelect(opt);
      props.onQueryChange('');
      setSelectedIndex(0);
      setHoverIndex(null);
    });
  };

  const handleKeyDown = (key: { name?: string }) => {
    const items = filtered();
    if (items.length === 0) return;
    switch (key.name) {
      case 'up':
        setSelectedIndex((prev) => (prev > 0 ? prev - 1 : items.length - 1));
        break;
      case 'down':
        setSelectedIndex((prev) => (prev < items.length - 1 ? prev + 1 : 0));
        break;
      case 'enter':
        handleSelect(selectedIndex());
        break;
      case 'escape':
        props.onClose();
        break;
    }
  };

  return (
    <Show when={props.open}>
      <box
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        backgroundColor={theme.colors().background}
        flexDirection="column"
        onKeyDown={handleKeyDown}
      >
        {/* 标题 + 输入框 */}
        <box borderStyle="single" borderColor={theme.colors().borderActive} paddingX={1} flexDirection="column">
          <Show when={props.title}>
            <text fg={theme.colors().primary}>{props.title}</text>
          </Show>
          <box flexDirection="row">
            <text fg={theme.colors().primary}>❯ </text>
            <text fg={theme.colors().text}>{props.query}</text>
            <text bg={theme.colors().text} fg={theme.colors().background}> </text>
          </box>
        </box>

        {/* 选项列表 */}
        <box flexDirection="column" flexGrow={1} maxHeight={props.maxHeight ?? 15}>
          <Show when={filtered().length === 0}>
            <text paddingX={1} fg={theme.colors().textMuted}>No matching options</text>
          </Show>
          <For each={filtered()}>
            {(opt, idx) => {
              const active = () => idx() === selectedIndex() || idx() === hoverIndex();
              return (
                <box
                  flexDirection="row"
                  paddingX={1}
                  paddingY={1}
                  backgroundColor={active() ? theme.colors().backgroundElement : theme.colors().background}
                  onMouseOver={() => {
                    setHoverIndex(idx());
                    setSelectedIndex(idx());
                  }}
                  onMouseOut={() => setHoverIndex(null)}
                  onMouseUp={() => handleSelect(idx())}
                >
                  <text fg={active() ? theme.colors().primary : theme.colors().textMuted}>
                    {active() ? '> ' : '  '}
                  </text>
                  <text fg={opt.disabled ? theme.colors().textMuted : theme.colors().text}>
                    {opt.label}
                  </text>
                  <Show when={opt.description}>
                    <text fg={theme.colors().textMuted}> — {opt.description}</text>
                  </Show>
                  <Show when={opt.category}>
                    <box flexGrow={1} />
                    <text fg={theme.colors().textMuted}>[{opt.category}]</text>
                  </Show>
                </box>
              );
            }}
          </For>
        </box>

        {/* 底部提示 */}
        <text paddingX={1} fg={theme.colors().textMuted}>
          ↑↓ Navigate · Enter Select · Esc Close · Mouse supported
        </text>
      </box>
    </Show>
  );
}
