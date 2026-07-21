// keybindings.test.ts - P7-9 键盘绑定系统扩充单测
// 覆盖:
// - 新增键位: ctrl+t/v/d/r/s/f/g
// - RESERVED_COMMAND_NAMES 保留命令集合
// - extends: "default" | "none" 配置
// - ~/.codepilot/keybindings.json 加载与合并
// - 用户自定义覆盖场景

import { describe, it, expect } from 'bun:test';
import {
  DEFAULT_KEYBINDINGS,
  KNOWN_COMMAND_NAMES,
  RESERVED_COMMAND_NAMES,
  PALETTE_COMMANDS,
  INPUT_COMMANDS,
  normalizeKeys,
  detectKeybindingConflicts,
  validateKeybindings,
  mergeKeybindings,
  loadKeybindings,
  parseKeybindingsConfig,
  type KeyBinding,
} from '../index';

// ===========================================================================
// P7-9 新增键位
// ===========================================================================

describe('P7-9 新增键位绑定', () => {
  it('DEFAULT_KEYBINDINGS 包含 41 项 (34 原始 + 7 新增)', () => {
    expect(DEFAULT_KEYBINDINGS.length).toBe(41);
  });

  it('ctrl+t 绑定 template.insert (input 模式)', () => {
    const binding = DEFAULT_KEYBINDINGS.find(
      (b) => normalizeKeys(b.keys) === 'ctrl+t' && b.mode === 'input',
    );
    expect(binding).toBeDefined();
    expect(binding!.command).toBe('template.insert');
  });

  it('ctrl+v 绑定 input.validate (input 模式)', () => {
    const binding = DEFAULT_KEYBINDINGS.find(
      (b) => normalizeKeys(b.keys) === 'ctrl+v' && b.mode === 'input',
    );
    expect(binding).toBeDefined();
    expect(binding!.command).toBe('input.validate');
  });

  it('ctrl+d 绑定 codepilot.debug (base 模式)', () => {
    const binding = DEFAULT_KEYBINDINGS.find(
      (b) => normalizeKeys(b.keys) === 'ctrl+d' && b.mode === 'base',
    );
    expect(binding).toBeDefined();
    expect(binding!.command).toBe('codepilot.debug');
  });

  it('ctrl+r 绑定 session.resume (base 模式)', () => {
    const binding = DEFAULT_KEYBINDINGS.find(
      (b) => normalizeKeys(b.keys) === 'ctrl+r' && b.mode === 'base',
    );
    expect(binding).toBeDefined();
    expect(binding!.command).toBe('session.resume');
  });

  it('ctrl+s 绑定 session.save (base 模式)', () => {
    const binding = DEFAULT_KEYBINDINGS.find(
      (b) => normalizeKeys(b.keys) === 'ctrl+s' && b.mode === 'base',
    );
    expect(binding).toBeDefined();
    expect(binding!.command).toBe('session.save');
  });

  it('ctrl+f 绑定 find.show (base 模式)', () => {
    const binding = DEFAULT_KEYBINDINGS.find(
      (b) => normalizeKeys(b.keys) === 'ctrl+f' && b.mode === 'base',
    );
    expect(binding).toBeDefined();
    expect(binding!.command).toBe('find.show');
  });

  it('ctrl+g 绑定 goto.line (base 模式)', () => {
    const binding = DEFAULT_KEYBINDINGS.find(
      (b) => normalizeKeys(b.keys) === 'ctrl+g' && b.mode === 'base',
    );
    expect(binding).toBeDefined();
    expect(binding!.command).toBe('goto.line');
  });

  it('DEFAULT_KEYBINDINGS 所有命令在 KNOWN_COMMAND_NAMES 中', () => {
    for (const b of DEFAULT_KEYBINDINGS) {
      expect(KNOWN_COMMAND_NAMES.has(b.command)).toBe(true);
    }
  });

  it('DEFAULT_KEYBINDINGS 无冲突', () => {
    const conflicts = detectKeybindingConflicts(DEFAULT_KEYBINDINGS);
    expect(conflicts.length).toBe(0);
  });

  it('DEFAULT_KEYBINDINGS 完整校验通过', () => {
    const result = validateKeybindings(DEFAULT_KEYBINDINGS);
    expect(result.ok).toBe(true);
  });
});

// ===========================================================================
// RESERVED_COMMAND_NAMES 保留命令集合
// ===========================================================================

