// CommitMessageGenerator — 函数式实现（Task 2.4: 从 Context.Tag 降级为函数）
// : generateCommitMessage (纯函数) + generateCommitMessageFromLlm (LLMProvider 依赖)
//
// - Python generate(): 纯规则生成（关键词识别 + 文件名提取 + 截断）
// - Python generate_from_llm(provider, diff_summary): 调用 BaseProvider.chat 流式
// - TS generateCommitMessage(): 同等规则（纯函数）
// - TS generateCommitMessageFromLlm(): 通过 LLMProvider Service 流式收集 TextDelta，
//   失败时降级为规则生成（保持 Python 回退语义）
import { Effect, Stream } from 'effect';
import { LLMProvider } from '@codepilot/llm';
import {
  ACTION_KEYWORDS,
  CODEPILOT_PREFIX,
  DEFAULT_COMMIT_MAX_LENGTH,
  FILE_PATTERN,
  type CommitGenError,
} from './types';

// ============================================================================
// 配置
// ============================================================================

export interface CommitGenConfig {
  /** 提交信息最大长度（对应 Python generate(max_length=72)）。 */
  readonly maxLength?: number;
  /** LLM 调用使用的 provider 名称（LLMRequest.model.provider）。 */
  readonly providerId?: string;
  /** LLM 调用使用的 model 名称（LLMRequest.model.model）。 */
  readonly modelName?: string;
  /** LLM 调用使用的 maxTokens（默认 64，提交信息不需要长输出）。 */
  readonly llmMaxTokens?: number;
  /** LLM 调用使用的 temperature（默认 0.3，偏确定性）。 */
  readonly llmTemperature?: number;
}

const DEFAULT_LLM_MAX_TOKENS = 64;
const DEFAULT_LLM_TEMPERATURE = 0.3;
const DEFAULT_PROVIDER_ID = 'anthropic';
const DEFAULT_MODEL_NAME = 'claude-3-5-haiku-latest';

// ============================================================================
// 系统提示（对应 Python generate_from_llm 中的 system_prompt）
// ============================================================================

const SYSTEM_PROMPT =
  'You are a commit message generator. ' +
  'Generate a concise git commit message based on the given diff summary. ' +
  'Rules:\n' +
  "1. The message MUST start with '[codepilot] ' prefix.\n" +
  '2. The total message length MUST NOT exceed 72 characters.\n' +
  '3. Do NOT use any Markdown formatting.\n' +
  '4. Output ONLY the commit message, nothing else.\n' +
  '5. Use English, describe the change concisely.';

// ============================================================================
// 规则生成核心（对应 Python generate 内部逻辑）
// ============================================================================

/** 识别操作类型关键词（对应 Python _ACTION_KEYWORDS 遍历）。 */
function detectAction(summaryLower: string): string {
  for (const [keyword, mapped] of ACTION_KEYWORDS) {
    if (summaryLower.includes(keyword)) return mapped;
  }
  return 'update';
}

/** 提取文件名并去重保序（对应 Python _FILE_PATTERN.findall + 去重）。 */
function extractFiles(diffSummary: string): string[] {
  const matches = diffSummary.match(FILE_PATTERN);
  if (!matches) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const f of matches) {
    if (!seen.has(f)) {
      seen.add(f);
      result.push(f);
    }
  }
  return result;
}

/**
 * 规则生成提交信息（纯函数，对应 Python generate）。
 */
export function generateCommitMessage(
  diffSummary: string,
  maxLength: number = DEFAULT_COMMIT_MAX_LENGTH,
): string {
  const summaryLower = diffSummary.toLowerCase();
  const action = detectAction(summaryLower);
  const files = extractFiles(diffSummary);

  let message: string;
  if (files.length > 0) {
    message = `${CODEPILOT_PREFIX} ${action}: ${files.join(', ')}`;
  } else {
    message = `${CODEPILOT_PREFIX} ${diffSummary.trim()}`;
  }

  // 截断到 maxLength（保留 3 字符给 "..."）
  if (message.length > maxLength) {
    const truncateLen = Math.max(0, maxLength - 3);
    message = message.slice(0, truncateLen) + '...';
  }
  return message;
}

/**
 * 清理 LLM 输出：去除首尾空白、确保前缀、截断到 72 字符
 * （对应 Python generate_from_llm 末尾的清理逻辑）。
 */
function cleanLlmOutput(accumulated: string): string {
  let message = accumulated.trim();
  if (!message.startsWith(CODEPILOT_PREFIX)) {
    message = `${CODEPILOT_PREFIX} ${message}`;
  }
  if (message.length > DEFAULT_COMMIT_MAX_LENGTH) {
    message = message.slice(0, DEFAULT_COMMIT_MAX_LENGTH - 3) + '...';
  }
  return message;
}

// ============================================================================
// LLM 生成（对应 Python generate_from_llm）
// ============================================================================

/**
 * 调用 LLM provider 生成提交信息（对应 Python generate_from_llm）。
 *
 * 系统提示要求生成不超过 72 字符的 git 提交信息，前缀固定 [codepilot]，
 * 禁止 Markdown。失败时降级为规则生成（保持 Python 回退语义）。
 *
 * 需要 LLMProvider Service 在 Effect 上下文中。
 */
export function generateCommitMessageFromLlm(
  diffSummary: string,
  config: CommitGenConfig = {},
): Effect.Effect<string, CommitGenError, LLMProvider> {
  return Effect.gen(function* () {
    const provider = yield* LLMProvider;
    const request = {
      model: {
        provider: config.providerId ?? DEFAULT_PROVIDER_ID,
        model: config.modelName ?? DEFAULT_MODEL_NAME,
      },
      messages: [
        {
          role: 'user' as const,
          content: `Diff summary:\n${diffSummary}\n\nGenerate a commit message:`,
        },
      ],
      systemPrompt: SYSTEM_PROMPT,
      tools: [],
      stream: true,
      maxTokens: config.llmMaxTokens ?? DEFAULT_LLM_MAX_TOKENS,
      temperature: config.llmTemperature ?? DEFAULT_LLM_TEMPERATURE,
    };

    // 流式收集 TextDelta，失败时返回空串以触发规则生成降级
    // （对应 Python generate_from_llm 中 except 块回退到 generate）
    const accumulated = yield* provider.stream(request).pipe(
      Stream.runFold('', (acc, ev) => (ev._tag === 'TextDelta' ? acc + ev.text : acc)),
      Effect.catchAllCause((cause) =>
        Effect.logWarning('[CommitGen] LLM stream 失败（降级到规则生成）', { cause }).pipe(
          Effect.andThen(Effect.succeed('')),
        ),
      ),
    );

    if (accumulated === '') {
      // LLM 失败或空输出，降级到规则生成（保持 Python 回退语义）
      return generateCommitMessage(diffSummary, config.maxLength ?? DEFAULT_COMMIT_MAX_LENGTH);
    }
    return cleanLlmOutput(accumulated);
  });
}
