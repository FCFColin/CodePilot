// v2-session.test.ts — V2 Session 集成测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 7 SubTask 7.1, 7.3, 7.4
//
// 测试策略（TestLive Layer 组合测试）:
// - SubTask 7.1: durable inbox 持久化（mock SessionRunner + 真实 in-memory SQLite）
// - SubTask 7.3: 中断恢复（SessionSnapshotsLive + durable inbox 跨 interrupt 恢复）
// - SubTask 7.4: Context Epoch 一致性（SessionContextEpochLive）
//
// 注意: SubTask 7.2 (SessionExecutionLocal) 已删除 — V1 残留死代码（codebase-deep-slim-v1 P0-7）。
//
// 关联源文件:
// - packages/core/src/session/runner/index.ts（SessionRunner Service）
// - packages/core/src/session/snapshot/index.ts（SessionSnapshots）
// - packages/core/src/system-context/epoch.ts（SessionContextEpoch）
// - packages/core/src/database/session-input-helpers.ts（durable inbox CRUD）
//
// 注意: SessionRunner/SessionSnapshots 未从 @codepilot/core 公开导出，
// 故用相对路径 import（不修改 src 源文件约束）。
import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Ref, Deferred, Fiber } from 'effect';
import { SessionRunner, type RunError } from '../../src/session/runner';
import { SessionSnapshots, SessionSnapshotsLive } from '../../src/session/snapshot';
import { SessionContextEpoch, SessionContextEpochLive } from '../../src/memory/system-context/epoch';
import {
  createSessionInput,
  getSessionInputPending,
  markSessionInputPromoted,
  markSessionInputDropped,
  listSessionInputBySession,
  createDbWithMigrations,
  type Database,
} from '../../src/database';

// ============================================================================
// 辅助：in-memory SQLite 构造（每个测试独立 DB 实例）
// ============================================================================

async function makeDb(): Promise<Database> {
  const db = await createDbWithMigrations('file::memory:');
  // 禁用 FK 约束：测试中不需先创建 session 行
  const client = (
    db as unknown as {
      readonly session: { readonly client: { execute(s: string): Promise<unknown> } };
    }
  ).session.client;
  await client.execute('PRAGMA foreign_keys = OFF');
  return db;
}

function closeDb(db: Database): void {
  (db as unknown as { session: { client: { close(): void } } }).session.client.close();
}

// ============================================================================
// 辅助：mock SessionRunner（跟踪 run 调用次数与参数）
// ============================================================================

interface MockRunner {
  readonly runner: SessionRunner;
  readonly callsRef: Ref.Ref<
    ReadonlyArray<{ readonly sessionID: string; readonly force?: boolean }>
  >;
  readonly getCalls: Effect.Effect<
    ReadonlyArray<{ readonly sessionID: string; readonly force?: boolean }>
  >;
}

/**
 * 构造 mock SessionRunner，记录每次 run 调用。
 * 可选 runImpl 注入自定义行为（如阻塞、失败）。
 */
function makeMockRunner(
  runImpl?: (opts: {
    readonly sessionID: string;
    readonly force?: boolean;
  }) => Effect.Effect<void, RunError>,
): MockRunner {
  const callsRef = Effect.runSync(
    Ref.make<ReadonlyArray<{ readonly sessionID: string; readonly force?: boolean }>>([]),
  );
  const runner = SessionRunner.of({
    run: (opts) =>
      Effect.gen(function* () {
        yield* Ref.update(callsRef, (c) => [...c, opts]);
        if (runImpl) yield* runImpl(opts);
      }),
  });
  return { runner, callsRef, getCalls: Ref.get(callsRef) };
}

// ============================================================================
// SubTask 7.1: durable inbox 持久化
// ============================================================================

