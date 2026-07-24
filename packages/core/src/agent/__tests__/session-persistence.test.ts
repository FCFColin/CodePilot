// SessionStoreLive Drizzle 持久化测试 —  (P1-D04 / P1-K05)
//
// 验证:
// 1. save() 非 no-op(实际写入数据库)
// 2. create() / append() 即时持久化
// 3. 重启后(重新装配 Layer)可恢复 session 与消息
// 4. archive() 持久化
//
// 策略:使用文件 SQLite(临时目录),第一次运行写入数据,第二次运行读取验证。

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { Effect, Layer } from 'effect';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SessionStore, SessionStoreLive, makeSessionId, type SessionId } from '../../session';
import { DrizzleDbService, makeDrizzleDbLive } from '../../database';

// ============================================================================
// 测试夹具:临时 SQLite 文件
// ============================================================================

let tempDir: string;
let dbPath: string;

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'codepilot-session-test-'));
  dbPath = join(tempDir, 'session-test.db');
});

afterAll(() => {
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Windows 下文件可能被占用,忽略清理失败
  }
});

/** 创建一个指向同一文件 SQLite 的 SessionStoreLive Layer。 */
function makeFileLayer() {
  const dbLayer = makeDrizzleDbLive({ url: `file:${dbPath}` });
  return Layer.provide(SessionStoreLive, dbLayer);
}

// ============================================================================
// Tests
// ============================================================================

describe('SessionStoreLive (Drizzle SQLite 持久化)', () => {
  // --------------------------------------------------------------------------
  // 1. create + append 即时持久化
  // --------------------------------------------------------------------------
  it('create + append 即时写入数据库', async () => {
    const layer = makeFileLayer();

    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({
          sessionId: sid,
          role: 'user',
          content: 'hello world',
        });
        return sid;
      }).pipe(Effect.provide(layer)),
    );

    expect(typeof sid).toBe('string');
    expect(sid.startsWith('sess-')).toBe(true);
  });

  // --------------------------------------------------------------------------
  // 2. save() 非 no-op + 重启后可恢复
  // --------------------------------------------------------------------------
  it('save() 非 no-op,重启后可恢复 session 与消息', async () => {
    // 第一次运行:创建 session,append 消息,save
    const layer1 = makeFileLayer();

    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({
          sessionId: sid,
          role: 'user',
          content: 'first message',
        });
        yield* store.append({
          sessionId: sid,
          role: 'assistant',
          content: 'second message with longer content to ensure token estimation',
        });
        // save() 应真正写入数据库(非 no-op)
        yield* store.save(sid);
        return sid;
      }).pipe(Effect.provide(layer1)),
    );

    expect(typeof sid).toBe('string');

    // 第二次运行:重新装配 Layer(模拟重启),验证数据可读
    const layer2 = makeFileLayer();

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

    // 消息恢复(按 seq 升序)
    expect(restored.messages.length).toBe(2);
    expect(restored.messages[0].role).toBe('user');
    expect(restored.messages[0].content).toBe('first message');
    expect(restored.messages[0].seq).toBe(1);
    expect(restored.messages[1].role).toBe('assistant');
    expect(restored.messages[1].content).toBe(
      'second message with longer content to ensure token estimation',
    );
    expect(restored.messages[1].seq).toBe(2);

    // stats 恢复
    expect(restored.stats.messageCount).toBe(2);
    expect(restored.stats.totalTokens).toBeGreaterThan(0);
  });

  // --------------------------------------------------------------------------
  // 3. 重启后可继续 append(新 Layer 共享同一数据库)
  // --------------------------------------------------------------------------
  it('重启后可继续 append 新消息(seq 单调递增)', async () => {
    // 第一次运行:创建 session + 2 条消息
    const layer1 = makeFileLayer();

    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({ sessionId: sid, role: 'user', content: 'msg1' });
        yield* store.append({ sessionId: sid, role: 'user', content: 'msg2' });
        yield* store.save(sid);
        return sid;
      }).pipe(Effect.provide(layer1)),
    );

    // 第二次运行:读取历史 + append 新消息
    const layer2 = makeFileLayer();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const before = yield* store.context(sid);
        // append 新消息(在新 Layer 中)
        const newMsg = yield* store.append({
          sessionId: sid,
          role: 'assistant',
          content: 'msg3 from new layer',
        });
        const after = yield* store.context(sid);
        return { beforeCount: before.length, newMsg, afterCount: after.length, after };
      }).pipe(Effect.provide(layer2)),
    );

    expect(result.beforeCount).toBe(2);
    expect(result.afterCount).toBe(3);
    expect(result.newMsg.seq).toBe(3); // 新 Layer 从 DB 恢复 seqCounter(max=2)+1=3,保持单调递增
    expect(result.after[result.after.length - 1].content).toBe('msg3 from new layer');
  });

  // --------------------------------------------------------------------------
  // 4. archive() 持久化
  // --------------------------------------------------------------------------
  it('archive() 持久化,重启后 archivedAt 保留', async () => {
    const layer1 = makeFileLayer();

    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({ sessionId: sid, role: 'user', content: 'to be archived' });
        yield* store.save(sid);
        yield* store.archive(sid);
        return sid;
      }).pipe(Effect.provide(layer1)),
    );

    // 重启后验证 archivedAt
    const layer2 = makeFileLayer();

    const info = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        return yield* store.get(sid);
      }).pipe(Effect.provide(layer2)),
    );

    expect(info).toBeDefined();
    expect(info?.archivedAt).toBeDefined();
    expect(typeof info?.archivedAt).toBe('number');
    expect(info?.archivedAt ?? 0).toBeGreaterThan(0);
  });

  // --------------------------------------------------------------------------
  // 5. get() 对不存在的 session 返回 undefined
  // --------------------------------------------------------------------------
  it('get() 对不存在的 session 返回 undefined', async () => {
    const layer = makeFileLayer();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        return yield* store.get(makeSessionId('nonexistent-session-id'));
      }).pipe(Effect.provide(layer)),
    );

    expect(result).toBeUndefined();
  });

  // --------------------------------------------------------------------------
  // 6. context() 对不存在的 session 返回空数组
  // --------------------------------------------------------------------------
  it('context() 对不存在的 session 返回空数组', async () => {
    const layer = makeFileLayer();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        return yield* store.context(makeSessionId('nonexistent-session-id'));
      }).pipe(Effect.provide(layer)),
    );

    expect(result).toEqual([]);
  });

  // --------------------------------------------------------------------------
  // 7. toolCalls / toolResults 序列化持久化
  // --------------------------------------------------------------------------
  it('toolCalls/toolResults 序列化持久化,重启后可恢复', async () => {
    const layer1 = makeFileLayer();

    const sid = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        yield* store.append({
          sessionId: sid,
          role: 'assistant',
          content: 'I will call a tool',
          toolCalls: [{ id: 'call-1', name: 'read_file', arguments: { path: '/tmp/test.txt' } }],
        });
        yield* store.append({
          sessionId: sid,
          role: 'tool',
          content: 'file content here',
          toolResults: [
            {
              toolCallId: 'call-1',
              name: 'read_file',
              content: 'file content here',
              success: true,
              durationMs: 5,
            },
          ],
        });
        yield* store.save(sid);
        return sid;
      }).pipe(Effect.provide(layer1)),
    );

    // 重启后验证 toolCalls/toolResults
    const layer2 = makeFileLayer();

    const messages = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        return yield* store.context(sid);
      }).pipe(Effect.provide(layer2)),
    );

    expect(messages.length).toBe(2);
    expect(messages[0].toolCalls).toBeDefined();
    expect(messages[0].toolCalls?.length).toBe(1);
    expect(messages[0].toolCalls?.[0].name).toBe('read_file');
    expect(messages[0].toolCalls?.[0].arguments.path).toBe('/tmp/test.txt');
    expect(messages[1].toolResults).toBeDefined();
    expect(messages[1].toolResults?.length).toBe(1);
    expect(messages[1].toolResults?.[0].name).toBe('read_file');
    expect(messages[1].toolResults?.[0].success).toBe(true);
  });

  // --------------------------------------------------------------------------
  // 8. DrizzleDbService 依赖检查
  // --------------------------------------------------------------------------
  it('SessionStoreLive 依赖 DrizzleDbService(无依赖时报错)', async () => {
    // 不提供 DrizzleDbService,应报错
    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      return yield* store.create();
    }).pipe(Effect.provide(SessionStoreLive));

    await expect(Effect.runPromise(program as Effect.Effect<SessionId>)).rejects.toThrow();
  });
});

