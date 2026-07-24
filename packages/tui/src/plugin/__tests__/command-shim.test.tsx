// __tests__/command-shim.test.tsx — plugin/command-shim.tsx v1 兼容桥接
import { describe, it, expect, beforeEach, jest } from 'bun:test';
import { createCommandShim, _resetCommandShimWarned } from '../command-shim';
import { createKeymapStateForTest } from '../../__test_utils__';
import { createDialogState } from '../../store';

// Mock appendLog to track calls instead of writing to file
import * as loggerModule from '../../utils/logger';
const appendLogSpy = jest.spyOn(loggerModule, 'appendLog');

describe('plugin/command-shim.tsx', () => {
  beforeEach(() => {
    _resetCommandShimWarned();
    appendLogSpy.mockClear();
  });

  it('register: v1 命令转译为 keymap 命令', () => {
    const keymap = createKeymapStateForTest();
    const dialog = createDialogState();
    const shim = createCommandShim(keymap, dialog);

    const initialCount = keymap.commands().length;
    const dispose = shim.register(() => [
      {
        value: 'test.cmd1',
        title: 'Test Command 1',
        category: 'System',
        slash: { name: 'test', aliases: ['t'] },
      },
    ]);
    // keymap 命令数应增加
    expect(keymap.commands().length).toBe(initialCount + 1);
    const found = keymap.commands().find((c) => c.name === 'test.cmd1');
    expect(found).toBeDefined();
    expect(found?.slashName).toBe('test');
    expect(found?.slashAliases).toEqual(['t']);
    dispose();
    expect(keymap.commands().find((c) => c.name === 'test.cmd1')).toBeUndefined();
  });

  it('trigger: dispatch 到 keymap', () => {
    const keymap = createKeymapStateForTest();
    const dialog = createDialogState();
    const shim = createCommandShim(keymap, dialog);

    let called = false;
    // 注册一个测试命令, run 时设置 flag
    keymap.registerCommands([
      {
        name: 'shim.trigger.test',
        title: 'Trigger Test',
        category: 'System',
        run: () => {
          called = true;
        },
      },
    ]);
    shim.trigger('shim.trigger.test');
    expect(called).toBe(true);
  });

  it('show: dispatch command.palette.show', () => {
    const keymap = createKeymapStateForTest();
    const dialog = createDialogState();
    const shim = createCommandShim(keymap, dialog);

    let paletteCalled = false;
    keymap.registerCommands([
      {
        name: 'command.palette.show',
        title: 'Show Palette',
        category: 'System',
        run: () => {
          paletteCalled = true;
        },
      },
    ]);
    shim.show();
    expect(paletteCalled).toBe(true);
  });

  it('deprecation warn 只触发一次', () => {
    const keymap = createKeymapStateForTest();
    const dialog = createDialogState();
    const shim = createCommandShim(keymap, dialog);

    shim.trigger('foo');
    shim.trigger('bar');
    shim.trigger('baz');
    // 第一次 trigger 触发 warn，后续不再重复
    expect(appendLogSpy).toHaveBeenCalledTimes(1);
  });
});