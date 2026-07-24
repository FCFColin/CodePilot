// QuestionService - 用户提问管理器
// 迁移自 legacy/python/codepilot/security/question.py (QuestionManager)
//
// 设计:
// - 基于 Effect + readline 实现异步用户提问
// - 支持多选项选择 (编号) 和自由文本输入
// - 满足 codepilot_tools._impl.question.QuestionHandler 协议
// - 与 ApprovalService 的 PromptFn 模式一致 (Effect.async + readline)
//
//   class QuestionManager:
//       async def ask(self, question, options=None, allow_free_text=True) -> str
//
// 用法:
//   const result = await Effect.runPromise(
//     QuestionService.pipe(
//       Effect.flatMap((svc) => svc.ask("Continue?", ["yes", "no"], true)),
//       Effect.provide(QuestionLive),
//     ),
//   )

import { createInterface } from 'node:readline';
import { Context, Effect, Layer, Schema } from 'effect';
/** Max question attempts (inlined from constants.ts) */
const QUESTION_MAX_ATTEMPTS = 100;

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class QuestionError extends Schema.TaggedError<QuestionError>()('QuestionError', {
  message: Schema.String,
}) {}

// ---------------------------------------------------------------------------
// 常量 (与 Python 一致)
// ---------------------------------------------------------------------------

/** 问题文本最大长度 (Python: _MAX_QUESTION_LENGTH = 2000) */
export const MAX_QUESTION_LENGTH = 2000;

// ---------------------------------------------------------------------------
// 提示函数类型 (与 ApprovalService.PromptFn 模式一致)
// ---------------------------------------------------------------------------

/** 输出函数: 向用户展示提示文本 (默认 console.log) */
export type PrintFn = (text: string) => Effect.Effect<void, never>;

/** 输入函数: 读取用户一行输入 (默认 readline) */
export type ReadFn = (prompt: string) => Effect.Effect<string, QuestionError>;

// ---------------------------------------------------------------------------
// QuestionConfig
// ---------------------------------------------------------------------------

export interface QuestionConfig {
  /** 输出函数 (默认 console.log) */
  readonly print?: PrintFn;
  /** 输入函数 (默认 consoleRead) */
  readonly read?: ReadFn;
}

// ---------------------------------------------------------------------------
// QuestionService Effect Service
// ---------------------------------------------------------------------------

export class QuestionService extends Context.Tag('QuestionService')<
  QuestionService,
  {
    /**
     * 向用户提问并等待回答
     *
     * @param question 问题文本
     * @param options 可选的选项列表
     * @param allowFreeText 是否允许自由文本输入 (默认 true)
     * @returns 用户的回答
     */
    readonly ask: (
      question: string,
      options?: ReadonlyArray<string>,
      allowFreeText?: boolean,
    ) => Effect.Effect<string, QuestionError>;
  }
>() {}

// ---------------------------------------------------------------------------
// 渲染提问面板
// ---------------------------------------------------------------------------

