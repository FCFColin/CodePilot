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
import type { ToolContext } from '@codepilot/tool';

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

describe('parseDefinition — JSON', () => {
  it('解析 JSON 数组', async () => {
    const def = JSON.stringify([
      { name: 'setup', prompt: 'Initialize' },
      { name: 'build', prompt: 'Build it', dependsOn: ['setup'] },
    ]);
    const either = await Effect.runPromise(Effect.either(parseDefinition(def)));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right).toHaveLength(2);
      expect(either.right[0].name).toBe('setup');
      expect(either.right[0].dependsOn).toEqual([]);
      expect(either.right[1].name).toBe('build');
      expect(either.right[1].dependsOn).toEqual(['setup']);
    }
  });

  it('解析单个 JSON 对象（自动包装为数组）', async () => {
    const def = JSON.stringify({ name: 'only', prompt: 'do thing' });
    const either = await Effect.runPromise(Effect.either(parseDefinition(def)));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right).toHaveLength(1);
      expect(either.right[0].name).toBe('only');
    }
  });

  it('过滤 dependsOn 中的非字符串项', async () => {
    const def = JSON.stringify([
      { name: 'a', prompt: 'p1', dependsOn: ['b', 42, null, 'c'] },
      { name: 'b', prompt: 'p2' },
      { name: 'c', prompt: 'p3' },
    ]);
    const either = await Effect.runPromise(Effect.either(parseDefinition(def)));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right[0].dependsOn).toEqual(['b', 'c']);
    }
  });

  it('缺少 prompt 字段失败', async () => {
    const def = JSON.stringify([{ name: 'a' }]);
    const either = await Effect.runPromise(Effect.either(parseDefinition(def)));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/name.*prompt/);
    }
  });

  it('空 JSON 数组失败', async () => {
    const either = await Effect.runPromise(Effect.either(parseDefinition('[]')));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/no steps/i);
    }
  });

  it('非法 JSON 失败', async () => {
    const either = await Effect.runPromise(Effect.either(parseDefinition('[invalid')));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/JSON/i);
    }
  });

  it('空字符串失败', async () => {
    const either = await Effect.runPromise(Effect.either(parseDefinition('   ')));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/empty/i);
    }
  });
});

// ============================================================================
// parseDefinition — Markdown 分支
// ============================================================================

describe('parseDefinition — markdown', () => {
  it('解析 markdown 风格步骤（含依赖）', async () => {
    const def = `## setup
Initialize the project

## build > setup
Build the project

## test > build,setup
Run all tests`;
    const either = await Effect.runPromise(Effect.either(parseDefinition(def)));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right).toHaveLength(3);
      expect(either.right[0]).toEqual({
        name: 'setup',
        prompt: 'Initialize the project',
        dependsOn: [],
      });
      expect(either.right[1]).toEqual({
        name: 'build',
        prompt: 'Build the project',
        dependsOn: ['setup'],
      });
      expect(either.right[2]).toEqual({
        name: 'test',
        prompt: 'Run all tests',
        dependsOn: ['build', 'setup'],
      });
    }
  });

  it('多行 prompt 合并', async () => {
    const def = `## step1
line one
line two
line three`;
    const either = await Effect.runPromise(Effect.either(parseDefinition(def)));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right[0].prompt).toBe('line one\nline two\nline three');
    }
  });

  it('无 ## header 失败', async () => {
    const either = await Effect.runPromise(
      Effect.either(parseDefinition('just some text\nno headers')),
    );
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/no steps/i);
    }
  });
});

// ============================================================================
// parseStepsFromArray — 线性链
// ============================================================================

describe('parseStepsFromArray', () => {
  it('构造线性依赖链', () => {
    const steps = parseStepsFromArray(['do a', 'do b', 'do c']);
    expect(steps).toEqual([
      { name: 'step-1', prompt: 'do a', dependsOn: [] },
      { name: 'step-2', prompt: 'do b', dependsOn: ['step-1'] },
      { name: 'step-3', prompt: 'do c', dependsOn: ['step-2'] },
    ]);
  });

  it('单步无依赖', () => {
    const steps = parseStepsFromArray(['only one']);
    expect(steps).toHaveLength(1);
    expect(steps[0].dependsOn).toEqual([]);
  });
});

// ============================================================================
// topologicalSort — DAG 校验与排序
// ============================================================================

