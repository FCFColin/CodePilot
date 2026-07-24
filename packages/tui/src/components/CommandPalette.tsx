// components/CommandPalette.tsx - 命令面板 (30+11 命令)
// 设计:
// - 30 palette 命令 (PALETTE_COMMANDS) + 11 input 命令 (INPUT_COMMANDS) = 41 总命令
// - 模糊搜索 (fuzzy filter) — Task 4.4: 改用 @codepilot/shared 的 filterCommands
// - 上下箭头导航 + Enter 派发
// - 通过 keymap.dispatchCommand 派发

import { createSignal, createMemo, For, Show, batch, createEffect } from 'solid-js';
import { useOpencodeKeymap, useDialog, useTheme } from './context';
import { PALETTE_COMMANDS, INPUT_COMMANDS, COMMAND_PALETTE_COMMAND, type Command } from '../keymap';
import {
  filterCommands as filterCommandsShared,
  type Command as SharedCommand,
} from '@codepilot/shared';

// ---------------------------------------------------------------------------
// 命令面板 Props
// ---------------------------------------------------------------------------

export interface CommandPaletteProps {
  /** 是否显示 (受控) */
  readonly open?: boolean;
  /** 关闭回调 */
  readonly onClose?: () => void;
  /** 自定义命令列表 (默认使用 keymap 中的命令) */
  readonly commands?: ReadonlyArray<Command>;
}

// ---------------------------------------------------------------------------
// TUI Command → shared.Command 适配器
// ---------------------------------------------------------------------------

/**
 * 把 TUI Command 适配为 shared.Command。
 *
 * 把 name 加入 keywords（保留 TUI 旧版 fuzzyMatch 对 name 的匹配能力，
 * 如 "help" 命中 "help.show"）。
 */
function tuiCommandToShared(cmd: Command): SharedCommand {
  const keywords = [
    cmd.name,
    ...(cmd.slashName ? [cmd.slashName] : []),
    ...(cmd.slashAliases ?? []),
  ];
  return {
    id: cmd.name,
    label: cmd.title,
    category: cmd.category,
    keywords: keywords.length > 0 ? keywords : undefined,
    hidden: cmd.hidden,
  };
}

// ---------------------------------------------------------------------------
// 模糊搜索 (向后兼容导出 — 仅供现有测试与少量内部模块引用)
// ---------------------------------------------------------------------------

// Task 4.4: CommandPalette 组件内部已改用 shared.filterCommands 统一两端算法。
// 以下 fuzzyMatch / fuzzyScore 保留是为了向后兼容现有测试用例
// (components-core.test.ts 等) 与 file-suggestions / mode-stack / unified-suggestions
// 注释引用。新代码应直接使用 @codepilot/shared 的 filterCommands / scoreCommand。

function isSubsequence(query: string, target: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) qi++;
  }
  return qi === query.length;
}

export function fuzzyMatch(query: string, target: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t.includes(q)) return true;
  return isSubsequence(q, t);
}

export function fuzzyScore(query: string, target: string): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t === q) return 100;
  if (t.startsWith(q)) return 50;
  if (t.includes(q)) return 25;
  return isSubsequence(q, t) ? 10 : -1;
}

// ---------------------------------------------------------------------------
// CommandPalette 组件
// ---------------------------------------------------------------------------

