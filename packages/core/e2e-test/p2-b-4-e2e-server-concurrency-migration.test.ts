// p2-b-4-e2e-server-concurrency-migration.test.ts — P2-B-4 E2E 测试覆盖率提升
//
// 三组 E2E 场景（跨真实边界：网络 / 文件系统 / SQL）：
// 1. Server 模式 E2E：启动真实 HTTP server → fetch /api/health → 验证 200 + JSON
// 2. Subagent 并发 E2E：coordinator 编排 3 个并发子任务 → 验证全部完成 / 依赖拓扑 / 失败传播
// 3. 数据库迁移 E2E：内存 DB → runMigrations（从磁盘加载真实 SQL）→ 验证 28 张表全部建出

import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Ref } from 'effect';
import { sql } from 'drizzle-orm';
import { createServer } from '../src/http-server/server';
import { createDb, runMigrations } from '../src/database/init';
import {
  makeCoordinator,
  type SubTask,
  type SubTaskExecutor,
  type SubTaskResult,
} from '../src/subagent/coordinator';

describe('P2-B-4 E2E: Server mode', () => {
  it('start HTTP server -> GET /api/health -> 200 + {status:ok}', async () => {
    const server = createServer(Layer.empty as never, { hostname: '127.0.0.1', port: 0 });
    await server.start();
    try {
      const res = await fetch(`${server.url()}/api/health`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; timestamp: number; version: string };
      expect(body.status).toBe('ok');
      expect(typeof body.timestamp).toBe('number');
      expect(body.version).toBeDefined();
    } finally {
      await server.stop();
    }
  });

  it('no password -> /api/health passthrough without auth', async () => {
    const server = createServer(Layer.empty as never, { hostname: '127.0.0.1', port: 0 });
    await server.start();
    try {
      const res = await fetch(`${server.url()}/api/health`);
      expect(res.status).toBe(200);
    } finally {
      await server.stop();
    }
  });

  it('password set + no Authorization header -> 401', async () => {
    const server = createServer(Layer.empty as never, { hostname: '127.0.0.1', port: 0, password: 's3cret' });
    await server.start();
    try {
      const res = await fetch(`${server.url()}/api/health`);
      expect(res.status).toBe(401);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Unauthorized');
    } finally {
      await server.stop();
    }
  });

  it('password set + correct Basic Auth -> 200', async () => {
    const server = createServer(Layer.empty as never, { hostname: '127.0.0.1', port: 0, password: 's3cret' });
    await server.start();
    try {
      const creds = Buffer.from('user:s3cret').toString('base64');
      const res = await fetch(`${server.url()}/api/health`, { headers: { Authorization: `Basic ${creds}` } });
      expect(res.status).toBe(200);
    } finally {
      await server.stop();
    }
  });

  it('unknown route -> 404', async () => {
    const server = createServer(Layer.empty as never, { hostname: '127.0.0.1', port: 0 });
    await server.start();
    try {
      const res = await fetch(`${server.url()}/api/nonexistent`);
      expect(res.status).toBe(404);
    } finally {
      await server.stop();
    }
  });

  it('server.url() returns valid reachable http URL', async () => {
    const server = createServer(Layer.empty as never, { hostname: '127.0.0.1', port: 0 });
    await server.start();
    try {
      const url = server.url();
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(server.port()).toBeGreaterThan(0);
    } finally {
      await server.stop();
    }
  });
});
// ============================================================================
// 2. Subagent 并发 E2E — coordinator 编排多子任务
// ============================================================================

