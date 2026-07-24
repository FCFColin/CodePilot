import { Effect, Ref } from 'effect';
import { EnterPlanModeInput, ExitPlanModeInput, toInputSchema } from '../schema';
import { ToolContext, ToolDefinition, ToolError, textResult, type ToolV2 } from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import { toolDefinitionToV2 } from './registry/v2-bridge';
interface PlanModeState { active: boolean; goal?: string; summary?: string; }
const ref = Ref.unsafeMake(new Map<string, PlanModeState>());
const write = (sid: string, s: PlanModeState) => Ref.update(ref, (m) => new Map(m).set(sid, s));
const cur = (m: Map<string, PlanModeState>, sid: string) => m.get(sid) ?? { active: false };
export const resetPlanMode = (sid?: string) =>
  sid === undefined ? Ref.set(ref, new Map()) : Ref.update(ref, (m) => { const n = new Map(m); n.delete(sid); return n; });
export const getPlanModeState = (sid: string) => Effect.map(Ref.get(ref), (m) => cur(m, sid));
const withState = <T>(sid: string, fn: (p: PlanModeState) => Effect.Effect<T, ToolError>) =>
  Effect.flatMap(Ref.get(ref), (m) => fn(cur(m, sid)));
const decE = makeDecoder('enter_plan_mode', EnterPlanModeInput);
const decX = makeDecoder('exit_plan_mode', ExitPlanModeInput);
export const executeEnter = (rawInput: unknown, ctx: ToolContext) =>
  Effect.gen(function* () {
    const input = yield* decE(rawInput);
    return yield* withState(ctx.sessionID, (p) => Effect.gen(function* () {
      if (p.active) return textResult('Already in plan mode.');
      yield* write(ctx.sessionID, { active: true, goal: input.goal });
      return textResult(`Entered plan mode${input.goal ? ` (goal: ${input.goal})` : ''}.`);
    }));
  });
export const executeExit = (rawInput: unknown, ctx: ToolContext) =>
  Effect.gen(function* () {
    const input = yield* decX(rawInput);
    return yield* withState(ctx.sessionID, (p) => Effect.gen(function* () {
      if (!p.active) return textResult('Not in plan mode.');
      yield* write(ctx.sessionID, { active: false, goal: p.goal, summary: input.summary });
      return textResult(`Exited plan mode${input.summary ? `: ${input.summary}` : ''}.`);
    }));
  });
export const EnterPlanModeTool: ToolDefinition = {
  name: 'enter_plan_mode',
  description: `Enter plan mode (read-only analysis). Optional 'goal' scopes planning. Use exit_plan_mode to submit.`,
  inputSchema: toInputSchema(EnterPlanModeInput), execute: executeEnter, maxResultSizeChars: 2000,
};
export const ExitPlanModeTool: ToolDefinition = {
  name: 'exit_plan_mode',
  description: `Exit plan mode and submit plan. Optional 'summary' describes the plan.`,
  inputSchema: toInputSchema(ExitPlanModeInput), execute: executeExit, maxResultSizeChars: 5000,
};
export const EnterPlanModeToolV2: ToolV2<typeof EnterPlanModeInput.Type, unknown> = toolDefinitionToV2(EnterPlanModeTool, EnterPlanModeInput);
export const ExitPlanModeToolV2: ToolV2<typeof ExitPlanModeInput.Type, unknown> = toolDefinitionToV2(ExitPlanModeTool, ExitPlanModeInput);
