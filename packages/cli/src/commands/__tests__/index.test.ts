// packages/cli/src/commands/__tests__/index.test.ts
// 测试 slash 命令注册表与分发器 (P2-01 增强版)
//
// 测试范围:
// - 命令注册表 (CommandRegistry) 基本操作: 注册/查找/列出
// - 命令分发器 (dispatchSlashCommand)
// - 具体命令行为
// - P2-01 增强: 别名/分类/子命令/fuzzy 搜索/帮助文本生成

import { describe, expect, it } from 'bun:test';
import { getCommandRegistry, type CommandRegistry } from '../index';
import { dispatchSlashCommand } from '../registry';
import { fuzzyScore } from '../types';
import type { CommandContext } from '../types';
import type { AppRuntime } from '../../app';
import { agent } from '@codepilot/core';

const { SessionStoreTestLive } = agent;

// ============================================================================
// Mock: 构造最小 AppRuntime 供命令 handler 使用
// ============================================================================

function makeMockApp(): AppRuntime {
  return {
    config: {
      providerType: 'openai-compat',
      apiKey: { getSecret: () => 'test-key' } as never,
      model: 'test-model',
      providerName: 'test-provider',
      baseUrl: 'https://test.example.com',
      workspace: '/tmp/test',
      verbose: false,
    },
    // P2-02: session 命令需要真实 SessionStore layer
    layer: SessionStoreTestLive as unknown as AppRuntime['layer'],
    display: undefined as never,
    toolRegistry: {
      get: () => undefined,
      list: () => [],
      filterByPolicy: () => [],
      formatToolsForLLM: () => [],
    },
  } as unknown as AppRuntime;
}

function makeMockCtx(captured: string[] = []): CommandContext {
  return {
    write: (text: string) => {
      captured.push(text);
    },
    sessionId: 'test-session-001',
    app: makeMockApp(),
  };
}

// ============================================================================
// 测试: 命令注册表 — 必需命令清单 (从旧版 ReadonlyMap 兼容测试迁移)
// ============================================================================

describe('getCommandRegistry 应注册所有必需命令', () => {
  const registry = getCommandRegistry();

  it('应注册 30+ 条命令', () => {
    expect(registry.list({ includeHidden: true }).length).toBeGreaterThanOrEqual(30);
  });

  it('每条命令应包含 name / description / handler', () => {
    for (const cmd of registry.list({ includeHidden: true })) {
      expect(typeof cmd.name).toBe('string');
      expect(cmd.name.length).toBeGreaterThan(0);
      expect(typeof cmd.description).toBe('string');
      expect(cmd.description.length).toBeGreaterThan(0);
      expect(typeof cmd.handler).toBe('function');
    }
  });

  // 验收: 30+ 命令全部存在
  const required = [
    'help',
    'clear',
    'model',
    'context',
    'resume',
    'rewind',
    'session',
    'rename',
    'fork',
    'config',
    'color',
    'theme',
    'vim',
    'keybindings',
    'mcp',
    'skills',
    'cost',
    'usage',
    'status',
    'doctor',
    'add-dir',
    'branch',
    'connect',
    'plugin',
    'hooks',
    'files',
    'ide',
    'fast',
    'extra-usage',
    'insights',
    'summary',
    'feedback',
    // 内置
    'goal',
    'cancel',
    'exit',
  ];

  for (const name of required) {
    it(`应包含命令 /${name}`, () => {
      expect(registry.get(name)).toBeDefined();
    });
  }

  it('应包含别名 (quit, q, sessions, models, skill)', () => {
    expect(registry.get('quit')).toBeDefined();
    expect(registry.get('q')).toBeDefined();
    expect(registry.get('sessions')).toBeDefined();
    expect(registry.get('models')).toBeDefined();
    expect(registry.get('skill')).toBeDefined();
  });
});

// ============================================================================
// 测试: CommandRegistry 类 (P2-01 新增)
// ============================================================================

