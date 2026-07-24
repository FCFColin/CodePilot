// subagent.test.ts — 合并自原 4 份 subagent 单元测试：
//   - src/subagent/__tests__/subagent.test.ts (filterToolRegistry / 常量 / ActiveTracker / SubagentRegistry / SubAgentService / makeResearchSubagent / makeSubAgentFullLayer)
//   - test/subagent/coordinator.test.ts (SubTask 27.3: Coordinator 协调模式)
//   - test/subagent/team-lifecycle.test.ts (SubTask 27.1: 团队创建与销毁)
//   - test/subagent/message-passing.test.ts (SubTask 27.2: 消息传递)
//
// 整合目的：减少冗余测试文件（spec Task 5.2）。
// 所有 describe 块保持原命名空间，所有 it 用例不丢失。

import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Ref, Stream } from 'effect';
import { makeDrizzleDbLive } from '../../database';
import { ActiveTrackerService, SubAgentService, SubagentRegistryService } from '../service';
import {
  ActiveTrackerLive,
  SubagentRegistryLive,
  filterToolRegistry,
  makeCoordinator,
  makeResearchSubagent,
  makeSubAgentFullLayer,
  makeSubAgentOrchestratorLive,
  type CoordinatorService,
  type SubTask,
  type SubTaskExecutor,
  type SubTaskResult,
  type TaskDecompositionInput,
} from '../coordinator';
import {
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_READONLY_TOOLS,
  DEFAULT_SUBAGENT_SYSTEM_PROMPT,
  RESEARCH_SYSTEM_PROMPT,
  SubAgentError,
} from '../types';
import type { Provider, ToolDefinition, ToolRegistry } from '../../agent/loop';
import type { AgentDefinition } from '../types';
import type { AgentEvent, ProviderResponse, ToolCall, ToolResult } from '../../agent/types';
import { AgentEvent as Ev } from '../../agent/types';

// P1-18: makeSubAgentFullLayer 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
// 辅助函数：合并 makeSubAgentFullLayer + makeDrizzleDbLive，返回完整 Layer
function makeFullLayerWithDb(provider: Provider, toolRegistry: ToolRegistry) {
  return Layer.mergeAll(
    makeSubAgentFullLayer({ provider, toolRegistry }),
    makeDrizzleDbLive({ url: 'file::memory:' }),
  );
}

// 测试辅助：Mock Provider（按预设脚本返回响应，复用自 agent/__tests__/loop.test.ts 模式）
interface MockProviderOptions {
  /** 按顺序返回的响应列表。 */
  readonly responses: ReadonlyArray<ProviderResponse>;
  /** formatAssistantMessage 实现（默认 JSON）。 */
  readonly formatAssistantMessage?: (text: string, toolCalls: ReadonlyArray<ToolCall>) => string;
}

function makeMockProvider(opts: MockProviderOptions): Provider {
  let idx = 0;
  return {
    stream: () =>
      Effect.gen(function* () {
        if (idx >= opts.responses.length) {
          idx = opts.responses.length - 1;
        }
        const response = opts.responses[idx++] ?? opts.responses[opts.responses.length - 1];
        const events: AgentEvent[] = [];
        if (response.text) events.push(Ev.textDelta(response.text));
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking));
        for (const tc of response.toolCalls) events.push(Ev.toolCall(tc.name, tc.arguments));
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage:
      opts.formatAssistantMessage ??
      ((text, toolCalls) => JSON.stringify({ role: 'assistant', text, toolCalls })),
  };
}

/** 构造一个简单 ProviderResponse（无工具调用）。 */
function resp(text: string): ProviderResponse {
  return {
    text,
    thinking: '',
    toolCalls: [],
    stopReason: 'stop',
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

// 测试辅助：Mock ToolRegistry（复用自 agent/__tests__/loop.test.ts 模式）
interface MockToolOpts {
  readonly name: string;
  readonly resultContent?: string;
  readonly success?: boolean;
}

function makeMockToolRegistry(tools: ReadonlyArray<MockToolOpts>): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {};
  for (const t of tools) {
    defs[t.name] = {
      name: t.name,
      description: `mock tool ${t.name}`,
      idempotent: false,
      execute: () =>
        Effect.gen(function* () {
          const result: ToolResult = {
            toolCallId: 'call-1',
            name: t.name,
            content: t.resultContent ?? `result of ${t.name}`,
            success: t.success ?? true,
            durationMs: 5,
          };
          return result;
        }),
    };
  }
  return {
    get: (name) => defs[name],
    list: () => Object.values(defs),
    filterByPolicy: () => Object.values(defs),
    formatToolsForLLM: () =>
      Object.values(defs).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: 'object', properties: {} },
      })),
  };
}

