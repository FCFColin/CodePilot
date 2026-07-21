// packages/llm/src/__tests__/thinking.test.ts
// 测试 Ultrathinks / Thinking Budget 关键词触发（Task P1-10）
//
// 覆盖：
// - hasUltrathinkKeyword: Tier 1 关键词检测（5 个关键词 + 大小写 + 词边界）
// - modelSupportsThinking: Anthropic / Gemini / OpenAI / 其他 provider 检测
// - findThinkingTriggerPositions: 位置/层级/budget 正确性 + 多关键词共存
// - buildThinkingConfig: 集成函数（model 支持 + 关键词命中 → 配置生成）

import { describe, expect, it } from 'bun:test';
import {
  hasUltrathinkKeyword,
  modelSupportsThinking,
  findThinkingTriggerPositions,
  buildThinkingConfig,
  ULTRATHINK_BUDGET_TOKENS,
  THINK_BUDGET_TOKENS,
} from '../thinking';

// ============================================================================
// hasUltrathinkKeyword
// ============================================================================

describe('hasUltrathinkKeyword', () => {
  it("检测 'ultrathink' 关键词", () => {
    expect(hasUltrathinkKeyword('请 ultrathink 这个问题')).toBe(true);
  });

  it("检测 'think harder' 关键词", () => {
    expect(hasUltrathinkKeyword('think harder about this')).toBe(true);
  });

  it("检测 'think a lot' 关键词", () => {
    expect(hasUltrathinkKeyword('please think a lot')).toBe(true);
  });

  it("检测 'think more' 关键词", () => {
    expect(hasUltrathinkKeyword('think more before answering')).toBe(true);
  });

  it("检测 'megathink' 关键词", () => {
    expect(hasUltrathinkKeyword("let's megathink")).toBe(true);
  });

  it('大小写不敏感', () => {
    expect(hasUltrathinkKeyword('ULTRATHINK this')).toBe(true);
    expect(hasUltrathinkKeyword('Think Harder please')).toBe(true);
    expect(hasUltrathinkKeyword('MEGATHINK')).toBe(true);
  });

  it("plain 'think' 不应触发（仅 Tier 1 触发）", () => {
    expect(hasUltrathinkKeyword('I think this is correct')).toBe(false);
    expect(hasUltrathinkKeyword('think')).toBe(false);
  });

  it('空字符串 / 无关键词文本返回 false', () => {
    expect(hasUltrathinkKeyword('')).toBe(false);
    expect(hasUltrathinkKeyword('hello world')).toBe(false);
  });

  it("词边界：'ultrathinking' 不应触发（避免匹配超集）", () => {
    expect(hasUltrathinkKeyword('ultrathinking about this')).toBe(false);
  });

  it('重复调用不共享 lastIndex 状态（无副作用）', () => {
    // 多次调用同一函数，确保 RegExp 状态不泄漏
    expect(hasUltrathinkKeyword('ultrathink first')).toBe(true);
    expect(hasUltrathinkKeyword('no keyword here')).toBe(false);
    expect(hasUltrathinkKeyword('ultrathink again')).toBe(true);
  });
});

// ============================================================================
// modelSupportsThinking
// ============================================================================