describe('P2-B-4 E2E: Subagent concurrency', () => {
  it('orchestrate 3 concurrent subtasks -> all success', async () => {
    const completed = Effect.runSync(Ref.make<string[]>([]));
    const executor: SubTaskExecutor = {
      execute: (st: SubTask) =>
        Effect.gen(function* () {
          yield* Effect.sleep(10);
          yield* Ref.update(completed, (arr) => [...arr, st.id]);
          const result: SubTaskResult = {
            subTaskId: st.id,
            status: 'success',
            output: `done-${st.id}`,
          };
          return result;
        }),
    };
    const coordinator = makeCoordinator({ executor, maxConcurrency: 3 });
    const subTasks: ReadonlyArray<SubTask> = [
      { id: 'task-a', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
      { id: 'task-b', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      { id: 'task-c', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
    ];
    const results = await Effect.runPromise(coordinator.schedule(subTasks) as never);
    expect(results.length).toBe(3);
    for (const r of results) {
      expect(r.status).toBe('success');
    }
    const done = Effect.runSync(Ref.get(completed));
    expect([...done].sort()).toEqual(['task-a', 'task-b', 'task-c']);
  });

  it('3 subtasks with dependency topology (L0 -> L1 -> L2) -> layered order', async () => {
    const order = Effect.runSync(Ref.make<string[]>([]));
    const executor: SubTaskExecutor = {
      execute: (st: SubTask) =>
        Effect.gen(function* () {
          yield* Ref.update(order, (arr) => [...arr, st.id]);
          const result: SubTaskResult = {
            subTaskId: st.id,
            status: 'success',
            output: st.id,
          };
          return result;
        }),
    };
    const coordinator = makeCoordinator({ executor, maxConcurrency: 3 });
    const subTasks: ReadonlyArray<SubTask> = [
      { id: 'L0', goal: 'root', assignedAgentId: 'a1', dependsOn: [] },
      { id: 'L1', goal: 'mid', assignedAgentId: 'a1', dependsOn: ['L0'] },
      { id: 'L2', goal: 'leaf', assignedAgentId: 'a1', dependsOn: ['L1'] },
    ];
    const results = await Effect.runPromise(coordinator.schedule(subTasks) as never);
    expect(results.length).toBe(3);
    for (const r of results) expect(r.status).toBe('success');
    const seq = Effect.runSync(Ref.get(order));
    expect(seq).toEqual(['L0', 'L1', 'L2']);
  });

  it('3 concurrent subtasks, 1 fails -> failure marked, others succeed', async () => {
    const executor: SubTaskExecutor = {
      execute: (st: SubTask) =>
        Effect.gen(function* () {
          const result: SubTaskResult =
            st.id === 'task-b'
              ? { subTaskId: st.id, status: 'failure', error: 'forced' }
              : { subTaskId: st.id, status: 'success', output: st.id };
          return result;
        }),
    };
    const coordinator = makeCoordinator({ executor, maxConcurrency: 3 });
    const subTasks: ReadonlyArray<SubTask> = [
      { id: 'task-a', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
      { id: 'task-b', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      { id: 'task-c', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
    ];
    const results = await Effect.runPromise(coordinator.schedule(subTasks) as never);
    expect(results.length).toBe(3);
    const byId = new Map(results.map((r) => [r.subTaskId, r]));
    expect(byId.get('task-a')!.status).toBe('success');
    expect(byId.get('task-b')!.status).toBe('failure');
    expect(byId.get('task-c')!.status).toBe('success');
  });
});
// ============================================================================
// 3. 数据库迁移 E2E — 真实 SQL 文件加载到内存 SQLite
// ============================================================================

describe('P2-B-4 E2E: Database migration', () => {
  it('in-memory DB -> runMigrations -> success + appliedCount > 0', async () => {
    const db = createDb('file::memory:');
    const result = await runMigrations(db);
    expect(result.success).toBe(true);
    expect(result.appliedCount).toBeGreaterThan(0);
  });

  it('after migration, sqlite_master contains all 28 business tables', async () => {
    const db = createDb('file::memory:');
    await runMigrations(db);
    const rows = await db.all<{ name: string }>(
      sql`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`,
    );
    const tableNames = rows.map((r) => r.name).filter(Boolean);
    expect(tableNames.length).toBeGreaterThanOrEqual(28);
    expect(tableNames).toContain('session');
    expect(tableNames).toContain('session_message');
    expect(tableNames).toContain('provider');
    expect(tableNames).toContain('tool');
    expect(tableNames).toContain('config');
    expect(tableNames).toContain('memory');
  });

  it('after migration, session table has id column', async () => {
    const db = createDb('file::memory:');
    await runMigrations(db);
    const rows = await db.all<{ name: string }>(
      sql`SELECT name FROM pragma_table_info('session')`,
    );
    const columns = rows.map((r) => r.name).filter(Boolean);
    expect(columns).toContain('id');
  });

  it('re-running migrations is idempotent (no error, table count stable)', async () => {
    const db = createDb('file::memory:');
    const r1 = await runMigrations(db);
    expect(r1.success).toBe(true);
    const r2 = await runMigrations(db);
    expect(r2.success).toBe(true);
    const rows = await db.all<{ c: number }>(
      sql`SELECT count(*) as c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`,
    );
    const count = Number(rows[0]?.c ?? 0);
    expect(count).toBeGreaterThanOrEqual(28);
  });
});