// @codepilot/llm — Ultrathinks / Thinking Budget 关键词触发（Task P1-10）
//
// 对标 langcli `src/utils/thinking.ts`，扩展为多 provider 支持。
//
// 设计要点：
// - 纯函数模块（无 Effect / 无 Service 依赖），可在 AgentLoop / UI / 测试中直接调用
// - 关键词分两层：
//   * Tier 1（max, budget=31999）：ultrathink / think harder / think a lot / think more / megathink
//   * Tier 2（medium, budget=12000）：think（plain）
// - hasUltrathinkKeyword 仅检测 Tier 1（与 AgentLoop 注入 budget=31999 对齐）
// - findThinkingTriggerPositions 返回所有触发位置（含 Tier 2，供 UI 高亮）
// - modelSupportsThinking 按 provider 检测（Anthropic / Gemini 支持 thinking 参数；
//   OpenAI 用 reasoning_effort，不走 thinking 通道，故返回 false）

// ============================================================================
// 常量
// ============================================================================

/** Tier 1 关键词命中时注入的最大 budget_tokens（Anthropic thinking API）。 */
export const ULTRATHINK_BUDGET_TOKENS = 31_999;

/** Tier 2 关键词（plain "think"）命中的中等 budget_tokens。 */
export const THINK_BUDGET_TOKENS = 12_000;

/**
 * Tier 1 关键词正则列表（max budget）。
 *
 * 顺序：先匹配多词短语，再匹配单词，避免 "think harder" 被 "think" 提前截断。
 * 正则使用 \b 词边界 + i 忽略大小写。
 */
const TIER1_PATTERNS: ReadonlyArray<RegExp> = [
  /\bultrathink\b/gi,
  /\bthink\s+harder\b/gi,
  /\bthink\s+a\s+lot\b/gi,
  /\bthink\s+more\b/gi,
  /\bmegathink\b/gi,
];

/** Tier 2 关键词正则（plain "think"，medium budget）。 */
const TIER2_PATTERNS: ReadonlyArray<RegExp> = [/\bthink\b/gi];

// ============================================================================
// 类型
// ============================================================================

/** 触发关键词位置（供 UI 高亮 + AgentLoop 注入使用）。 */
export interface ThinkingTrigger {
  /** 命中的关键词原文（保留大小写）。 */
  readonly word: string;
  /** 起始字节偏移（UTF-16 code unit index，与 String.prototype.indexOf 对齐）。 */
  readonly start: number;
  /** 结束字节偏移（exclusive）。 */
  readonly end: number;
  /** 该关键词对应的 budget_tokens。 */
  readonly budgetTokens: number;
  /** 关键词层级：tier1=ultrathink 系列，tier2=plain think。 */
  readonly tier: 1 | 2;
}

// ============================================================================
// hasUltrathinkKeyword — 检测 Tier 1 关键词
// ============================================================================

/**
 * 检测文本是否包含 Tier 1 ultrathink 关键词。
 *
 * 命中任一 Tier 1 关键词即返回 true（用于 AgentLoop 注入 budget=31999）。
 * 注意：plain "think" 不在此函数检测范围（避免误触发）。
 *
 * 对标 langcli `hasUltrathinkKeyword`，扩展关键词列表。
 */
export function hasUltrathinkKeyword(text: string): boolean {
  if (!text) return false;
  for (const re of TIER1_PATTERNS) {
    // 用 fresh copy 测试，避免共享 lastIndex 状态泄漏
    const fresh = new RegExp(re.source, re.flags);
    if (fresh.test(text)) return true;
  }
  return false;
}

// ============================================================================
// findThinkingTriggerPositions — 返回所有触发位置（UI 高亮用）
// ============================================================================

/**
 * 查找文本中所有 thinking 触发关键词的位置。
 *
 * 返回 Tier 1 + Tier 2 所有命中，按 start 升序排列。
 * 重复命中（如 "ultrathink ultrathink"）均会返回。
 *
 * 注意：Tier 2 的 "think" 与 Tier 1 的 "ultrathink"/"megathink" 不会重叠，
 * 因为 \bthink\b 在 "ultrathink" 内部不存在词边界。
 */
