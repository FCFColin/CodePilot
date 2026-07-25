import { Effect, Schema } from 'effect';
import { VerifyPlanExecutionInput, toInputSchema } from '../schema';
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

/** verify_plan_execution 核心逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。 */
function runVerify(
  input: typeof VerifyPlanExecutionInput.Type,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const planId = input.planId ?? currentPlanId;
    // PlanStore persistence was removed (codebase-slim-v3): savePlan was never
    // called, so no plan can ever be loaded. Return "plan not found" unconditionally.
    return textResult(`Plan '${planId}' not found in PlanStore. Cannot verify.`, {
      isError: true,
      metadata: { planId, verified: false, reason: 'plan_not_found' },
    });
  });
}

export function execute(rawInput: unknown, ctx: ToolContext): Effect.Effect<ToolResult, ToolError> {
  void ctx;
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    return yield* runVerify(input);
  });
}

export const VerifyPlanExecutionTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(VerifyPlanExecutionInput),
  execute,
  maxResultSizeChars: 10000,
};

// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 toolDefinitionToV2）
export const VerifyPlanExecutionToolV2: ToolV2<typeof VerifyPlanExecutionInput.Type, unknown> =
  Tool.make({
    name,
    description,
    input: VerifyPlanExecutionInput,
    output: Schema.Unknown,
    execute: (input, _ctx) => runVerify(input),
  });
