/**
 * SessionSnapshots.restore 单元测试（Task P0-7）。
 *
 * 覆盖：
 * - Live 版本 restore：capture 后返回最近快照、无快照返回 null、多次 capture 返回最新
 * - Persistent 版本 restore：文件不存在返回 null、JSON 损坏报 SnapshotError、持久化往返
 * - sessionId 路径遍历防护
 * - 并发安全（多次 restore 返回相同结果）
 *
 * 测试策略：
 * - Live 版本用 SessionSnapshotsLive（R=never）
 * - Persistent 版本用 makeSessionSnapshotsPersistentLive({ baseDir: 临时目录 })（R=SessionStore）
 * - 临时目录用 node:os.tmpdir() + node:fs.mkdtemp，afterAll 清理
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { Effect, Layer } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import {
  SessionSnapshots,
  SessionSnapshotsLive,
  makeSessionSnapshotsPersistentLive,
  SnapshotError,
} from '../snapshot';
import { SessionStoreTestLive } from '../store';

// ============================================================================
// 辅助：临时目录管理
// ============================================================================

let tmpDir: string;

beforeAll(async () => {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'codepilot-snapshot-test-'));
});

afterAll(async () => {
  if (tmpDir) {
    await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

/** 运行 Effect 并提供 SessionSnapshotsLive（Live 版本测试用）。 */
const runLive = <A, E>(effect: Effect.Effect<A, E, SessionSnapshots>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(SessionSnapshotsLive)) as Effect.Effect<A, E, never>,
  );

/** 运行 Effect 并提供 Persistent Live + SessionStoreTestLive（Persistent 版本测试用）。
 *
 * 注意：必须用 Layer.provide 把 SessionStoreTestLive 注入 PersistentLive 的 R 通道，
 * 不能用 Layer.mergeAll — mergeAll 不会自动把后者的输出作为前者的输入（各自独立 build）。
 */
const runPersistent = <A, E>(
  effect: Effect.Effect<A, E, SessionSnapshots>,
  baseDir: string = tmpDir,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.provide(makeSessionSnapshotsPersistentLive({ baseDir }), SessionStoreTestLive),
      ),
    ) as Effect.Effect<A, E, never>,
  );

// ============================================================================
// Live 版本 restore 测试
// ============================================================================

describe('SessionSnapshotsLive.restore', () => {
  it('capture 后 restore 返回最近快照', async () => {
    const snap = await runLive(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        yield* svc.capture('sess-live-1', 1, 100);
        return yield* svc.restore('sess-live-1');
      }),
    );
    expect(snap).not.toBeNull();
    expect(snap!.sessionId).toBe('sess-live-1');
    expect(snap!.turnId).toBe(1);
    expect(snap!.epochId).toBe(100);
  });

  it('无快照时 restore 返回 null', async () => {
    const snap = await runLive(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        return yield* svc.restore('sess-nonexistent');
      }),
    );
    expect(snap).toBeNull();
  });

  it('多次 capture 后 restore 返回最新快照（turnId 最大）', async () => {
    const snap = await runLive(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        yield* svc.capture('sess-live-3', 1, 200);
        yield* svc.capture('sess-live-3', 2, 201);
        yield* svc.capture('sess-live-3', 3, 202);
        return yield* svc.restore('sess-live-3');
      }),
    );
    expect(snap).not.toBeNull();
    expect(snap!.turnId).toBe(3);
    expect(snap!.epochId).toBe(202);
  });

  it('同 turnId 重复 capture 后 restore 返回覆盖后的快照', async () => {
    const snap = await runLive(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        yield* svc.capture('sess-live-4', 1, 300);
        yield* svc.capture('sess-live-4', 1, 301); // 同 turnId，覆盖 epochId
        return yield* svc.restore('sess-live-4');
      }),
    );
    expect(snap).not.toBeNull();
    expect(snap!.turnId).toBe(1);
    expect(snap!.epochId).toBe(301); // 覆盖后的值
  });
});

// ============================================================================
// Persistent 版本 restore 测试
// ============================================================================

