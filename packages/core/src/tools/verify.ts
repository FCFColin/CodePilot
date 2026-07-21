import { Effect } from 'effect';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { VerifyPlanExecutionInput, toInputSchema } from '../schema';
import {
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
  type ToolV2,
} from '@codepilot/tool';
import { decodeInput as makeDecoder } from '../utils';
import { toolDefinitionToV2 } from './registry/v2-bridge';
import { loadPlan } from '../agent/plan-mode-v2';

const name = 'verify_plan_execution';

const description = `Verify that a plan was executed correctly. Loads the plan by planId from the PlanStore (~/.codepilot/plans/), parses its steps, and checks each step against the working directory: file existence and code-symbol presence. Returns a per-step verification report (completed / partial / missing / failed) plus an overall verdict. Pass planId to verify a specific plan; omit to verify the current plan.`;

export interface StepVerification {
  readonly stepId: string;
  readonly description: string;
  readonly status: 'completed' | 'partial' | 'missing' | 'failed';
  readonly evidence: ReadonlyArray<string>;
  readonly checks: {
    readonly filesExpected: ReadonlyArray<string>;
    readonly filesFound: ReadonlyArray<string>;
    readonly filesMissing: ReadonlyArray<string>;
    readonly patternsExpected: ReadonlyArray<string>;
    readonly patternsFound: ReadonlyArray<string>;
    readonly patternsMissing: ReadonlyArray<string>;
  };
}

let currentPlanId = 'default';

export const setCurrentPlan = (planId: string): Effect.Effect<void> =>
  Effect.sync(() => {
    currentPlanId = planId;
  });

const decodeInput = makeDecoder(name, VerifyPlanExecutionInput);

interface ParsedStep {
  readonly id: string;
  readonly text: string;
}

function parseSteps(content: string): ReadonlyArray<ParsedStep> {
  if (!content || !content.trim()) return [];
  const m = content.match(/##\s*Step-by-Step\s*\n([\s\S]*?)(?:\n##\s|$)/i);
  const steps: ParsedStep[] = [];
  let idx = 0;
  for (const line of (m ? m[1] : content).split('\n')) {
    const lm = line.match(/^\s*(?:(\d+)[.)]|[-*]\s*\[[ xX]\])\s+(.+)$/);
    if (lm) steps.push({ id: `step-${++idx}`, text: lm[2].trim() });
  }
  return steps;
}

const FILE_PATH_RE = /`([a-zA-Z0-9_\-/\\]+\.[a-zA-Z]{1,10})`/g;
const IDENT_RE = /`([a-zA-Z_][a-zA-Z0-9_-]*)`/g;
const FAILED_MARKER_RE = /\[FAILED\]/i;

function extractFilePaths(text: string): ReadonlyArray<string> {
  const seen = new Set<string>(),
    out: string[] = [];
  FILE_PATH_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FILE_PATH_RE.exec(text)) !== null) {
    const p = m[1].replace(/\\/g, '/');
    if (!seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  }
  return out;
}

function extractPatterns(text: string): ReadonlyArray<string> {
  const seen = new Set<string>(),
    out: string[] = [];
  IDENT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IDENT_RE.exec(text)) !== null) {
    const ident = m[1];
    if (/\.[a-zA-Z]{1,10}$/.test(ident)) continue;
    if (!seen.has(ident)) {
      seen.add(ident);
      out.push(ident);
    }
  }
  return out;
}

