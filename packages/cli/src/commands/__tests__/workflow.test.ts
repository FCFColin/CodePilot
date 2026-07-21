// packages/cli/src/commands/__tests__/workflow.test.ts
// 测试 Task P1-6 新增/增强的 CLI 工作流命令
//
// 测试范围:
// - 命令注册: /review /install /init /login /logout 是否已注册
// - /doctor (SubTask 6.3): 输出诊断信息
// - /commit (SubTask 6.1): 无 GitService 时输出 "Git 服务不可用"
// - /review (SubTask 6.2): 无 GitService 时输出 "Git 服务不可用"
// - /install (SubTask 6.5): 无效参数提示用法
// - /init (SubTask 6.6): 无效参数提示用法
// - /login (SubTask 6.8): list / 无参数提示用法
// - /logout (SubTask 6.8): 无参数提示用法 / 未知 provider 提示
// - /hooks (SubTask 6.9): list/events/domains 子命令
// - /ide (SubTask 6.4): status / launch 无效 IDE 提示
// - /keybindings (SubTask 6.9): 列表 / 无效参数提示
//
// 测试策略:
// - 使用 SessionStoreTestLive 装配 mock AppRuntime (无 GitService)
// - 直接调用命令 handler (绕过 dispatcher, 精确测试 handler 行为)
// - 不测试会启动外部进程的场景 (openInEditor / launchIDE / 实际安装)

import { describe, it, expect } from 'bun:test';
import { getCommandRegistry } from '../index';
import { dispatchSlashCommand } from '../registry';
import { reviewCommands } from '../review';
import { installCommands } from '../install';
import { initCommands } from '../init';
import { authCommands } from '../auth';
import { fileCommands } from '../file';
import { configCommands } from '../config';
import type { CommandContext } from '../types';
import type { AppRuntime } from '../../app';
import { agent } from '@codepilot/core';

const { SessionStoreTestLive } = agent;

// ============================================================================
// Mock: 构造最小 AppRuntime (无 GitService，触发 "Git 服务不可用" 路径)
// ============================================================================

function makeMockApp(): AppRuntime {
  return {
    config: {
      providerType: 'openai-compat',
      apiKey: 'test-key',
      model: 'test-model',
      providerName: 'test-provider',
      baseUrl: 'https://test.example.com',
      workspace: '/tmp/test',
      verbose: false,
    },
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
    sessionId: 'test-session-workflow',
    app: makeMockApp(),
  };
}

// ============================================================================
// 测试: 命令注册 (5 个新命令应出现在注册表中)
// ============================================================================

describe('命令注册 — Task P1-6 新命令', () => {
  const registry = getCommandRegistry();

  it('应注册 /review', () => {
    expect(registry.get('review')).toBeDefined();
  });

  it('应注册 /install', () => {
    expect(registry.get('install')).toBeDefined();
  });

  it('应注册 /init', () => {
    expect(registry.get('init')).toBeDefined();
  });

  it('应注册 /login', () => {
    expect(registry.get('login')).toBeDefined();
  });

  it('应注册 /logout', () => {
    expect(registry.get('logout')).toBeDefined();
  });

  it('getCommandRegistry 应包含 35+ 命令', () => {
    const registry = getCommandRegistry();
    // list({ includeHidden: true }) 返回所有命令（不含别名计数）。
    // 旧版 ReadonlyMap.size 计入别名，新版按命令对象计数；阈值仍 >= 35。
    expect(registry.list({ includeHidden: true }).length).toBeGreaterThanOrEqual(35);
  });

  it('所有新命令应包含 name / description / handler', () => {
    const newCmds = [...reviewCommands, ...installCommands, ...initCommands, ...authCommands];
    for (const cmd of newCmds) {
      expect(typeof cmd.name).toBe('string');
      expect(cmd.name.length).toBeGreaterThan(0);
      expect(typeof cmd.description).toBe('string');
      expect(cmd.description.length).toBeGreaterThan(0);
      expect(typeof cmd.handler).toBe('function');
    }
  });

  it('/review /install /init 应归入 tool 分类', () => {
    expect(reviewCommands[0].category).toBe('tool');
    expect(installCommands[0].category).toBe('tool');
    expect(initCommands[0].category).toBe('tool');
  });

  it('/login /logout 应归入 config 分类', () => {
    expect(authCommands[0].category).toBe('config');
    expect(authCommands[1].category).toBe('config');
  });
});