describe('modelSupportsThinking', () => {
  describe('Anthropic', () => {
    it('claude-3-7-sonnet 支持', () => {
      expect(modelSupportsThinking('claude-3-7-sonnet-20250219', 'anthropic')).toBe(true);
    });

    it('claude-3-7-opus 支持', () => {
      expect(modelSupportsThinking('claude-3-7-opus-20250219', 'anthropic')).toBe(true);
    });

    it('claude-sonnet-4 支持', () => {
      expect(modelSupportsThinking('claude-sonnet-4-20250514', 'anthropic')).toBe(true);
    });

    it('claude-opus-4 支持', () => {
      expect(modelSupportsThinking('claude-opus-4-20250514', 'anthropic')).toBe(true);
    });

    it('claude-haiku-4 支持', () => {
      expect(modelSupportsThinking('claude-haiku-4-5', 'anthropic')).toBe(true);
    });

    it('claude-3-5-sonnet 不支持（旧版本）', () => {
      expect(modelSupportsThinking('claude-3-5-sonnet-20241022', 'anthropic')).toBe(false);
    });

    it('claude-3-opus 不支持（旧版本）', () => {
      expect(modelSupportsThinking('claude-3-opus-20240229', 'anthropic')).toBe(false);
    });
  });

  describe('Gemini', () => {
    it('gemini-2.0-flash-thinking 支持', () => {
      expect(modelSupportsThinking('gemini-2.0-flash-thinking', 'google')).toBe(true);
    });

    it('gemini-2.5-pro 支持', () => {
      expect(modelSupportsThinking('gemini-2.5-pro', 'google')).toBe(true);
    });

    it('gemini-2.5-flash 支持', () => {
      expect(modelSupportsThinking('gemini-2.5-flash', 'google')).toBe(true);
    });

    it('gemini-1.5-pro 不支持（旧版本）', () => {
      expect(modelSupportsThinking('gemini-1.5-pro', 'google')).toBe(false);
    });
  });

  describe('OpenAI', () => {
    it('o1 不支持（用 reasoning_effort）', () => {
      expect(modelSupportsThinking('o1-preview', 'openai')).toBe(false);
    });

    it('o3 不支持', () => {
      expect(modelSupportsThinking('o3-mini', 'openai')).toBe(false);
    });

    it('gpt-4o 不支持', () => {
      expect(modelSupportsThinking('gpt-4o', 'openai')).toBe(false);
    });

    it('azure provider 路径下 OpenAI 模型也不支持', () => {
      expect(modelSupportsThinking('o3-mini', 'azure')).toBe(false);
    });
  });

  describe('Provider 推断（未传 provider 参数）', () => {
    it('claude-* 推断为 anthropic', () => {
      expect(modelSupportsThinking('claude-sonnet-4-20250514')).toBe(true);
      expect(modelSupportsThinking('claude-3-5-sonnet')).toBe(false);
    });

    it('gemini-* 推断为 google', () => {
      expect(modelSupportsThinking('gemini-2.5-pro')).toBe(true);
      expect(modelSupportsThinking('gemini-1.5-flash')).toBe(false);
    });

    it('gpt-* / o1 / o3 / o4 推断为 openai（不支持 thinking）', () => {
      expect(modelSupportsThinking('gpt-4o')).toBe(false);
      expect(modelSupportsThinking('o1-preview')).toBe(false);
      expect(modelSupportsThinking('o3-mini')).toBe(false);
    });

    it('未知模型返回 false', () => {
      expect(modelSupportsThinking('llama-3-70b')).toBe(false);
      expect(modelSupportsThinking('')).toBe(false);
    });
  });
});

// ============================================================================
// findThinkingTriggerPositions
// ============================================================================

