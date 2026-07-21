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
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute, VerifyPlanExecutionTool, setCurrentPlan, type StepVerification } from '../verify';
import { savePlan, type PlanRecord } from '../../agent/plan-mode-v2';
import type { ToolContext } from '@codepilot/tool';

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

const makeRecord = (
  id: string,
  content: string,
  overrides: Partial<PlanRecord> = {},
): PlanRecord => ({
  id,
  goal: 'test goal',
  phase: 'declare',
  content,
  variant: 'none',
  originalLength: content.length,
  finalLength: content.length,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  ...overrides,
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

// ============================================================================
// plan 存在但无 step
// ============================================================================

describe('execute — plan 无 step', () => {
  it('content 为空字符串 → reason=no_steps', async () => {
    await Effect.runPromise(savePlan(makeRecord('empty', '')));
    const either = await run({ planId: 'empty' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    expect(either.right.isError).toBeFalsy();
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.verified).toBe(false);
    expect(meta.reason).toBe('no_steps');
  });

  it('content 仅含叙述无列表 → reason=no_steps', async () => {
    await Effect.runPromise(
      savePlan(makeRecord('no-steps', '## Goal\nDo something.\n## Risks\nNothing to do.')),
    );
    const either = await run({ planId: 'no-steps' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.reason).toBe('no_steps');
  });
});

// ============================================================================
// markdown step 解析
// ============================================================================

describe('execute — step 解析', () => {
  it('解析 ## Step-by-Step 下的 numbered list', async () => {
    // 准备 workdir 中的文件，使所有 step 都为 completed
    await writeFile(join(workdir, 'a.ts'), 'export const foo = 1\n', 'utf8');
    await writeFile(join(workdir, 'b.ts'), 'export const bar = 2\n', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'plan-md',
          `## Goal
Test goal

## Step-by-Step
1. Create \`a.ts\` with foo
2. Create \`b.ts\` with bar

## Risks
None`,
        ),
      ),
    );
    const either = await run({ planId: 'plan-md' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    const steps = meta.steps as StepVerification[];
    expect(steps).toHaveLength(2);
    expect(steps[0].stepId).toBe('step-1');
    expect(steps[1].stepId).toBe('step-2');
  });

  it('解析 checkbox 列表 - [ ] / - [x]', async () => {
    await writeFile(join(workdir, 'x.ts'), '', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'plan-cb',
          `## Step-by-Step
- [ ] Create \`x.ts\`
- [x] Verify x.ts`,
        ),
      ),
    );
    const either = await run({ planId: 'plan-cb' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    const steps = meta.steps as StepVerification[];
    expect(steps).toHaveLength(2);
    // x.ts 存在 → completed
    expect(steps[0].status).toBe('completed');
    expect(steps[1].status).toBe('completed');
  });

  it('解析无 section header 的 numbered list（兜底）', async () => {
    await writeFile(join(workdir, 'z.ts'), '', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'plan-bare',
          `1. Create \`z.ts\`
2. Do something else`,
        ),
      ),
    );
    const either = await run({ planId: 'plan-bare' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    const steps = meta.steps as StepVerification[];
    expect(steps).toHaveLength(2);
  });
});

// ============================================================================
// step 状态判定
// ============================================================================

describe('execute — step 状态判定', () => {
  it('所有文件存在且符号找到 → completed, verified=true', async () => {
    await writeFile(join(workdir, 'a.ts'), 'export const foo = 1\n', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'all-done',
          `## Step-by-Step
1. Create \`a.ts\` with \`foo\``,
        ),
      ),
    );
    const either = await run({ planId: 'all-done' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.verified).toBe(true);
    expect(meta.completed).toBe(1);
    expect(meta.total).toBe(1);
    const steps = meta.steps as StepVerification[];
    expect(steps[0].status).toBe('completed');
  });

  it('plan 中部分 step 完成、部分 step 未执行 → verified=false, completed+missing', async () => {
    await writeFile(join(workdir, 'a.ts'), 'export const foo = 1\n', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'partial',
          `## Step-by-Step
1. Create \`a.ts\` with \`foo\`
2. Create \`missing.ts\` with \`bar\``,
        ),
      ),
    );
    const either = await run({ planId: 'partial' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.verified).toBe(false);
    expect(meta.completed).toBe(1);
    expect(meta.missing).toBe(1);
    const steps = meta.steps as StepVerification[];
    expect(steps[0].status).toBe('completed');
    expect(steps[1].status).toBe('missing');
  });

  it('step 内部分文件存在、部分缺失 → status=partial', async () => {
    await writeFile(join(workdir, 'a.ts'), '', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'step-partial',
          `## Step-by-Step
1. Create \`a.ts\` and \`missing.ts\``,
        ),
      ),
    );
    const either = await run({ planId: 'step-partial' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    const steps = meta.steps as StepVerification[];
    expect(steps[0].status).toBe('partial');
    expect(meta.partial).toBe(1);
    expect(meta.verified).toBe(false);
  });

  it('所有文件缺失 → missing, verified=false', async () => {
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'all-missing',
          `## Step-by-Step
1. Create \`nope1.ts\`
2. Create \`nope2.ts\``,
        ),
      ),
    );
    const either = await run({ planId: 'all-missing' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.verified).toBe(false);
    expect(meta.missing).toBe(2);
    const steps = meta.steps as StepVerification[];
    expect(steps[0].status).toBe('missing');
    expect(steps[1].status).toBe('missing');
  });

  it('step 含 [FAILED] 标记 → status=failed', async () => {
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'failed',
          `## Step-by-Step
1. Attempt to deploy [FAILED]`,
        ),
      ),
    );
    const either = await run({ planId: 'failed' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.failed).toBe(1);
    const steps = meta.steps as StepVerification[];
    expect(steps[0].status).toBe('failed');
  });

  it('代码符号在文件中找不到 → partial（文件存在但符号缺失）', async () => {
    await writeFile(join(workdir, 'a.ts'), 'export const other = 1\n', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'sym-missing',
          `## Step-by-Step
1. Create \`a.ts\` with \`foo\``,
        ),
      ),
    );
    const either = await run({ planId: 'sym-missing' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    const steps = meta.steps as StepVerification[];
    expect(steps[0].status).toBe('partial');
    expect(meta.verified).toBe(false);
  });
});