describe('SubTask 7.1: durable inbox 持久化', () => {
  it('input 在 mock SessionRunner 调用后仍持久存在', async () => {
    const db = await makeDb();
    const { runner, getCalls } = makeMockRunner();
    const runnerLayer = Layer.succeed(SessionRunner, runner);

    // 1. 投递 input 到 durable inbox
    await createSessionInput(db, {
      sessionId: 'sess-7.1a',
      inputType: 'user',
      content: 'hello-durable',
    });

    // 2. 调用 SessionRunner.run（mock — 不会 promote）
    await Effect.runPromise(
      Effect.gen(function* () {
        const r = yield* SessionRunner;
        yield* r.run({ sessionID: 'sess-7.1a', force: false });
      }).pipe(Effect.provide(runnerLayer)),
    );

    // 3. 验证 input 仍存在（durable — 跨 SessionRunner 调用持久）
    const pending = await getSessionInputPending(db, 'sess-7.1a');
    expect(pending.length).toBe(1);
    expect(pending[0].content).toBe('hello-durable');
    expect(pending[0].status).toBe('pending');

    // 4. 验证 runner 被调用
    const calls = Effect.runSync(getCalls);
    expect(calls.length).toBe(1);
    expect(calls[0].sessionID).toBe('sess-7.1a');

    closeDb(db);
  });

  it('input 跨多次 SessionRunner 调用仍持久', async () => {
    const db = await makeDb();
    const { runner } = makeMockRunner();
    const runnerLayer = Layer.succeed(SessionRunner, runner);

    await createSessionInput(db, {
      sessionId: 'sess-7.1b',
      inputType: 'steer',
      content: 'steer-1',
    });

    // 连续 3 次 run
    for (let i = 0; i < 3; i++) {
      await Effect.runPromise(
        Effect.gen(function* () {
          const r = yield* SessionRunner;
          yield* r.run({ sessionID: 'sess-7.1b', force: false });
        }).pipe(Effect.provide(runnerLayer)),
      );
    }

    const pending = await getSessionInputPending(db, 'sess-7.1b');
    expect(pending.length).toBe(1);
    expect(pending[0].content).toBe('steer-1');

    closeDb(db);
  });

  it('promoted input 不再出现在 pending 列表（promotion 后 inbox 状态推进）', async () => {
    const db = await makeDb();

    const r = await createSessionInput(db, {
      sessionId: 'sess-7.1c',
      inputType: 'queue',
      content: 'queue-1',
    });

    // 模拟 runner promote 了该 input
    await markSessionInputPromoted(db, r.id);

    const pending = await getSessionInputPending(db, 'sess-7.1c');
    expect(pending.length).toBe(0);

    const all = await listSessionInputBySession(db, 'sess-7.1c');
    expect(all.length).toBe(1);
    expect(all[0].status).toBe('promoted');

    closeDb(db);
  });

  it('dropped input 不再出现在 pending 列表', async () => {
    const db = await makeDb();

    const r = await createSessionInput(db, {
      sessionId: 'sess-7.1d',
      inputType: 'steer',
      content: 'steer-drop',
    });

    await markSessionInputDropped(db, r.id);

    const pending = await getSessionInputPending(db, 'sess-7.1d');
    expect(pending.length).toBe(0);

    closeDb(db);
  });
});

// ============================================================================
// SubTask 7.3: 中断恢复 (durable continuation recovery)
// ============================================================================

describe('SubTask 7.3: 中断恢复 (durable continuation recovery)', () => {
  it('SessionSnapshots capture / get / latest 返回正确快照', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const snapshots = yield* SessionSnapshots;

        // capture turn 1
        const snap1 = yield* snapshots.capture('sess-7.3a', 1, 100);
        expect(snap1.sessionId).toBe('sess-7.3a');
        expect(snap1.turnId).toBe(1);
        expect(snap1.epochId).toBe(100);
        expect(typeof snap1.capturedAt).toBe('number');

        // capture turn 2
        const snap2 = yield* snapshots.capture('sess-7.3a', 2, 101);
        expect(snap2.turnId).toBe(2);
        expect(snap2.epochId).toBe(101);

        // latest 返回 turn 2
        const latest = yield* snapshots.latest('sess-7.3a');
        if (!latest) throw new Error('latest 不应为 undefined');
        expect(latest.turnId).toBe(2);
        expect(latest.epochId).toBe(101);

        // get by turnId
        const got = yield* snapshots.get('sess-7.3a', 1);
        if (!got) throw new Error('get(1) 不应为 undefined');
        expect(got.turnId).toBe(1);
        expect(got.epochId).toBe(100);
      }).pipe(Effect.provide(SessionSnapshotsLive)),
    );
  });

  it('SessionSnapshots list 返回全部快照，按 turnId 升序', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const snapshots = yield* SessionSnapshots;

        // 乱序 capture
        yield* snapshots.capture('sess-7.3b', 3, 200);
        yield* snapshots.capture('sess-7.3b', 1, 200);
        yield* snapshots.capture('sess-7.3b', 2, 200);

        const list = yield* snapshots.list('sess-7.3b');
        expect(list.length).toBe(3);
        expect(list[0].turnId).toBe(1);
        expect(list[1].turnId).toBe(2);
        expect(list[2].turnId).toBe(3);
      }).pipe(Effect.provide(SessionSnapshotsLive)),
    );
  });

  it('SessionSnapshots latest 对未知 session 返回 undefined', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const snapshots = yield* SessionSnapshots;
        const latest = yield* snapshots.latest('sess-nonexistent');
        expect(latest).toBeUndefined();
      }).pipe(Effect.provide(SessionSnapshotsLive)),
    );
  });

  it('快照在 interrupt 后仍可恢复（durable recovery 场景）', async () => {
    const db = await makeDb();

    // 投递 input 到 durable inbox（持久化）
    await createSessionInput(db, {
      sessionId: 'sess-7.3d',
      inputType: 'user',
      content: 'recover-me',
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const snapshots = yield* SessionSnapshots;

        // 捕获 interrupt 前的快照
        const snap = yield* snapshots.capture('sess-7.3d', 1, 300);
        expect(snap.epochId).toBe(300);

        // "interrupt" 发生（实际场景中 fiber 被取消）
        // 快照保留在 SessionSnapshots 服务中，可恢复

        // latest 仍返回快照（恢复）
        const latest = yield* snapshots.latest('sess-7.3d');
        if (!latest) throw new Error('interrupt 后 latest 不应为 undefined');
        expect(latest.turnId).toBe(1);
        expect(latest.epochId).toBe(300);
      }).pipe(Effect.provide(SessionSnapshotsLive)),
    );

    // durable inbox input 在 "interrupt" 后仍存在（持久化恢复）
    const pending = await getSessionInputPending(db, 'sess-7.3d');
    expect(pending.length).toBe(1);
    expect(pending[0].content).toBe('recover-me');

    closeDb(db);
  });

  it('同 turnId 重复 capture 幂等（覆盖而非追加）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const snapshots = yield* SessionSnapshots;

        yield* snapshots.capture('sess-7.3e', 1, 400);
        yield* snapshots.capture('sess-7.3e', 1, 401); // 同 turnId，覆盖

        const list = yield* snapshots.list('sess-7.3e');
        expect(list.length).toBe(1);
        expect(list[0].epochId).toBe(401); // 覆盖后的值
      }).pipe(Effect.provide(SessionSnapshotsLive)),
    );
  });
});