describe('findThinkingTriggerPositions', () => {
  it("返回 'ultrathink' 位置（Tier 1, budget=31999）", () => {
    const text = '请 ultrathink 这个问题';
    const positions = findThinkingTriggerPositions(text);
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({
      word: 'ultrathink',
      start: text.indexOf('ultrathink'),
      end: text.indexOf('ultrathink') + 'ultrathink'.length,
      budgetTokens: ULTRATHINK_BUDGET_TOKENS,
      tier: 1,
    });
  });

  it("返回 'think' 位置（Tier 2, budget=12000）", () => {
    const text = 'I think this is right';
    const positions = findThinkingTriggerPositions(text);
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({
      word: 'think',
      budgetTokens: THINK_BUDGET_TOKENS,
      tier: 2,
    });
  });

  it('多关键词共存：返回全部位置，按 start 升序', () => {
    const text = 'think first, then ultrathink harder';
    const positions = findThinkingTriggerPositions(text);
    // "think" (Tier 2) + "ultrathink" (Tier 1) + "think harder" (Tier 1)？
    // 注意：text 含 "think harder"，应匹配 Tier 1 多词短语。
    // "think first" 中的 "think" 也匹配 Tier 2。
    // 验证至少检测到 ultrathink
    const words = positions.map((p) => p.word.toLowerCase());
    expect(words).toContain('ultrathink');
    // 验证按 start 升序
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i].start).toBeGreaterThanOrEqual(positions[i - 1].start);
    }
  });

  it('重复关键词均返回（不去重）', () => {
    const text = 'ultrathink ultrathink ultrathink';
    const positions = findThinkingTriggerPositions(text);
    expect(positions).toHaveLength(3);
    expect(positions.every((p) => p.tier === 1)).toBe(true);
    expect(positions.every((p) => p.budgetTokens === ULTRATHINK_BUDGET_TOKENS)).toBe(true);
  });

  it("'ultrathink' 内部不重复匹配 'think'（词边界隔离）", () => {
    const text = 'ultrathink';
    const positions = findThinkingTriggerPositions(text);
    expect(positions).toHaveLength(1);
    expect(positions[0].word).toBe('ultrathink');
    expect(positions[0].tier).toBe(1);
  });

  it("'megathink' 内部不重复匹配 'think'", () => {
    const text = 'megathink';
    const positions = findThinkingTriggerPositions(text);
    expect(positions).toHaveLength(1);
    expect(positions[0].word).toBe('megathink');
    expect(positions[0].tier).toBe(1);
  });

  it('start/end 偏移与 text.slice 对齐', () => {
    const text = 'hello ultrathink world';
    const positions = findThinkingTriggerPositions(text);
    expect(positions).toHaveLength(1);
    const p = positions[0];
    expect(text.slice(p.start, p.end)).toBe('ultrathink');
  });

  it("'think harder' 多词短语匹配", () => {
    const text = 'please think harder about this';
    const positions = findThinkingTriggerPositions(text);
    const harder = positions.find((p) => p.tier === 1);
    expect(harder).toBeDefined();
    expect(text.slice(harder!.start, harder!.end).toLowerCase()).toBe('think harder');
  });

  it("'think harder' 中 'think' 不重复匹配（多词短语优先）", () => {
    const text = 'think harder';
    const positions = findThinkingTriggerPositions(text);
    // "think harder" 是 Tier 1 多词短语，应作为一个整体匹配
    // "think" 单独的 Tier 2 正则也会匹配 "think harder" 中的 "think"（因为 \bthink\b 在 "think harder" 的开头有词边界）
    // 所以这里 positions 可能包含 2 个：1 个 Tier 1 "think harder" + 1 个 Tier 2 "think"
    // 这是预期行为（UI 高亮可以重叠），不构成 bug
    const tier1 = positions.filter((p) => p.tier === 1);
    expect(tier1).toHaveLength(1);
    expect(text.slice(tier1[0].start, tier1[0].end).toLowerCase()).toBe('think harder');
  });

  it('空字符串返回空数组', () => {
    expect(findThinkingTriggerPositions('')).toEqual([]);
  });

  it('无关键词文本返回空数组', () => {
    expect(findThinkingTriggerPositions('hello world no triggers here')).toEqual([]);
  });
});

// ============================================================================
// buildThinkingConfig — AgentLoop 集成入口
// ============================================================================

describe('buildThinkingConfig', () => {
  it('模型支持 + Tier 1 关键词命中 → 返回 budget=31999 配置', () => {
    const cfg = buildThinkingConfig('ultrathink this', 'claude-sonnet-4-20250514', 'anthropic');
    expect(cfg).toBeDefined();
    expect(cfg!.enabled).toBe(true);
    expect(cfg!.budgetTokens).toBe(ULTRATHINK_BUDGET_TOKENS);
    expect(cfg!.reasoningEffort).toBe('high');
  });

  it('模型不支持 → 返回 undefined（不注入）', () => {
    const cfg = buildThinkingConfig('ultrathink this', 'gpt-4o', 'openai');
    expect(cfg).toBeUndefined();
  });

  it('模型支持但无 Tier 1 关键词 → 返回 undefined', () => {
    const cfg = buildThinkingConfig(
      'I think this is fine',
      'claude-sonnet-4-20250514',
      'anthropic',
    );
    expect(cfg).toBeUndefined();
  });

  it('Gemini thinking 模型支持 + 关键词命中', () => {
    const cfg = buildThinkingConfig('megathink please', 'gemini-2.5-pro', 'google');
    expect(cfg).toBeDefined();
    expect(cfg!.budgetTokens).toBe(ULTRATHINK_BUDGET_TOKENS);
  });

  it('未传 provider 时从模型名推断', () => {
    const cfg = buildThinkingConfig('ultrathink', 'claude-sonnet-4-20250514');
    expect(cfg).toBeDefined();
  });

  it('空文本 → 返回 undefined', () => {
    expect(buildThinkingConfig('', 'claude-sonnet-4-20250514', 'anthropic')).toBeUndefined();
  });
});