describe('SessionSnapshotsPersistentLive.restore', () => {
  it('文件不存在时 restore 返回 null', async () => {
    const snap = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        return yield* svc.restore('sess-no-file');
      }),
    );
    expect(snap).toBeNull();
  });

  it('capture 后 restore 返回相同快照（持久化往返）', async () => {
    const snap = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        const captured = yield* svc.capture('sess-persist-1', 5, 999);
        const restored = yield* svc.restore('sess-persist-1');
        return { captured, restored };
      }),
    );
    expect(snap.restored).not.toBeNull();
    expect(snap.restored!.sessionId).toBe('sess-persist-1');
    expect(snap.restored!.turnId).toBe(5);
    expect(snap.restored!.epochId).toBe(999);
    expect(snap.restored!.capturedAt).toBe(snap.captured.capturedAt);
  });

  it('JSON 损坏时 restore 报 SnapshotError', async () => {
    // 手动写入损坏的 JSON 文件
    const corruptDir = nodePath.join(tmpDir, 'corrupt');
    await nodeFs.mkdir(corruptDir, { recursive: true });
    const corruptFile = nodePath.join(corruptDir, 'sess-corrupt.json');
    await nodeFs.writeFile(corruptFile, '{ invalid json content', 'utf-8');

    const result = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        return yield* Effect.either(svc.restore('sess-corrupt'));
      }),
      corruptDir,
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(SnapshotError);
      expect(result.left.message).toContain('JSON parse failed');
    }
  });

  it('JSON 缺少必需字段时 restore 报 SnapshotError', async () => {
    const missingFieldDir = nodePath.join(tmpDir, 'missing-field');
    await nodeFs.mkdir(missingFieldDir, { recursive: true });
    const missingFieldFile = nodePath.join(missingFieldDir, 'sess-missing.json');
    // 缺少 turnId 字段
    await nodeFs.writeFile(
      missingFieldFile,
      JSON.stringify({ sessionId: 'sess-missing' }),
      'utf-8',
    );

    const result = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        return yield* Effect.either(svc.restore('sess-missing'));
      }),
      missingFieldDir,
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(SnapshotError);
      expect(result.left.message).toContain('missing required fields');
    }
  });

  it('sessionId 含路径分隔符时 restore 报 SnapshotError（路径遍历防护）', async () => {
    const result = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        return yield* Effect.either(svc.restore('../etc/passwd'));
      }),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(SnapshotError);
      expect(result.left.message).toContain('Invalid sessionId');
    }
  });

  it('sessionId 含点号时 restore 报 SnapshotError', async () => {
    const result = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        return yield* Effect.either(svc.restore('sess.with.dots'));
      }),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(SnapshotError);
    }
  });

  it('并发 restore 返回相同结果（read-only 安全）', async () => {
    // 先 capture 一个快照
    await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        yield* svc.capture('sess-concurrent', 1, 500);
      }),
    );

    // 并发调用 3 次 restore
    const results = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        const [r1, r2, r3] = yield* Effect.all([
          svc.restore('sess-concurrent'),
          svc.restore('sess-concurrent'),
          svc.restore('sess-concurrent'),
        ]);
        return [r1, r2, r3];
      }),
    );
    expect(results[0]).not.toBeNull();
    expect(results[1]).not.toBeNull();
    expect(results[2]).not.toBeNull();
    // 三次结果相同（read-only）
    expect(results[0]!.turnId).toBe(results[1]!.turnId);
    expect(results[1]!.turnId).toBe(results[2]!.turnId);
    expect(results[0]!.capturedAt).toBe(results[1]!.capturedAt);
  });

  it('跨 Layer 实例 restore（模拟进程重启）', async () => {
    // 用第一个 Layer 实例 capture
    const restartDir = nodePath.join(tmpDir, 'restart');
    await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        yield* svc.capture('sess-restart', 7, 777);
      }),
      restartDir,
    );

    // 用新的 Layer 实例 restore（模拟进程重启，内存 Map 丢失）
    const restored = await runPersistent(
      Effect.gen(function* () {
        const svc = yield* SessionSnapshots;
        return yield* svc.restore('sess-restart');
      }),
      restartDir,
    );
    expect(restored).not.toBeNull();
    expect(restored!.sessionId).toBe('sess-restart');
    expect(restored!.turnId).toBe(7);
    expect(restored!.epochId).toBe(777);
  });
});
