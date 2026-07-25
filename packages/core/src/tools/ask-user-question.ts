import { Effect, Schema } from 'effect';
import { QuestionService } from '../tool-framework';
import { AskUserQuestionInput } from '../schema';
import {
  Tool,
  type ToolContext,
  ToolError,
  type ToolResult,
  type ToolV2,
  errorResult,
  textResult,
} from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';

/**
 * ask_user_question tool — 向用户提出结构化多选问题。
 *
 * 对标 Claude Code 的 AskUserQuestion 工具，允许 Agent 在执行过程中
 * 向用户提问并等待回答。支持：
 * - 多问题（一次调用可问多个问题）
 * - 每个问题有多个选项（最少 2 个），每个选项包含 id 和 label
 * - 单选 / 多选（allowMultiple）
 *
 * 依赖: QuestionService（用户交互由 Layer 实现，默认使用 readline）
 *
 * 设计要点：
 * - 使用工厂函数模式注入 QuestionService（与 memory/skill 等工具一致）
 * - QuestionService.ask 返回选项 label，工具内部映射回 option.id
 * - 多选场景：提示用户输入逗号分隔的编号，工具解析后映射为 id 数组
 * - QuestionError 通过 Effect.mapError 转为 ToolError（不中断 AgentLoop 流）
 */

export const name = 'ask_user_question';

export const description = `Ask the user structured multiple-choice questions. Present one or more questions, each with predefined options (minimum 2). Supports single-select and multi-select per question. Use this tool when you need user input to proceed — e.g., choosing between approaches, confirming a direction, or gathering preferences. The user selects options by number. Results are returned as a JSON object mapping question IDs to selected option IDs.`;

// ---------------------------------------------------------------------------
// 依赖类型
// ---------------------------------------------------------------------------

export interface AskUserQuestionToolDeps {
  readonly questionService: typeof QuestionService.Service;
}

// ---------------------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------------------

/**
 * 将用户的多选输入（逗号分隔编号）解析为选中的 option id 数组。
 *
 * QuestionService.ask 对单选返回 label 字符串，
 * 多选时我们使用 allowFreeText=true 让用户输入 "1,3" 这样的文本，
 * 然后手动解析编号并映射回 option id。
 */
function parseMultiSelectAnswer(
  raw: string,
  options: ReadonlyArray<{ id: string; label: string }>,
): string[] {
  const parts = raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const selectedIds: string[] = [];
  for (const part of parts) {
    // 尝试按编号匹配
    if (/^\d+$/.test(part)) {
      const idx = Number(part) - 1;
      if (idx >= 0 && idx < options.length) {
        selectedIds.push(options[idx]!.id);
        continue;
      }
    }
    // 尝试按 label 匹配
    const match = options.find((o) => o.label === part);
    if (match) {
      selectedIds.push(match.id);
    }
  }
  return selectedIds;
}

// ---------------------------------------------------------------------------
// 工具执行函数
// ---------------------------------------------------------------------------

const decodeInput = makeDecoder(name, AskUserQuestionInput);

/**
 * ask_user_question 工具核心执行逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。
 *
 * @param deps.questionService QuestionService 实例
 * @param input 已解码的工具输入
 */
const runAskUserQuestion = (
  deps: AskUserQuestionToolDeps,
  input: typeof AskUserQuestionInput.Type,
): Effect.Effect<ToolResult, ToolError> =>
  Effect.gen(function* () {
    // 校验：至少 1 个问题
    if (input.questions.length === 0) {
      return errorResult('ask_user_question: 至少需要 1 个问题');
    }

    // 校验：每个问题至少 2 个选项
    for (const q of input.questions) {
      if (q.options.length < 2) {
        return errorResult(`ask_user_question: 问题 "${q.id}" 至少需要 2 个选项`);
      }
    }

    const answers: Record<string, string | string[]> = {};

    for (const q of input.questions) {
      const optionLabels = q.options.map((o) => o.label);
      const allowMultiple = q.allowMultiple ?? false;

      if (allowMultiple) {
        // 多选：使用 allowFreeText=true，提示用户输入逗号分隔编号
        const multiPrompt = `${q.prompt}\n（请输入选项编号，多个用逗号分隔，如 "1,3"）`;
        const raw = yield* deps.questionService
          .ask(
            multiPrompt,
            optionLabels,
            true, // allowFreeText: 用户可输入 "1,3" 格式
          )
          .pipe(
            Effect.mapError((e) =>
              ToolError.execution(name, `问题 "${q.id}" 获取回答失败: ${e.message}`),
            ),
          );
        const selectedIds = parseMultiSelectAnswer(raw, q.options);
        answers[q.id] = selectedIds;
      } else {
        // 单选：使用 allowFreeText=false，用户只能选择编号
        const answer = yield* deps.questionService
          .ask(q.prompt, optionLabels, false)
          .pipe(
            Effect.mapError((e) =>
              ToolError.execution(name, `问题 "${q.id}" 获取回答失败: ${e.message}`),
            ),
          );
        // QuestionService.ask 返回的是 label，映射回 id
        const selected = q.options.find((o) => o.label === answer);
        answers[q.id] = selected?.id ?? answer;
      }
    }

    const output = JSON.stringify(answers, null, 2);
    return textResult(output, {
      metadata: { answers },
    });
  });

/**
 * ask_user_question 工具执行函数（从 V1 factory 提取，供 V2 + 测试共用）。
 *
 * @param deps.questionService QuestionService 实例
 * @param rawInput 工具输入（待解码）
 * @param _ctx 工具上下文
 */
export const executeAskUserQuestionTool = (
  deps: AskUserQuestionToolDeps,
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> =>
  Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    return yield* runAskUserQuestion(deps, input);
  });

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * 创建 ask_user_question 工具 V2 实例（opaque ToolV2）。
 *
 * 原生 V2 实现：execute 接收已解码输入（AskUserQuestionInput.Type）+ V2 ToolCallContext，
 * 内部调用 runAskUserQuestion（保留业务逻辑）。
 * - 未集成 ManagedFiles（output 为 JSON answers，不会超阈值）。
 */
export const makeAskUserQuestionToolV2 = (
  deps: AskUserQuestionToolDeps,
): ToolV2<typeof AskUserQuestionInput.Type, unknown> =>
  Tool.make({
    name,
    description,
    input: AskUserQuestionInput,
    output: Schema.Unknown,
    execute: (input, _ctx) => runAskUserQuestion(deps, input),
  });
