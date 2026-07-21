// Task P1-5: CacheSafeParams / Prompt Cache 共享测试。
//
// 验证两个层次：
// 1. cache key 一致性（computeCacheKeyFromSafeParams）—— 不调用真实 Anthropic API，
//    仅通过 hash 输出一致性验证父子 agent 是否共享 cache 前缀
// 2. extractCacheSafeParams + applyCacheSafeParams 往返一致性
// 3. subagent 透传：coordinator.decompose 复制 parentCacheSafeParams 到 SubTask
//
// 设计依据：langcli forkedAgent.ts 的 CacheSafeParams 机制 + P1-19 的 computeCacheKey。

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  computeCacheKey,
  computeCacheKeyFromSafeParams,
  extractCacheSafeParams,
  applyCacheSafeParams,
  type CacheSafeParams,
  type LLMRequest,
} from '@codepilot/llm';
import {
  makeCoordinator,
  type SubTask,
  type SubTaskExecutor,
  type SubTaskResult,
  type TaskDecompositionInput,
} from '../coordinator';
import { SubAgentError } from '../types';
import type { AgentDefinition } from '../../agent';

// ============================================================================
// 测试夹具：构造 CacheSafeParams / LLMRequest
// ============================================================================

const TOOLS_A: ReadonlyArray<unknown> = [
  { name: 'read_file', description: 'read' },
  { name: 'search_code', description: 'search' },
];

const TOOLS_B_REVERSED: ReadonlyArray<unknown> = [
  { name: 'search_code', description: 'search' },
  { name: 'read_file', description: 'read' },
];

function makeCacheSafeParams(overrides: Partial<CacheSafeParams> = {}): CacheSafeParams {
  return {
    model: 'anthropic/claude-sonnet-4',
    systemPrompt: 'You are a helpful assistant.',
    tools: TOOLS_A,
    temperature: 0.7,
    maxTokens: 4096,
    ...overrides,
  };
}

function makeLLMRequest(overrides: Partial<LLMRequest> = {}): LLMRequest {
  return {
    model: { provider: 'anthropic', model: 'claude-sonnet-4' },
    messages: [{ role: 'user', content: 'hello' }],
    systemPrompt: 'You are a helpful assistant.',
    tools: [...TOOLS_A],
    stream: true,
    maxTokens: 4096,
    temperature: 0.7,
    ...overrides,
  };
}

// ============================================================================
// 1. computeCacheKeyFromSafeParams 一致性
// ============================================================================

describe('computeCacheKeyFromSafeParams — cache key 一致性', () => {
  it('相同 CacheSafeParams 产生相同 key', () => {
    const a = makeCacheSafeParams();
    const b = makeCacheSafeParams();
    expect(computeCacheKeyFromSafeParams(a)).toBe(computeCacheKeyFromSafeParams(b));
  });

  it('key 以 llm-cache- 前缀开头（区别于 computeCacheKey 的 llm- 前缀）', () => {
    const key = computeCacheKeyFromSafeParams(makeCacheSafeParams());
    expect(key.startsWith('llm-cache-')).toBe(true);
    expect(key.length).toBe('llm-cache-'.length + 8); // FNV-1a 32-bit hex
  });

  it('不同 model 产生不同 key', () => {
    const a = makeCacheSafeParams({ model: 'anthropic/claude-sonnet-4' });
    const b = makeCacheSafeParams({ model: 'anthropic/claude-opus-4' });
    expect(computeCacheKeyFromSafeParams(a)).not.toBe(computeCacheKeyFromSafeParams(b));
  });

  it('不同 systemPrompt 产生不同 key', () => {
    const a = makeCacheSafeParams({ systemPrompt: 'prompt A' });
    const b = makeCacheSafeParams({ systemPrompt: 'prompt B' });
    expect(computeCacheKeyFromSafeParams(a)).not.toBe(computeCacheKeyFromSafeParams(b));
  });

  it('tools 顺序敏感：顺序不同产生不同 key', () => {
    const a = makeCacheSafeParams({ tools: TOOLS_A });
    const b = makeCacheSafeParams({ tools: TOOLS_B_REVERSED });
    expect(computeCacheKeyFromSafeParams(a)).not.toBe(computeCacheKeyFromSafeParams(b));
  });

  it('不同 temperature 产生不同 key', () => {
    const a = makeCacheSafeParams({ temperature: 0.7 });
    const b = makeCacheSafeParams({ temperature: 0.5 });
    expect(computeCacheKeyFromSafeParams(a)).not.toBe(computeCacheKeyFromSafeParams(b));
  });

  it('不同 maxTokens 产生不同 key', () => {
    const a = makeCacheSafeParams({ maxTokens: 4096 });
    const b = makeCacheSafeParams({ maxTokens: 8192 });
    expect(computeCacheKeyFromSafeParams(a)).not.toBe(computeCacheKeyFromSafeParams(b));
  });

  it('temperature/maxTokens 为 undefined 时不参与 hash（相同 undefined → 相同 key）', () => {
    const a = makeCacheSafeParams({ temperature: undefined, maxTokens: undefined });
    const b = makeCacheSafeParams({ temperature: undefined, maxTokens: undefined });
    expect(computeCacheKeyFromSafeParams(a)).toBe(computeCacheKeyFromSafeParams(b));
  });
});

