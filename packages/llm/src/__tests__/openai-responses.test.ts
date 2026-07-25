// packages/llm/src/__tests__/openai-responses.test.ts
// Task 7.4：路由表完整性测试
//
// 验证 openai-responses.ts 中 chunkParsers 路由表为每个 event type 挂载了对应 parser，
// 且每个 parser 对典型输入产出预期 partials。覆盖现有 protocols-makeopenairesponsesprotocol.test.ts
// 未覆盖的 case（reasoning_summary_text.delta / function_call_arguments.done / response.failed）。
//
// 路由表是数据（非分支逻辑），故结构性断言（key 集合 + 函数类型）+ 行为覆盖
// 共同保证「每个 event type 都有对应 parser」的语义。

import { describe, expect, it } from 'bun:test';
import { makeOpenAIResponsesProtocol, chunkParsers } from '../route/protocols';

// 路由表应挂载的全部 event type（含合并 case 的两个别名）
const EXPECTED_EVENT_TYPES = [
  'response.output_text.delta',
  'response.reasoning_text.delta',
  'response.reasoning_summary_text.delta',
  'response.output_item.added',
  'response.function_call_arguments.delta',
  'response.function_call_arguments.done',
  'response.completed',
  'response.incomplete',
  'response.failed',
] as const;