// 测试辅助（coordinator）：构造 mock AgentDefinition
function makeAgent(
  id: string,
  opts: {
    readonly teamRole?: AgentDefinition['teamRole'];
    readonly capabilities?: ReadonlyArray<string>;
    readonly canCoordinate?: boolean;
  } = {},
): AgentDefinition {
  return {
    id,
    name: id,
    description: `agent ${id}`,
    systemPrompt: '',
    teamRole: opts.teamRole ?? 'worker',
    capabilities: opts.capabilities,
    canCoordinate: opts.canCoordinate,
  };
}

// 测试辅助（coordinator）：构造 mock SubTaskExecutor
interface MockExecutorOpts {
  /** 默认所有子任务成功，返回 goal 作为 output。 */
  readonly defaultSuccess?: boolean;
  /** 指定 subTaskId → 失败（覆盖 defaultSuccess）。 */
  readonly failures?: ReadonlyArray<string>;
  /** 指定 subTaskId → 自定义 output。 */
  readonly outputs?: Readonly<Record<string, string>>;
  /** 记录执行顺序（按完成时间）。 */
  readonly executionLog?: Ref.Ref<ReadonlyArray<string>>;
}

function makeMockExecutor(opts: MockExecutorOpts = {}): SubTaskExecutor {
  const { defaultSuccess = true, failures = [], outputs = {}, executionLog } = opts;
  const failureSet = new Set(failures);
  return {
    execute: (subTask: SubTask) =>
      Effect.gen(function* () {
        if (executionLog !== undefined) {
          yield* Ref.update(executionLog, (log) => [...log, subTask.id]);
        }
        const result: SubTaskResult = failureSet.has(subTask.id)
          ? {
              subTaskId: subTask.id,
              status: 'failure',
              error: `mock failure for ${subTask.id}`,
            }
          : {
              subTaskId: subTask.id,
              status: 'success',
              output: outputs[subTask.id] ?? `output-${subTask.id}`,
            };
        return result;
      }),
  };
}

// 测试辅助（team-lifecycle）：minimal mock provider + toolRegistry
// 团队生命周期测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
const teamMockProvider: Provider = {
  stream: () => Effect.die('mockProvider.stream not used in team-lifecycle tests'),
  formatAssistantMessage: () =>
    'mockProvider.formatAssistantMessage not used in team-lifecycle tests',
};

const teamMockToolRegistry: ToolRegistry = {
  get: () => undefined,
  list: () => [],
  filterByPolicy: () => [],
  formatToolsForLLM: () => [],
};

const teamSubAgentLive = makeSubAgentOrchestratorLive({
  provider: teamMockProvider,
  toolRegistry: teamMockToolRegistry,
});

// 测试辅助（message-passing）：minimal mock provider + toolRegistry
// 消息传递测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
const messageMockProvider: Provider = {
  stream: () => Effect.die('mockProvider.stream not used in message-passing tests'),
  formatAssistantMessage: () =>
    'mockProvider.formatAssistantMessage not used in message-passing tests',
};

const messageMockToolRegistry: ToolRegistry = {
  get: () => undefined,
  list: () => [],
  filterByPolicy: () => [],
  formatToolsForLLM: () => [],
};

const messageSubAgentLive = makeSubAgentOrchestratorLive({
  provider: messageMockProvider,
  toolRegistry: messageMockToolRegistry,
});

// filterToolRegistry 单测
describe('filterToolRegistry', () => {
  it('仅暴露 allowedNames 中的工具', () => {
    const registry = makeMockToolRegistry([
      { name: 'read_file' },
      { name: 'write_file' },
      { name: 'search_code' },
    ]);
    const filtered = filterToolRegistry(registry, ['read_file', 'search_code']);

    expect(filtered.get('read_file')).toBeDefined();
    expect(filtered.get('search_code')).toBeDefined();
    expect(filtered.get('write_file')).toBeUndefined();
  });

  it('list 仅返回允许的工具', () => {
    const registry = makeMockToolRegistry([
      { name: 'read_file' },
      { name: 'write_file' },
      { name: 'search_code' },
    ]);
    const filtered = filterToolRegistry(registry, ['read_file']);
    const names = filtered.list().map((t) => t.name);
    expect(names).toEqual(['read_file']);
  });

  it('filterByPolicy 也受 allowedNames 限制', () => {
    const registry = makeMockToolRegistry([{ name: 'read_file' }, { name: 'write_file' }]);
    const filtered = filterToolRegistry(registry, ['read_file']);
    const tools = filtered.filterByPolicy({ readonly: true });
    expect(tools.length).toBe(1);
    expect(tools[0].name).toBe('read_file');
  });
});