describe('getCommandRegistry (CommandRegistry 类)', () => {
  const registry: CommandRegistry = getCommandRegistry();

  it('list 应返回所有可见命令', () => {
    const cmds = registry.list();
    expect(cmds.length).toBeGreaterThanOrEqual(30);
  });

  it('list includeHidden 应包含隐藏命令', () => {
    const visible = registry.list().length;
    const all = registry.list({ includeHidden: true }).length;
    expect(all).toBeGreaterThanOrEqual(visible);
  });

  it('get 应按名称查找命令', () => {
    const cmd = registry.get('model');
    expect(cmd).toBeDefined();
    expect(cmd!.name).toBe('model');
  });

  it('get 应按别名查找命令', () => {
    const cmd = registry.get('q');
    expect(cmd).toBeDefined();
    expect(cmd!.name).toBe('exit');
  });

  it('get 未知名应返回 undefined', () => {
    expect(registry.get('nonexistent-cmd')).toBeUndefined();
  });

  it('getCategories 应返回至少 3 个分类', () => {
    const cats = registry.getCategories();
    expect(cats.length).toBeGreaterThanOrEqual(3);
    expect(cats).toContain('system');
    expect(cats).toContain('config');
    expect(cats).toContain('session');
  });

  it('list category filter 应返回对应分类命令', () => {
    const sessionCmds = registry.list({ category: 'session' });
    expect(sessionCmds.length).toBeGreaterThan(0);
    for (const cmd of sessionCmds) {
      expect(cmd.category).toBe('session');
    }
  });

  it('listNames 应包含别名', () => {
    const names = registry.listNames();
    expect(names).toContain('exit');
    expect(names).toContain('quit');
    expect(names).toContain('q');
  });
});

// ============================================================================
// 测试: Fuzzy 搜索 (P2-01 新增)
// ============================================================================

describe('CommandRegistry.search (Fuzzy 搜索)', () => {
  const registry = getCommandRegistry();

  it('空查询应返回前 N 条命令', () => {
    const results = registry.search('');
    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(10);
  });

  it('精确匹配应得最高分', () => {
    const results = registry.search('model');
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].command.name).toBe('model');
    expect(results[0].score).toBe(100);
  });

  it('前缀匹配应得较高分', () => {
    const results = registry.search('mo');
    const modelResult = results.find((r) => r.command.name === 'model');
    expect(modelResult).toBeDefined();
    expect(modelResult!.score).toBeGreaterThanOrEqual(90);
  });

  it('别名也应被搜索到', () => {
    const results = registry.search('quit');
    const quitResult = results.find((r) => r.command.name === 'exit');
    expect(quitResult).toBeDefined();
  });

  it('应限制返回数量', () => {
    const results = registry.search('e', 3);
    expect(results.length).toBeLessThanOrEqual(3);
  });
});

// ============================================================================
// 测试: fuzzyScore 函数
// ============================================================================

describe('fuzzyScore', () => {
  it('完全匹配应得 100', () => {
    expect(fuzzyScore('model', 'model')).toBe(100);
  });

  it('前缀匹配应得 90', () => {
    expect(fuzzyScore('mod', 'model')).toBe(90);
  });

  it('包含匹配应得 70', () => {
    expect(fuzzyScore('ode', 'model')).toBe(70);
  });

  it('子序列匹配应得正分', () => {
    expect(fuzzyScore('ml', 'model')).toBeGreaterThan(0);
  });

  it('不匹配应得 0', () => {
    expect(fuzzyScore('xyz', 'model')).toBe(0);
  });

  it('空查询应得 0', () => {
    expect(fuzzyScore('', 'model')).toBe(0);
  });

  it('大小写不敏感', () => {
    expect(fuzzyScore('MODEL', 'model')).toBe(100);
    expect(fuzzyScore('model', 'MODEL')).toBe(100);
  });
});

// ============================================================================
// 测试: 帮助文本生成 (P2-01 新增)
// ============================================================================

describe('CommandRegistry.generateHelpText', () => {
  const registry = getCommandRegistry();

  it('应包含分类标题', () => {
    const text = registry.generateHelpText();
    expect(text).toContain('可用 slash 命令');
    expect(text).toContain('会话管理');
    expect(text).toContain('配置管理');
    expect(text).toContain('系统命令');
  });

  it('应包含命令总数', () => {
    const text = registry.generateHelpText();
    expect(text).toContain('共');
    expect(text).toContain('个命令');
  });

  it('应包含命令名和描述', () => {
    const text = registry.generateHelpText();
    expect(text).toContain('model');
    expect(text).toContain('查看或切换模型');
    expect(text).toContain('status');
    expect(text).toContain('显示系统状态');
  });
});

