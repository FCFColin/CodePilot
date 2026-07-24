import { Effect } from 'effect';
import { VerifyPlanExecutionInput, toInputSchema } from '../schema';
import {
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
  type ToolV2,
} from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import { toolDefinitionToV2 } from './registry/v2-bridge';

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

export function execute(rawInput: unknown, ctx: ToolContext): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    const planId = input.planId ?? currentPlanId;
    void ctx;

    // PlanStore persistence was removed (codebase-slim-v3): savePlan was never
    // called, so no plan can ever be loaded. Return "plan not found" unconditionally.
    return textResult(`Plan '${planId}' not found in PlanStore. Cannot verify.`, {
      isError: true,
      metadata: { planId, verified: false, reason: 'plan_not_found' },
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
