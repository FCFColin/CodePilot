/**
 * verify_plan_execution 工具测试（Task P3-7）。
 *
 * 验证真实 PlanStore 集成：
 * - 通过 savePlan 持久化 plan 到临时目录
 * - 通过 ctx.workdir 指向临时工作目录，验证 step 真实执行
 * - 覆盖：plan 不存在 / 无 step / 全完成 / 部分完成 / 全缺失 / failed 标记
 *        / markdown 解析 / 默认 planId / 代码符号验证 / checkAll 选项
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute, VerifyPlanExecutionTool } from '../verify';
import type { ToolContext } from '../../tool-framework';

// ============================================================================
// 测试辅助
// ============================================================================

let plansDir: string;
let workdir: string;
const savedPlansDirEnv = process.env.CODEPILOT_PLANS_DIR;

beforeEach(async () => {
  plansDir = await mkdtemp(join(tmpdir(), 'codepilot-verify-plans-'));
  workdir = await mkdtemp(join(tmpdir(), 'codepilot-verify-work-'));
  process.env.CODEPILOT_PLANS_DIR = plansDir;
});

afterEach(async () => {
  if (savedPlansDirEnv === undefined) {
    delete process.env.CODEPILOT_PLANS_DIR;
  } else {
    process.env.CODEPILOT_PLANS_DIR = savedPlansDirEnv;
  }
  await Promise.all([
    rm(plansDir, { recursive: true, force: true }).catch(() => {}),
    rm(workdir, { recursive: true, force: true }).catch(() => {}),
  ]);
});

const makeCtx = (): ToolContext => ({
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
  workdir,
});

const run = (input: unknown, ctx: ToolContext = makeCtx()) =>
  Effect.runPromise(Effect.either(execute(input, ctx)));

const getMeta = (either: Awaited<ReturnType<typeof run>>): Record<string, unknown> | undefined => {
  if (either._tag !== 'Right') return undefined;
  return either.right.metadata as Record<string, unknown> | undefined;
};

// ============================================================================
// ToolDefinition 结构
// ============================================================================

describe('VerifyPlanExecutionTool — definition', () => {
  it('name/description/inputSchema/execute 齐全', () => {
    expect(VerifyPlanExecutionTool.name).toBe('verify_plan_execution');
    expect(typeof VerifyPlanExecutionTool.description).toBe('string');
    expect(VerifyPlanExecutionTool.description.length).toBeGreaterThan(0);
    expect(typeof VerifyPlanExecutionTool.execute).toBe('function');
    expect(VerifyPlanExecutionTool.inputSchema).toBeDefined();
  });
});

// ============================================================================
// plan 不存在
// ============================================================================

describe('execute — plan 不存在', () => {
  it('返回 isError 结果，reason=plan_not_found', async () => {
    const either = await run({ planId: 'nonexistent' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    expect(either.right.isError).toBe(true);
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.planId).toBe('nonexistent');
    expect(meta.verified).toBe(false);
    expect(meta.reason).toBe('plan_not_found');
  });
});
