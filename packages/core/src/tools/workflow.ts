import { Effect, Schema } from 'effect';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkflowInput, toInputSchema } from '../schema';
import {
  Tool,
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
  type ToolV2,
} from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';

const name = 'workflow';
const description = `Workflow: run/list/get/cancel. Persists to ~/.codepilot/workflows/{id}.json. 'run' parses a definition (JSON {name,prompt,dependsOn?} array, markdown '## name > deps', or 'steps' for linear chain) into topologically-sorted steps (no execution).`;

export interface WorkflowStep {
  name: string;
  prompt: string;
  dependsOn: string[];
}
export interface WorkflowRun {
  id: string;
  definition: string;
  steps: WorkflowStep[];
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  startedAt: number;
  finishedAt?: number;
}

const nextId = () => `wf-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
const isValidId = (id: string) => /^wf-[a-z0-9-]+$/i.test(id);
const decodeInput = makeDecoder(name, WorkflowInput);
const failV = (msg: string) => Effect.fail(ToolError.validation(name, msg));
const isEnoent = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
const execErr = (msg: string) => (e: unknown) =>
  ToolError.execution(name, `${msg}: ${String(e)}`, e);

let testOverrideDir: string | undefined;
export const _setWorkflowsDirForTest = (dir: string | undefined) => {
  testOverrideDir = dir;
};
const getDir = () =>
  testOverrideDir ??
  path.join(process.env.CODEPILOT_HOME ?? os.homedir(), '.codepilot', 'workflows');

export function parseDefinition(def: string): Effect.Effect<WorkflowStep[], ToolError> {
  return Effect.gen(function* () {
    const t = def.trim();
    if (!t) return yield* failV('empty');
    if (t[0] === '[' || t[0] === '{') {
      const parsed = yield* Effect.try({
        try: () => JSON.parse(t),
        catch: (e) => ToolError.validation(name, `Invalid JSON: ${String(e)}`),
      });
      const steps: WorkflowStep[] = [];
      for (const o of (Array.isArray(parsed) ? parsed : [parsed]) as any[]) {
        if (typeof o?.name !== 'string' || typeof o?.prompt !== 'string')
          return yield* failV("JSON step needs 'name' and 'prompt'");
        steps.push({
          name: o.name,
          prompt: o.prompt,
          dependsOn: (o.dependsOn ?? []).filter((d: unknown): d is string => typeof d === 'string'),
        });
      }
      if (!steps.length) return yield* failV('JSON definition has no steps');
      return steps;
    }
    const steps: WorkflowStep[] = [];
    let cur: any = null;
    const flush = () => {
      if (!cur) return;
      const p = cur.lines.join('\n').trim();
      steps.push({
        name: cur.name,
        prompt: p || `(no prompt for ${cur.name})`,
        dependsOn: cur.deps,
      });
      cur = null;
    };
    for (const raw of t.split(/\r?\n/)) {
      const hm = /^##\s+(.+?)\s*$/.exec(raw.trimEnd());
      if (hm) {
        flush();
        const h = hm[1].trim(),
          gi = h.indexOf('>');
        cur = {
          name: gi >= 0 ? h.slice(0, gi).trim() : h,
          lines: [],
          deps:
            gi >= 0
              ? h
                  .slice(gi + 1)
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
              : [],
        };
      } else if (cur) cur.lines.push(raw.trimEnd());
    }
    flush();
    if (!steps.length)
      return yield* failV("No steps in definition (use '## name' headers or JSON)");
    if (steps.find((s) => !s.name)) return yield* failV('Step with empty name');
    return steps;
  });
}

export function parseStepsFromArray(steps: readonly string[]): WorkflowStep[] {
  return steps.map((prompt, i) => ({
    name: `step-${i + 1}`,
    prompt,
    dependsOn: i > 0 ? [`step-${i}`] : [],
  }));
}

export function topologicalSort(
  steps: readonly WorkflowStep[],
): Effect.Effect<WorkflowStep[], ToolError> {
  return Effect.gen(function* () {
    if (!steps.length) return [];
    const byName = new Map<string, WorkflowStep>(),
      inDeg = new Map<string, number>(),
      dependents = new Map<string, string[]>();
    for (const s of steps) {
      if (byName.has(s.name)) return yield* failV(`Duplicate step name: "${s.name}"`);
      byName.set(s.name, s);
      inDeg.set(s.name, s.dependsOn.length);
      dependents.set(s.name, []);
    }
    for (const s of steps) {
      if (s.dependsOn.includes(s.name)) return yield* failV(`Step "${s.name}" depends on itself`);
      for (const dep of s.dependsOn) {
        if (!byName.has(dep))
          return yield* failV(`Step "${s.name}" depends on unknown step "${dep}"`);
        dependents.get(dep)!.push(s.name);
      }
    }
    const queue: string[] = steps.filter((s) => s.dependsOn.length === 0).map((s) => s.name);
    const ordered: WorkflowStep[] = [];
    while (queue.length) {
      const n = queue.shift()!;
      ordered.push(byName.get(n)!);
      for (const d of dependents.get(n)!) {
        const nd = (inDeg.get(d) ?? 0) - 1;
        inDeg.set(d, nd);
        if (nd === 0) queue.push(d);
      }
    }
    if (ordered.length !== steps.length)
      return yield* failV(
        `Cycle: ${steps
          .filter((s) => !ordered.find((o) => o.name === s.name))
          .map((s) => s.name)
          .join(', ')}`,
      );
    return ordered;
  });
}

export function persistRun(run: WorkflowRun): Effect.Effect<void, ToolError> {
  return Effect.tryPromise({
    try: async () => {
      const dir = getDir();
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, `${run.id}.json`), JSON.stringify(run, null, 2), 'utf8');
    },
    catch: execErr('Failed to persist workflow run'),
  });
}

export function loadRun(id: string): Effect.Effect<WorkflowRun, ToolError> {
  return Effect.gen(function* () {
    if (!isValidId(id)) return yield* failV(`Invalid workflow id: ${id}`);
    const content = yield* Effect.tryPromise({
      try: async () => fs.readFile(path.join(getDir(), `${id}.json`), 'utf8'),
      catch: (e: unknown) =>
        isEnoent(e)
          ? ToolError.execution(name, `Workflow not found: ${id}`)
          : execErr('Failed to read workflow')(e),
    });
    return yield* Effect.try({
      try: () => JSON.parse(content) as WorkflowRun,
      catch: execErr('Corrupt workflow file'),
    });
  });
}

export function loadAllRuns(): Effect.Effect<WorkflowRun[], ToolError> {
  return Effect.tryPromise({
    try: async () => {
      const dir = getDir();
      let entries: string[];
      try {
        entries = await fs.readdir(dir);
      } catch (e) {
        if (isEnoent(e)) return [];
        throw e;
      }
      const runs: WorkflowRun[] = [];
      for (const e of entries) {
        if (!e.endsWith('.json')) continue;
        try {
          runs.push(JSON.parse(await fs.readFile(path.join(dir, e), 'utf8')) as WorkflowRun);
        } catch {}
      }
      runs.sort((a, b) => a.startedAt - b.startedAt);
      return runs;
    },
    catch: execErr('Failed to list workflows'),
  });
}

export function cancelRun(id: string): Effect.Effect<WorkflowRun, ToolError> {
  return Effect.gen(function* () {
    const run = yield* loadRun(id);
    if (run.status !== 'running')
      return yield* Effect.fail(
        ToolError.execution(name, `Workflow ${id} is already ${run.status} (cannot cancel)`),
      );
    const cancelled: WorkflowRun = { ...run, status: 'cancelled', finishedAt: Date.now() };
    yield* persistRun(cancelled);
    return cancelled;
  });
}

const fmtSteps = (steps: readonly WorkflowStep[]): string =>
  steps.length
    ? steps
        .map(
          (s, i) =>
            `  ${i + 1}. ${s.name}${s.dependsOn.length ? ` (depends on: ${s.dependsOn.join(', ')})` : ''}\n     prompt: ${s.prompt.length > 80 ? `${s.prompt.slice(0, 77)}...` : s.prompt}`,
        )
        .join('\n')
    : '  (no steps)';

/** workflow 核心逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。 */
function runWorkflow(input: typeof WorkflowInput.Type): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    switch (input.action) {
      case 'run': {
        const def = input.definition?.trim() ?? '';
        const stepsArr = input.steps ?? [];
        if (!def && !stepsArr.length)
          return yield* failV("action=run requires 'definition' or 'steps'");
        const parsed = yield* def
          ? parseDefinition(def)
          : Effect.succeed(parseStepsFromArray(stepsArr));
        const ordered = yield* topologicalSort(parsed);
        const defText = def || `(from steps array: ${stepsArr.length} item(s))`;
        const id = nextId();
        yield* persistRun({
          id,
          definition: defText,
          steps: ordered,
          status: 'running',
          startedAt: Date.now(),
        });
        return textResult(
          `Workflow started: ${id}\n\nSteps (topological order):\n${fmtSteps(ordered)}\n\nProcess each step; \`workflow get\` checks status, \`workflow cancel\` aborts.`,
          { metadata: { action: 'run', id, status: 'running', stepCount: ordered.length } },
        );
      }
      case 'list': {
        const runs = yield* loadAllRuns();
        if (!runs.length)
          return textResult('No workflow runs.', { metadata: { action: 'list', count: 0 } });
        return textResult(
          `Workflow runs (${runs.length}):\n${runs.map((r) => `  ${r.id} [${r.status}] ${r.steps.map((s) => s.name).join(' → ')}\n     definition: ${r.definition.length > 60 ? `${r.definition.slice(0, 57)}...` : r.definition}`).join('\n')}`,
          { metadata: { action: 'list', count: runs.length } },
        );
      }
      case 'get': {
        if (!input.workflowId) return yield* failV("action=get requires 'workflowId'");
        const r = yield* loadRun(input.workflowId);
        return textResult(
          `Status: ${r.status}\n\nSteps (topological order):\n${fmtSteps(r.steps)}\n\n${r.definition}`,
          { metadata: { action: 'get', run: r } },
        );
      }
      case 'cancel': {
        if (!input.workflowId) return yield* failV("action=cancel requires 'workflowId'");
        const c = yield* cancelRun(input.workflowId);
        return textResult(`cancelled ${input.workflowId}\nStatus: ${c.status}`, {
          metadata: { action: 'cancel', id: input.workflowId, status: c.status },
        });
      }
      default:
        return yield* failV(`Unsupported action: ${input.action}`);
    }
  });
}

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    return yield* runWorkflow(input);
  });
}

export const WorkflowTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(WorkflowInput),
  execute,
  maxResultSizeChars: 10000,
};
export const WorkflowToolV2: ToolV2<typeof WorkflowInput.Type, unknown> = Tool.make({
  name,
  description,
  input: WorkflowInput,
  output: Schema.Unknown,
  execute: (input, _ctx) => runWorkflow(input),
});
