// session-input-helpers.test.ts — durable inbox CRUD 测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 7 SubTask 7.1
//
// 测试策略:
// - 用 createDbWithMigrations("file::memory:") 构造独立 in-memory SQLite
// - 直接测试 5 个 CRUD 函数（不依赖 SessionRunner）
// - 验证 pending → promoted/dropped 状态机
// - 验证 createdAt 升序排序
//
// 关联: packages/db/src/session-input-helpers.ts
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createDbWithMigrations,
  createSessionInput,
  getSessionInputPending,
  markSessionInputPromoted,
  markSessionInputDropped,
  listSessionInputBySession,
  type Database,
} from '../src';

/** 禁用 FK 约束（libsql client 默认启用 FK；测试不需先创建 session 行）。 */
async function disableFk(db: Database): Promise<void> {
  const client = (
    db as unknown as {
      readonly session: { readonly client: { execute(s: string): Promise<unknown> } };
    }
  ).session.client;
  await client.execute('PRAGMA foreign_keys = OFF');
}

describe('session-input-helpers (SubTask 7.1: durable inbox CRUD)', () => {
  let db: Database;

  beforeAll(async () => {
    db = await createDbWithMigrations('file::memory:');
    // 禁用 FK 约束：session_input.session_id REFERENCES session.id，
    // 测试 CRUD 时不需先创建 session 行（聚焦 session_input 表自身行为）
    await disableFk(db);
  });

  afterAll(() => {
    // 关闭底层 libsql client（与 drizzle-db-service.ts closeDb 同一模式）
    (db as unknown as { session: { client: { close(): void } } }).session.client.close();
  });

  // ── createSessionInput ──────────────────────────────────────────

  it('createSessionInput 创建 status=pending 的行', async () => {
    const row = await createSessionInput(db, {
      sessionId: 'sess-create',
      inputType: 'user',
      content: 'hello',
    });
    expect(row.sessionId).toBe('sess-create');
    expect(row.inputType).toBe('user');
    expect(row.content).toBe('hello');
    expect(row.status).toBe('pending');
    expect(row.promotedAt).toBeNull();
    expect(typeof row.id).toBe('string');
    expect(row.id.length).toBeGreaterThan(0);
    expect(typeof row.createdAt).toBe('number');
  });

  it('createSessionInput 支持 user/steer/queue 三种 inputType', async () => {
    const r1 = await createSessionInput(db, {
      sessionId: 'sess-types',
      inputType: 'user',
      content: 'u',
    });
    const r2 = await createSessionInput(db, {
      sessionId: 'sess-types',
      inputType: 'steer',
      content: 's',
    });
    const r3 = await createSessionInput(db, {
      sessionId: 'sess-types',
      inputType: 'queue',
      content: 'q',
    });
    expect(r1.inputType).toBe('user');
    expect(r2.inputType).toBe('steer');
    expect(r3.inputType).toBe('queue');
    expect(r1.status).toBe('pending');
    expect(r2.status).toBe('pending');
    expect(r3.status).toBe('pending');
  });

  // ── getSessionInputPending ──────────────────────────────────────

  it('getSessionInputPending 返回 pending 行，按 createdAt 升序', async () => {
    const r1 = await createSessionInput(db, {
      sessionId: 'sess-pending',
      inputType: 'user',
      content: 'first',
    });
    await new Promise((r) => setTimeout(r, 5));
    const r2 = await createSessionInput(db, {
      sessionId: 'sess-pending',
      inputType: 'steer',
      content: 'second',
    });
    await new Promise((r) => setTimeout(r, 5));
    const r3 = await createSessionInput(db, {
      sessionId: 'sess-pending',
      inputType: 'queue',
      content: 'third',
    });

    // 标记 r2 promoted, r3 dropped
    await markSessionInputPromoted(db, r2.id);
    await markSessionInputDropped(db, r3.id);

    const pending = await getSessionInputPending(db, 'sess-pending');
    expect(pending.length).toBe(1);
    expect(pending[0].id).toBe(r1.id);
    expect(pending[0].status).toBe('pending');
  });

  it('getSessionInputPending 对未知 session 返回空数组', async () => {
    const pending = await getSessionInputPending(db, 'sess-nonexistent');
    expect(pending).toEqual([]);
  });

  // ── markSessionInputPromoted ────────────────────────────────────

  it('markSessionInputPromoted 设置 status=promoted 并记录 promotedAt', async () => {
    const r = await createSessionInput(db, {
      sessionId: 'sess-prom',
      inputType: 'user',
      content: 'x',
    });
    expect(r.promotedAt).toBeNull();

    await markSessionInputPromoted(db, r.id);

    const all = await listSessionInputBySession(db, 'sess-prom');
    expect(all.length).toBe(1);
    expect(all[0].status).toBe('promoted');
    expect(all[0].promotedAt).not.toBeNull();
    expect(typeof all[0].promotedAt).toBe('number');
    expect(all[0].promotedAt!).toBeGreaterThan(0);
  });

  // ── markSessionInputDropped ─────────────────────────────────────

  it('markSessionInputDropped 设置 status=dropped，promotedAt 保持 null', async () => {
    const r = await createSessionInput(db, {
      sessionId: 'sess-drop',
      inputType: 'user',
      content: 'y',
    });

    await markSessionInputDropped(db, r.id);

    const all = await listSessionInputBySession(db, 'sess-drop');
    expect(all.length).toBe(1);
    expect(all[0].status).toBe('dropped');
    expect(all[0].promotedAt).toBeNull();
  });

  // ── listSessionInputBySession ───────────────────────────────────

  it('listSessionInputBySession 返回全部行（不区分 status），按 createdAt 升序', async () => {
    const r1 = await createSessionInput(db, {
      sessionId: 'sess-list',
      inputType: 'user',
      content: 'a',
    });
    await new Promise((r) => setTimeout(r, 5));
    const r2 = await createSessionInput(db, {
      sessionId: 'sess-list',
      inputType: 'steer',
      content: 'b',
    });
    await new Promise((r) => setTimeout(r, 5));
    const r3 = await createSessionInput(db, {
      sessionId: 'sess-list',
      inputType: 'queue',
      content: 'c',
    });

    await markSessionInputPromoted(db, r1.id);
    await markSessionInputDropped(db, r3.id);

    const all = await listSessionInputBySession(db, 'sess-list');
    expect(all.length).toBe(3);
    // 按 createdAt 升序
    expect(all[0].id).toBe(r1.id);
    expect(all[1].id).toBe(r2.id);
    expect(all[2].id).toBe(r3.id);
    // 各自 status
    expect(all[0].status).toBe('promoted');
    expect(all[1].status).toBe('pending');
    expect(all[2].status).toBe('dropped');
  });

  it('listSessionInputBySession 对未知 session 返回空数组', async () => {
    const all = await listSessionInputBySession(db, 'sess-nonexistent');
    expect(all).toEqual([]);
  });

  // ── 跨 session 隔离 ─────────────────────────────────────────────

  it('getSessionInputPending 跨 session 隔离（不混入其他 session 的 input）', async () => {
    await createSessionInput(db, { sessionId: 'sess-iso-a', inputType: 'user', content: 'a1' });
    await createSessionInput(db, { sessionId: 'sess-iso-b', inputType: 'user', content: 'b1' });

    const pa = await getSessionInputPending(db, 'sess-iso-a');
    const pb = await getSessionInputPending(db, 'sess-iso-b');
    expect(pa.length).toBe(1);
    expect(pb.length).toBe(1);
    expect(pa[0].content).toBe('a1');
    expect(pb[0].content).toBe('b1');
  });
});