// ============================================================================
// 默认 planId
// ============================================================================

describe('execute — 默认 planId', () => {
  it('未传 planId 时使用 setCurrentPlan 设置的当前 plan', async () => {
    await writeFile(join(workdir, 'a.ts'), '', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'current-plan',
          `## Step-by-Step
1. Create \`a.ts\``,
        ),
      ),
    );
    await Effect.runPromise(setCurrentPlan('current-plan'));
    const either = await run({});
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    expect(meta.planId).toBe('current-plan');
    expect(meta.verified).toBe(true);
  });
});

// ============================================================================
// checkAll 选项
// ============================================================================

describe('execute — checkAll 选项', () => {
  it('checkAll=true 遍历所有 step（即使有 missing）', async () => {
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'check-all',
          `## Step-by-Step
1. Create \`nope1.ts\`
2. Create \`nope2.ts\`
3. Create \`nope3.ts\``,
        ),
      ),
    );
    const either = await run({ planId: 'check-all', checkAll: true });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    const steps = meta.steps as StepVerification[];
    expect(steps).toHaveLength(3);
    expect(meta.total).toBe(3);
  });
});

// ============================================================================
// 输出格式
// ============================================================================

describe('execute — 输出格式', () => {
  it('输出文本包含 planId 与 verification 状态', async () => {
    await writeFile(join(workdir, 'a.ts'), '', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'fmt',
          `## Step-by-Step
1. Create \`a.ts\``,
        ),
      ),
    );
    const either = await run({ planId: 'fmt' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    expect(either.right.output).toContain('fmt');
    expect(either.right.output).toMatch(/PASSED|FAILED/);
  });
});

// ============================================================================
// 子目录文件路径
// ============================================================================

describe('execute — 子目录文件', () => {
  it('step 提及嵌套路径 packages/foo/bar.ts', async () => {
    await mkdir(join(workdir, 'packages', 'foo'), { recursive: true });
    await writeFile(join(workdir, 'packages', 'foo', 'bar.ts'), 'export const bar = 1\n', 'utf8');
    await Effect.runPromise(
      savePlan(
        makeRecord(
          'nested',
          `## Step-by-Step
1. Create \`packages/foo/bar.ts\` with \`bar\``,
        ),
      ),
    );
    const either = await run({ planId: 'nested' });
    expect(either._tag).toBe('Right');
    if (either._tag !== 'Right') return;
    const meta = either.right.metadata as Record<string, unknown>;
    const steps = meta.steps as StepVerification[];
    expect(steps[0].status).toBe('completed');
    expect(meta.verified).toBe(true);
  });
});
