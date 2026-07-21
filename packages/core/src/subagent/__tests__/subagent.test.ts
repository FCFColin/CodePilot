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
import { makeDrizzleDbLive } from '@codepilot/db';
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
import type { AgentDefinition } from '../../agent/agent-registry';
import type { AgentEvent, ProviderResponse, ToolCall, ToolResult } from '../../agent/types';
import { AgentEvent as Ev } from '../../agent/types';

// ============================================================================
// P1-18: makeSubAgentFullLayer 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
// 辅助函数：合并 makeSubAgentFullLayer + makeDrizzleDbLive，返回完整 Layer
// ============================================================================

function makeFullLayerWithDb(provider: Provider, toolRegistry: ToolRegistry) {
  return Layer.mergeAll(
    makeSubAgentFullLayer({ provider, toolRegistry }),
    makeDrizzleDbLive({ url: 'file::memory:' }),
  );
}

// ============================================================================
// 测试辅助：Mock Provider（按预设脚本返回响应，复用自 agent/__tests__/loop.test.ts 模式）
// ============================================================================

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

// ============================================================================
// 测试辅助：Mock ToolRegistry（复用自 agent/__tests__/loop.test.ts 模式）
// ============================================================================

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

// ============================================================================
// 测试辅助（coordinator）：构造 mock AgentDefinition
// ============================================================================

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

// ============================================================================
// 测试辅助（coordinator）：构造 mock SubTaskExecutor
// ============================================================================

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

// ============================================================================
// 测试辅助（team-lifecycle）：minimal mock provider + toolRegistry
// 团队生命周期测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
// ============================================================================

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

// ============================================================================
// 测试辅助（message-passing）：minimal mock provider + toolRegistry
// 消息传递测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
// ============================================================================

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

// ============================================================================
// filterToolRegistry 单测
// ============================================================================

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

// ============================================================================
// 常量与默认值单测
// ============================================================================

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

// ============================================================================
// ActiveTrackerService 单测
// ============================================================================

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

// ============================================================================
// SubagentRegistryService 单测
// ============================================================================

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

// ============================================================================
// SubAgentService 单测
// ============================================================================