// ============================================================================
// 测试: /doctor (SubTask 6.3) — 健康诊断
// ============================================================================

describe('/doctor — 健康诊断', () => {
  it('应输出诊断标题', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/doctor', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('诊断');
  });

  it('应包含 9 项检查', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/doctor', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('【1】');
    expect(output).toContain('【9】');
    expect(output).toContain('运行时');
    expect(output).toContain('Git');
    expect(output).toContain('Provider 配置');
    expect(output).toContain('网络连通性');
  });

  it('应显示 provider 和 model', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/doctor', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('test-provider');
    expect(output).toContain('test-model');
  });
});

// ============================================================================
// 测试: /commit (SubTask 6.1) — 无 GitService 时提示
// ============================================================================

describe('/commit — 无 Git 服务', () => {
  it("无 GitService 时应输出 'Git 服务不可用'", async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/commit', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Git 服务不可用');
  });

  it('带自定义 message 时也应先检查 Git 服务', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/commit feat: add feature', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Git 服务不可用');
  });
});

// ============================================================================
// 测试: /review (SubTask 6.2) — 无 GitService 时提示
// ============================================================================

describe('/review — 无 Git 服务', () => {
  it("无 GitService 时应输出 'Git 服务不可用'", async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/review', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Git 服务不可用');
  });

  it('带参数时也应先检查 Git 服务', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/review staged', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Git 服务不可用');
  });
});

// ============================================================================
// 测试: /install (SubTask 6.5) — 自安装
// ============================================================================

describe('/install — 自安装', () => {
  it('无效参数应提示用法', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/install invalid-method', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('未知参数');
    expect(output).toContain('用法: /install');
  });

  it('无参数应显示平台信息', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/install', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('CodePilot CLI 安装');
    expect(output).toContain('平台信息');
    expect(output).toContain(process.platform);
  });

  it('无参数应列出安装方式', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/install', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('npm');
    expect(output).toContain('安装方式');
  });
});

// ============================================================================
// 测试: /init (SubTask 6.6) — 项目初始化
// ============================================================================

describe('/init — 项目初始化', () => {
  it('无效参数应提示用法', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/init invalid', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('未知参数');
    expect(output).toContain('用法: /init');
    expect(output).toContain('user');
    expect(output).toContain('project');
    expect(output).toContain('all');
  });

  it('命令应包含 usage 和 argDescription', () => {
    const cmd = initCommands[0];
    expect(cmd.usage).toContain('/init');
    expect(cmd.argDescription).toContain('user');
    expect(cmd.argDescription).toContain('project');
  });
});

// ============================================================================
// 测试: /login (SubTask 6.8) — 认证管理
// ============================================================================

describe('/login — 认证管理', () => {
  it('无参数应提示用法', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/login', ctx, registry);
    // /login 无参数等价于 /login list
    const output = captured.join('');
    expect(output).toContain('Provider');
  });

  it('list 应列出已配置的 provider', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/login list', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('已配置');
    expect(output).toContain('anthropic');
  });

  it('仅 provider 无 key 应提示用法', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/login anthropic', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('用法: /login');
    expect(output).toContain('<api-key>');
  });

  it('命令应包含完整 usage', () => {
    const cmd = authCommands.find((c) => c.name === 'login')!;
    expect(cmd.usage).toContain('<provider>');
    expect(cmd.usage).toContain('<api-key>');
    expect(cmd.usage).toContain('list');
    expect(cmd.usage).toContain('--show');
  });
});

// ============================================================================
// 测试: /logout (SubTask 6.8) — 移除凭据
// ============================================================================

describe('/logout — 移除凭据', () => {
  it('无参数应提示用法', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/logout', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('用法: /logout');
    expect(output).toContain('<provider>');
    expect(output).toContain('all');
  });

  it('未知 provider 应提示未配置', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/logout nonexistent-provider-xyz', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('未配置');
    expect(output).toContain('nonexistent-provider-xyz');
  });

  it('命令应包含 usage', () => {
    const cmd = authCommands.find((c) => c.name === 'logout')!;
    expect(cmd.usage).toContain('<provider>');
    expect(cmd.usage).toContain('all');
  });
});

