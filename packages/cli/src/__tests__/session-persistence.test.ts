// packages/cli/src/__tests__/session-persistence.test.ts
// Task 1.1.5 — 验证 CLI 生产入口使用 SessionStoreLive (而非 TestLive) 且会话持久化
//
// 验证策略:
// 1. 用临时文件 SQLite 装配 SessionStoreLive + DrizzleDbLive
//    (等价于 app.ts 的 fullLayer 会话部分：Layer.provide(SessionStoreLive, DrizzleDbLive))
// 2. 第一次运行: create + append 消息 + save
// 3. 第二次运行: 重新装配 Layer (模拟进程重启), 读取验证持久化
// 4. 对照组: SessionStoreTestLive (in-memory Map) 在新 Layer 中无法读取旧数据
// 5. 对抗性: app.ts 源码不再引用 SessionStoreTestLive (生产入口已净化)
//
// 关联: P0-D5.2 (TestLive 残留) + P0-D5.5.1 (会话丢失)

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { Effect, Layer } from 'effect';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { agent } from '@codepilot/core';
import { makeDrizzleDbLive } from '@codepilot/core';

const { SessionStore, SessionStoreLive, SessionStoreTestLive } = agent;

// ============================================================================
// 测试夹具: 临时 SQLite 文件 + app.ts 源码路径
// ============================================================================

let tempDir: string;
let dbPath: string;
let appTsPath: string;

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'codepilot-cli-session-test-'));
  dbPath = join(tempDir, 'cli-session-test.db');
  appTsPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'app.ts');
});

afterAll(() => {
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Windows 下文件可能被占用，忽略清理失败
  }
});

/**
 * 装配等价于 app.ts fullLayer 会话部分的 Layer:
 *   Layer.provide(SessionStoreLive, makeDrizzleDbLive({ url: "file:<temp>" }))
 *
 * 每次调用构造新的 Layer 实例（模拟进程重启后的独立 Layer 装配），
 * 但指向同一个 SQLite 文件，从而验证跨 Layer 的持久化语义。
 */
function makeFileSessionLayer() {
  const dbLayer = makeDrizzleDbLive({ url: `file:${dbPath}` });
  return Layer.provide(SessionStoreLive, dbLayer);
}

// ============================================================================
// Tests: SessionStoreLive 文件持久化
// ============================================================================

describe('CLI SessionStoreLive 文件持久化 (Task 1.1.5)', () => {
  it('create + append + save 即时写入文件 DB', async () => {
    const layer = makeFileSessionLayer();

    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({
          sessionId: sid,
          role: 'user',
          content: 'cli persistence test message',
        });
        yield* store.save(sid);
        return sid;
      }).pipe(Effect.provide(layer)),
    );

    expect(typeof sid).toBe('string');
    expect(sid.startsWith('sess-')).toBe(true);
  });

  it('重启后(新 Layer) 可恢复 session 与消息 — 持久化语义验证', async () => {
    // 第一次运行: 写入 2 条消息
    const layer1 = makeFileSessionLayer();
    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({
          sessionId: sid,
          role: 'user',
          content: 'first cli message',
        });
        yield* store.append({
          sessionId: sid,
          role: 'assistant',
          content: 'second cli message with longer content for token estimation',
        });
        yield* store.save(sid);
        return sid;
      }).pipe(Effect.provide(layer1)),
    );

    expect(typeof sid).toBe('string');

    // 第二次运行: 重新装配 Layer (模拟进程重启)，验证数据可读
    const layer2 = makeFileSessionLayer();
    const restored = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const info = yield* store.get(sid);
        const messages = yield* store.context(sid);
        const stats = yield* store.stats(sid);
        return { info, messages, stats };
      }).pipe(Effect.provide(layer2)),
    );

    // session 元信息恢复
    expect(restored.info).toBeDefined();
    expect(restored.info?.id).toBe(sid);
    expect(restored.info?.title).toBeTruthy();

    // 消息恢复（按 seq 升序）
    expect(restored.messages.length).toBe(2);
    expect(restored.messages[0].role).toBe('user');
    expect(restored.messages[0].content).toBe('first cli message');
    expect(restored.messages[0].seq).toBe(1);
    expect(restored.messages[1].role).toBe('assistant');
    expect(restored.messages[1].content).toBe(
      'second cli message with longer content for token estimation',
    );
    expect(restored.messages[1].seq).toBe(2);

    // stats 恢复
    expect(restored.stats.messageCount).toBe(2);
    expect(restored.stats.totalTokens).toBeGreaterThan(0);
  });

  it('重启后可继续 append 新消息 (seq 单调递增)', async () => {
    // 第一次运行: 创建 + 1 条消息
    const layer1 = makeFileSessionLayer();
    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({ sessionId: sid, role: 'user', content: 'msg1' });
        yield* store.save(sid);
        return sid;
      }).pipe(Effect.provide(layer1)),
    );

    // 第二次运行: 读取历史 + append 新消息
    const layer2 = makeFileSessionLayer();
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const before = yield* store.context(sid);
        const newMsg = yield* store.append({
          sessionId: sid,
          role: 'assistant',
          content: 'msg2 from new layer',
        });
        const after = yield* store.context(sid);
        return { beforeCount: before.length, newMsg, afterCount: after.length, after };
      }).pipe(Effect.provide(layer2)),
    );

    expect(result.beforeCount).toBe(1);
    expect(result.afterCount).toBe(2);
    // 新 Layer 从 DB 恢复 seqCounter (max=1) + 1 = 2，保持单调递增
    expect(result.newMsg.seq).toBe(2);
    expect(result.after[result.after.length - 1].content).toBe('msg2 from new layer');
  });
});

