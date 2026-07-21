import { Effect, Stream } from 'effect';
import type { Provider } from '../src/agent/loop';
import { AgentEvent as Ev, type AgentEvent, type ToolCall } from '../src/agent/types';
import type { ProviderResponse } from '@codepilot/llm';

/**
 * 测试 fixtures：常用样本数据 + 评估框架（迁移自 Python testing/vcr.py）。
 *
 * 包含两类内容：
 * 1. 常用 fixture（sampleConfig / sampleMessages 等）— 减少测试样板代码
 * 2. EvalCase / EvalResult / EvalRunner — 评估测试用例与运行器
 *
 * 设计参考：
 * - Python `src/codepilot/testing/vcr.py` 中 EvalCase/EvalResult/EvalRunner
 * - ADR-028 (测试基础设施迁移 pytest→bun:test)：用 bun:test 替代 pytest，
 *   EvalRunner 仍以纯 TS 类形式提供，可被 bun:test 调用
 */

// ---------------------------------------------------------------------------
// 通用 fixture
// ---------------------------------------------------------------------------

/** 样本 ToolContext，用于测试 ToolService.execute。 */
export const sampleToolContext = {
  sessionID: 'test-session-001',
  agentID: 'test-agent-001',
  messageID: 'test-message-001',
  toolCallID: 'test-call-001',
  workdir: '/tmp/test-workspace',
} as const;

/** 样本配置片段（用于测试 ConfigManager）。 */
export const sampleConfig = {
  provider: 'openai',
  providers: {
    openai: {
      type: 'openai',
      model: 'gpt-4o-mini',
      baseURL: 'https://api.openai.com/v1',
      apiKeyEnv: 'OPENAI_API_KEY',
    },
  },
  maxTokens: 4096,
  temperature: 0.7,
} as const;

/** 样本对话消息（用于测试 ContextService）。 */
export const sampleMessages = [
  { role: 'system', content: 'You are a helpful assistant.' },
  { role: 'user', content: 'Hello, world!' },
  { role: 'assistant', content: 'Hi there! How can I help you?' },
] as const;

// ---------------------------------------------------------------------------
// Eval 框架（迁移自 Python vcr.py）
// ---------------------------------------------------------------------------

/** 评估用例（对应 Python EvalCase）。 */
export interface EvalCase {
  readonly name: string;
  readonly prompt: string;
  readonly expectedTools: ReadonlyArray<string>;
  readonly expectedFiles: ReadonlyArray<string>;
  readonly expectedOutputContains: ReadonlyArray<string>;
  readonly maxTurns: number;
  readonly category: string;
}

/** 评估结果（对应 Python EvalResult）。 */
export interface EvalResult {
  readonly caseName: string;
  readonly passed: boolean;
  readonly score: number;
  readonly actualTools: ReadonlyArray<string>;
  readonly actualFiles: ReadonlyArray<string>;
  readonly actualOutput: string;
  readonly errors: ReadonlyArray<string>;
  readonly durationMs: number;
}

/** 评估用例构造器（便利工厂）。 */
export const makeEvalCase = (
  name: string,
  prompt: string,
  opts: {
    readonly expectedTools?: ReadonlyArray<string>;
    readonly expectedFiles?: ReadonlyArray<string>;
    readonly expectedOutputContains?: ReadonlyArray<string>;
    readonly maxTurns?: number;
    readonly category?: string;
  } = {},
): EvalCase => ({
  name,
  prompt,
  expectedTools: opts.expectedTools ?? [],
  expectedFiles: opts.expectedFiles ?? [],
  expectedOutputContains: opts.expectedOutputContains ?? [],
  maxTurns: opts.maxTurns ?? 10,
  category: opts.category ?? 'general',
});

/**
 * EvalRunner — 评估运行器（对应 Python EvalRunner）。
 *
 * 评估逻辑：
 * - 检查 expectedTools 是否全部出现在 actualTools 中（缺一项 -0.3 分）
 * - 检查 expectedFiles 是否全部出现在 actualFiles 中（缺一项 -0.3 分）
 * - 检查 expectedOutputContains 是否全部出现在 actualOutput 中（缺一项 -0.2 分）
 * - 通过条件：score >= 0.7 且无 errors
 */
export class EvalRunner {
  private readonly cases: EvalCase[] = [];

  addCase(case_: EvalCase): void {
    this.cases.push(case_);
  }

  getCases(): ReadonlyArray<EvalCase> {
    return [...this.cases];
  }

  evaluate(
    case_: EvalCase,
    actualTools: ReadonlyArray<string>,
    actualFiles: ReadonlyArray<string>,
    actualOutput: string,
    durationMs: number = 0,
  ): EvalResult {
    const errors: string[] = [];
    let score = 1.0;

    if (case_.expectedTools.length > 0) {
      const missing = case_.expectedTools.filter((t) => !actualTools.includes(t));
      if (missing.length > 0) {
        errors.push(`缺少期望工具调用: ${missing.join(', ')}`);
        score -= 0.3;
      }
    }

    if (case_.expectedFiles.length > 0) {
      const missing = case_.expectedFiles.filter((f) => !actualFiles.includes(f));
      if (missing.length > 0) {
        errors.push(`缺少期望文件变更: ${missing.join(', ')}`);
        score -= 0.3;
      }
    }

    if (case_.expectedOutputContains.length > 0) {
      const outputLower = actualOutput.toLowerCase();
      for (const expected of case_.expectedOutputContains) {
        if (!outputLower.includes(expected.toLowerCase())) {
          errors.push(`输出缺少期望内容: ${expected}`);
          score -= 0.2;
        }
      }
    }

    score = Math.max(0.0, score);
    const passed = score >= 0.7 && errors.length === 0;

    return {
      caseName: case_.name,
      passed,
      score,
      actualTools,
      actualFiles,
      actualOutput: actualOutput.slice(0, 500),
      errors,
      durationMs,
    };
  }

