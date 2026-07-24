// @codepilot/tui — keymap 键位绑定配置、验证与加载
import { PALETTE_COMMANDS, INPUT_COMMANDS } from './commands';
import { appendLog } from '../utils/logger';

// ===========================================================================
// 键位映射类型
// ===========================================================================

export interface KeyBinding {
  readonly command: string;
  readonly keys: string;
  readonly mode?: string;
  readonly when?: string;
}

export interface KeybindingsConfig {
  readonly version?: string;
  readonly extends?: 'default' | 'none';
  readonly bindings: ReadonlyArray<KeyBinding>;
}

export interface KeybindingConflict {
  readonly keys: string;
  readonly mode: string;
  readonly commands: ReadonlyArray<string>;
}

export interface KeybindingValidationResult {
  readonly conflicts: ReadonlyArray<KeybindingConflict>;
  readonly unknownCommands: ReadonlyArray<{ command: string; keys: string }>;
  readonly invalidBindings: ReadonlyArray<{ command: string; keys: string; reason: string }>;
  readonly ok: boolean;
}

// ===========================================================================
// 默认键位映射
// ===========================================================================

export const DEFAULT_KEYBINDINGS: ReadonlyArray<KeyBinding> = [
  { command: 'command.palette.show', keys: 'ctrl+p', mode: 'base' },
  { command: 'app.exit', keys: 'ctrl+q', mode: 'base' },
  { command: 'session.new', keys: 'ctrl+n', mode: 'base' },
  { command: 'session.list', keys: 'ctrl+o', mode: 'base' },
  { command: 'session.history', keys: 'ctrl+h', mode: 'base' },
  { command: 'model.list', keys: 'ctrl+m', mode: 'base' },
  { command: 'agent.list', keys: 'ctrl+a', mode: 'base' },
  { command: 'help.show', keys: 'leader> h', mode: 'base' },
  { command: 'codepilot.status', keys: 'leader> s', mode: 'base' },
  { command: 'codepilot.config', keys: 'leader> c', mode: 'base' },
  { command: 'goal.start', keys: 'leader> g', mode: 'base' },
  { command: 'goal.end', keys: 'leader> e', mode: 'base' },
  { command: 'memory.show', keys: 'leader> m', mode: 'base' },
  { command: 'plan.create', keys: 'leader> p', mode: 'base' },
  { command: 'plan.show', keys: 'leader> v', mode: 'base' },
  { command: 'theme.switch', keys: 'leader> t', mode: 'base' },
  { command: 'permission.mode', keys: 'leader> a', mode: 'base' },
  { command: 'docs.open', keys: 'leader> d', mode: 'base' },
  { command: 'mcp.list', keys: 'leader> l', mode: 'base' },
  { command: 'mcp.reload', keys: 'leader> r', mode: 'base' },
  { command: 'provider.connect', keys: 'leader> x', mode: 'base' },
  { command: 'input.submit', keys: 'enter', mode: 'input' },
  { command: 'input.newline', keys: 'shift+enter', mode: 'input' },
  { command: 'input.move.left', keys: 'left', mode: 'input' },
  { command: 'input.move.right', keys: 'right', mode: 'input' },
  { command: 'input.move.up', keys: 'up', mode: 'input' },
  { command: 'input.move.down', keys: 'down', mode: 'input' },
  { command: 'input.line.home', keys: 'ctrl+a', mode: 'input' },
  { command: 'input.line.end', keys: 'ctrl+e', mode: 'input' },
  { command: 'input.backspace', keys: 'backspace', mode: 'input' },
  { command: 'input.delete', keys: 'delete', mode: 'input' },
  { command: 'input.undo', keys: 'ctrl+z', mode: 'input' },
  { command: 'command.palette.show', keys: 'ctrl+p', mode: 'dialog' },
  { command: 'app.exit', keys: 'ctrl+q', mode: 'dialog' },
  // P7-9: 新增键位绑定
  { command: 'template.insert', keys: 'ctrl+t', mode: 'input' },
  { command: 'input.validate', keys: 'ctrl+v', mode: 'input' },
  { command: 'codepilot.debug', keys: 'ctrl+d', mode: 'base' },
  { command: 'session.resume', keys: 'ctrl+r', mode: 'base' },
  { command: 'session.save', keys: 'ctrl+s', mode: 'base' },
  { command: 'find.show', keys: 'ctrl+f', mode: 'base' },
  { command: 'goto.line', keys: 'ctrl+g', mode: 'base' },
];