describe('topologicalSort', () => {
  it('线性链保持顺序', async () => {
    const steps: WorkflowStep[] = [
      { name: 'a', prompt: 'p', dependsOn: [] },
      { name: 'b', prompt: 'p', dependsOn: ['a'] },
      { name: 'c', prompt: 'p', dependsOn: ['b'] },
    ];
    const ordered = await Effect.runPromise(topologicalSort(steps));
    expect(ordered.map((s) => s.name)).toEqual(['a', 'b', 'c']);
  });

  it('菱形依赖：d 依赖 b 和 c，b/c 依赖 a', async () => {
    const steps: WorkflowStep[] = [
      { name: 'a', prompt: 'p', dependsOn: [] },
      { name: 'b', prompt: 'p', dependsOn: ['a'] },
      { name: 'c', prompt: 'p', dependsOn: ['a'] },
      { name: 'd', prompt: 'p', dependsOn: ['b', 'c'] },
    ];
    const ordered = await Effect.runPromise(topologicalSort(steps));
    const names = ordered.map((s) => s.name);
    expect(names).toHaveLength(4);
    // a 必须最先，d 必须最后
    expect(names[0]).toBe('a');
    expect(names[3]).toBe('d');
    // b 和 c 在中间，顺序按输入（b 先于 c）
    expect(names.slice(1, 3)).toEqual(['b', 'c']);
  });

  it('独立步骤保持输入顺序', async () => {
    const steps: WorkflowStep[] = [
      { name: 'x', prompt: 'p', dependsOn: [] },
      { name: 'y', prompt: 'p', dependsOn: [] },
      { name: 'z', prompt: 'p', dependsOn: [] },
    ];
    const ordered = await Effect.runPromise(topologicalSort(steps));
    expect(ordered.map((s) => s.name)).toEqual(['x', 'y', 'z']);
  });

  it('空列表返回空', async () => {
    const ordered = await Effect.runPromise(topologicalSort([]));
    expect(ordered).toEqual([]);
  });

  it('缺失依赖失败', async () => {
    const steps: WorkflowStep[] = [{ name: 'a', prompt: 'p', dependsOn: ['nonexistent'] }];
    const either = await Effect.runPromise(Effect.either(topologicalSort(steps)));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/unknown step "nonexistent"/);
    }
  });

  it('简单循环检测：a→b→a', async () => {
    const steps: WorkflowStep[] = [
      { name: 'a', prompt: 'p', dependsOn: ['b'] },
      { name: 'b', prompt: 'p', dependsOn: ['a'] },
    ];
    const either = await Effect.runPromise(Effect.either(topologicalSort(steps)));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/cycle/i);
    }
  });

  it('自环检测', async () => {
    const steps: WorkflowStep[] = [{ name: 'a', prompt: 'p', dependsOn: ['a'] }];
    const either = await Effect.runPromise(Effect.either(topologicalSort(steps)));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/depends on itself/);
    }
  });

  it('重复步骤名失败', async () => {
    const steps: WorkflowStep[] = [
      { name: 'a', prompt: 'p1', dependsOn: [] },
      { name: 'a', prompt: 'p2', dependsOn: [] },
    ];
    const either = await Effect.runPromise(Effect.either(topologicalSort(steps)));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/duplicate step name/i);
    }
  });

  it('三步循环检测：a→b→c→a', async () => {
    const steps: WorkflowStep[] = [
      { name: 'a', prompt: 'p', dependsOn: ['c'] },
      { name: 'b', prompt: 'p', dependsOn: ['a'] },
      { name: 'c', prompt: 'p', dependsOn: ['b'] },
    ];
    const either = await Effect.runPromise(Effect.either(topologicalSort(steps)));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/cycle/i);
    }
  });
});

// ============================================================================
// 持久化 — persistRun / loadRun / loadAllRuns / cancelRun
// ============================================================================

describe('persistence', () => {
  beforeEach(async () => {
    tmpDir = await freshDir();
  });
  afterEach(async () => {
    _setWorkflowsDirForTest(undefined);
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('persist + load 往返一致', async () => {
    const run: WorkflowRun = {
      id: 'wf-test-abc12345',
      definition: 'test def',
      steps: [{ name: 'a', prompt: 'p', dependsOn: [] }],
      status: 'running',
      startedAt: 1000,
    };
    await Effect.runPromise(persistRun(run));
    const loaded = await Effect.runPromise(loadRun(run.id));
    expect(loaded).toEqual(run);
  });

  it('loadRun 不存在 → ToolError', async () => {
    const either = await Effect.runPromise(Effect.either(loadRun('wf-notexist-12345678')));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/not found/i);
    }
  });

  it('loadRun 非法 ID（路径遍历）失败', async () => {
    const either = await Effect.runPromise(Effect.either(loadRun('../../etc/passwd')));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('loadAllRuns 空目录返回 []', async () => {
    const runs = await Effect.runPromise(loadAllRuns());
    expect(runs).toEqual([]);
  });

  it('loadAllRuns 按 startedAt 升序', async () => {
    await Effect.runPromise(
      persistRun({
        id: 'wf-late-aaaaaaaa',
        definition: 'd',
        steps: [],
        status: 'running',
        startedAt: 3000,
      }),
    );
    await Effect.runPromise(
      persistRun({
        id: 'wf-early-bbbbbbbb',
        definition: 'd',
        steps: [],
        status: 'running',
        startedAt: 1000,
      }),
    );
    await Effect.runPromise(
      persistRun({
        id: 'wf-mid-cccccccc',
        definition: 'd',
        steps: [],
        status: 'running',
        startedAt: 2000,
      }),
    );
    const runs = await Effect.runPromise(loadAllRuns());
    expect(runs.map((r) => r.id)).toEqual([
      'wf-early-bbbbbbbb',
      'wf-mid-cccccccc',
      'wf-late-aaaaaaaa',
    ]);
  });

  it('cancelRun 标记 cancelled 并设置 finishedAt', async () => {
    const run: WorkflowRun = {
      id: 'wf-cancel-dddddddd',
      definition: 'd',
      steps: [],
      status: 'running',
      startedAt: 1000,
    };
    await Effect.runPromise(persistRun(run));
    const before = Date.now();
    const cancelled = await Effect.runPromise(cancelRun(run.id));
    const after = Date.now();
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.finishedAt).toBeGreaterThanOrEqual(before);
    expect(cancelled.finishedAt).toBeLessThanOrEqual(after);
    // 持久化生效
    const reloaded = await Effect.runPromise(loadRun(run.id));
    expect(reloaded.status).toBe('cancelled');
  });

  it('cancelRun 已终态失败', async () => {
    const run: WorkflowRun = {
      id: 'wf-done-eeeeeeee',
      definition: 'd',
      steps: [],
      status: 'completed',
      startedAt: 1000,
      finishedAt: 2000,
    };
    await Effect.runPromise(persistRun(run));
    const either = await Effect.runPromise(Effect.either(cancelRun(run.id)));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/already completed/);
    }
  });
});

// ============================================================================
// execute — 完整 workflow 工具流程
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