describe('openai-responses: chunkParsers 路由表（Task 7.4）', () => {
  describe('路由表结构完整性', () => {
    it('每个预期 event type 都挂载了 parser', () => {
      for (const type of EXPECTED_EVENT_TYPES) {
        expect(chunkParsers[type]).toBeDefined();
        expect(typeof chunkParsers[type]).toBe('function');
      }
    });

    it('路由表不含多余 key（防手抖挂错）', () => {
      const keys = Object.keys(chunkParsers).sort();
      const expected = [...EXPECTED_EVENT_TYPES].sort();
      expect(keys).toEqual(expected);
    });

    it('reasoning_text.delta 与 reasoning_summary_text.delta 共用同一 parser', () => {
      expect(chunkParsers['response.reasoning_text.delta']).toBe(
        chunkParsers['response.reasoning_summary_text.delta'],
      );
    });

    it('completed 与 incomplete 共用同一 parser（区别仅在 stopReason 由 ev.type 判定）', () => {
      expect(chunkParsers['response.completed']).toBe(
        chunkParsers['response.incomplete'],
      );
    });
  });

  describe('每个 event type 的 parser 行为', () => {
    it('response.output_text.delta → text 增量', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.output_text.delta',
        delta: 'Hello',
      });
      expect(partials).toEqual([{ text: 'Hello' }]);
    });

    it('response.output_text.delta 空 delta → 空数组（守卫保留）', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.output_text.delta',
        delta: '',
      });
      expect(partials).toEqual([]);
    });

    it('response.reasoning_text.delta → thinking 增量', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.reasoning_text.delta',
        delta: 'thinking...',
      });
      expect(partials).toEqual([{ thinking: 'thinking...' }]);
    });

    it('response.reasoning_summary_text.delta → thinking 增量（与 reasoning_text.delta 行为一致）', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.reasoning_summary_text.delta',
        delta: 'summary...',
      });
      expect(partials).toEqual([{ thinking: 'summary...' }]);
    });

    it('response.output_item.added 登记 pending（通过后续 completed flush 验证）', () => {
      const p = makeOpenAIResponsesProtocol();
      // output_item.added 本身不产出 partials
      const added = p.parseStreamChunk({
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_1', name: 'read_file' },
      });
      expect(added).toEqual([]);
      // completed flush 出登记的 toolCall（arguments 默认空字符串 → parseToolArguments 返回 {}）
      const completed = p.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'completed' },
      });
      expect(completed).toContainEqual({
        toolCalls: [{ id: 'call_1', name: 'read_file', arguments: {} }],
      });
    });

    it('response.function_call_arguments.delta 累积 arguments', () => {
      const p = makeOpenAIResponsesProtocol();
      p.parseStreamChunk({
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_1', name: 'read_file' },
      });
      p.parseStreamChunk({
        type: 'response.function_call_arguments.delta',
        output_index: 0,
        delta: '{"path":"',
      });
      p.parseStreamChunk({
        type: 'response.function_call_arguments.delta',
        output_index: 0,
        delta: '/tmp"}',
      });
      const completed = p.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'completed' },
      });
      expect(completed).toContainEqual({
        toolCalls: [
          { id: 'call_1', name: 'read_file', arguments: { path: '/tmp' } },
        ],
      });
    });

    it('response.function_call_arguments.done 覆盖累积值（确保最终准确）', () => {
      const p = makeOpenAIResponsesProtocol();
      p.parseStreamChunk({
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_1', name: 'read_file' },
      });
      // delta 累积一个不完整值
      p.parseStreamChunk({
        type: 'response.function_call_arguments.delta',
        output_index: 0,
        delta: '{"path":"partial',
      });
      // done 事件携带最终完整 arguments，覆盖累积值
      p.parseStreamChunk({
        type: 'response.function_call_arguments.done',
        output_index: 0,
        item: { type: 'function_call', arguments: '{"path":"/final"}' },
      });
      const completed = p.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'completed' },
      });
      expect(completed).toContainEqual({
        toolCalls: [
          { id: 'call_1', name: 'read_file', arguments: { path: '/final' } },
        ],
      });
    });

    it('response.completed 无 tool call → stopReason=stop', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'completed' },
      });
      expect(partials).toContainEqual({ stopReason: 'stop' });
    });

    it('response.completed 携带 usage → usage partial', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.completed',
        response: {
          status: 'completed',
          usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
        },
      });
      expect(partials).toContainEqual({
        usage: { inputTokens: 10, outputTokens: 5 },
      });
    });

    it('response.incomplete → stopReason=length', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.incomplete',
        response: { status: 'incomplete' },
      });
      expect(partials).toContainEqual({ stopReason: 'length' });
    });

    it('response.completed with status=incomplete → stopReason=length', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'incomplete' },
      });
      expect(partials).toContainEqual({ stopReason: 'length' });
    });

    it('response.failed → stopReason=stop', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({ type: 'response.failed' });
      expect(partials).toEqual([{ stopReason: 'stop' }]);
    });
  });

  describe('未挂载 event type / 非法 chunk → 空数组', () => {
    it('未知 event type → 空数组', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({ type: 'response.unknown_event' });
      expect(partials).toEqual([]);
    });

    it('无 type 字段 → 空数组', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({ delta: 'no type' });
      expect(partials).toEqual([]);
    });

    it('type 非字符串 → 空数组', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({ type: 123 });
      expect(partials).toEqual([]);
    });

    it('非对象 chunk（null） → 空数组', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk(null);
      expect(partials).toEqual([]);
    });

    it('非对象 chunk（字符串） → 空数组', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk('not-an-object');
      expect(partials).toEqual([]);
    });
  });

  describe('per-instance 状态隔离', () => {
    it('两个 protocol 实例的 pending 互不污染', () => {
      const p1 = makeOpenAIResponsesProtocol();
      const p2 = makeOpenAIResponsesProtocol();
      // p1 登记 tool call
      p1.parseStreamChunk({
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_p1', name: 'fn1' },
      });
      // p2 的 completed 不应 flush 出 p1 登记的 toolCall
      const p2Completed = p2.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'completed' },
      });
      expect(p2Completed).toContainEqual({ stopReason: 'stop' });
      expect(p2Completed.some((p) => 'toolCalls' in p)).toBe(false);
      // p1 的 completed 仍能 flush 出自己的 toolCall
      const p1Completed = p1.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'completed' },
      });
      expect(p1Completed).toContainEqual({
        toolCalls: [{ id: 'call_p1', name: 'fn1', arguments: {} }],
      });
    });
  });
});