// ===========================================================================
// 保留命令名集合 (不在 palette/input 中但被默认键位引用)
// ===========================================================================

export const RESERVED_COMMAND_NAMES: ReadonlyArray<string> = [
  'template.insert',
  'input.validate',
  'session.resume',
  'session.save',
  'find.show',
  'goto.line',
];

// ===========================================================================
// 已知命令名集合
// ===========================================================================

export const KNOWN_COMMAND_NAMES: ReadonlySet<string> = new Set<string>([
  ...PALETTE_COMMANDS.map((c) => c.name),
  ...INPUT_COMMANDS,
  ...RESERVED_COMMAND_NAMES,
]);

// ===========================================================================
// 键位序列规范化 + 校验
// ===========================================================================

const VALID_MODIFIERS = new Set(['ctrl', 'alt', 'shift', 'meta', 'cmd', 'super', 'leader']);

export function normalizeKeys(keys: string): string {
  return keys
    .toLowerCase()
    .replace(/\s*>\s*/g, '>')
    .replace(/\s*\+\s*/g, '+')
    .trim();
}

export function validateKeys(keys: string): string | undefined {
  if (typeof keys !== 'string' || keys.length === 0) return 'keys 为空字符串';
  const normalized = normalizeKeys(keys);
  if (normalized === '<unbound>') return undefined;
  const segments = normalized.split('>');
  for (const seg of segments) {
    const parts = seg.split('+');
    for (let i = 0; i < parts.length - 1; i++) {
      if (!VALID_MODIFIERS.has(parts[i]!)) {
        return `非法修饰键 "${parts[i]}" (合法: ctrl/alt/shift/meta/cmd/super/leader)`;
      }
    }
    const mainKey = parts[parts.length - 1]!;
    if (mainKey.length === 0) return `按键序列 "${seg}" 缺少主键`;
  }
  return undefined;
}

// ===========================================================================
// 冲突检测
// ===========================================================================

