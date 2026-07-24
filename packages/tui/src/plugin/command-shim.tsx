// plugin/command-shim.tsx — v1 兼容 api.command 桥接层
// 对标 OpenCode `tui/src/plugin/command-shim.ts`
//
// 设计:
// - v1 插件使用 api.command.register(cb) 注册命令 (已 deprecated)
// - 本 shim 将其转译为 keymap.registerCommands 调用
// - 触发时打印 deprecation warning (每个 api 名字只 warn 一次)
// - 文件 ≤ 200 行

import { appendLog } from '../utils/logger';
import type { Command as KeymapCommand, CommandCategory, KeymapState } from '../keymap';
import type { CodepilotTuiCommand, CodepilotTuiCommandApi, CodepilotTuiDialogApi } from './api';
import type { DialogState } from '../store';

const COMMAND_PALETTE_SHOW = 'command.palette.show';
const warned = new Set<string>();

function warnDeprecated(api: string, replacement: string): void {
  if (warned.has(api)) return;
  warned.add(api);
  appendLog('warn', `[tui.plugin] deprecated v1 API "${api}" used; replace with "${replacement}" (will be removed in v2)`);
}

// ---------------------------------------------------------------------------
// DialogState → CodepilotTuiDialogApi 适配
// ---------------------------------------------------------------------------

function adaptDialog(dialog: DialogState): CodepilotTuiDialogApi {
  return {
    replace: (render) => dialog.replace(render),
    clear: () => dialog.clear(),
    open: () => dialog.current() !== undefined,
  };
}

// ---------------------------------------------------------------------------
// v1 TuiCommand → KeymapCommand 转换
// ---------------------------------------------------------------------------

function toKeymapCommand(item: CodepilotTuiCommand, dialog: CodepilotTuiDialogApi): KeymapCommand {
  const category: CommandCategory = (item.category as CommandCategory) ?? 'System';
  // KeymapCommand 没有 description 字段, v1 的 description 仅通过 slash 显示
  void item.description;
  return {
    name: item.value,
    title: item.title,
    category,
    ...(item.slash
      ? {
          slashName: item.slash.name,
          slashAliases: item.slash.aliases ? [...item.slash.aliases] : undefined,
        }
      : {}),
    ...(item.hidden ? { hidden: true } : {}),
    ...(item.suggested ? { suggested: true } : {}),
    ...(item.enabled ? { enabled: item.enabled } : {}),
    namespace: 'palette',
    run: () => {
      void item.onSelect?.(dialog);
    },
  };
}

// ---------------------------------------------------------------------------
// createCommandShim — 构造 v1 api.command
// ---------------------------------------------------------------------------

export function createCommandShim(
  keymap: KeymapState,
  dialog: DialogState,
): CodepilotTuiCommandApi {
  const shimDialog = adaptDialog(dialog);

  return {
    register: (cb) => {
      warnDeprecated('api.command.register', 'api.keymap.registerCommands(commands)');
      const commands = cb();
      const keymapCommands = commands.map((c) => toKeymapCommand(c, shimDialog));
      return keymap.registerCommands(keymapCommands);
    },
    trigger: (value) => {
      warnDeprecated('api.command.trigger', 'api.keymap.dispatchCommand(name)');
      keymap.dispatchCommand(value);
    },
    show: () => {
      warnDeprecated('api.command.show', `api.keymap.dispatchCommand("${COMMAND_PALETTE_SHOW}")`);
      keymap.dispatchCommand(COMMAND_PALETTE_SHOW);
    },
  };
}

/** 重置 warn 缓存 (仅测试用) */
export function _resetCommandShimWarned(): void {
  warned.clear();
}