// ============================================================================
// DrizzleDbService 单元测试
// ============================================================================

describe('DrizzleDbService', () => {
  it('makeDrizzleDbLive 创建可用的 Service', async () => {
    const layer = makeDrizzleDbLive({ url: 'file::memory:' });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* DrizzleDbService;
        expect(svc.db).toBeDefined();
        expect(typeof svc.upsertSession).toBe('function');
        expect(typeof svc.selectSession).toBe('function');
        expect(typeof svc.insertMessage).toBe('function');
        expect(typeof svc.selectMessages).toBe('function');
        expect(typeof svc.archiveSession).toBe('function');
        expect(typeof svc.updateSessionTokens).toBe('function');
      }).pipe(Effect.provide(layer)),
    );

    expect(result).toBeUndefined();
  });

  it('selectSession 对不存在的 id 返回 undefined', async () => {
    const layer = makeDrizzleDbLive({ url: 'file::memory:' });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* DrizzleDbService;
        return yield* svc.selectSession('nonexistent');
      }).pipe(Effect.provide(layer)),
    );

    expect(result).toBeUndefined();
  });

  it('upsertSession + selectSession round-trip', async () => {
    const layer = makeDrizzleDbLive({ url: 'file::memory:' });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* DrizzleDbService;
        const now = Date.now();
        yield* svc.upsertSession({
          id: 'test-rt-1',
          title: 'Test Session',
          provider: 'anthropic',
          model: 'claude-3',
          tokensInput: 100,
          tokensOutput: 200,
          tokensReasoning: 0,
          tokensCacheRead: 0,
          tokensCacheWrite: 0,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        });
        const row = yield* svc.selectSession('test-rt-1');
        return row;
      }).pipe(Effect.provide(layer)),
    );

    expect(result).toBeDefined();
    expect(result?.id).toBe('test-rt-1');
    expect(result?.title).toBe('Test Session');
    expect(result?.tokensInput).toBe(100);
    expect(result?.tokensOutput).toBe(200);
  });
});