describe('CommandRegistry.generateCommandHelp', () => {
  const registry = getCommandRegistry();

  it('应显示命令详情', () => {
    const cmd = registry.get('model')!;
    const text = registry.generateCommandHelp(cmd);
    expect(text).toContain('/model');
    expect(text).toContain('查看或切换模型');
  });

  it('应显示别名', () => {
    const cmd = registry.get('exit')!;
    const text = registry.generateCommandHelp(cmd);
    expect(text).toContain('别名');
    expect(text).toContain('/quit');
    expect(text).toContain('/q');
  });

  it('应显示分类', () => {
    const cmd = registry.get('config')!;
    const text = registry.generateCommandHelp(cmd);
    expect(text).toContain('分类');
    expect(text).toContain('config');
  });

  it('应显示子命令', () => {
    const cmd = registry.get('mcp')!;
    const text = registry.generateCommandHelp(cmd);
    expect(text).toContain('子命令');
    expect(text).toContain('list');
    expect(text).toContain('connect');
    expect(text).toContain('disconnect');
    expect(text).toContain('tools');
  });
});

// ============================================================================
// 测试: 分发器 (新版 CommandRegistry)
// ============================================================================

describe('dispatchSlashCommand (CommandRegistry)', () => {
  it('非 slash 输入返回 false', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    const result = dispatchSlashCommand('Hello world', ctx, registry);
    expect(result).toBe(false);
    expect(captured.length).toBe(0);
  });

  it('已知命令返回 true 并执行 handler', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    const result = await dispatchSlashCommand('/status', ctx, registry);
    expect(result).toBe(true);
    expect(captured.join('')).toContain('系统状态');
  });

  it('未知命令返回 true 并提示', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    const result = dispatchSlashCommand('/nonexistent', ctx, registry);
    expect(result).toBe(true);
    expect(captured.join('')).toContain('未知命令');
    expect(captured.join('')).toContain('/help');
  });

  it('应正确解析命令参数', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/rename my-session', ctx, registry);
    expect(captured.join('')).toContain('my-session');
  });

  it('应正确解析带空格的参数', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/goal 实现用户认证系统', ctx, registry);
    // /goal 无 enterGoal 回调时输出不支持提示
    expect(captured.join('')).toContain('不支持');
  });

  it('无参数命令应正常执行', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/help', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('可用 slash 命令');
    expect(output).toContain('共');
    expect(output).toContain('个命令');
  });

  it('别名应正确分发 (/q → /exit)', () => {
    let exited = false;
    const ctx: CommandContext = {
      ...makeMockCtx(),
      exit: () => {
        exited = true;
      },
    };
    const registry = getCommandRegistry();
    dispatchSlashCommand('/q', ctx, registry);
    expect(exited).toBe(true);
  });

  it('别名应正确分发 (/quit → /exit)', () => {
    let exited = false;
    const ctx: CommandContext = {
      ...makeMockCtx(),
      exit: () => {
        exited = true;
      },
    };
    const registry = getCommandRegistry();
    dispatchSlashCommand('/quit', ctx, registry);
    expect(exited).toBe(true);
  });

  it('别名应正确分发 (/sessions → /session)', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/sessions', ctx, registry);
    // 空存储时输出 "暂无会话记录"，确认命令被正确分发
    const output = captured.join('');
    expect(output).toContain('会话');
  });
});

// ============================================================================
// 测试: 子命令分发 (P2-01 新增)
// ============================================================================

describe('子命令分发', () => {
  it('/mcp list 应调用 list 子命令', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/mcp list', ctx, registry);
    // mock 无 McpClientService，输出 "MCP 服务未装配"
    expect(captured.join('')).toContain('MCP');
  });

  it('/mcp connect myserver 应调用 connect 子命令', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/mcp connect myserver', ctx, registry);
    // connect 子命令先输出 “正在连接...” 再检查服务
    expect(captured.join('')).toContain('myserver');
  });

  it('/model list 应调用 list 子命令', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/model list', ctx, registry);
    expect(captured.join('')).toContain('可用模型列表');
  });

  it('/model info 应调用 info 子命令', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/model info', ctx, registry);
    expect(captured.join('')).toContain('当前模型');
    expect(captured.join('')).toContain('baseUrl');
  });

  it('/plugin install myplugin 应调用 install 子命令', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/plugin install myplugin', ctx, registry);
    expect(captured.join('')).toContain('myplugin');
  });

  it('/hooks list 应调用 list 子命令', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/hooks list', ctx, registry);
    expect(captured.join('')).toContain('Hook');
  });

  it('/hooks events 应列出事件类型', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/hooks events', ctx, registry);
    expect(captured.join('')).toContain('Hook 事件类型');
  });

  it('/ide status 应显示 IDE 状态', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/ide', ctx, registry);
    expect(captured.join('')).toContain('IDE');
  });

  it('/skills search query 应调用 search 子命令', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/skills search query', ctx, registry);
    expect(captured.join('')).toContain('搜索结果');
  });

  it('无匹配子命令时应调用主 handler', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/mcp unknown-sub', ctx, registry);
    // 主 handler 输出 “未知子命令”
    expect(captured.join('')).toContain('未知子命令');
  });
});