export function findThinkingTriggerPositions(text: string): ReadonlyArray<ThinkingTrigger> {
  if (!text) return [];
  const positions: ThinkingTrigger[] = [];

  for (const re of TIER1_PATTERNS) {
    const fresh = new RegExp(re.source, re.flags);
    for (const match of text.matchAll(fresh)) {
      if (match.index !== undefined) {
        positions.push({
          word: match[0],
          start: match.index,
          end: match.index + match[0].length,
          budgetTokens: ULTRATHINK_BUDGET_TOKENS,
          tier: 1,
        });
      }
    }
  }

  for (const re of TIER2_PATTERNS) {
    const fresh = new RegExp(re.source, re.flags);
    for (const match of text.matchAll(fresh)) {
      if (match.index !== undefined) {
        positions.push({
          word: match[0],
          start: match.index,
          end: match.index + match[0].length,
          budgetTokens: THINK_BUDGET_TOKENS,
          tier: 2,
        });
      }
    }
  }

  // 按 start 升序排列（UI 渲染顺序）
  positions.sort((a, b) => a.start - b.start);
  return positions;
}

// ============================================================================
// modelSupportsThinking — 按 provider 检测模型是否支持 thinking 参数
// ============================================================================

/**
 * 检测模型是否支持 thinking 参数注入。
 *
 * Anthropic thinking API（type: "enabled", budget_tokens: N）仅适用于：
 * - Anthropic: claude-3-7-sonnet / claude-3-7-opus / claude-sonnet-4 / claude-opus-4 等
 * - Gemini: gemini-2.0-flash-thinking / gemini-2.5-*（含 thinking 支持）
 *
 * OpenAI o1/o3/o4 等使用 reasoning_effort 参数（非 thinking），故返回 false。
 * 其他模型默认 false。
 *
 * @param model 模型 ID（如 "claude-sonnet-4-20250514"）
 * @param provider 可选 provider 名（如 "anthropic"）。未提供时从 model 名推断。
 */
export function modelSupportsThinking(model: string, provider?: string): boolean {
  if (!model) return false;
  const m = model.toLowerCase();
  const p = provider?.toLowerCase() ?? inferProviderFromModel(m);

  switch (p) {
    case 'anthropic':
      // Claude 3.7+ 与 Claude 4+ 系列
      return (
        m.startsWith('claude-3-7-') ||
        m.startsWith('claude-sonnet-4') ||
        m.startsWith('claude-opus-4') ||
        m.startsWith('claude-haiku-4') ||
        m.startsWith('claude-4-')
      );
    case 'google':
    case 'google-ai':
      // Gemini 2.0-flash-thinking 与 2.5+ 系列
      return (
        m.includes('flash-thinking') ||
        m.startsWith('gemini-2.5-') ||
        m.startsWith('gemini-2.0-flash-thinking')
      );
    case 'openai':
    case 'openai-compat':
    case 'azure':
      // OpenAI 用 reasoning_effort，不通过 thinking 参数注入
      return false;
    default:
      // 其他 provider 保守返回 false
      return false;
  }
}

/**
 * 从模型名推断 provider（当 provider 参数未提供时使用）。
 *
 * 仅做前缀启发式推断，无法识别的模型返回空字符串。
 */
function inferProviderFromModel(lowerModel: string): string {
  if (lowerModel.startsWith('claude-')) return 'anthropic';
  if (lowerModel.startsWith('gemini-')) return 'google';
  if (
    lowerModel.startsWith('gpt-') ||
    lowerModel.startsWith('o1') ||
    lowerModel.startsWith('o3') ||
    lowerModel.startsWith('o4')
  ) {
    return 'openai';
  }
  return '';
}

// ============================================================================
// buildThinkingConfig — 构造 ThinkingConfig（供 AgentLoop 集成使用）
// ============================================================================

/**
 * 根据用户输入文本 + 模型，构造 ThinkingConfig（若应启用）。
 *
 * 规则：
 * - 若 model 不支持 thinking → 返回 undefined（不注入）
 * - 若 text 含 Tier 1 关键词 → 返回 enabled=true, budgetTokens=31999
 * - 否则 → 返回 undefined（不注入，保持现有行为）
 *
 * reasoningEffort 默认 "high"（与 DEFAULT_PROVIDER_CONFIG 对齐）。
 */
export function buildThinkingConfig(
  text: string,
  model: string,
  provider?: string,
):
  | {
      readonly enabled: true;
      readonly reasoningEffort: 'low' | 'medium' | 'high';
      readonly budgetTokens: number;
    }
  | undefined {
  if (!modelSupportsThinking(model, provider)) return undefined;
  if (!hasUltrathinkKeyword(text)) return undefined;
  return {
    enabled: true,
    reasoningEffort: 'high',
    budgetTokens: ULTRATHINK_BUDGET_TOKENS,
  };
}
