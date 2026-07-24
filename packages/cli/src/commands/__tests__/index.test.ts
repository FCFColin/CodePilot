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