export function renderQuestion(
  question: string,
  options: ReadonlyArray<string> | undefined,
  allowFreeText: boolean,
): string {
  // 截断过长的问题
  const displayQuestion =
    question.length > MAX_QUESTION_LENGTH
      ? `${question.slice(0, MAX_QUESTION_LENGTH)}...[truncated]`
      : question;

  const lines: string[] = [];
  lines.push('❓ Agent 提问');
  lines.push('');
  lines.push(displayQuestion);

  if (options && options.length > 0) {
    lines.push('');
    lines.push('选项：');
    options.forEach((opt, i) => {
      lines.push(`  ${i + 1}. ${opt}`);
    });
  }

  if (allowFreeText) {
    lines.push('');
    lines.push('（可直接输入选项编号或自定义回答）');
  } else if (options && options.length > 0) {
    lines.push('');
    lines.push('（请输入选项编号）');
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 解析用户输入
// ---------------------------------------------------------------------------

export type ParseResult =
  | { readonly ok: true; readonly answer: string }
  | { readonly ok: false; readonly reason: 'empty' | 'invalid_number' | 'free_text_disabled' };

/**
 * 解析用户输入, 验证是否为有效回答
 * - 有 options 时: 优先匹配编号, 不匹配时按 allowFreeText 决定
 * - 无 options 时: 直接返回 (空字符串视为无效, 要求重新输入)
 */
export function parseAnswer(
  raw: string,
  options: ReadonlyArray<string> | undefined,
  allowFreeText: boolean,
): ParseResult {
  const trimmed = raw.trim();

  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }

  if (options && options.length > 0) {
    if (/^\d+$/.test(trimmed)) {
      const idx = Number(trimmed) - 1;
      if (idx >= 0 && idx < options.length) {
        return { ok: true, answer: options[idx]! };
      }
      return { ok: false, reason: 'invalid_number' };
    }
    if (allowFreeText) {
      return { ok: true, answer: trimmed };
    }
    return { ok: false, reason: 'free_text_disabled' };
  }

  // 无 options 模式: 直接返回 (allow_free_text 隐含为 true)
  return { ok: true, answer: trimmed };
}

// ---------------------------------------------------------------------------
// 默认 Console 输入函数 (使用 readline, 与 ApprovalService.consolePrompt 一致)
// ---------------------------------------------------------------------------

export const consoleRead: ReadFn = (prompt: string) =>
  Effect.async<string, QuestionError>((resume) => {
    try {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      rl.question(prompt, (answer) => {
        rl.close();
        resume(Effect.succeed(answer));
      });
    } catch (e) {
      resume(Effect.fail(new QuestionError({ message: `console read failed: ${String(e)}` })));
    }
  });

/** 默认 Console 输出函数 */
export const consolePrint: PrintFn = (text: string) =>
  Effect.sync(() => {
    console.log(text);
  });

// ---------------------------------------------------------------------------
// 测试用: 内存队列输入函数
// ---------------------------------------------------------------------------

/**
 * 创建一个从预定义答案队列读取的 read 函数 (用于测试)
 * 与 ApprovalService.queuePrompt 模式一致
 */
export const queueRead = (
  answers: ReadonlyArray<string>,
): { read: ReadFn; remaining: () => number; printed: () => string[] } => {
  const queue = [...answers];
  const printedLines: string[] = [];
  return {
    read: (_prompt: string) =>
      Effect.sync(() => {
        if (queue.length === 0) {
          throw new Error('queueRead: no more answers');
        }
        return queue.shift()!;
      }),
    remaining: () => queue.length,
    printed: () => printedLines,
  };
};

// ---------------------------------------------------------------------------
// QuestionLive - 默认实现 (使用 consoleRead + consolePrint)
// ---------------------------------------------------------------------------

function makeQuestionLive(config: QuestionConfig) {
  const printFn = config.print ?? consolePrint;
  const readFn = config.read ?? consoleRead;

  const ask = (
    question: string,
    options: ReadonlyArray<string> | undefined,
    allowFreeText: boolean = true,
  ): Effect.Effect<string, QuestionError> =>
    Effect.gen(function* () {
      // 1. 渲染并显示提问面板
      const panel = renderQuestion(question, options, allowFreeText);
      yield* printFn(panel);

      // 2. 循环读取输入直到获得有效回答
      // 设置最大重试次数避免无限循环 (Python 版无限制, TS 版增加安全边界)
      const maxAttempts = QUESTION_MAX_ATTEMPTS;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const hint =
          options && options.length > 0
            ? `\n输入编号${allowFreeText ? '或自定义回答' : ''} > `
            : '\n> ';
        const raw = yield* readFn(hint);
        const result = parseAnswer(raw, options, allowFreeText);

        if (result.ok) {
          return result.answer;
        }

        // 显示错误提示
        const reason = (result as { readonly reason: string }).reason;
        if (reason === 'empty') {
          if (options && options.length > 0) {
            yield* printFn('[yellow]请输入选项编号或自定义回答[/yellow]');
          } else {
            yield* printFn('[yellow]请输入回答[/yellow]');
          }
        } else if (reason === 'invalid_number') {
          yield* printFn(`[yellow]无效的编号, 请输入 1-${options!.length}[/yellow]`);
        } else if (reason === 'free_text_disabled') {
          yield* printFn('[yellow]请输入选项编号, 不支持自由文本输入[/yellow]');
        }
      }

      return yield* Effect.fail(new QuestionError({ message: 'max attempts reached' }));
    });

  return Layer.effect(QuestionService, Effect.succeed(QuestionService.of({ ask })));
}

export const QuestionLive = makeQuestionLive({});

/**
 * 创建自定义配置的 QuestionLive (用于测试注入 mock read/print)
 */
export const makeQuestionLayer = (config: QuestionConfig) => makeQuestionLive(config);