export function CommandPalette(props: CommandPaletteProps = {}) {
  const keymap = useOpencodeKeymap();
  const dialog = useDialog();
  const theme = useTheme();

  const [query, setQuery] = createSignal('');
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [hoverIdx, setHoverIdx] = createSignal<number | null>(null);

  // 命令列表: palette 命令 + input 命令 (转换格式)
  const allCommands = createMemo<ReadonlyArray<Command>>(() => {
    const custom = props.commands;
    if (custom) return custom;
    // 默认: 从 keymap 读取 + INPUT_COMMANDS (作为虚拟命令)
    const palette = keymap.keymap.commands();
    const inputCmds: Command[] = INPUT_COMMANDS.map((name) => ({
      name,
      title: name.split('.').pop() ?? name,
      category: 'Input' as const,
      hidden: true,
      run: () => keymap.keymap.dispatchCommand(name),
    }));
    return [...palette, ...inputCmds];
  });

  // 过滤后的可见命令 — Task 4.4: 改用 shared.filterCommands
  // （shared 提供 subsequence + keywords 子串 + 评分排序的统一实现）
  const filteredCommands = createMemo<ReadonlyArray<Command>>(() => {
    const q = query();
    const sharedCmds = allCommands().map(tuiCommandToShared);
    const filtered = filterCommandsShared(sharedCmds, q, {
      maxResults: 20,
      excludeIds: [COMMAND_PALETTE_COMMAND],
    });
    // 通过 id 反查原 Command（保留 run / namespace 等运行时字段）
    const byId = new Map(allCommands().map((c) => [c.name, c]));
    return filtered
      .map((sc) => byId.get(sc.id))
      .filter((c): c is Command => c !== undefined);
  });

  const selectNext = () => {
    setSelectedIdx((prev) => Math.min(prev + 1, filteredCommands().length - 1));
  };

  const selectPrev = () => {
    setSelectedIdx((prev) => Math.max(prev - 1, 0));
  };

  // 重置选中索引当 query 变化
  let lastQuery = '';
  createEffect(() => {
    const q = query();
    if (q !== lastQuery) {
      lastQuery = q;
      setSelectedIdx(0);
    }
  });

  const handleSubmit = () => {
    const cmd = filteredCommands()[selectedIdx()];
    if (!cmd) return;
    batch(() => {
      keymap.keymap.dispatchCommand(cmd.name);
      setQuery('');
      setSelectedIdx(0);
      props.onClose?.();
      dialog.clear();
    });
  };

  return (
    <Show when={props.open ?? true}>
      <box
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        backgroundColor={theme.colors().background}
        flexDirection="column"
      >
        <box borderStyle="single" borderColor={theme.colors().borderActive} paddingX={1}>
          <text fg={theme.colors().primary}>❯ </text>
          <text fg={theme.colors().text}>{query()}</text>
          <text bg={theme.colors().text} fg={theme.colors().background}> </text>
        </box>
        <Show when={filteredCommands().length === 0}>
          <text paddingX={1} fg={theme.colors().textMuted}>No matching commands</text>
        </Show>
        <box flexDirection="column" flexGrow={1}>
          <For each={filteredCommands()}>
            {(cmd, idx) => {
              const active = () => idx() === selectedIdx() || idx() === hoverIdx();
              return (
                <box
                  backgroundColor={active() ? theme.colors().backgroundElement : theme.colors().background}
                  paddingX={1}
                  paddingY={1}
                  flexDirection="row"
                  onMouseOver={() => {
                    setHoverIdx(idx());
                    setSelectedIdx(idx());
                  }}
                  onMouseOut={() => setHoverIdx(null)}
                  onMouseUp={handleSubmit}
                >
                  <text fg={theme.colors().text}>{cmd.title}</text>
                  <Show when={cmd.slashName}>
                    <text fg={theme.colors().textMuted}> ({cmd.slashName})</text>
                  </Show>
                  <text fg={theme.colors().textMuted}> [{cmd.category}]</text>
                </box>
              );
            }}
          </For>
        </box>
        <text paddingX={1} fg={theme.colors().textMuted}>↑↓ Navigate · Enter Select · Esc Close · Mouse supported</text>
      </box>
    </Show>
  );
}

// ---------------------------------------------------------------------------
// 工具函数 (用于测试)
// ---------------------------------------------------------------------------

/** 计算可见 palette 命令数 (排除隐藏和 COMMAND_PALETTE_COMMAND) */
export function countVisiblePaletteCommands(): number {
  return PALETTE_COMMANDS.filter((c) => !c.hidden && c.name !== COMMAND_PALETTE_COMMAND).length;
}

/** 计算总命令数 (palette + input) */
export function getTotalCommandCount(): { palette: number; input: number; total: number } {
  return {
    palette: PALETTE_COMMANDS.length,
    input: INPUT_COMMANDS.length,
    total: PALETTE_COMMANDS.length + INPUT_COMMANDS.length,
  };
}