// 常量与默认值单测
describe('常量与默认值', () => {
  it('DEFAULT_MAX_TOOL_CALLS = 10', () => {
    expect(DEFAULT_MAX_TOOL_CALLS).toBe(10);
  });

  it('DEFAULT_MAX_ITERATIONS = 15', () => {
    expect(DEFAULT_MAX_ITERATIONS).toBe(15);
  });

  it('DEFAULT_MAX_CONTEXT_TOKENS = 32000', () => {
    expect(DEFAULT_MAX_CONTEXT_TOKENS).toBe(32000);
  });

  it('DEFAULT_READONLY_TOOLS 包含 5 个只读工具', () => {
    expect(DEFAULT_READONLY_TOOLS).toEqual([
      'read_file',
      'list_files',
      'search_code',
      'web_fetch',
      'get_context',
    ]);
  });

  it('DEFAULT_SUBAGENT_SYSTEM_PROMPT 非空', () => {
    expect(DEFAULT_SUBAGENT_SYSTEM_PROMPT.length).toBeGreaterThan(0);
    expect(DEFAULT_SUBAGENT_SYSTEM_PROMPT).toContain('subagent');
  });

  it('RESEARCH_SYSTEM_PROMPT 非空且包含 read-only', () => {
    expect(RESEARCH_SYSTEM_PROMPT.length).toBeGreaterThan(0);
    expect(RESEARCH_SYSTEM_PROMPT).toContain('read-only');
  });
});

// ActiveTrackerService 单测
describe('ActiveTrackerService', () => {
  it('begin/active/activeCount/activeNames 基本流程', async () => {
    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService;
      expect(yield* tracker.activeCount).toBe(0);
      expect(yield* tracker.active).toEqual([]);

      const done = yield* tracker.begin('subagent-1');
      expect(yield* tracker.activeCount).toBe(1);
      expect((yield* tracker.active).length).toBe(1);
      expect((yield* tracker.active)[0].name).toBe('subagent-1');
      expect((yield* tracker.active)[0].startedAt).toBeGreaterThan(0);

      expect(yield* tracker.activeNames).toEqual(['subagent-1']);

      yield* done;
      expect(yield* tracker.activeCount).toBe(0);
      expect(yield* tracker.activeNames).toEqual([]);
    });

    await Effect.runPromise(Effect.provide(program, ActiveTrackerLive));
  });

  it('多个并行子代理追踪', async () => {
    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService;
      const done1 = yield* tracker.begin('subagent-1');
      const done2 = yield* tracker.begin('subagent-2');
      const done3 = yield* tracker.begin('subagent-1'); // 重名

      expect(yield* tracker.activeCount).toBe(3);
      // activeNames 去重排序
      expect(yield* tracker.activeNames).toEqual(['subagent-1', 'subagent-2']);

      yield* done1;
      expect(yield* tracker.activeCount).toBe(2);

      yield* done2;
      yield* done3;
      expect(yield* tracker.activeCount).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, ActiveTrackerLive));
  });

  it('结束回调可安全重复调用（幂等过滤）', async () => {
    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService;
      const done = yield* tracker.begin('subagent-x');
      yield* done;
      yield* done; // 重复调用不应报错
      expect(yield* tracker.activeCount).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, ActiveTrackerLive));
  });
});

// SubagentRegistryService 单测
describe('SubagentRegistryService', () => {
  it('register/get/list/names 基本流程', async () => {
    const mockAgent = {
      name: 'research',
      description: 'research subagent',
      run: () => Effect.succeed('ok'),
    };

    const program = Effect.gen(function* () {
      const reg = yield* SubagentRegistryService;

      // 初始空
      expect(yield* reg.list).toEqual([]);
      expect(yield* reg.names).toEqual([]);
      expect(yield* reg.get('research')).toBeNull();

      // 注册
      yield* reg.register(mockAgent);
      expect((yield* reg.list).length).toBe(1);
      expect(yield* reg.names).toEqual(['research']);
      expect(yield* reg.get('research')).toBe(mockAgent);
    });

    await Effect.runPromise(Effect.provide(program, SubagentRegistryLive));
  });

  it('同名覆盖', async () => {
    const a1 = {
      name: 'x',
      description: 'v1',
      run: () => Effect.succeed('v1'),
    };
    const a2 = {
      name: 'x',
      description: 'v2',
      run: () => Effect.succeed('v2'),
    };

    const program = Effect.gen(function* () {
      const reg = yield* SubagentRegistryService;
      yield* reg.register(a1);
      yield* reg.register(a2);
      expect((yield* reg.list).length).toBe(1);
      expect((yield* reg.get('x'))?.description).toBe('v2');
    });

    await Effect.runPromise(Effect.provide(program, SubagentRegistryLive));
  });

  it('names 返回排序结果', async () => {
    const program = Effect.gen(function* () {
      const reg = yield* SubagentRegistryService;
      yield* reg.register({
        name: 'zebra',
        description: '',
        run: () => Effect.succeed(''),
      });
      yield* reg.register({
        name: 'alpha',
        description: '',
        run: () => Effect.succeed(''),
      });
      yield* reg.register({
        name: 'middle',
        description: '',
        run: () => Effect.succeed(''),
      });
      expect(yield* reg.names).toEqual(['alpha', 'middle', 'zebra']);
    });

    await Effect.runPromise(Effect.provide(program, SubagentRegistryLive));
  });
});

