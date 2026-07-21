// packages/cli/src/commands/__tests__/session.test.ts
// 测试会话管理命令 (P2-02)
//
// 测试范围:
// - /session list: 列出所有会话
// - /session <id>: 切换到指定会话
// - /resume <id>: 恢复会话（显示会话信息和最近消息）
// - /rewind [n]: 回退 n 条消息
// - /fork [desc]: 从当前会话分叉
// - /rename <name>: 重命名当前会话
// - /tag <tag>: 添加标签
// - /branch <name>: 创建分支
//
// 测试策略:
// - 使用 SessionStoreTestLive (in-memory) 装配 mock AppRuntime
// - 预填充测试数据 (创建会话 + 追加消息)
// - 直接调用命令 handler (绕过 dispatcher, 精确测试 handler 行为)

import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import { agent } from '@codepilot/core';
import type { AppRuntime } from '../../app';
import type { CommandContext } from '../types';
import { sessionCommands } from '../session';

const { SessionStore, SessionStoreTestLive } = agent;

// ============================================================================
// Mock: 使用 SessionStoreTestLive 装配的 AppRuntime
// ============================================================================

/** 从 sessionCommands 数组中按名称查找命令 */
function getCmd(name: string) {
  const cmd = sessionCommands.find((c) => c.name === name);
  if (!cmd) throw new Error(`Command not found: ${name}`);
  return cmd;
}

/**
 * 创建带共享 SessionStore 实例的 mock AppRuntime。
 *
 * 关键: SessionStoreTestLive 是 Layer.effect，每次 Effect.provide 都会重新评估
 * （创建新的 Ref<InMemoryState>）。为了让预填充数据在 handler 中可见，
 * 先评估一次获取 service 实例，再用 Layer.succeed 包装共享。
 */
async function makeTestApp(): Promise<{
  app: AppRuntime;
  sessionId: string;
  captured: string[];
}> {
  const captured: string[] = [];

  // 1. 评估 SessionStoreTestLive 获取 service 实例
  const store = await Effect.runPromise(
    Effect.gen(function* () {
      return yield* SessionStore;
    }).pipe(Effect.provide(SessionStoreTestLive)),
  );

  // 2. 用 Layer.succeed 包装，确保所有 Effect.provide 调用共享同一实例
  const sharedLayer = Layer.succeed(SessionStore, store);

  // 3. 预填充: 创建一个会话并追加消息
  const sid = await Effect.runPromise(
    Effect.gen(function* () {
      const s = yield* SessionStore;
      const sid = yield* s.create();
      yield* s.append({ sessionId: sid, role: 'user', content: 'Hello, world!' });
      yield* s.append({ sessionId: sid, role: 'assistant', content: 'Hi there!' });
      yield* s.append({ sessionId: sid, role: 'user', content: 'What is 1+1?' });
      yield* s.append({ sessionId: sid, role: 'assistant', content: "It's 2." });
      return sid;
    }).pipe(Effect.provide(sharedLayer)),
  );

  const app: AppRuntime = {
    config: {
      providerType: 'openai-compat',
      apiKey: 'test-key',
      model: 'test-model',
      providerName: 'test-provider',
      baseUrl: 'https://test.example.com',
      workspace: '/tmp/test',
      verbose: false,
    },
    layer: sharedLayer as unknown as AppRuntime['layer'],
    display: undefined as never,
    toolRegistry: {
      get: () => undefined,
      list: () => [],
      filterByPolicy: () => [],
      formatToolsForLLM: () => [],
    },
  } as unknown as AppRuntime;

  return { app, sessionId: sid, captured };
}

/** 构造 CommandContext */
function makeCtx(app: AppRuntime, sessionId: string, captured: string[]): CommandContext {
  return {
    write: (text: string) => {
      captured.push(text);
    },
    sessionId,
    app,
  };
}

// ============================================================================
// 测试: /session list — 列出所有会话
// ============================================================================

describe('/session list', () => {
  it('应列出所有会话', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('session');

    await cmd.handler('list', ctx);

    const output = captured.join('');
    expect(output).toContain('会话列表');
    expect(output).toContain(sessionId);
  });

  it('无参数也列出会话', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('session');

    await cmd.handler('', ctx);

    const output = captured.join('');
    expect(output).toContain('会话列表');
  });
});

// ============================================================================
// 测试: /session <id> — 切换会话
// ============================================================================

describe('/session <id>', () => {
  it('切换到存在的会话应显示会话信息', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('session');

    await cmd.handler(sessionId, ctx);

    const output = captured.join('');
    expect(output).toContain('已切换到会话');
    expect(output).toContain(sessionId);
    expect(output).toContain('Token');
  });

  it('切换到不存在的会话应提示', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('session');

    await cmd.handler('nonexistent-session-id', ctx);

    const output = captured.join('');
    expect(output).toContain('会话不存在');
  });
});

// ============================================================================
// 测试: /resume — 恢复会话
// ============================================================================

describe('/resume', () => {
  it('无参数应提示用法', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('resume');

    await cmd.handler('', ctx);

    const output = captured.join('');
    expect(output).toContain('用法: /resume');
    expect(output).toContain('/session list');
  });

  it('恢复存在的会话应显示信息和最近消息', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('resume');

    await cmd.handler(sessionId, ctx);

    const output = captured.join('');
    expect(output).toContain('已恢复会话');
    expect(output).toContain(sessionId);
    expect(output).toContain('消息数: 4');
    expect(output).toContain('最近消息');
  });

  it('恢复不存在的会话应提示', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('resume');

    await cmd.handler('nonexistent-id', ctx);

    const output = captured.join('');
    expect(output).toContain('会话不存在');
  });
});

