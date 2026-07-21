/**
 * Plan Mode V2 — PlanStore 持久化部分。
 *
 * 原始文件含 tier/phase/PewterLedger/tool-allowlist 等增强抽象，
 * 但这些增强未接入 V2 生产路径（SessionRunner 自带 plan mode 逻辑），
 * 属于未实现的投机性抽象。本文件仅保留 PlanStore 持久化核心：
 * loadPlan/savePlan/listPlans/deletePlan/PlanRecord/PlanPersistenceError/getPlansDir。
 *
 * Plan 持久化使用 JSON 文件到 ~/.codepilot/plans/，不修改 DB schema。
 */
import { Effect, Schema } from 'effect';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises';

// ============================================================================
// Plan 持久化（JSON 文件到 ~/.codepilot/plans/，不修改 DB schema）
// ============================================================================

const ENV_PLANS_DIR = 'CODEPILOT_PLANS_DIR';

/** Plan 记录结构（持久化到 JSON 文件）。 */
export class PlanRecord extends Schema.Class<PlanRecord>('PlanRecord')({
  id: Schema.String,
  goal: Schema.String,
  phase: Schema.Literal('discover', 'define', 'design', 'decide', 'declare'),
  content: Schema.String,
  variant: Schema.Literal('trim', 'cut', 'cap', 'none'),
  originalLength: Schema.Number,
  finalLength: Schema.Number,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}) {}

/** Plan 持久化错误。 */
export class PlanPersistenceError extends Schema.TaggedError<PlanPersistenceError>()(
  'PlanPersistenceError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/** 解析 plans 目录（env 优先，默认 ~/.codepilot/plans/）。 */
export function getPlansDir(): string {
  return process.env[ENV_PLANS_DIR] ?? join(homedir(), '.codepilot', 'plans');
}

function ensureDir(dir: string): Effect.Effect<void, PlanPersistenceError> {
  return Effect.tryPromise({
    try: () => mkdir(dir, { recursive: true }),
    catch: (e) =>
      new PlanPersistenceError({ message: `Failed to ensure plans dir: ${dir}`, cause: e }),
  });
}

function planPath(dir: string, id: string): string {
  // 简单 sanitize：仅允许字母数字-_，其余替换为 _（防路径穿越）
  const safe = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(dir, `${safe}.json`);
}

/** 保存 plan 到 JSON 文件（覆盖式）。 */
export function savePlan(record: PlanRecord): Effect.Effect<PlanRecord, PlanPersistenceError> {
  return Effect.gen(function* () {
    const dir = getPlansDir();
    yield* ensureDir(dir);
    const path = planPath(dir, record.id);
    const json = JSON.stringify(record, null, 2);
    yield* Effect.tryPromise({
      try: () => writeFile(path, json, 'utf8'),
      catch: (e) =>
        new PlanPersistenceError({ message: `Failed to write plan: ${path}`, cause: e }),
    });
    return record;
  });
}

/** 加载 plan by id。 */
export function loadPlan(id: string): Effect.Effect<PlanRecord, PlanPersistenceError> {
  return Effect.gen(function* () {
    const dir = getPlansDir();
    const path = planPath(dir, id);
    const json = yield* Effect.tryPromise({
      try: () => readFile(path, 'utf8'),
      catch: (e) => new PlanPersistenceError({ message: `Failed to read plan: ${path}`, cause: e }),
    });
    const parsed = yield* Schema.decodeUnknown(PlanRecord)(JSON.parse(json)).pipe(
      Effect.mapError(
        (e) => new PlanPersistenceError({ message: `Invalid plan record at ${path}`, cause: e }),
      ),
    );
    return parsed;
  });
}

/** 列出所有 plan（按 updatedAt 降序）。 */
export function listPlans(): Effect.Effect<ReadonlyArray<PlanRecord>, PlanPersistenceError> {
  return Effect.gen(function* () {
    const dir = getPlansDir();
    yield* ensureDir(dir);
    const files = yield* Effect.tryPromise({
      try: () => readdir(dir),
      catch: (e) =>
        new PlanPersistenceError({ message: `Failed to read plans dir: ${dir}`, cause: e }),
    });
    const records: PlanRecord[] = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const path = join(dir, f);
      // 读取 + JSON.parse + Schema decode 任意一步失败均跳过该文件（容错）
      const parsed = yield* Effect.gen(function* () {
        const json = yield* Effect.tryPromise({
          try: () => readFile(path, 'utf8'),
          catch: () => null as string | null,
        });
        if (!json) return null;
        const raw = yield* Effect.try({
          try: () => JSON.parse(json) as unknown,
          catch: () => null as unknown,
        });
        if (raw === null) return null;
        return yield* Schema.decodeUnknown(PlanRecord)(raw).pipe(
          Effect.mapError(() => null as PlanRecord | null),
          Effect.catchAll(() => Effect.succeed(null as PlanRecord | null)),
        );
      }).pipe(
        Effect.mapError(() => null as PlanRecord | null),
        Effect.catchAll(() => Effect.succeed(null as PlanRecord | null)),
      );
      if (parsed !== null) records.push(parsed);
    }
    records.sort((a, b) => b.updatedAt - a.updatedAt);
    return records;
  });
}

/** 删除 plan by id。 */
export function deletePlan(id: string): Effect.Effect<void, PlanPersistenceError> {
  return Effect.gen(function* () {
    const dir = getPlansDir();
    const path = planPath(dir, id);
    yield* Effect.tryPromise({
      try: () => unlink(path),
      catch: (e) =>
        new PlanPersistenceError({ message: `Failed to delete plan: ${path}`, cause: e }),
    });
  });
}