export function detectKeybindingConflicts(
  bindings: ReadonlyArray<KeyBinding>,
): ReadonlyArray<KeybindingConflict> {
  const map = new Map<string, { keys: string; mode: string; commands: Set<string> }>();
  for (const b of bindings) {
    const mode = b.mode ?? 'base';
    const keys = normalizeKeys(b.keys);
    const key = `${mode}::${keys}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { keys, mode, commands: new Set<string>() };
      map.set(key, entry);
    }
    entry.commands.add(b.command);
  }
  const conflicts: KeybindingConflict[] = [];
  for (const entry of map.values()) {
    if (entry.commands.size >= 2) {
      conflicts.push({
        keys: entry.keys,
        mode: entry.mode,
        commands: Array.from(entry.commands),
      });
    }
  }
  conflicts.sort((a, b) => a.keys.localeCompare(b.keys));
  return conflicts;
}

// ===========================================================================
// 完整校验
// ===========================================================================

export function validateKeybindings(
  bindings: ReadonlyArray<KeyBinding>,
  knownCommands: ReadonlySet<string> = KNOWN_COMMAND_NAMES,
): KeybindingValidationResult {
  const conflicts = detectKeybindingConflicts(bindings);
  const unknownCommands: { command: string; keys: string }[] = [];
  const invalidBindings: { command: string; keys: string; reason: string }[] = [];
  for (const b of bindings) {
    if (!knownCommands.has(b.command)) {
      unknownCommands.push({ command: b.command, keys: b.keys });
    }
    const reason = validateKeys(b.keys);
    if (reason) {
      invalidBindings.push({ command: b.command, keys: b.keys, reason });
    }
    if (b.mode !== undefined && typeof b.mode !== 'string') {
      invalidBindings.push({ command: b.command, keys: b.keys, reason: 'mode 字段非字符串' });
    }
  }
  const ok = conflicts.length === 0 && unknownCommands.length === 0 && invalidBindings.length === 0;
  return { conflicts, unknownCommands, invalidBindings, ok };
}

// ===========================================================================
// Logger + 启动时 warn
// ===========================================================================

export type Logger = {
  warn: (msg: string) => void;
  info?: (msg: string) => void;
};

export const DEFAULT_KEYBIND_LOGGER: Logger = {
  warn: (msg) => appendLog('warn', msg),
  info: (msg) => appendLog('info', msg),
};

export function warnKeybindingConflicts(
  bindings: ReadonlyArray<KeyBinding>,
  logger: Logger = DEFAULT_KEYBIND_LOGGER,
  knownCommands: ReadonlySet<string> = KNOWN_COMMAND_NAMES,
): KeybindingValidationResult {
  const result = validateKeybindings(bindings, knownCommands);
  if (result.conflicts.length > 0) {
    logger.warn(`[keymap] 检测到 ${result.conflicts.length} 处键位冲突:`);
    for (const c of result.conflicts) {
      logger.warn(
        `  - 模式 "${c.mode}" 按键 "${c.keys}" 被 ${c.commands.length} 个命令绑定: ${c.commands.join(', ')}`,
      );
    }
  }
  if (result.unknownCommands.length > 0) {
    logger.warn(`[keymap] 检测到 ${result.unknownCommands.length} 处未知命令:`);
    for (const u of result.unknownCommands) {
      logger.warn(`  - 命令 "${u.command}" (keys="${u.keys}") 不在已知命令列表中`);
    }
  }
  if (result.invalidBindings.length > 0) {
    logger.warn(`[keymap] 检测到 ${result.invalidBindings.length} 处非法绑定:`);
    for (const inv of result.invalidBindings) {
      logger.warn(`  - 命令 "${inv.command}" keys="${inv.keys}": ${inv.reason}`);
    }
  }
  if (result.ok) {
    logger.info?.(`[keymap] 键位绑定校验通过 (${bindings.length} 项绑定, 0 冲突)`);
  }
  return result;
}

// ===========================================================================
// 配置加载
// ===========================================================================

export function parseKeybindingsConfig(jsonText: string): KeybindingsConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (e) {
    throw new Error(`keybindings.json 解析失败: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('keybindings.json 顶层必须是对象');
  }
  const obj = parsed as Record<string, unknown>;
  const bindingsRaw = obj['bindings'];
  if (!Array.isArray(bindingsRaw)) {
    throw new Error('keybindings.json 必须包含 "bindings" 数组字段');
  }
  const bindings: KeyBinding[] = [];
  for (let i = 0; i < bindingsRaw.length; i++) {
    const item = bindingsRaw[i] as unknown;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`keybindings.json bindings[${i}] 必须是对象`);
    }
    const b = item as Record<string, unknown>;
    if (typeof b['command'] !== 'string' || typeof b['keys'] !== 'string') {
      throw new Error(`keybindings.json bindings[${i}] 必须包含 "command" 和 "keys" 字符串字段`);
    }
    const binding: KeyBinding = {
      command: b['command'],
      keys: b['keys'],
      ...(typeof b['mode'] === 'string' ? { mode: b['mode'] } : {}),
      ...(typeof b['when'] === 'string' ? { when: b['when'] } : {}),
    };
    bindings.push(binding);
  }
  const ext = obj['extends'];
  const version = obj['version'];
  return {
    ...(typeof version === 'string' ? { version } : {}),
    ...(ext === 'default' || ext === 'none' ? { extends: ext } : {}),
    bindings,
  };
}

export function mergeKeybindings(
  userBindings: ReadonlyArray<KeyBinding>,
  options: { extends?: 'default' | 'none' } = {},
): ReadonlyArray<KeyBinding> {
  const ext = options.extends ?? 'default';
  if (ext === 'none') return userBindings;
  return [...DEFAULT_KEYBINDINGS, ...userBindings];
}

export function loadKeybindings(
  filePath?: string,
  fsInject?: { existsSync: (p: string) => boolean; readFileSync: (p: string) => string },
): ReadonlyArray<KeyBinding> | null {
  const defaultPath =
    filePath ?? `${process.env.HOME ?? process.env.USERPROFILE ?? ''}/.codepilot/keybindings.json`;
  const fs = fsInject ?? {
    existsSync: (p: string) => {
      try {
        const nodeFs = require('node:fs');
        return nodeFs.existsSync(p);
      } catch {
        return false;
      }
    },
    readFileSync: (p: string) => {
      const nodeFs = require('node:fs');
      return nodeFs.readFileSync(p, 'utf-8');
    },
  };
  if (!fs.existsSync(defaultPath)) return null;
  const text = fs.readFileSync(defaultPath);
  const config = parseKeybindingsConfig(text);
  return mergeKeybindings(config.bindings, { extends: config.extends });
}