// ============================================================================
// Tests: 对照组 — SessionStoreTestLive 不具备持久化
// ============================================================================

describe('对照组: SessionStoreTestLive (in-memory Map) 不持久化', () => {
  it('TestLive 在新 Layer 中无法读取旧 Layer 写入的数据', async () => {
    // 第一次运行: 写入消息
    const layer1 = SessionStoreTestLive;
    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({
          sessionId: sid,
          role: 'user',
          content: 'lost on restart with TestLive',
        });
        return sid;
      }).pipe(Effect.provide(layer1)),
    );

    expect(typeof sid).toBe('string');

    // 第二次运行: 新 Layer (模拟重启) — TestLive 状态独立，读不到旧数据
    const layer2 = SessionStoreTestLive;
    const messages = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        return yield* store.context(sid);
      }).pipe(Effect.provide(layer2)),
    );

    // TestLive 不持久化：新 Layer 的 Map 为空，且旧 sid 不存在 → 抛错或空
    // TestLive.context 对不存在的 session 返回空数组 (见 session.ts:418)
    expect(messages.length).toBe(0);
  });
});

// ============================================================================
// Tests: 对抗性检查 — app.ts 生产入口已净化
// ============================================================================

describe('CLI 生产入口净化检查 (Task 1.1.5 对抗性)', () => {
  it('app.ts 不再导入/引用 SessionStoreTestLive', () => {
    const src = readFileSync(appTsPath, 'utf-8');
    // 生产入口必须完全移除 TestLive 引用 (P0-D5.2)
    expect(src).not.toContain('SessionStoreTestLive');
  });

  it('app.ts 通过 createAppBase 装配 SessionStoreLive (统一入口层)', () => {
    const src = readFileSync(appTsPath, 'utf-8');
    // unify-entry-layer-v1: app.ts 改用 createAppBase 统一装配层，
    // SessionStoreLive 由 createAppBase 内部通过 Layer.provideMerge(SessionStoreLive, dbLayer) 装配
    // (见 packages/core/src/runtime.ts:206)。app.ts 不再直接引用 SessionStoreLive。
    // 1. createAppBase 导入存在
    expect(src).toMatch(/\bcreateAppBase\b/);
    // 2. fullLayer 通过 Layer.mergeAll(baseLayer, agentLayer, AgentEventBusLive) 装配
    expect(src).toMatch(/Layer\.mergeAll\(\s*baseLayer[\s\S]*?agentLayer[\s\S]*?AgentEventBusLive/);
  });

  it('app.ts 通过 createAppBase 注入 DrizzleDbLive (dbUrl 参数)', () => {
    const src = readFileSync(appTsPath, 'utf-8');
    // SessionStoreLive 依赖 DrizzleDbService，由 createAppBase 内部装配:
    // dbLayer = makeDrizzleDbLive({ url: options.dbUrl, ... })
    // sessionLayer = Layer.provideMerge(SessionStoreLive, dbLayer)
    // app.ts 负责传入 dbUrl: resolveDbUrl("codepilot.db")
    expect(src).toMatch(/createAppBase\(\s*\{[\s\S]*?dbUrl:\s*resolveDbUrl\(/);
  });

  it('app.ts 使用 file-backed SQLite (resolveDbUrl)，非默认内存库', () => {
    const src = readFileSync(appTsPath, 'utf-8');
    // unify-entry-layer-v1: resolveCliDbUrl 已合并为 resolveDbUrl (来自 @codepilot/core)
    // 确保使用 resolveDbUrl("codepilot.db") 而非默认 DrizzleDbLive (内存库)
    expect(src).toContain('resolveDbUrl');
    expect(src).toMatch(/resolveDbUrl\(\s*["']codepilot\.db["']\s*\)/);
  });
});
