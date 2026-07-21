/**
 * Plan Mode V2 — PlanStore 持久化单元测试。
 *
 * 仅覆盖 Plan 持久化（savePlan / loadPlan / listPlans / deletePlan / getPlansDir）。
 * 原始测试覆盖的 tier/phase/PewterLedger/tool-allowlist 等增强部分已删除。
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  savePlan,
  loadPlan,
  listPlans,
  deletePlan,
  getPlansDir,
  PlanRecord,
  PlanPersistenceError,
} from '../plan-mode-v2';

// ============================================================================
// 测试辅助：env var 隔离
// ============================================================================

const ENV_KEYS = ['CODEPILOT_PLANS_DIR'] as const;

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = savedEnv[k];
    }
  }
});

// ============================================================================
// Plan 持久化（JSON 文件到 ~/.codepilot/plans/）
// ============================================================================

describe('Plan 持久化（JSON 文件到 ~/.codepilot/plans/）', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'codepilot-plans-test-'));
    process.env.CODEPILOT_PLANS_DIR = tempDir;
  });

  afterEach(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  const makeRecord = (id: string, overrides: Partial<PlanRecord> = {}): PlanRecord => ({
    id,
    goal: 'test goal',
    phase: 'declare',
    content: 'plan content',
    variant: 'none',
    originalLength: 12,
    finalLength: 12,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  });

  it('savePlan 写入 JSON 文件并可被 loadPlan 读取', async () => {
    const rec = makeRecord('plan-1');
    const saved = await Effect.runPromise(savePlan(rec));
    expect(saved.id).toBe('plan-1');
    const loaded = await Effect.runPromise(loadPlan('plan-1'));
    expect(loaded.id).toBe('plan-1');
    expect(loaded.goal).toBe('test goal');
    expect(loaded.phase).toBe('declare');
  });

  it('loadPlan 不存在的 id 抛出 PlanPersistenceError', async () => {
    const result = await Effect.runPromise(loadPlan('nonexistent').pipe(Effect.either));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(PlanPersistenceError);
    }
  });

  it('listPlans 返回所有 plan 并按 updatedAt 降序', async () => {
    await Effect.runPromise(savePlan(makeRecord('old', { updatedAt: 1700000000000 })));
    await Effect.runPromise(savePlan(makeRecord('new', { updatedAt: 1800000000000 })));
    await Effect.runPromise(savePlan(makeRecord('mid', { updatedAt: 1750000000000 })));
    const list = await Effect.runPromise(listPlans());
    expect(list.length).toBe(3);
    expect(list[0].id).toBe('new');
    expect(list[1].id).toBe('mid');
    expect(list[2].id).toBe('old');
  });

  it('listPlans 跳过非 JSON 文件与无效 JSON', async () => {
    await Effect.runPromise(savePlan(makeRecord('valid')));
    // 写入无效文件
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(tempDir, 'invalid.json'), 'not json', 'utf8');
    await writeFile(join(tempDir, 'readme.txt'), 'text', 'utf8');
    const list = await Effect.runPromise(listPlans());
    expect(list.length).toBe(1);
    expect(list[0].id).toBe('valid');
  });

  it('deletePlan 删除后 loadPlan 失败', async () => {
    await Effect.runPromise(savePlan(makeRecord('to-delete')));
    await Effect.runPromise(deletePlan('to-delete'));
    const result = await Effect.runPromise(loadPlan('to-delete').pipe(Effect.either));
    expect(result._tag).toBe('Left');
  });

  it('plan id 中的特殊字符被 sanitize（防路径穿越）', async () => {
    const maliciousId = '../../etc/passwd';
    await Effect.runPromise(savePlan(makeRecord(maliciousId)));
    const list = await Effect.runPromise(listPlans());
    expect(list.length).toBe(1);
    expect(list[0].id).toBe(maliciousId);
    // 文件名应是 sanitized 的
    const { readdir } = await import('node:fs/promises');
    const files = await readdir(tempDir);
    expect(files.length).toBe(1);
    expect(files[0]).not.toContain('/');
    expect(files[0]).not.toContain('..');
  });

  it('getPlansDir 默认 ~/.codepilot/plans/', () => {
    delete process.env.CODEPILOT_PLANS_DIR;
    const dir = getPlansDir();
    expect(dir).toContain('.codepilot');
    expect(dir).toContain('plans');
  });

  it('getPlansDir env 优先', () => {
    process.env.CODEPILOT_PLANS_DIR = '/custom/path';
    expect(getPlansDir()).toBe('/custom/path');
  });
});