// ============================================================================
// 2. extractCacheSafeParams + applyCacheSafeParams 往返一致性
// ============================================================================

describe('extractCacheSafeParams + applyCacheSafeParams 往返', () => {
  it('extractCacheSafeParams 从 LLMRequest 提取 cache-safe 字段', () => {
    const req = makeLLMRequest();
    const params = extractCacheSafeParams(req);
    expect(params.model).toBe('anthropic/claude-sonnet-4');
    expect(params.systemPrompt).toBe(req.systemPrompt);
    expect(params.tools).toEqual(req.tools);
    expect(params.temperature).toBe(req.temperature);
    expect(params.maxTokens).toBe(req.maxTokens);
  });

  it('父子 agent 共享 CacheSafeParams 时，computeCacheKeyFromSafeParams 输出一致', () => {
    // 父 agent 的 LLMRequest
    const parentReq = makeLLMRequest({
      messages: [{ role: 'user', content: 'parent query' }],
    });
    const parentParams = extractCacheSafeParams(parentReq);

    // 子 agent 的 LLMRequest（不同 messages，但通过 applyCacheSafeParams 继承父前缀）
    const childReq = applyCacheSafeParams(
      makeLLMRequest({
        messages: [{ role: 'user', content: 'child query' }],
        // 故意设置不同的 systemPrompt/tools，应被父 params 覆盖
        systemPrompt: 'child prompt',
        tools: [...TOOLS_B_REVERSED],
      }),
      parentParams,
    );
    const childParams = extractCacheSafeParams(childReq);

    // 前缀字段一致 → prompt cache 前缀命中
    expect(computeCacheKeyFromSafeParams(parentParams)).toBe(
      computeCacheKeyFromSafeParams(childParams),
    );
    // 但全量 cache key 不同（messages 不同）
    expect(computeCacheKey(parentReq)).not.toBe(computeCacheKey(childReq));
  });

  it('applyCacheSafeParams 正确拆分 provider/model 字符串', () => {
    const params = makeCacheSafeParams({ model: 'anthropic/claude-sonnet-4' });
    const req = applyCacheSafeParams(makeLLMRequest(), params);
    expect(req.model).toEqual({ provider: 'anthropic', model: 'claude-sonnet-4' });
  });

  it('applyCacheSafeParams 在第一个 / 处拆分（兼容 model 名含 /）', () => {
    const params = makeCacheSafeParams({ model: 'openai/gpt-4o-2024-05-13' });
    const req = applyCacheSafeParams(makeLLMRequest(), params);
    expect(req.model).toEqual({ provider: 'openai', model: 'gpt-4o-2024-05-13' });
  });

  it('applyCacheSafeParams 保留 request.messages 不变', () => {
    const originalMessages = [{ role: 'user' as const, content: 'keep me' }];
    const req = applyCacheSafeParams(
      makeLLMRequest({ messages: originalMessages }),
      makeCacheSafeParams(),
    );
    expect(req.messages).toEqual(originalMessages);
  });

  it('applyCacheSafeParams: params.temperature 为 undefined 时保留 request 原值', () => {
    const req = applyCacheSafeParams(
      makeLLMRequest({ temperature: 0.42 }),
      makeCacheSafeParams({ temperature: undefined }),
    );
    expect(req.temperature).toBe(0.42);
  });

  it('applyCacheSafeParams: params.maxTokens 为 undefined 时保留 request 原值', () => {
    const req = applyCacheSafeParams(
      makeLLMRequest({ maxTokens: 2048 }),
      makeCacheSafeParams({ maxTokens: undefined }),
    );
    expect(req.maxTokens).toBe(2048);
  });

  it('applyCacheSafeParams 不修改入参 request（返回新对象）', () => {
    const original = makeLLMRequest();
    const originalSystemPrompt = original.systemPrompt;
    applyCacheSafeParams(original, makeCacheSafeParams({ systemPrompt: 'overridden' }));
    expect(original.systemPrompt).toBe(originalSystemPrompt);
  });
});