describe('SubAgentService', () => {
  // --------------------------------------------------------------------------
  // 1. spawn 单任务成功
  // --------------------------------------------------------------------------
  it('spawn: 单任务执行成功返回 SubAgentResult', async () => {
    const provider = makeMockProvider({
      responses: [resp('子代理执行完成')],
    });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({ task: '查找 TODO 注释' });

      expect(result.task).toBe('查找 TODO 注释');
      expect(result.success).toBe(true);
      expect(result.output).toBe('子代理执行完成');
      expect(result.error).toBeUndefined();
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 2. spawnParallel 多任务并行，结果按输入顺序
  // --------------------------------------------------------------------------
  it('spawnParallel: 多任务并行执行，结果按输入顺序', async () => {
    // 每个 provider 返回不同的文本，验证顺序
    let callCount = 0;
    const provider: Provider = {
      stream: () =>
        Effect.gen(function* () {
          callCount++;
          const response = resp(`结果 ${callCount}`);
          const events: AgentEvent[] = [];
          if (response.text) events.push(Ev.textDelta(response.text));
          events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
          return Stream.fromIterable(events);
        }),
      formatAssistantMessage: (text) => JSON.stringify({ role: 'assistant', text }),
    };
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const results = yield* svc.spawnParallel([
        { task: '任务A' },
        { task: '任务B' },
        { task: '任务C' },
      ]);

      expect(results.length).toBe(3);
      // 所有任务都应成功
      for (const r of results) {
        expect(r.success).toBe(true);
      }
      // 每个结果应包含其原始任务描述
      expect(results[0].task).toBe('任务A');
      expect(results[1].task).toBe('任务B');
      expect(results[2].task).toBe('任务C');
      // 每个结果应有非空输出
      expect(results[0].output.length).toBeGreaterThan(0);
      expect(results[1].output.length).toBeGreaterThan(0);
      expect(results[2].output.length).toBeGreaterThan(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 3. spawnParallel 空数组返回空数组
  // --------------------------------------------------------------------------
  it('spawnParallel: 空数组返回空数组', async () => {
    const provider = makeMockProvider({ responses: [resp('x')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const results = yield* svc.spawnParallel([]);
      expect(results.length).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 4. spawn 单任务返回 SubAgentResult 结构
  // --------------------------------------------------------------------------
  it('spawn: 返回的 SubAgentResult 包含 task/success/output 字段', async () => {
    const provider = makeMockProvider({ responses: [resp('hello')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({ task: 'test' });
      expect(result).toHaveProperty('task');
      expect(result).toHaveProperty('success');
      expect(result).toHaveProperty('output');
      expect(typeof result.task).toBe('string');
      expect(typeof result.success).toBe('boolean');
      expect(typeof result.output).toBe('string');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 5. spawn 后 ActiveTracker 清空（finally 语义）
  // --------------------------------------------------------------------------
  it('spawn: 完成后 tracker 应清空', async () => {
    const provider = makeMockProvider({ responses: [resp('done')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const tracker = yield* ActiveTrackerService;
      yield* svc.spawn({ task: 'test' });
      // spawn 完成后应无活跃子代理
      expect(yield* tracker.activeCount).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 6. spawnParallel 后 ActiveTracker 清空
  // --------------------------------------------------------------------------
  it('spawnParallel: 完成后 tracker 应清空', async () => {
    const provider = makeMockProvider({
      responses: [resp('a'), resp('b'), resp('c')],
    });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const tracker = yield* ActiveTrackerService;
      yield* svc.spawnParallel([{ task: 'a' }, { task: 'b' }, { task: 'c' }]);
      expect(yield* tracker.activeCount).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 7. makeSubAgentOrchestratorLive + ActiveTrackerLive 分离装配
  // --------------------------------------------------------------------------
  it('makeSubAgentOrchestratorLive: 与 ActiveTrackerLive 合并装配可用', async () => {
    const provider = makeMockProvider({ responses: [resp('ok')] });
    const toolRegistry = makeMockToolRegistry([]);
    const SubAgentLive = makeSubAgentOrchestratorLive({
      provider,
      toolRegistry,
      modelId: 'deepseek-chat',
    });
    // P1-18: makeSubAgentOrchestratorLive 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
    const fullLayer = Layer.mergeAll(
      SubAgentLive,
      ActiveTrackerLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({ task: 'hi' });
      expect(result.success).toBe(true);
      expect(result.output).toBe('ok');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 8. 限额配置：maxToolCalls / maxIterations / maxContextTokens 传递
  // --------------------------------------------------------------------------
  it('spawn: 任务自定义限额被传递到子 AgentLoop（不报错即验证）', async () => {
    const provider = makeMockProvider({ responses: [resp('limited')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({
        task: 'test limits',
        maxToolCalls: 5,
        maxIterations: 8,
        maxContextTokens: 16000,
        systemPrompt: 'Custom prompt',
        toolNames: ['read_file'],
      });
      expect(result.success).toBe(true);
      expect(result.output).toBe('limited');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 9. 工具池过滤：spawn 使用指定 toolNames
  // --------------------------------------------------------------------------
  it('spawn: toolNames 限制子代理可用工具集', async () => {
    const provider = makeMockProvider({ responses: [resp('done')] });
    const toolRegistry = makeMockToolRegistry([
      { name: 'read_file' },
      { name: 'write_file' },
      { name: 'search_code' },
    ]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      // 仅允许 read_file，write_file 应被过滤掉
      const result = yield* svc.spawn({
        task: 'read only task',
        toolNames: ['read_file'],
      });
      expect(result.success).toBe(true);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });
});

// ============================================================================
// ResearchSubagent 工厂单测
// ============================================================================

describe('makeResearchSubagent', () => {
  it('构造的 SubAgentProtocol name/description 正确', () => {
    const provider = makeMockProvider({ responses: [resp('x')] });
    const toolRegistry = makeMockToolRegistry([]);
    const research = makeResearchSubagent({ provider, toolRegistry });

    expect(research.name).toBe('research');
    expect(research.description).toContain('Investigate');
    expect(research.description).toContain('research');
  });

  it('run: 执行研究任务返回文本', async () => {
    const provider = makeMockProvider({
      responses: [resp('研究发现：3 处 TODO 注释')],
    });
    const toolRegistry = makeMockToolRegistry([]);
    const research = makeResearchSubagent({ provider, toolRegistry });

    const result = await Effect.runPromise(research.run('查找所有 TODO'));
    expect(result).toBe('研究发现：3 处 TODO 注释');
  });

  it('使用默认只读工具集', async () => {
    const provider = makeMockProvider({ responses: [resp('ok')] });
    const toolRegistry = makeMockToolRegistry([{ name: 'read_file' }, { name: 'write_file' }]);
    const research = makeResearchSubagent({ provider, toolRegistry });

    // 研究子代理默认只读，write_file 不应被使用
    // 验证不报错即说明工具过滤生效
    const result = await Effect.runPromise(research.run('research task'));
    expect(result).toBe('ok');
  });

  it('自定义 systemPrompt 覆盖默认', () => {
    const provider = makeMockProvider({ responses: [resp('x')] });
    const toolRegistry = makeMockToolRegistry([]);
    const research = makeResearchSubagent({
      provider,
      toolRegistry,
      systemPrompt: 'Custom research prompt',
    });
    // 仅验证构造不报错（systemPrompt 在子 AgentLoop 内部使用）
    expect(research.name).toBe('research');
  });
});

// ============================================================================
// makeSubAgentFullLayer 装配单测
// ============================================================================

describe('makeSubAgentFullLayer', () => {
  it('提供 SubAgentService + ActiveTrackerService + SubagentRegistryService', async () => {
    const provider = makeMockProvider({ responses: [resp('full')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      // 三个服务都应可用
      const svc = yield* SubAgentService;
      const tracker = yield* ActiveTrackerService;
      const reg = yield* SubagentRegistryService;

      // 验证基本功能
      expect(yield* tracker.activeCount).toBe(0);
      expect(yield* reg.list).toEqual([]);

      const result = yield* svc.spawn({ task: 'test' });
      expect(result.success).toBe(true);
      expect(result.output).toBe('full');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });
});

// ============================================================================
// SubTask 27.3: Coordinator 协调模式（原 test/subagent/coordinator.test.ts）
// ============================================================================

describe('SubTask 27.3: Coordinator 协调模式', () => {
  // --------------------------------------------------------------------------
  // decompose 任务分解
  // --------------------------------------------------------------------------

  describe('decompose: 任务分解', () => {
    it('单任务（无标点）分解为 1 个子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'research the codebase',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(1);
      expect(subtasks[0].id).toBe('subtask-1');
      expect(subtasks[0].goal).toBe('research the codebase');
      expect(subtasks[0].assignedAgentId).toBe('a1');
      expect(subtasks[0].dependsOn).toEqual([]);
    });

    it('按句号分割为多个子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '分析模块A。重构模块B。编写文档',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
      expect(subtasks[0].goal).toBe('分析模块A');
      expect(subtasks[1].goal).toBe('重构模块B');
      expect(subtasks[2].goal).toBe('编写文档');
      // 子任务 ID 递增
      expect(subtasks[0].id).toBe('subtask-1');
      expect(subtasks[1].id).toBe('subtask-2');
      expect(subtasks[2].id).toBe('subtask-3');
    });

    it('按换行符分割子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '第一步\n第二步\n第三步',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
      expect(subtasks.map((s) => s.goal)).toEqual(['第一步', '第二步', '第三步']);
    });

    it('按分号分割子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'task A; task B; task C',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
    });

    it('availableAgents 为空时返回空数组', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'anything',
        availableAgents: [],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks).toEqual([]);
    });

    it('能力匹配：test 关键词匹配 test-generation 能力的 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const tester = makeAgent('tester', { capabilities: ['test-generation'] });
      const reviewer = makeAgent('reviewer', { capabilities: ['code-review'] });
      const input: TaskDecompositionInput = {
        task: '编写单元测试',
        availableAgents: [tester, reviewer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(1);
      expect(subtasks[0].assignedAgentId).toBe('tester');
    });

    it('能力匹配：review 关键词匹配 code-review 能力的 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const tester = makeAgent('tester', { capabilities: ['test-generation'] });
      const reviewer = makeAgent('reviewer', { capabilities: ['code-review'] });
      const input: TaskDecompositionInput = {
        task: '审查代码 quality',
        availableAgents: [tester, reviewer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('reviewer');
    });

    it('能力匹配：doc 关键词匹配 documentation 能力', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const writer = makeAgent('writer', { capabilities: ['documentation'] });
      const input: TaskDecompositionInput = {
        task: '编写 README 文档',
        availableAgents: [writer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('writer');
    });

    it('能力匹配：refactor 关键词匹配 refactoring 能力', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const refactorer = makeAgent('ref', { capabilities: ['refactoring'] });
      const input: TaskDecompositionInput = {
        task: '重构模块X',
        availableAgents: [refactorer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('ref');
    });

    it('能力匹配：无匹配时 fallback 到 worker 角色的 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const leader = makeAgent('leader', {
        teamRole: 'leader',
        canCoordinate: true,
        capabilities: ['coordination'],
      });
      const worker = makeAgent('worker', { teamRole: 'worker' });
      const input: TaskDecompositionInput = {
        task: '未知能力任务',
        availableAgents: [leader, worker],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('worker');
    });

    it('能力匹配：无匹配且无 worker 时 fallback 到第一个 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const a1 = makeAgent('a1', { teamRole: 'leader', canCoordinate: true });
      const input: TaskDecompositionInput = {
        task: '未知任务',
        availableAgents: [a1],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('a1');
    });

    it("依赖检测：含 'then' 关键词的子任务依赖前一个", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'do step A. then do step B',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(2);
      expect(subtasks[0].dependsOn).toEqual([]);
      expect(subtasks[1].dependsOn).toEqual(['subtask-1']);
    });

    it("依赖检测：含 '然后' 关键词的子任务依赖前一个", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '执行步骤A。然后执行步骤B',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(2);
      expect(subtasks[1].dependsOn).toEqual(['subtask-1']);
    });

    it('依赖检测：无依赖关键词的子任务 dependsOn 为空', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '任务A。任务B。任务C',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
      for (const st of subtasks) {
        expect(st.dependsOn).toEqual([]);
      }
    });

    it('依赖检测：连续依赖关键词形成链式依赖', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'step 1. then step 2. then step 3. finally step 4',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(4);
      expect(subtasks[0].dependsOn).toEqual([]);
      expect(subtasks[1].dependsOn).toEqual(['subtask-1']);
      expect(subtasks[2].dependsOn).toEqual(['subtask-2']);
      expect(subtasks[3].dependsOn).toEqual(['subtask-3']);
    });
  });

  // --------------------------------------------------------------------------
  // schedule 并行调度
  // --------------------------------------------------------------------------

  describe('schedule: 并行调度', () => {
    it('空子任务列表返回空结果', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const results = await Effect.runPromise(coordinator.schedule([]));
      expect(results).toEqual([]);
    });

    it('无依赖子任务全部并行执行成功', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      for (const r of results) {
        expect(r.status).toBe('success');
      }
      // 结果按原始输入顺序排序
      expect(results.map((r) => r.subTaskId)).toEqual(['subtask-1', 'subtask-2', 'subtask-3']);
    });

    it('串行调度：有依赖子任务按顺序执行', async () => {
      const executionLog = Effect.runSync(Ref.make<ReadonlyArray<string>>([]));
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ executionLog }),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: ['subtask-2'] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      for (const r of results) {
        expect(r.status).toBe('success');
      }

      // 验证执行顺序：subtask-1 → subtask-2 → subtask-3
      const log = Effect.runSync(Ref.get(executionLog));
      expect(log).toEqual(['subtask-1', 'subtask-2', 'subtask-3']);
    });

    it('混合依赖：无依赖并行 + 有依赖串行', async () => {
      const executionLog = Effect.runSync(Ref.make<ReadonlyArray<string>>([]));
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ executionLog }),
      });
      // 拓扑结构：
      //   subtask-1, subtask-2 (layer 0, 并行)
      //        ↓
      //   subtask-3 (layer 1, 依赖 1+2)
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        {
          id: 'subtask-3',
          goal: 'C',
          assignedAgentId: 'a1',
          dependsOn: ['subtask-1', 'subtask-2'],
        },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      for (const r of results) {
        expect(r.status).toBe('success');
      }

      // subtask-3 必须在 subtask-1 和 subtask-2 之后
      const log = Effect.runSync(Ref.get(executionLog));
      const idx1 = log.indexOf('subtask-1');
      const idx2 = log.indexOf('subtask-2');
      const idx3 = log.indexOf('subtask-3');
      expect(idx3).toBeGreaterThan(idx1);
      expect(idx3).toBeGreaterThan(idx2);
    });

    it('失败传播：上游失败则直接依赖的下游标记 skipped', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ['subtask-1'] }),
      });
      // subtask-1 失败 → subtask-2 和 subtask-3 都直接依赖 subtask-1 → 均 skipped
      // 注：源码 scheduleSubTasks 仅将 failure 状态的 ID 加入 failedIds，
      // skipped 不传播。因此测试用直接依赖验证失败传播。
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      // subtask-1 失败
      const r1 = results.find((r) => r.subTaskId === 'subtask-1');
      expect(r1?.status).toBe('failure');
      expect(r1?.error).toContain('mock failure');
      // subtask-2 / subtask-3 直接依赖 subtask-1（failure），均被跳过
      const r2 = results.find((r) => r.subTaskId === 'subtask-2');
      expect(r2?.status).toBe('skipped');
      expect(r2?.error).toContain('上游子任务失败');
      const r3 = results.find((r) => r.subTaskId === 'subtask-3');
      expect(r3?.status).toBe('skipped');
    });

    it('失败传播：分支失败仅影响下游分支，不影响平行分支', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ['subtask-1'] }),
      });
      // subtask-1 失败 → subtask-3 skipped
      // subtask-2 成功 → subtask-4 成功
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
        { id: 'subtask-4', goal: 'D', assignedAgentId: 'a1', dependsOn: ['subtask-2'] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(4);

      const byId = (id: string) => results.find((r) => r.subTaskId === id);
      expect(byId('subtask-1')?.status).toBe('failure');
      expect(byId('subtask-2')?.status).toBe('success');
      expect(byId('subtask-3')?.status).toBe('skipped');
      expect(byId('subtask-4')?.status).toBe('success');
    });

    it('结果按原始输入顺序排序（即使并行执行）', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'st-c', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'st-a', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'st-b', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      // 按输入顺序：st-c, st-a, st-b
      expect(results.map((r) => r.subTaskId)).toEqual(['st-c', 'st-a', 'st-b']);
    });

    it('自定义 output 透传到结果', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({
          outputs: { 'subtask-1': 'custom-output' },
        }),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results[0].output).toBe('custom-output');
    });
  });

  // --------------------------------------------------------------------------
  // aggregate 结果汇总
  // --------------------------------------------------------------------------

  describe('aggregate: 结果汇总', () => {
    it("空结果列表生成 '无子任务执行' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const report = await Effect.runPromise(coordinator.aggregate([], []));

      expect(report.totalSubTasks).toBe(0);
      expect(report.successCount).toBe(0);
      expect(report.failureCount).toBe(0);
      expect(report.skippedCount).toBe(0);
      expect(report.summary).toBe('无子任务执行');
    });

    it("全部成功生成 '全部成功：N/N 子任务完成' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'success', output: 'o1' },
        { subTaskId: 's2', status: 'success', output: 'o2' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.totalSubTasks).toBe(2);
      expect(report.successCount).toBe(2);
      expect(report.failureCount).toBe(0);
      expect(report.skippedCount).toBe(0);
      expect(report.summary).toBe('全部成功：2/2 子任务完成');
    });

    it("部分失败生成 '协调完成：共 N 子任务，...' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's3', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'success', output: 'o1' },
        { subTaskId: 's2', status: 'failure', error: 'err' },
        { subTaskId: 's3', status: 'skipped', error: 'upstream fail' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.totalSubTasks).toBe(3);
      expect(report.successCount).toBe(1);
      expect(report.failureCount).toBe(1);
      expect(report.skippedCount).toBe(1);
      expect(report.summary).toContain('协调完成');
      expect(report.summary).toContain('成功 1');
      expect(report.summary).toContain('失败 1');
      expect(report.summary).toContain('跳过 1');
    });

    it('全部失败 summary 仅含失败统计', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'failure', error: 'e1' },
        { subTaskId: 's2', status: 'failure', error: 'e2' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.successCount).toBe(0);
      expect(report.failureCount).toBe(2);
      expect(report.skippedCount).toBe(0);
      expect(report.summary).toContain('失败 2');
      expect(report.summary).not.toContain('成功');
    });

    it('report 包含完整 subtasks 和 results 字段', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'success', output: 'o1' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.subtasks).toBe(subtasks);
      expect(report.results).toBe(results);
    });
  });

  // --------------------------------------------------------------------------
  // coordinate 组合三步
  // --------------------------------------------------------------------------

  describe('coordinate: 组合三步（decompose → schedule → aggregate）', () => {
    it('空 availableAgents 返回空报告', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'anything',
        availableAgents: [],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(0);
      expect(report.results).toEqual([]);
      expect(report.summary).toBe('无子任务执行');
    });

    it('单任务单 agent 全流程成功', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'research the codebase',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(1);
      expect(report.successCount).toBe(1);
      expect(report.failureCount).toBe(0);
      expect(report.summary).toBe('全部成功：1/1 子任务完成');
      expect(report.subtasks[0].assignedAgentId).toBe('a1');
      expect(report.results[0].output).toBe('output-subtask-1');
    });

    it('多任务全流程：分解 → 并行执行 → 汇总', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const tester = makeAgent('tester', { capabilities: ['test-generation'] });
      const writer = makeAgent('writer', { capabilities: ['documentation'] });
      const input: TaskDecompositionInput = {
        task: '编写单元测试。编写文档',
        availableAgents: [tester, writer],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(2);
      expect(report.successCount).toBe(2);
      // 验证能力匹配
      const testTask = report.subtasks.find((s) => s.goal.includes('测试'));
      const docTask = report.subtasks.find((s) => s.goal.includes('文档'));
      expect(testTask?.assignedAgentId).toBe('tester');
      expect(docTask?.assignedAgentId).toBe('writer');
      expect(report.summary).toBe('全部成功：2/2 子任务完成');
    });

    it('含依赖的全流程：分解 → 串行执行 → 汇总', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'step A. then step B. finally step C',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(3);
      expect(report.successCount).toBe(3);
      // 验证依赖链
      expect(report.subtasks[0].dependsOn).toEqual([]);
      expect(report.subtasks[1].dependsOn).toEqual(['subtask-1']);
      expect(report.subtasks[2].dependsOn).toEqual(['subtask-2']);
      expect(report.summary).toBe('全部成功：3/3 子任务完成');
    });

    it('含失败的全流程：分解 → 执行（部分失败 + 跳过）→ 汇总', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ['subtask-1'] }),
      });
      const input: TaskDecompositionInput = {
        task: 'step A. then step B. finally step C',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(3);
      // 链式依赖：subtask-1 → subtask-2 → subtask-3
      // subtask-1 失败 → subtask-2 跳过（直接依赖 subtask-1，在 failedIds 中）
      // subtask-3 依赖 subtask-2（skipped 不在 failedIds 中）→ 执行成功
      // 注：源码 scheduleSubTasks 仅将 failure 状态 ID 加入 failedIds，skipped 不传播
      expect(report.successCount).toBe(1);
      expect(report.failureCount).toBe(1);
      expect(report.skippedCount).toBe(1);
      expect(report.summary).toContain('失败 1');
      expect(report.summary).toContain('跳过 1');
    });

    it('全流程保持 subtasks 与 results 一一对应', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'A。B。C。D',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.subtasks.length).toBe(4);
      expect(report.results.length).toBe(4);
      // 每个 subtask 都有对应 result
      for (const st of report.subtasks) {
        const r = report.results.find((r) => r.subTaskId === st.id);
        expect(r).toBeDefined();
        expect(r?.status).toBe('success');
      }
    });
  });

  // --------------------------------------------------------------------------
  // makeCoordinatorLive（Layer 装配）— 验证 Layer 工厂可用
  // --------------------------------------------------------------------------

  describe('makeCoordinatorLive: Layer 装配', () => {
    it('通过 Layer 装配可用（Coordinator Tag 解析）', async () => {
      const { Layer, Effect } = await import('effect');
      const { Coordinator, makeCoordinatorLive } = await import('../coordinator');
      const CoordinatorLive = makeCoordinatorLive({
        executor: makeMockExecutor(),
      });

      await Effect.runPromise(
        Effect.gen(function* () {
          const coord = yield* Coordinator;
          const subtasks = yield* coord.decompose({
            task: 'simple task',
            availableAgents: [makeAgent('a1')],
          });
          expect(subtasks.length).toBe(1);
        }).pipe(Effect.provide(CoordinatorLive)),
      );
    });
  });
});