// ============================================================================
// 测试: /rewind — 回退消息
// ============================================================================

describe('/rewind', () => {
  it('默认回退 1 条消息', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('rewind');

    await cmd.handler('', ctx);

    const output = captured.join('');
    expect(output).toContain('已回退 1 条消息');
    expect(output).toContain('保留 3 条消息');
  });

  it('回退指定数量', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('rewind');

    await cmd.handler('2', ctx);

    const output = captured.join('');
    expect(output).toContain('已回退 2 条消息');
    expect(output).toContain('保留 2 条消息');
  });

  it('回退超过消息数量应清空会话', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('rewind');

    await cmd.handler('10', ctx);

    const output = captured.join('');
    expect(output).toContain('已回退');
    expect(output).toContain('会话已清空');
  });

  it('负数应提示', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('rewind');

    await cmd.handler('0', ctx);

    const output = captured.join('');
    expect(output).toContain('必须大于 0');
  });
});

// ============================================================================
// 测试: /fork — 分叉会话
// ============================================================================

describe('/fork', () => {
  it('分叉当前会话应创建新会话并复制消息', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('fork');

    await cmd.handler('my fork description', ctx);

    const output = captured.join('');
    expect(output).toContain('已从当前会话分叉');
    expect(output).toContain('新会话 ID');
    expect(output).toContain('复制消息: 4 条');
    expect(output).toContain('my fork description');
  });

  it('无描述也能分叉', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('fork');

    await cmd.handler('', ctx);

    const output = captured.join('');
    expect(output).toContain('已从当前会话分叉');
    expect(output).toContain('(fork)');
  });
});

// ============================================================================
// 测试: /rename — 重命名会话
// ============================================================================

describe('/rename', () => {
  it('无参数应提示用法', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('rename');

    await cmd.handler('', ctx);

    const output = captured.join('');
    expect(output).toContain('用法: /rename');
  });

  it('重命名当前会话', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('rename');

    await cmd.handler('my new name', ctx);

    const output = captured.join('');
    expect(output).toContain('会话已重命名为');
    expect(output).toContain('my new name');

    // 验证持久化: 通过 /resume 确认标题已更新
    const captured2: string[] = [];
    const ctx2 = makeCtx(app, sessionId, captured2);
    await getCmd('resume').handler(sessionId, ctx2);
    expect(captured2.join('')).toContain('my new name');
  });
});

// ============================================================================
// 测试: /tag — 添加标签
// ============================================================================

describe('/tag', () => {
  it('无参数应提示用法', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('tag');

    await cmd.handler('', ctx);

    const output = captured.join('');
    expect(output).toContain('用法: /tag');
  });

  it('添加标签到会话标题前缀', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('tag');

    await cmd.handler('important', ctx);

    const output = captured.join('');
    expect(output).toContain('已为会话添加标签');
    expect(output).toContain('important');
    expect(output).toContain('[important]');
  });

  it('重复标签应替换旧标签', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx1 = makeCtx(app, sessionId, captured);

    // 先加一个标签
    await getCmd('tag').handler('first-tag', ctx1);
    expect(captured.join('')).toContain('[first-tag]');

    // 再加一个标签
    const captured2: string[] = [];
    const ctx2 = makeCtx(app, sessionId, captured2);
    await getCmd('tag').handler('second-tag', ctx2);
    const output2 = captured2.join('');
    expect(output2).toContain('[second-tag]');
    expect(output2).not.toContain('[first-tag]');
  });
});

// ============================================================================
// 测试: /branch — 创建分支
// ============================================================================

describe('/branch', () => {
  it('无参数应提示用法', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('branch');

    await cmd.handler('', ctx);

    const output = captured.join('');
    expect(output).toContain('用法: /branch');
  });

  it('创建带名称的分支', async () => {
    const { app, sessionId, captured } = await makeTestApp();
    const ctx = makeCtx(app, sessionId, captured);
    const cmd = getCmd('branch');

    await cmd.handler('feature-branch', ctx);

    const output = captured.join('');
    expect(output).toContain('已创建分支');
    expect(output).toContain('feature-branch');
    expect(output).toContain('复制消息: 4 条');
    expect(output).toContain('新会话 ID');
  });
});

// ============================================================================
// 测试: 命令元数据
// ============================================================================

describe('session 命令元数据', () => {
  it('所有命令应有 category: session', () => {
    for (const cmd of sessionCommands) {
      expect(cmd.category).toBe('session');
    }
  });

  it('应有 /session /resume /rewind /fork /rename /tag /branch 命令', () => {
    const names = sessionCommands.map((c) => c.name);
    expect(names).toContain('session');
    expect(names).toContain('resume');
    expect(names).toContain('rewind');
    expect(names).toContain('fork');
    expect(names).toContain('rename');
    expect(names).toContain('tag');
    expect(names).toContain('branch');
  });

  it('/session 应有 sessions 别名', () => {
    const cmd = getCmd('session');
    expect(cmd.aliases).toContain('sessions');
  });
});
