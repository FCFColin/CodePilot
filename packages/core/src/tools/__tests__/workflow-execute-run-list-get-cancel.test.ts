import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  WorkflowTool,
  WorkflowToolV2,
  _setWorkflowsDirForTest,
  cancelRun,
  execute,
  loadAllRuns,
  loadRun,
  parseDefinition,
  parseStepsFromArray,
  persistRun,
  topologicalSort,
  type WorkflowRun,
  type WorkflowStep,
} from '../workflow';
import type { ToolContext } from '../../tool-framework';

// ============================================================================
// 测试辅助
// ============================================================================

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

let tmpDir: string;

/** 每个测试前创建独立临时目录，避免互相干扰。 */
async function freshDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wf-test-'));
  _setWorkflowsDirForTest(dir);
  return dir;
}

/** 运行 execute 并解析 Either。 */
async function runEither(input: unknown) {
  return Effect.runPromise(Effect.either(execute(input, ctx)));
}

// ============================================================================
// parseDefinition — JSON 分支
// ============================================================================


describe('execute — run/list/get/cancel', () => {
  beforeEach(async () => {
    tmpDir = await freshDir();
  });
  afterEach(async () => {
    _setWorkflowsDirForTest(undefined);
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('run 用 markdown definition 返回有序步骤', async () => {
    const either = await runEither({
      action: 'run',
      definition: `## setup
Init

## build > setup
Build

## test > build
Test`,
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const out = either.right.output;
      expect(out).toMatch(/Workflow started: wf-/);
      expect(out).toMatch(/topological order/);
      // 顺序：setup → build → test
      const setupIdx = out.indexOf('1. setup');
      const buildIdx = out.indexOf('2. build');
      const testIdx = out.indexOf('3. test');
      expect(setupIdx).toBeGreaterThan(-1);
      expect(buildIdx).toBeGreaterThan(setupIdx);
      expect(testIdx).toBeGreaterThan(buildIdx);
      // metadata
      expect(either.right.metadata?.action).toBe('run');
      expect(either.right.metadata?.status).toBe('running');
      expect(either.right.metadata?.stepCount).toBe(3);
      expect(typeof either.right.metadata?.id).toBe('string');
    }
  });

  it('run 用 JSON definition 返回步骤', async () => {
    const def = JSON.stringify([
      { name: 'a', prompt: 'do a' },
      { name: 'b', prompt: 'do b', dependsOn: ['a'] },
    ]);
    const either = await runEither({ action: 'run', definition: def });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.metadata?.stepCount).toBe(2);
      expect(either.right.output).toMatch(/1\. a/);
      expect(either.right.output).toMatch(/2\. b/);
    }
  });

  it('run 用 steps 数组返回线性链', async () => {
    const either = await runEither({
      action: 'run',
      steps: ['first', 'second', 'third'],
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.metadata?.stepCount).toBe(3);
      expect(either.right.output).toMatch(/1\. step-1/);
      expect(either.right.output).toMatch(/2\. step-2.*depends on: step-1/);
      expect(either.right.output).toMatch(/3\. step-3.*depends on: step-2/);
    }
  });

  it('run 无 definition/steps 失败', async () => {
    const either = await runEither({ action: 'run' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/definition.*steps/);
    }
  });

  it('run 空字符串 definition 失败', async () => {
    const either = await runEither({ action: 'run', definition: '   ' });
    expect(either._tag).toBe('Left');
  });

  it('run 循环依赖失败', async () => {
    const either = await runEither({
      action: 'run',
      definition: `## a > b
p

## b > a
p`,
    });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/cycle/i);
    }
  });

  it('list 空时返回提示', async () => {
    const either = await runEither({ action: 'list' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/No workflow runs/i);
      expect(either.right.metadata?.count).toBe(0);
    }
  });

  it('完整流程：run → list → get → cancel → get', async () => {
    // run
    const runEitherRes = await runEither({
      action: 'run',
      definition: `## setup
Initialize

## deploy > setup
Deploy`,
    });
    expect(runEitherRes._tag).toBe('Right');
    if (runEitherRes._tag !== 'Right') return;
    const id = runEitherRes.right.metadata?.id as string;

    // list
    const listEither = await runEither({ action: 'list' });
    expect(listEither._tag).toBe('Right');
    if (listEither._tag === 'Right') {
      expect(listEither.right.metadata?.count).toBe(1);
      expect(listEither.right.output).toContain(id);
      expect(listEither.right.output).toMatch(/\[running\]/);
    }

    // get
    const getEither = await runEither({ action: 'get', workflowId: id });
    expect(getEither._tag).toBe('Right');
    if (getEither._tag === 'Right') {
      expect(getEither.right.output).toMatch(/Status: running/);
      expect(getEither.right.output).toMatch(/Steps \(topological order\)/);
      expect(getEither.right.output).toContain('setup');
      expect(getEither.right.output).toContain('deploy');
    }

    // cancel
    const cancelEither = await runEither({ action: 'cancel', workflowId: id });
    expect(cancelEither._tag).toBe('Right');
    if (cancelEither._tag === 'Right') {
      expect(cancelEither.right.output).toMatch(/cancelled/);
      expect(cancelEither.right.metadata?.status).toBe('cancelled');
    }

    // get 再次 → cancelled
    const getEither2 = await runEither({ action: 'get', workflowId: id });
    expect(getEither2._tag).toBe('Right');
    if (getEither2._tag === 'Right') {
      expect(getEither2.right.output).toMatch(/Status: cancelled/);
    }
  });

  it('get 不存在的 id 失败', async () => {
    const either = await runEither({ action: 'get', workflowId: 'wf-nope-zzzzzzzz' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/not found/i);
    }
  });

  it('get 缺少 workflowId 失败', async () => {
    const either = await runEither({ action: 'get' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('cancel 已取消的 run 失败', async () => {
    const runRes = await runEither({
      action: 'run',
      steps: ['only step'],
    });
    expect(runRes._tag).toBe('Right');
    if (runRes._tag !== 'Right') return;
    const id = runRes.right.metadata?.id as string;

    // 第一次 cancel 成功
    const c1 = await runEither({ action: 'cancel', workflowId: id });
    expect(c1._tag).toBe('Right');

    // 第二次 cancel 失败（已 cancelled）
    const c2 = await runEither({ action: 'cancel', workflowId: id });
    expect(c2._tag).toBe('Left');
    if (c2._tag === 'Left') {
      expect(c2.left._tag).toBe('ToolExecutionError');
      expect(c2.left.message).toMatch(/already cancelled/);
    }
  });

  it('cancel 缺少 workflowId 失败', async () => {
    const either = await runEither({ action: 'cancel' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('不支持的动作失败', async () => {
    const either = await runEither({ action: 'delete' as any });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('跨 run 调用 list 返回多条', async () => {
    await runEither({ action: 'run', steps: ['a'] });
    await runEither({ action: 'run', steps: ['b'] });
    await runEither({ action: 'run', steps: ['c'] });
    const either = await runEither({ action: 'list' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.metadata?.count).toBe(3);
    }
  });
});

// ============================================================================
// 模块导出 — ToolDefinition / ToolV2
// ============================================================================

describe('module exports', () => {
  it('WorkflowTool 暴露 name/description/execute', () => {
    expect(WorkflowTool.name).toBe('workflow');
    expect(typeof WorkflowTool.description).toBe('string');
    expect(WorkflowTool.description.length).toBeGreaterThan(0);
    expect(typeof WorkflowTool.execute).toBe('function');
  });

  it('description 不再标注 in-memory', () => {
    expect(WorkflowTool.description).not.toMatch(/in-memory/i);
    expect(WorkflowTool.description).toMatch(/persist/i);
  });

  it('WorkflowToolV2 为 opaque ToolV2（暴露 name）', () => {
    // ToolV2 公共接口仅暴露 name（description 在内部 ToolV2Impl 上，不对外）
    expect(WorkflowToolV2.name).toBe('workflow');
  });
});

// ============================================================================
// 隔离验证 — 不同临时目录互不干扰
// ============================================================================

describe('isolation', () => {
  beforeEach(async () => {
    tmpDir = await freshDir();
  });
  afterEach(async () => {
    _setWorkflowsDirForTest(undefined);
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('切换目录后旧 run 不可见', async () => {
    const r1 = await runEither({ action: 'run', steps: ['x'] });
    expect(r1._tag).toBe('Right');

    // 切换到新目录
    const otherDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wf-iso-'));
    _setWorkflowsDirForTest(otherDir);
    try {
      const listEither = await runEither({ action: 'list' });
      expect(listEither._tag).toBe('Right');
      if (listEither._tag === 'Right') {
        expect(listEither.right.metadata?.count).toBe(0);
      }
    } finally {
      _setWorkflowsDirForTest(undefined);
      await fs.rm(otherDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