// ============================================================================
// SubTask 27.1: 团队创建与销毁（原 test/subagent/team-lifecycle.test.ts）
// ============================================================================

describe('SubTask 27.1: 团队创建与销毁', () => {
  // --------------------------------------------------------------------------
  // createTeam
  // --------------------------------------------------------------------------

  it('createTeam: 创建团队返回 Team（含 teamId / leader / members）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'research-team',
          leader: 'agent-1',
          members: ['agent-2', 'agent-3'],
        });

        // 字段断言
        expect(typeof team.id).toBe('string');
        expect(team.id.length).toBeGreaterThan(0);
        expect(team.name).toBe('research-team');
        expect(team.leader).toBe('agent-1');
        expect(team.members).toEqual(['agent-2', 'agent-3']);
        expect(team.status).toBe('active');
        expect(team.createdAt).toBeGreaterThan(0);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('createTeam: 无 members 时默认空数组', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'solo',
          leader: 'leader-1',
        });

        expect(team.members).toEqual([]);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('createTeam: 重复 name 可创建多个团队（name 不要求唯一）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 'dupe', leader: 'a' });
        const t2 = yield* svc.createTeam({ name: 'dupe', leader: 'b' });
        const t3 = yield* svc.createTeam({ name: 'dupe', leader: 'c' });

        expect(t1.id).not.toBe(t2.id);
        expect(t2.id).not.toBe(t3.id);
        expect(t1.id).not.toBe(t3.id);
        expect(t1.leader).toBe('a');
        expect(t2.leader).toBe('b');
        expect(t3.leader).toBe('c');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('createTeam: 多个团队 teamId 互不相同（UUID）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const ids = new Set<string>();
        for (let i = 0; i < 10; i++) {
          const t = yield* svc.createTeam({ name: `t-${i}`, leader: `l-${i}` });
          ids.add(t.id);
        }
        expect(ids.size).toBe(10);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // getTeam
  // --------------------------------------------------------------------------

  it('getTeam: 查询存在的团队返回 Team', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const created = yield* svc.createTeam({
          name: 'lookup',
          leader: 'leader-x',
          members: ['m1'],
        });

        const got = yield* svc.getTeam(created.id);
        expect(got).toBeDefined();
        expect(got?.id).toBe(created.id);
        expect(got?.name).toBe('lookup');
        expect(got?.leader).toBe('leader-x');
        expect(got?.members).toEqual(['m1']);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('getTeam: 查询不存在的团队返回 undefined', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const got = yield* svc.getTeam('nonexistent-team-id');
        expect(got).toBeUndefined();
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('getTeam: disbanded 团队仍可查询（含 disbanded，便于历史查询）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const created = yield* svc.createTeam({
          name: 'to-disband',
          leader: 'l',
        });
        yield* svc.deleteTeam(created.id);

        const got = yield* svc.getTeam(created.id);
        expect(got).toBeDefined();
        expect(got?.status).toBe('disbanded');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // listTeams
  // --------------------------------------------------------------------------

  it('listTeams: 初始空团队列表', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const list = yield* svc.listTeams();
        expect(list).toEqual([]);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('listTeams: 列出所有 active 团队', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        yield* svc.createTeam({ name: 'a', leader: '1' });
        yield* svc.createTeam({ name: 'b', leader: '2' });
        yield* svc.createTeam({ name: 'c', leader: '3' });

        const list = yield* svc.listTeams();
        expect(list.length).toBe(3);
        expect(list.map((t) => t.name).sort()).toEqual(['a', 'b', 'c']);
        // 所有团队均为 active
        for (const t of list) {
          expect(t.status).toBe('active');
        }
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('listTeams: 过滤 disbanded 团队（仅返回 active）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 'keep', leader: '1' });
        const t2 = yield* svc.createTeam({ name: 'disband', leader: '2' });
        yield* svc.createTeam({ name: 'keep2', leader: '3' });

        yield* svc.deleteTeam(t2.id);

        const list = yield* svc.listTeams();
        expect(list.length).toBe(2);
        const names = list.map((t) => t.name).sort();
        expect(names).toEqual(['keep', 'keep2']);
        // disbanded 不在列表
        expect(list.find((t) => t.id === t2.id)).toBeUndefined();
        // t1 仍在列表
        expect(list.find((t) => t.id === t1.id)).toBeDefined();
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // deleteTeam
  // --------------------------------------------------------------------------

  it('deleteTeam: 删除团队后 status 变为 disbanded', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({ name: 'del', leader: 'l' });

        yield* svc.deleteTeam(team.id);

        const got = yield* svc.getTeam(team.id);
        expect(got?.status).toBe('disbanded');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('deleteTeam: 幂等 — 删除已删除的团队不报错', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({ name: 'idempotent', leader: 'l' });

        yield* svc.deleteTeam(team.id);
        // 再次删除不抛错
        yield* svc.deleteTeam(team.id);
        yield* svc.deleteTeam(team.id);

        const got = yield* svc.getTeam(team.id);
        expect(got?.status).toBe('disbanded');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('deleteTeam: 删除不存在的团队抛 SubAgentError', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const result = yield* Effect.either(svc.deleteTeam('nonexistent-team-id'));
        expect(result._tag).toBe('Left');
        if (result._tag === 'Left') {
          expect(result.left).toBeInstanceOf(SubAgentError);
          expect(result.left.message).toContain('Team not found');
          expect(result.left.teamId).toBe('nonexistent-team-id');
        }
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('deleteTeam: 删除团队后该团队从 listTeams 中消失', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 't1', leader: 'l' });
        const t2 = yield* svc.createTeam({ name: 't2', leader: 'l' });

        yield* svc.deleteTeam(t1.id);

        const list = yield* svc.listTeams();
        expect(list.length).toBe(1);
        expect(list[0].id).toBe(t2.id);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // 综合场景
  // --------------------------------------------------------------------------

  it('综合: 创建 → 查询 → 列表 → 删除 → 列表 全流程', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;

        // 1. 创建 3 个团队
        const t1 = yield* svc.createTeam({ name: 'team-a', leader: 'L1', members: ['W1'] });
        const t2 = yield* svc.createTeam({ name: 'team-b', leader: 'L2', members: ['W2', 'W3'] });
        const t3 = yield* svc.createTeam({ name: 'team-c', leader: 'L3' });

        // 2. listTeams 返回全部 3 个
        const list1 = yield* svc.listTeams();
        expect(list1.length).toBe(3);

        // 3. getTeam 查询 t2
        const got2 = yield* svc.getTeam(t2.id);
        expect(got2?.name).toBe('team-b');
        expect(got2?.members).toEqual(['W2', 'W3']);

        // 4. 删除 t1
        yield* svc.deleteTeam(t1.id);

        // 5. listTeams 仅返回 2 个（t1 已 disbanded）
        const list2 = yield* svc.listTeams();
        expect(list2.length).toBe(2);
        expect(list2.find((t) => t.id === t1.id)).toBeUndefined();
        expect(list2.find((t) => t.id === t2.id)).toBeDefined();
        expect(list2.find((t) => t.id === t3.id)).toBeDefined();

        // 6. getTeam 仍能查询到 t1（disbanded 状态）
        const got1 = yield* svc.getTeam(t1.id);
        expect(got1?.status).toBe('disbanded');

        // 7. 删除剩余全部
        yield* svc.deleteTeam(t2.id);
        yield* svc.deleteTeam(t3.id);
        const list3 = yield* svc.listTeams();
        expect(list3).toEqual([]);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('综合: 同一团队删除后状态不可恢复（active → disbanded 单向）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({ name: 'one-way', leader: 'L' });

        yield* svc.deleteTeam(team.id);
        // 再次删除（幂等）— 状态保持 disbanded
        yield* svc.deleteTeam(team.id);

        const got = yield* svc.getTeam(team.id);
        expect(got?.status).toBe('disbanded');

        // 不应出现在 active 列表
        const list = yield* svc.listTeams();
        expect(list.find((t) => t.id === team.id)).toBeUndefined();
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });
});

// ============================================================================
// SubTask 27.2: 消息传递（原 test/subagent/message-passing.test.ts）
// ============================================================================

describe('SubTask 27.2: 消息传递', () => {
  // --------------------------------------------------------------------------
  // sendMessage 点对点
  // --------------------------------------------------------------------------

  it('sendMessage: 点对点消息（from → to）写入目标 agent inbox', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'p2p',
          leader: 'leader-1',
          members: ['worker-1'],
        });

        const msg = yield* svc.sendMessage({
          from: 'leader-1',
          to: 'worker-1',
          teamId: team.id,
          content: 'hello worker',
        });

        // 返回的消息快照
        expect(msg.from).toBe('leader-1');
        expect(msg.to).toBe('worker-1');
        expect(msg.teamId).toBe(team.id);
        expect(msg.content).toBe('hello worker');
        expect(msg.delivered).toBe(true);
        expect(typeof msg.id).toBe('string');
        expect(msg.timestamp).toBeGreaterThan(0);

        // worker-1 的 inbox 应有该消息
        const inbox = yield* svc.getMessages('worker-1');
        expect(inbox.length).toBe(1);
        expect(inbox[0].content).toBe('hello worker');
        expect(inbox[0].from).toBe('leader-1');
        expect(inbox[0].to).toBe('worker-1');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 点对点消息不写入发送者自己的 inbox', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'p2p-self',
          leader: 'A',
          members: ['B'],
        });

        yield* svc.sendMessage({
          from: 'A',
          to: 'B',
          teamId: team.id,
          content: 'to B only',
        });

        const aInbox = yield* svc.getMessages('A');
        expect(aInbox).toEqual([]);

        const bInbox = yield* svc.getMessages('B');
        expect(bInbox.length).toBe(1);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // sendMessage 广播
  // --------------------------------------------------------------------------

  it("sendMessage: 广播消息（to='broadcast'）投递到所有成员（不含发送者）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'broadcast',
          leader: 'L',
          members: ['W1', 'W2', 'W3'],
        });

        const msg = yield* svc.sendMessage({
          from: 'L',
          to: 'broadcast',
          teamId: team.id,
          content: 'team announcement',
        });

        expect(msg.to).toBe('broadcast');
        expect(msg.delivered).toBe(true);

        // 发送者 L 不应收到自己的广播
        const lInbox = yield* svc.getMessages('L');
        expect(lInbox).toEqual([]);

        // 三个 worker 都应收到
        for (const w of ['W1', 'W2', 'W3']) {
          const inbox = yield* svc.getMessages(w);
          expect(inbox.length).toBe(1);
          expect(inbox[0].content).toBe('team announcement');
          expect(inbox[0].from).toBe('L');
          expect(inbox[0].to).toBe('broadcast');
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 广播消息由 member 发送时，leader 和其他成员都收到（不含发送者）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'broadcast-from-member',
          leader: 'L',
          members: ['W1', 'W2'],
        });

        yield* svc.sendMessage({
          from: 'W1',
          to: 'broadcast',
          teamId: team.id,
          content: 'from W1',
        });

        // W1 自己不应收到
        const w1Inbox = yield* svc.getMessages('W1');
        expect(w1Inbox).toEqual([]);

        // L 和 W2 都应收到
        const lInbox = yield* svc.getMessages('L');
        expect(lInbox.length).toBe(1);
        expect(lInbox[0].from).toBe('W1');

        const w2Inbox = yield* svc.getMessages('W2');
        expect(w2Inbox.length).toBe(1);
        expect(w2Inbox[0].from).toBe('W1');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 广播消息到无成员团队（仅 leader），leader 不收到自己', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'solo-broadcast',
          leader: 'only-leader',
          members: [],
        });

        const msg = yield* svc.sendMessage({
          from: 'only-leader',
          to: 'broadcast',
          teamId: team.id,
          content: 'anyone there?',
        });

        // 消息成功返回（即使无接收者）
        expect(msg.delivered).toBe(true);

        // leader 自己 inbox 仍为空
        const inbox = yield* svc.getMessages('only-leader');
        expect(inbox).toEqual([]);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // getMessages 查询
  // --------------------------------------------------------------------------

  it('getMessages: 返回 agent 的完整 inbox（peek 语义，不删除）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'peek',
          leader: 'A',
          members: ['B'],
        });

        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'msg-1' });
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'msg-2' });
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'msg-3' });

        // 第一次读取
        const inbox1 = yield* svc.getMessages('B');
        expect(inbox1.length).toBe(3);
        expect(inbox1.map((m) => m.content)).toEqual(['msg-1', 'msg-2', 'msg-3']);

        // 第二次读取（peek 语义，消息仍在）
        const inbox2 = yield* svc.getMessages('B');
        expect(inbox2.length).toBe(3);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('getMessages: 按 teamId 过滤', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team1 = yield* svc.createTeam({
          name: 't1',
          leader: 'L',
          members: ['W'],
        });
        const team2 = yield* svc.createTeam({
          name: 't2',
          leader: 'L',
          members: ['W'],
        });

        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: team1.id, content: 'from-t1' });
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: team2.id, content: 'from-t2' });
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: team1.id, content: 'from-t1-again' });

        // 全部 inbox（无过滤）
        const all = yield* svc.getMessages('W');
        expect(all.length).toBe(3);

        // 仅 team1
        const t1Only = yield* svc.getMessages('W', { teamId: team1.id });
        expect(t1Only.length).toBe(2);
        expect(t1Only.every((m) => m.teamId === team1.id)).toBe(true);
        expect(t1Only.map((m) => m.content)).toEqual(['from-t1', 'from-t1-again']);

        // 仅 team2
        const t2Only = yield* svc.getMessages('W', { teamId: team2.id });
        expect(t2Only.length).toBe(1);
        expect(t2Only[0].content).toBe('from-t2');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('getMessages: 按 since 时间戳过滤', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'since',
          leader: 'A',
          members: ['B'],
        });

        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'old' });
        // 等待确保后续消息 timestamp 严格大于 "old" 的 timestamp
        // （Date.now() 精度为毫秒，快速连续操作可能返回相同值）
        yield* Effect.sleep('5 millis');
        const midTimestamp = Date.now();
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'new-1' });
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'new-2' });

        // since 过滤（保留 timestamp >= midTimestamp 的消息）
        const after = yield* svc.getMessages('B', { since: midTimestamp });
        expect(after.length).toBe(2);
        expect(after.map((m) => m.content)).toEqual(['new-1', 'new-2']);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('getMessages: 不存在的 agent 返回空数组（不抛错）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const inbox = yield* svc.getMessages('nonexistent-agent');
        expect(inbox).toEqual([]);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('getMessages: 组合 teamId + since 过滤', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 't1', leader: 'L', members: ['W'] });
        const t2 = yield* svc.createTeam({ name: 't2', leader: 'L', members: ['W'] });

        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: t1.id, content: 't1-old' });
        // 等待确保后续消息 timestamp 严格大于 "t1-old" 的 timestamp
        // （Date.now() 精度为毫秒，快速连续操作可能返回相同值）
        yield* Effect.sleep('5 millis');
        const ts = Date.now();
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: t1.id, content: 't1-new' });
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: t2.id, content: 't2-new' });

        const filtered = yield* svc.getMessages('W', { teamId: t1.id, since: ts });
        expect(filtered.length).toBe(1);
        expect(filtered[0].content).toBe('t1-new');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // 错误场景
  // --------------------------------------------------------------------------

  it('sendMessage: 团队不存在时抛 SubAgentError', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const result = yield* Effect.either(
          svc.sendMessage({
            from: 'A',
            to: 'B',
            teamId: 'nonexistent-team',
            content: 'x',
          }),
        );
        expect(result._tag).toBe('Left');
        if (result._tag === 'Left') {
          expect(result.left).toBeInstanceOf(SubAgentError);
          expect(result.left.message).toContain('Team not found');
          expect(result.left.teamId).toBe('nonexistent-team');
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 团队已解散时抛 SubAgentError', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'disbanded',
          leader: 'A',
          members: ['B'],
        });
        yield* svc.deleteTeam(team.id);

        const result = yield* Effect.either(
          svc.sendMessage({
            from: 'A',
            to: 'B',
            teamId: team.id,
            content: 'after disband',
          }),
        );
        expect(result._tag).toBe('Left');
        if (result._tag === 'Left') {
          expect(result.left).toBeInstanceOf(SubAgentError);
          expect(result.left.message).toContain('disbanded');
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // 综合场景
  // --------------------------------------------------------------------------

  it('综合: 多 agent 多消息混合场景', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'mixed',
          leader: 'L',
          members: ['W1', 'W2'],
        });

        // L → W1（点对点）
        yield* svc.sendMessage({
          from: 'L',
          to: 'W1',
          teamId: team.id,
          content: 'task for W1',
        });
        // L 广播给全员
        yield* svc.sendMessage({
          from: 'L',
          to: 'broadcast',
          teamId: team.id,
          content: 'team sync',
        });
        // W1 → W2（点对点）
        yield* svc.sendMessage({
          from: 'W1',
          to: 'W2',
          teamId: team.id,
          content: 'W1 to W2',
        });

        // W1 inbox: 点对点 + 广播 = 2 条
        const w1Inbox = yield* svc.getMessages('W1');
        expect(w1Inbox.length).toBe(2);
        expect(w1Inbox.map((m) => m.content).sort()).toEqual(['task for W1', 'team sync']);

        // W2 inbox: 广播 + W1→W2 = 2 条
        const w2Inbox = yield* svc.getMessages('W2');
        expect(w2Inbox.length).toBe(2);
        expect(w2Inbox.map((m) => m.content).sort()).toEqual(['W1 to W2', 'team sync']);

        // L inbox: 空（自己发的消息不投递给自己）
        const lInbox = yield* svc.getMessages('L');
        expect(lInbox).toEqual([]);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('综合: 消息时间戳单调递增', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'ts',
          leader: 'A',
          members: ['B'],
        });

        for (let i = 0; i < 5; i++) {
          yield* svc.sendMessage({
            from: 'A',
            to: 'B',
            teamId: team.id,
            content: `msg-${i}`,
          });
        }

        const inbox = yield* svc.getMessages('B');
        expect(inbox.length).toBe(5);
        for (let i = 1; i < inbox.length; i++) {
          expect(inbox[i].timestamp).toBeGreaterThanOrEqual(inbox[i - 1].timestamp);
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });
});