function verifyStep(step: ParsedStep, workdir: string): Effect.Effect<StepVerification> {
  return Effect.gen(function* () {
    const filePaths = extractFilePaths(step.text);
    const patterns = extractPatterns(step.text);
    const isFailed = FAILED_MARKER_RE.test(step.text);
    const filesFound: string[] = [],
      filesMissing: string[] = [];
    const patternsFound: string[] = [],
      patternsMissing: string[] = [];
    const evidence: string[] = [];
    let status: StepVerification['status'];

    if (isFailed || filePaths.length === 0) {
      status = isFailed ? 'failed' : 'completed';
      evidence.push(
        isFailed
          ? 'Step text contains [FAILED] marker'
          : 'No verifiable artifacts (no file paths in step text)',
      );
      if (isFailed) filesMissing.push(...filePaths);
      patternsMissing.push(...patterns);
    } else {
      const fileContents = new Map<string, string>();
      for (const fp of filePaths) {
        const abs = isAbsolute(fp) ? fp : join(workdir, fp);
        const r = yield* Effect.tryPromise({
          try: () => readFile(abs, 'utf8'),
          catch: (): Error => new Error('read failed'),
        }).pipe(Effect.either);
        if (r._tag === 'Right') {
          filesFound.push(fp);
          fileContents.set(fp, r.right);
        } else filesMissing.push(fp);
      }
      for (const pat of patterns) {
        if ([...fileContents.values()].some((c) => c.includes(pat))) patternsFound.push(pat);
        else patternsMissing.push(pat);
      }
      const hasPatterns = patterns.length > 0;
      const allFiles = filesFound.length === filePaths.length;
      const noFiles = filesFound.length === 0;
      const allPats = !hasPatterns || patternsFound.length === patterns.length;
      const noPats = !hasPatterns || patternsFound.length === 0;
      status = allFiles && allPats ? 'completed' : noFiles && noPats ? 'missing' : 'partial';
      evidence.push(
        allFiles
          ? `All ${filePaths.length} file(s) exist`
          : noFiles
            ? `All ${filesMissing.length} file(s) missing`
            : `${filesFound.length}/${filePaths.length} file(s) exist`,
      );
      if (hasPatterns)
        evidence.push(
          allPats
            ? `All ${patterns.length} pattern(s) found`
            : noPats
              ? `All ${patternsMissing.length} pattern(s) missing`
              : `${patternsFound.length}/${patterns.length} pattern(s) found`,
        );
    }

    return {
      stepId: step.id,
      description: step.text,
      status,
      evidence,
      checks: {
        filesExpected: filePaths,
        filesFound,
        filesMissing,
        patternsExpected: patterns,
        patternsFound,
        patternsMissing,
      },
    };
  });
}

export function execute(rawInput: unknown, ctx: ToolContext): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    const planId = input.planId ?? currentPlanId;
    const workdir = ctx.workdir ?? process.cwd();

    const loadResult = yield* loadPlan(planId).pipe(Effect.either);
    if (loadResult._tag === 'Left') {
      return textResult(`Plan '${planId}' not found in PlanStore. Cannot verify.`, {
        isError: true,
        metadata: { planId, verified: false, reason: 'plan_not_found' },
      });
    }
    const plan = loadResult.right;

    const parsedSteps = parseSteps(plan.content);
    if (parsedSteps.length === 0) {
      return textResult(`No steps found in plan '${planId}'. Nothing to verify.`, {
        metadata: { planId, verified: false, reason: 'no_steps' },
      });
    }

    const verifications: StepVerification[] = [];
    for (const step of parsedSteps) {
      const v = yield* verifyStep(step, workdir);
      verifications.push(v);
      if (input.checkAll === false && (v.status === 'missing' || v.status === 'failed')) break;
    }

    const counts = { completed: 0, partial: 0, missing: 0, failed: 0 };
    for (const v of verifications) counts[v.status]++;
    const verified = counts.failed === 0 && counts.missing === 0 && counts.partial === 0;

    const lines = [
      `Plan: ${planId}`,
      `  Goal: ${plan.goal}`,
      `  Steps: ${verifications.length} total — ${counts.completed} completed, ${counts.partial} partial, ${counts.missing} missing, ${counts.failed} failed`,
      `  Verification: ${verified ? 'PASSED' : 'FAILED'}`,
      ...verifications.flatMap((v) => [
        `  - ${v.stepId} [${v.status.toUpperCase()}]: ${v.description}`,
        ...v.evidence.map((e) => `      · ${e}`),
      ]),
    ];

    return textResult(lines.join('\n'), {
      metadata: { planId, verified, total: verifications.length, ...counts, steps: verifications },
    });
  });
}

export const VerifyPlanExecutionTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(VerifyPlanExecutionInput),
  execute,
  maxResultSizeChars: 10000,
};

export const VerifyPlanExecutionToolV2: ToolV2<typeof VerifyPlanExecutionInput.Type, unknown> =
  toolDefinitionToV2(VerifyPlanExecutionTool, VerifyPlanExecutionInput);
