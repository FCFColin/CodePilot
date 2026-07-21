// components/command-palette.tsx — 桌面端命令面板 (P3-2)
//
// 职责:
//   - Ctrl+P 触发的命令面板, 模糊搜索可用命令
//   - 使用 @kobalte/core Combobox 实现无障碍交互 (键盘导航 / ARIA / 焦点管理)
//   - 支持自定义命令列表 + 执行回调
//
// 设计要点:
//   - CommandItem 接口复用 tui/keymap/commands.ts 的 Command 语义
//     (name→id, title→label, category→description, slashName/slashAliases→keywords)
//     通过 tuiCommandsToItems 适配器转换, 避免 app → tui 运行时依赖
//   - 模糊搜索: subsequence match (支持非连续字符匹配, 如 "thm" 匹配 "theme")
//     + keywords 匹配 + 评分排序 (首字母 / 连续字符 / keyword 命中加分)
//     纯逻辑见 ./command-palette-utils.ts (独立 .ts 以便 bun test 测试)
//   - Ctrl+P 快捷键在组件内部通过 createEffect + window.addEventListener 注册
//     toggle 行为: 已开 → 关闭, 已关 → 打开
//   - Escape / 外部点击 / 选中命令 → 关闭 (Kobalte 内建 onOpenChange)
//   - 面板关闭后自动清空输入
//
// 依赖:
//   - @kobalte/core/combobox (已装, P1-1)
//   - solid-js (createSignal/createEffect/Show)
//
// 约束:
//   - 不修改 app.tsx; 装配由主智能体统一处理
//   - 导出 CommandPalette 组件 + re-export 类型/纯函数 (来自 utils)

import { Combobox } from '@kobalte/core/combobox';
import { createSignal, createEffect, onCleanup, Show, type JSX } from 'solid-js';
import { fuzzyScore, type CommandItem } from './command-palette-utils';

// re-export 纯逻辑 (调用方可从 command-palette 统一导入)
export {
  isSubsequenceMatch,
  fuzzyScore,
  tuiCommandsToItems,
  type CommandItem,
  type TuiCommandLike,
} from './command-palette-utils';

/** CommandPalette 组件属性。 */
export interface CommandPaletteProps {
  /** 可搜索的命令列表。 */
  readonly commands: readonly CommandItem[];
  /** 命令执行回调。 */
  readonly onExecute: (command: CommandItem) => void;
  /** 是否打开 (受控; 同时支持 Ctrl+P 内部 toggle)。 */
  readonly open: boolean;
  /** 关闭回调 (Escape / 外部点击 / 选中 / Ctrl+P 关闭时触发)。 */
  readonly onClose: () => void;
}

/** Kobalte Combobox defaultFilter — 用模糊匹配替代默认 contains。 */
function comboboxFilter(option: CommandItem, inputValue: string): boolean {
  if (inputValue.length === 0) return true;
  return fuzzyScore(inputValue, option.label, option.keywords) > 0;
}

// ─── 命令面板组件 ──────────────────────────────────────────────────────

/**
 * 桌面端命令面板 — Ctrl+P 触发, 模糊搜索命令, 回车执行。
 *
 * 受控用法:
 * ```tsx
 * const [open, setOpen] = createSignal(false)
 * <CommandPalette
 *   commands={items}
 *   onExecute={(cmd) => cmd.run()}
 *   open={open()}
 *   onClose={() => setOpen(false)}
 * />
 * ```
 *
 * Ctrl+P 在组件内部监听: 已开 → 关闭, 已关 → 打开 (内部 toggle)。
 * 外部通过 `open` prop 也可控制 (如按钮触发)。
 */
export function CommandPalette(props: CommandPaletteProps): JSX.Element {
  const [inputValue, setInputValue] = createSignal('');
  // internalOpen 为渲染真相源; 与 props.open 单向同步 (父 → 子),
  // 同时允许 Ctrl+P 内部 toggle (不依赖父回调)。
  const [internalOpen, setInternalOpen] = createSignal(props.open);

  // 父 → 子 同步: props.open 变化时同步 internalOpen
  createEffect(() => {
    setInternalOpen(props.open);
    if (props.open) setInputValue('');
  });

  // Ctrl+P / Cmd+P 快捷键监听 (组件内部注册)
  createEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'p' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        const next = !internalOpen();
        setInternalOpen(next);
        if (!next) props.onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    onCleanup(() => window.removeEventListener('keydown', handleKeyDown));
  });

  // 选中命令 → 执行 + 关闭
  const handleSelect = (value: CommandItem | null) => {
    if (value) {
      props.onExecute(value);
      setInternalOpen(false);
      setInputValue('');
      props.onClose();
    }
  };

  // Kobalte open 变化 (Escape / 外部点击 / 选中)
  const handleOpenChange = (isOpen: boolean) => {
    setInternalOpen(isOpen);
    if (!isOpen) {
      setInputValue('');
      props.onClose();
    }
  };

  return (
    <Show when={internalOpen()}>
      <div class="command-palette__overlay">
        <div
          class="command-palette__backdrop"
          onClick={() => {
            setInternalOpen(false);
            setInputValue('');
            props.onClose();
          }}
        />
        <div class="command-palette__wrapper">
          <Combobox
            options={[...props.commands]}
            optionValue="id"
            optionLabel="label"
            optionTextValue="label"
            defaultFilter={comboboxFilter}
            open={internalOpen()}
            onOpenChange={handleOpenChange}
            onInputChange={setInputValue}
            onChange={handleSelect}
            placeholder="输入命令名或关键词…"
            sameWidth
            allowsEmptyCollection
            itemComponent={(itemProps) => (
              <Combobox.Item class="command-palette__item" item={itemProps.item}>
                <Combobox.ItemLabel class="command-palette__item-label">
                  <Show when={itemProps.item.rawValue.icon}>
                    <span class="command-palette__item-icon" aria-hidden="true">
                      {itemProps.item.rawValue.icon}
                    </span>
                  </Show>
                  <span class="command-palette__item-text">{itemProps.item.rawValue.label}</span>
                </Combobox.ItemLabel>
                <Show when={itemProps.item.rawValue.description}>
                  <Combobox.ItemDescription class="command-palette__item-desc">
                    {itemProps.item.rawValue.description}
                  </Combobox.ItemDescription>
                </Show>
              </Combobox.Item>
            )}
          >
            <Combobox.Control class="command-palette__control">
              <Combobox.Input class="command-palette__input" aria-label="搜索命令" autocomplete="off" />
            </Combobox.Control>
            <Combobox.Content class="command-palette__content">
              <Combobox.Listbox class="command-palette__listbox" />
            </Combobox.Content>
          </Combobox>
        </div>
      </div>
    </Show>
  );
}