// ============================================================================
// 测试: 具体命令行为
// ============================================================================

describe('具体命令行为', () => {
  it('/help 应列出所有命令', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/help', ctx, registry);
    const output = captured.join('');
    // 验证若干关键命令出现在帮助列表中
    expect(output).toContain('/help');
    expect(output).toContain('/model');
    expect(output).toContain('/status');
    expect(output).toContain('/session');
  });

  it('/help <command> 应显示单个命令详情', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/help model', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('/model');
    expect(output).toContain('查看或切换模型');
  });

  it('/help model 应显示子命令', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/help model', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('子命令');
    expect(output).toContain('list');
    expect(output).toContain('info');
  });

  it('/status 应显示 provider 和 model', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/status', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('test-provider');
    expect(output).toContain('test-model');
    expect(output).toContain('test-session-001');
  });

  it('/model 无参数应显示当前模型', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/model', ctx, registry);
    expect(captured.join('')).toContain('test-model');
  });

  it('/config 应显示当前配置', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/config', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('test-provider');
    expect(output).toContain('test-model');
  });

  it('/rename 无参数应提示用法', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/rename', ctx, registry);
    expect(captured.join('')).toContain('用法: /rename');
  });

  it('/rename <name> 应显示新名称', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/rename my-session', ctx, registry);
    expect(captured.join('')).toContain('my-session');
  });

  it('/rewind 应解析数字参数', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/rewind 5', ctx, registry);
    // 空存储时输出 "没有消息可回退"
    const output = captured.join('');
    expect(output).toContain('回退');
  });

  it('/exit 无 exit 回调应提示不支持', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/exit', ctx, registry);
    expect(captured.join('')).toContain('Ctrl+C');
  });

  it('/exit 有 exit 回调应调用', () => {
    let exited = false;
    const ctx: CommandContext = {
      ...makeMockCtx(),
      exit: () => {
        exited = true;
      },
    };
    const registry = getCommandRegistry();
    dispatchSlashCommand('/exit', ctx, registry);
    expect(exited).toBe(true);
  });

  it('/goal 有 enterGoal 回调应触发', () => {
    let goalEntered = '';
    const ctx: CommandContext = {
      ...makeMockCtx(),
      enterGoal: (goal: string) => {
        goalEntered = goal;
      },
    };
    const registry = getCommandRegistry();
    dispatchSlashCommand('/goal 完成测试', ctx, registry);
    expect(goalEntered).toBe('完成测试');
  });

  it('/goal 无参数应提示用法', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/goal', ctx, registry);
    expect(captured.join('')).toContain('用法: /goal');
  });

  it('/clear 应输出 ANSI 清屏码', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/clear', ctx, registry);
    expect(captured[0]).toContain('\x1b[2J');
  });

  it('/feedback 无参数应提示用法', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/feedback', ctx, registry);
    expect(captured.join('')).toContain('用法: /feedback');
  });

  it('/feedback <msg> 应显示反馈内容', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/feedback 这是一个好工具', ctx, registry);
    // /feedback 使用 .then() 异步写入，等待微任务
    await new Promise((r) => setTimeout(r, 100));
    expect(captured.join('')).toContain('这是一个好工具');
  });

  it('/doctor 应输出诊断信息', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/doctor', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('诊断');
  });

  it('/fast on 应切换快速模式', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/fast on', ctx, registry);
    expect(captured.join('')).toContain('on');
  });

  it('/add-dir 无参数应提示用法', () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    dispatchSlashCommand('/add-dir', ctx, registry);
    expect(captured.join('')).toContain('用法: /add-dir');
  });

  it('/add-dir <path> 应显示路径', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/add-dir /some/path', ctx, registry);
    // 目录不存在时输出 “目录不存在”
    expect(captured.join('')).toContain('/some/path');
  });

  it('/context 应显示上下文信息', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/context', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('上下文');
    expect(output).toContain('test-model');
  });
});