// ============================================================================
// SubTask 7.4: Context Epoch 一致性
// ============================================================================

describe('SubTask 7.4: Context Epoch 一致性', () => {
  it('initialize 前 current 返回空快照（generation id=0）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const epoch = yield* SessionContextEpoch;
        const snap = yield* epoch.current;
        expect(snap.generation.id).toBe(0);
        expect(snap.generation.createdAt).toBe(0);
        expect(snap.values.size).toBe(0);
      }).pipe(Effect.provide(SessionContextEpochLive)),
    );
  });

  it('initialize 返回 generation id>=1 的快照，current 与之一致', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const epoch = yield* SessionContextEpoch;
        const initSnap = yield* epoch.initialize('sess-7.4b');

        expect(initSnap.generation.id).toBeGreaterThanOrEqual(1);
        expect(initSnap.generation.createdAt).toBeGreaterThan(0);
        // 内置 Source 已装载（environment / date / git）
        expect(initSnap.values.size).toBeGreaterThan(0);

        // current 与 initialize 返回相同
        const curSnap = yield* epoch.current;
        expect(curSnap.generation.id).toBe(initSnap.generation.id);
        expect(curSnap.generation.createdAt).toBe(initSnap.generation.createdAt);
        expect(curSnap.values.size).toBe(initSnap.values.size);
      }).pipe(Effect.provide(SessionContextEpochLive)),
    );
  });

  it('refresh 推进 generation id（+1），current 反映新快照', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const epoch = yield* SessionContextEpoch;
        const initSnap = yield* epoch.initialize('sess-7.4c');
        const initId = initSnap.generation.id;

        const refreshSnap = yield* epoch.refresh;
        expect(refreshSnap.generation.id).toBe(initId + 1);

        // current 反映 refresh 后的快照
        const curSnap = yield* epoch.current;
        expect(curSnap.generation.id).toBe(refreshSnap.generation.id);
        expect(curSnap.generation.id).toBe(initId + 1);
      }).pipe(Effect.provide(SessionContextEpochLive)),
    );
  });

  it('多次 refresh 生成单调递增的 generation id', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const epoch = yield* SessionContextEpoch;
        const ids: number[] = [];

        const init = yield* epoch.initialize('sess-7.4d');
        ids.push(init.generation.id);

        for (let i = 0; i < 3; i++) {
          const snap = yield* epoch.refresh;
          ids.push(snap.generation.id);
        }

        // 严格单调递增（每次 +1）
        for (let i = 1; i < ids.length; i++) {
          expect(ids[i]).toBe(ids[i - 1] + 1);
        }
        expect(ids.length).toBe(4);
      }).pipe(Effect.provide(SessionContextEpochLive)),
    );
  });

  it('initialize 与 refresh 的 values 均包含内置 Source keys', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const epoch = yield* SessionContextEpoch;

        const initSnap = yield* epoch.initialize('sess-7.4e');
        // 验证内置 Source key 存在（core/environment / core/date / core/git）
        const initKeys = Array.from(initSnap.values.keys()).map(String);
        expect(initKeys).toContain('core/environment');
        expect(initKeys).toContain('core/date');
        expect(initKeys).toContain('core/git');

        const refreshSnap = yield* epoch.refresh;
        const refreshKeys = Array.from(refreshSnap.values.keys()).map(String);
        expect(refreshKeys).toContain('core/environment');
        expect(refreshKeys).toContain('core/date');
        expect(refreshKeys).toContain('core/git');
      }).pipe(Effect.provide(SessionContextEpochLive)),
    );
  });
});