describe('P7-9 RESERVED_COMMAND_NAMES 保留命令', () => {
  it('包含 6 个保留命令名', () => {
    expect(RESERVED_COMMAND_NAMES.length).toBe(6);
  });

  it('包含 template.insert', () => {
    expect(RESERVED_COMMAND_NAMES).toContain('template.insert');
  });

  it('包含 input.validate', () => {
    expect(RESERVED_COMMAND_NAMES).toContain('input.validate');
  });

  it('包含 session.resume', () => {
    expect(RESERVED_COMMAND_NAMES).toContain('session.resume');
  });

  it('包含 session.save', () => {
    expect(RESERVED_COMMAND_NAMES).toContain('session.save');
  });

  it('包含 find.show', () => {
    expect(RESERVED_COMMAND_NAMES).toContain('find.show');
  });

  it('包含 goto.line', () => {
    expect(RESERVED_COMMAND_NAMES).toContain('goto.line');
  });

  it('所有保留命令在 KNOWN_COMMAND_NAMES 中', () => {
    for (const name of RESERVED_COMMAND_NAMES) {
      expect(KNOWN_COMMAND_NAMES.has(name)).toBe(true);
    }
  });

  it('KNOWN_COMMAND_NAMES 总数 = palette + input + reserved', () => {
    expect(KNOWN_COMMAND_NAMES.size).toBe(
      PALETTE_COMMANDS.length + INPUT_COMMANDS.length + RESERVED_COMMAND_NAMES.length,
    );
    expect(KNOWN_COMMAND_NAMES.size).toBe(50);
  });
});

// ===========================================================================
// extends: "default" | "none" 配置
// ===========================================================================

describe('P7-9 extends 配置', () => {
  it('extends=default: 默认键位 + 用户键位 (追加)', () => {
    const user: KeyBinding[] = [{ command: 'app.exit', keys: 'ctrl+x', mode: 'base' }];
    const merged = mergeKeybindings(user, { extends: 'default' });
    expect(merged.length).toBe(DEFAULT_KEYBINDINGS.length + 1);
    // 默认在前
    expect(merged[0]).toEqual(DEFAULT_KEYBINDINGS[0]);
    // 用户在后
    expect(merged[merged.length - 1]).toEqual(user[0]);
  });

  it('extends=none: 仅用户键位', () => {
    const user: KeyBinding[] = [
      { command: 'app.exit', keys: 'ctrl+x', mode: 'base' },
      { command: 'session.new', keys: 'ctrl+y', mode: 'base' },
    ];
    const merged = mergeKeybindings(user, { extends: 'none' });
    expect(merged.length).toBe(2);
    expect(merged[0]).toEqual(user[0]);
    expect(merged[1]).toEqual(user[1]);
  });

  it('未指定 extends: 默认行为为 default', () => {
    const user: KeyBinding[] = [{ command: 'app.exit', keys: 'ctrl+x', mode: 'base' }];
    const merged = mergeKeybindings(user);
    expect(merged.length).toBe(DEFAULT_KEYBINDINGS.length + 1);
  });

  it('extends=default + 空用户列表: 返回完整默认键位', () => {
    const merged = mergeKeybindings([], { extends: 'default' });
    expect(merged.length).toBe(DEFAULT_KEYBINDINGS.length);
  });

  it('extends=none + 空用户列表: 返回空列表', () => {
    const merged = mergeKeybindings([], { extends: 'none' });
    expect(merged.length).toBe(0);
  });

  it('extends=default 用户追加新命令到默认键位 (无冲突)', () => {
    const user: KeyBinding[] = [{ command: 'template.insert', keys: 'f2', mode: 'base' }];
    const merged = mergeKeybindings(user, { extends: 'default' });
    const result = validateKeybindings(merged);
    expect(result.ok).toBe(true);
  });
});

// ===========================================================================
// ~/.codepilot/keybindings.json 加载
// ===========================================================================