// ============================================================================
// 测试: /hooks (SubTask 6.9) — 钩子管理
// ============================================================================

describe('/hooks — 钩子管理', () => {
  it('list 应输出钩子列表', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/hooks list', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Hook');
  });

  it('events 应列出事件类型', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/hooks events', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Hook 事件类型');
    expect(output).toContain('ToolCallBefore');
    expect(output).toContain('SessionStart');
  });

  it('domains 应列出域', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/hooks domains', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Hook 域');
    expect(output).toContain('tool');
    expect(output).toContain('session');
  });

  it('无参数默认执行 list', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/hooks', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('Hook');
  });

  it('应包含 edit 子命令', () => {
    const hooksCmd = fileCommands.find((c) => c.name === 'hooks');
    const editSub = hooksCmd?.subCommands?.find((s) => s.name === 'edit');
    expect(editSub).toBeDefined();
    expect(editSub?.description).toContain('hooks.yml');
  });

  it('usage 应包含 edit', () => {
    const hooksCmd = fileCommands.find((c) => c.name === 'hooks');
    expect(hooksCmd?.usage).toContain('edit');
  });
});

// ============================================================================
// 测试: /ide (SubTask 6.4) — IDE 集成
// ============================================================================

describe('/ide — IDE 集成', () => {
  it('无参数应显示状态', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/ide', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('IDE');
    expect(output).toContain('运行时');
    expect(output).toContain('平台');
  });

  it('status 子命令应显示状态', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/ide status', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('IDE 集成状态');
  });

  it('应包含 launch 子命令', () => {
    const ideCmd = fileCommands.find((c) => c.name === 'ide');
    const launchSub = ideCmd?.subCommands?.find((s) => s.name === 'launch');
    expect(launchSub).toBeDefined();
    expect(launchSub?.description).toContain('工作区');
  });

  it('launch 无效 IDE 应提示', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/ide launch invalid-ide', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('未知 IDE');
    expect(output).toContain('vscode');
    expect(output).toContain('cursor');
  });

  it('usage 应包含 launch', () => {
    const ideCmd = fileCommands.find((c) => c.name === 'ide');
    expect(ideCmd?.usage).toContain('launch');
    expect(ideCmd?.argDescription).toContain('launch');
  });
});

// ============================================================================
// 测试: /keybindings (SubTask 6.9) — 快捷键绑定
// ============================================================================

describe('/keybindings — 快捷键绑定', () => {
  it('无参数应显示快捷键列表', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/keybindings', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('快捷键');
    expect(output).toContain('Ctrl+C');
    expect(output).toContain('Enter');
  });

  it('无效参数应提示用法', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/keybindings invalid', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('未知参数');
    expect(output).toContain('用法: /keybindings');
  });

  it('应包含 edit 子命令', () => {
    const kbCmd = configCommands.find((c) => c.name === 'keybindings');
    const editSub = kbCmd?.subCommands?.find((s) => s.name === 'edit');
    expect(editSub).toBeDefined();
    expect(editSub?.description).toContain('keybindings.yml');
  });

  it('无参数应提示 /keybindings edit', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/keybindings', ctx, registry);
    const output = captured.join('');
    expect(output).toContain('/keybindings edit');
  });
});

// ============================================================================
// 测试: /branch /fork /rewind (SubTask 6.7) — 已有命令验证
// ============================================================================

describe('/branch /fork /rewind — 会话分支 (验证已存在)', () => {
  it('三个命令应已在注册表中', () => {
    const registry = getCommandRegistry();
    expect(registry.get('branch')).toBeDefined();
    expect(registry.get('fork')).toBeDefined();
    expect(registry.get('rewind')).toBeDefined();
  });

  it('/rewind 无参数应提示或执行默认行为', async () => {
    const captured: string[] = [];
    const ctx = makeMockCtx(captured);
    const registry = getCommandRegistry();
    await dispatchSlashCommand('/rewind', ctx, registry);
    const output = captured.join('');
    // 空会话存储时输出包含 "回退" 或 "没有消息"
    expect(output.length).toBeGreaterThan(0);
  });
});
