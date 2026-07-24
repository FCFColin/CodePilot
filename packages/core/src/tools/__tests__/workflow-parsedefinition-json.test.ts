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

