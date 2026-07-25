import { Effect, Ref, Schema } from 'effect';
import { EnterPlanModeInput, ExitPlanModeInput, toInputSchema } from '../schema';
import { Tool, ToolContext, ToolDefinition, ToolError, textResult, type ToolV2 } from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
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

/** enter_plan_mode 核心逻辑（接收已解码输入 + sessionId，供 V1 wrapper + V2 原生共用）。 */
const runEnter = (sid: string, input: typeof EnterPlanModeInput.Type) =>
  withState(sid, (p) => Effect.gen(function* () {
    if (p.active) return textResult('Already in plan mode.');
    yield* write(sid, { active: true, goal: input.goal });
    return textResult(`Entered plan mode${input.goal ? ` (goal: ${input.goal})` : ''}.`);
  }));

/** exit_plan_mode 核心逻辑（接收已解码输入 + sessionId，供 V1 wrapper + V2 原生共用）。 */
const runExit = (sid: string, input: typeof ExitPlanModeInput.Type) =>
  withState(sid, (p) => Effect.gen(function* () {
    if (!p.active) return textResult('Not in plan mode.');
    yield* write(sid, { active: false, goal: p.goal, summary: input.summary });
    return textResult(`Exited plan mode${input.summary ? `: ${input.summary}` : ''}.`);
  }));

export const executeEnter = (rawInput: unknown, ctx: ToolContext) =>
  Effect.gen(function* () {
    const input = yield* decE(rawInput);
    return yield* runEnter(ctx.sessionID, input);
  });
export const executeExit = (rawInput: unknown, ctx: ToolContext) =>
  Effect.gen(function* () {
    const input = yield* decX(rawInput);
    return yield* runExit(ctx.sessionID, input);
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

// ============================================================================
// V2 Tool Definitions（P2-C-1: 原生 Tool.make 构造，不再经 toolDefinitionToV2）
// ============================================================================

/** enter_plan_mode V2 — 原生 Tool.make，execute 接收已解码输入 + V2 ToolCallContext。 */
export const EnterPlanModeToolV2: ToolV2<typeof EnterPlanModeInput.Type, unknown> = Tool.make({
  name: 'enter_plan_mode',
  description: `Enter plan mode (read-only analysis). Optional 'goal' scopes planning. Use exit_plan_mode to submit.`,
  input: EnterPlanModeInput,
  output: Schema.Unknown,
  execute: (input, ctx) => runEnter(ctx.sessionId, input),
});

/** exit_plan_mode V2 — 原生 Tool.make，execute 接收已解码输入 + V2 ToolCallContext。 */
export const ExitPlanModeToolV2: ToolV2<typeof ExitPlanModeInput.Type, unknown> = Tool.make({
  name: 'exit_plan_mode',
  description: `Exit plan mode and submit plan. Optional 'summary' describes the plan.`,
  input: ExitPlanModeInput,
  output: Schema.Unknown,
  execute: (input, ctx) => runExit(ctx.sessionId, input),
});