// ============================================================================
// 3. coordinator 透传：decompose 复制 parentCacheSafeParams 到 SubTask
// ============================================================================

describe('coordinator.decompose — parentCacheSafeParams 透传', () => {
  // Mock executor：记录收到的 SubTask，返回 success。
  // execute 的 R 通道声明为 never（mock 无需任何服务依赖，可赋值给
  // ToolRequirements | Scope.Scope 要求的签名——never 是 bottom type）。
  function makeRecordingExecutor(
    captured: { id: string; cacheSafeParams?: CacheSafeParams }[],
  ): SubTaskExecutor {
    return {
      execute: (subTask: SubTask) =>
        Effect.gen(function* () {
          captured.push({
            id: subTask.id,
            cacheSafeParams: subTask.cacheSafeParams,
          });
          const result: SubTaskResult = {
            subTaskId: subTask.id,
            status: 'success',
            output: subTask.goal,
          };
          return result;
        }) as Effect.Effect<SubTaskResult, SubAgentError, never>,
    };
  }

  const baseAgent: AgentDefinition = {
    id: 'agent-1',
    name: 'worker-1',
    description: 'test worker',
    systemPrompt: '',
    teamRole: 'worker',
  };

  it('提供 parentCacheSafeParams 时，每个 SubTask 携带相同 cacheSafeParams', () => {
    const parentParams = makeCacheSafeParams();
    const coordinator = makeCoordinator({ executor: makeRecordingExecutor([]) });

    // decompose 是纯函数（R=never），直接 runSync
    const subtasks = Effect.runSync(
      coordinator.decompose({
        task: '分析模块A。重构成模块B',
        availableAgents: [baseAgent],
        parentCacheSafeParams: parentParams,
      }),
    );

    expect(subtasks.length).toBeGreaterThan(0);
    for (const st of subtasks) {
      expect(st.cacheSafeParams).toBe(parentParams);
    }
  });

  it('未提供 parentCacheSafeParams 时，SubTask.cacheSafeParams 为 undefined', () => {
    const coordinator = makeCoordinator({
      executor: makeRecordingExecutor([]),
    });

    const subtasks = Effect.runSync(
      coordinator.decompose({
        task: '分析模块A',
        availableAgents: [baseAgent],
      }),
    );

    expect(subtasks.length).toBeGreaterThan(0);
    for (const st of subtasks) {
      expect(st.cacheSafeParams).toBeUndefined();
    }
  });

  it('coordinate 完整链路：parentCacheSafeParams → SubTask → executor 收到', () => {
    const parentParams = makeCacheSafeParams({ systemPrompt: 'parent system prompt' });
    const executedSubtasks: { id: string; cacheSafeParams?: CacheSafeParams }[] = [];
    const coordinator = makeCoordinator({
      executor: makeRecordingExecutor(executedSubtasks),
    });

    // coordinate 的 R 通道含 ToolRequirements | Scope.Scope，
    // 但 mock executor 实际 R=never，用 as 断言简化测试运行
    const input: TaskDecompositionInput = {
      task: '分析模块A。重构成模块B',
      availableAgents: [baseAgent],
      parentCacheSafeParams: parentParams,
    };
    Effect.runSync(coordinator.coordinate(input) as Effect.Effect<unknown, never, never>);

    expect(executedSubtasks.length).toBeGreaterThan(0);
    for (const captured of executedSubtasks) {
      expect(captured.cacheSafeParams).toBe(parentParams);
      expect(captured.cacheSafeParams?.systemPrompt).toBe('parent system prompt');
    }
  });
});