  /**
   * 生成 Markdown 格式评估报告（对应 Python EvalRunner.generate_report）。
   */
  generateReport(results: ReadonlyArray<EvalResult>): string {
    const total = results.length;
    const passed = results.filter((r) => r.passed).length;
    const avgScore = total > 0 ? results.reduce((s, r) => s + r.score, 0) / total : 0;
    const totalDuration = results.reduce((s, r) => s + r.durationMs, 0);

    const lines: string[] = [
      '# 评估报告',
      '',
      `- 总用例数: ${total}`,
      `- 通过: ${passed}`,
      `- 失败: ${total - passed}`,
      total > 0 ? `- 通过率: ${((passed / total) * 100).toFixed(1)}%` : '- 通过率: N/A',
      `- 平均得分: ${avgScore.toFixed(2)}`,
      `- 总耗时: ${totalDuration.toFixed(0)}ms`,
      '',
      '## 详细结果',
      '',
      '| 用例 | 通过 | 得分 | 耗时 | 错误 |',
      '|------|------|------|------|------|',
    ];
    for (const r of results) {
      const status = r.passed ? '✅' : '❌';
      const errors = r.errors.length > 0 ? r.errors.join('; ') : '-';
      lines.push(
        `| ${r.caseName} | ${status} | ${r.score.toFixed(2)} | ${r.durationMs.toFixed(0)}ms | ${errors} |`,
      );
    }
    return lines.join('\n');
  }
}

// ---------------------------------------------------------------------------
// Scripted Provider（按预设脚本返回响应的测试 mock）
// ---------------------------------------------------------------------------

/**
 * Scripted Provider 工厂 — 用于按预设脚本返回响应的测试 mock。
 *
 * 统一替代 loop.test.ts / subagent-integration.test.ts / goal-mode.test.ts
 * 三处本地 makeMockProvider 实现。支持以下能力（全部可选）：
 *
 * - `captureSystemPrompt`：捕获每次 stream() 调用传入的 systemPrompt（供断言）
 * - `raiseOnCall`：在第 N 次调用（从 0 开始）时返回 error 事件（错误注入测试）
 * - `formatAssistantMessage`：自定义 formatAssistantMessage 实现（默认 JSON）
 *
 * 返回的 Provider 上挂载以下可观察属性（供测试断言）：
 * - `capturedSystemPrompts`：捕获的 systemPrompt 列表
 * - `lastChatTools`：最近一次 stream() 调用传入的 tools 参数
 * - `callCount`：累计调用次数
 */
export interface ScriptedProviderOptions {
  /** 按顺序返回的响应列表。 */
  readonly responses: ProviderResponse[];
  /** 捕获每次 stream() 调用传入的 systemPrompt 供测试断言。 */
  readonly captureSystemPrompt?: boolean;
  /** 在第 N 次调用（从 0 开始）时返回 error 事件（错误注入）。 */
  readonly raiseOnCall?: number;
  /** 自定义 formatAssistantMessage 实现（默认 JSON）。 */
  readonly formatAssistantMessage?: (text: string, toolCalls: ReadonlyArray<ToolCall>) => string;
}

export interface ScriptedProvider extends Provider {
  /** 捕获到的 system_prompt 列表（仅当 captureSystemPrompt=true 时填充）。 */
  readonly capturedSystemPrompts: ReadonlyArray<string>;
  /** 最近一次 stream 调用传入的 tools 参数。 */
  readonly lastChatTools: ReadonlyArray<unknown>;
  /** 累计 stream() 调用次数。 */
  readonly callCount: number;
}

export function makeScriptedProvider(opts: ScriptedProviderOptions): ScriptedProvider {
  let idx = 0;
  let callCount = 0;
  const capturedSystemPrompts: string[] = [];
  let lastChatTools: ReadonlyArray<unknown> = [];

  const provider: ScriptedProvider = {
    stream: (params) =>
      Effect.gen(function* () {
        if (opts.raiseOnCall !== undefined && callCount === opts.raiseOnCall) {
          callCount++;
          return Stream.fromIterable([Ev.error('mock provider error')]);
        }
        callCount++;
        lastChatTools = params.tools;
        if (opts.captureSystemPrompt) capturedSystemPrompts.push(params.systemPrompt);
        if (idx >= opts.responses.length) {
          idx = opts.responses.length - 1;
        }
        const response = opts.responses[idx++] ?? opts.responses[opts.responses.length - 1];
        const events: AgentEvent[] = [];
        if (response.text) events.push(Ev.textDelta(response.text));
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking));
        for (const tc of response.toolCalls) {
          events.push(Ev.toolCall(tc.name, tc.arguments));
        }
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage:
      opts.formatAssistantMessage ??
      ((text, toolCalls) => JSON.stringify({ role: 'assistant', text, toolCalls })),
    capturedSystemPrompts,
    get lastChatTools() {
      return lastChatTools;
    },
    get callCount() {
      return callCount;
    },
  };
  return provider;
}