describe('P7-9 loadKeybindings 用户自定义文件加载', () => {
  it('文件不存在返回 null', () => {
    const mockFs = {
      existsSync: (_p: string) => false,
      readFileSync: (_p: string) => {
        throw new Error('should not be called');
      },
    };
    const result = loadKeybindings('/nonexistent/path.json', mockFs);
    expect(result).toBeNull();
  });

  it('文件存在 + extends=default: 返回默认 + 用户键位', () => {
    const json = JSON.stringify({
      version: '1.0',
      extends: 'default',
      bindings: [{ command: 'template.insert', keys: 'f2', mode: 'base' }],
    });
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => json,
    };
    const result = loadKeybindings('/fake/keybindings.json', mockFs);
    expect(result).not.toBeNull();
    expect(result!.length).toBe(DEFAULT_KEYBINDINGS.length + 1);
    // 最后一项为用户键位
    expect(result![result!.length - 1]!.command).toBe('template.insert');
  });

  it('文件存在 + extends=none: 仅返回用户键位', () => {
    const json = JSON.stringify({
      extends: 'none',
      bindings: [
        { command: 'app.exit', keys: 'ctrl+q', mode: 'base' },
        { command: 'template.insert', keys: 'ctrl+t', mode: 'input' },
      ],
    });
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => json,
    };
    const result = loadKeybindings('/fake/keybindings.json', mockFs);
    expect(result).not.toBeNull();
    expect(result!.length).toBe(2);
  });

  it('文件解析失败抛出 Error', () => {
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => '{invalid json',
    };
    expect(() => loadKeybindings('/fake/keybindings.json', mockFs)).toThrow(/解析失败/);
  });

  it('默认路径包含 .codepilot/keybindings.json', () => {
    let capturedPath = '';
    const mockFs = {
      existsSync: (p: string) => {
        capturedPath = p;
        return false;
      },
      readFileSync: (_p: string) => '',
    };
    loadKeybindings(undefined, mockFs);
    expect(capturedPath).toContain('.codepilot');
    expect(capturedPath).toContain('keybindings.json');
  });

  it('用户可通过 extends=default 覆盖默认键位 (追加同 keys 不同 command → 冲突)', () => {
    // 用户希望 ctrl+d 触发 session.history 而非默认的 codepilot.debug
    const json = JSON.stringify({
      extends: 'default',
      bindings: [{ command: 'session.history', keys: 'ctrl+d', mode: 'base' }],
    });
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => json,
    };
    const loaded = loadKeybindings('/fake/keybindings.json', mockFs);
    expect(loaded).not.toBeNull();
    const conflicts = detectKeybindingConflicts(loaded!);
    const ctrlDConflict = conflicts.find((c) => c.keys === 'ctrl+d' && c.mode === 'base');
    expect(ctrlDConflict).toBeDefined();
    expect(ctrlDConflict!.commands).toContain('codepilot.debug');
    expect(ctrlDConflict!.commands).toContain('session.history');
  });

  it('用户可通过 extends=none 完全替换默认键位 (无冲突)', () => {
    const json = JSON.stringify({
      extends: 'none',
      bindings: [
        { command: 'app.exit', keys: 'ctrl+q', mode: 'base' },
        { command: 'command.palette.show', keys: 'ctrl+p', mode: 'base' },
        { command: 'template.insert', keys: 'ctrl+t', mode: 'input' },
      ],
    });
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => json,
    };
    const loaded = loadKeybindings('/fake/keybindings.json', mockFs);
    expect(loaded).not.toBeNull();
    const result = validateKeybindings(loaded!);
    expect(result.ok).toBe(true);
  });
});

// ===========================================================================
// parseKeybindingsConfig 与 extends 字段
// ===========================================================================

describe('P7-9 parseKeybindingsConfig extends 字段解析', () => {
  it('extends=default 正确解析', () => {
    const json = JSON.stringify({
      extends: 'default',
      bindings: [],
    });
    const config = parseKeybindingsConfig(json);
    expect(config.extends).toBe('default');
  });

  it('extends=none 正确解析', () => {
    const json = JSON.stringify({
      extends: 'none',
      bindings: [],
    });
    const config = parseKeybindingsConfig(json);
    expect(config.extends).toBe('none');
  });

  it('extends 未指定时为 undefined (默认 default)', () => {
    const json = JSON.stringify({
      bindings: [],
    });
    const config = parseKeybindingsConfig(json);
    expect(config.extends).toBeUndefined();
  });

  it('extends 为非法值时被忽略 (undefined)', () => {
    const json = JSON.stringify({
      extends: 'invalid',
      bindings: [],
    });
    const config = parseKeybindingsConfig(json);
    expect(config.extends).toBeUndefined();
  });
});
