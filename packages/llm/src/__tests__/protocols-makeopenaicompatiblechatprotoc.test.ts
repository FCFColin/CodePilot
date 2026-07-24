// packages/llm/src/__tests__/protocols.test.ts
// Task P0-6：测试 2 个新 protocol 实现
// - openai-responses: OpenAI Responses API（/v1/responses）
// - gemini: Google Gemini API（streamGenerateContent）

import { describe, expect, it } from 'bun:test';
import { makeOpenAIResponsesProtocol, makeGeminiProtocol, makeOpenAICompatibleChatProtocol } from '../route/protocols';
import { resolveProtocol, type ProtocolType } from '../route/protocol';
import type { LLMRequest } from '../types';

// ============================================================================
// 辅助：构造最小 LLMRequest
// ============================================================================

function makeRequest(overrides: Partial<LLMRequest> = {}): LLMRequest {
  return {
    model: { provider: 'test', model: 'test-model' },
    messages: [{ role: 'user', content: 'Hello' }],
    systemPrompt: '',
    tools: [],
    stream: true,
    maxTokens: 1024,
    temperature: 0.7,
    ...overrides,
  } as unknown as LLMRequest;
}

// ============================================================================
// OpenAI Responses Protocol 测试
// ============================================================================


describe('makeOpenAICompatibleChatProtocol — tool_call name 提取', () => {
  it('单 chunk 含完整 tool_call → name 正确提取', () => {
    const p = makeOpenAICompatibleChatProtocol();
    // delta.tool_calls + finish_reason 在同一 chunk：parseStreamChunk 内先累积再 flush
    const partials = p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: 'call_abc',
            function: { name: 'bash', arguments: '{"command":"ls"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls && pp.toolCalls.length > 0);
    expect(tcPartial?.toolCalls).toEqual([
      { id: 'call_abc', name: 'bash', arguments: { command: 'ls' } },
    ]);
  });

  it('跨 chunk 累积：name 在首 chunk，arguments 分散在后续 chunk', () => {
    const p = makeOpenAICompatibleChatProtocol();
    // chunk 1: id + name + 空 arguments
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: 'call_1',
            function: { name: 'read', arguments: '' },
          }],
        },
      }],
    });
    // chunk 2: 只有 arguments 片段（无 name）
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { arguments: '{"path":"' },
          }],
        },
      }],
    });
    // chunk 3: arguments 片段
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { arguments: '/tmp"}' },
          }],
        },
      }],
    });
    // chunk 4: finish_reason → flush
    const partials = p.parseStreamChunk({
      choices: [{ delta: {}, finish_reason: 'tool_calls' }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls);
    expect(tcPartial?.toolCalls).toHaveLength(1);
    expect(tcPartial?.toolCalls?.[0]?.name).toBe('read');
    expect(tcPartial?.toolCalls?.[0]?.id).toBe('call_1');
    expect(tcPartial?.toolCalls?.[0]?.arguments).toEqual({ path: '/tmp' });
  });

  it('空字符串 function.name 回退到已累积 name（v7 防御性 || 修复）', () => {
    const p = makeOpenAICompatibleChatProtocol();
    // chunk 1: 正常 name
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: 'call_x',
            function: { name: 'grep', arguments: '' },
          }],
        },
      }],
    });
    // chunk 2: 空 name="" — 应回退到已累积的 "grep"
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { name: '', arguments: '{"pattern":"test"}' },
          }],
        },
      }],
    });
    const partials = p.parseStreamChunk({
      choices: [{ delta: {}, finish_reason: 'tool_calls' }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls);
    expect(tcPartial?.toolCalls).toHaveLength(1);
    expect(tcPartial?.toolCalls?.[0]?.name).toBe('grep');
  });

  it('多个并发 tool_calls（不同 index）各自正确提取 name', () => {
    const p = makeOpenAICompatibleChatProtocol();
    const partials = p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 'c1', function: { name: 'read', arguments: '{"path":"a"}' } },
            { index: 1, id: 'c2', function: { name: 'write', arguments: '{"path":"b"}' } },
          ],
        },
        finish_reason: 'tool_calls',
      }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls && pp.toolCalls.length > 0);
    expect(tcPartial?.toolCalls).toHaveLength(2);
    expect(tcPartial?.toolCalls?.[0]?.name).toBe('read');
    expect(tcPartial?.toolCalls?.[1]?.name).toBe('write');
  });

  it('非流式 message.tool_calls → name 正确提取', () => {
    const p = makeOpenAICompatibleChatProtocol();
    const partials = p.parseStreamChunk({
      choices: [{
        message: {
          tool_calls: [{
            id: 'call_msg',
            function: { name: 'bash', arguments: '{"command":"pwd"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
    });
    // finish_reason=tool_calls 先 flush 空 pending（空 toolCalls），
    // 随后 message.tool_calls 产生实际 toolCalls；用 length>0 过滤
    const tcPartial = partials.find((pp) => pp.toolCalls && pp.toolCalls.length > 0);
    expect(tcPartial?.toolCalls).toEqual([
      { id: 'call_msg', name: 'bash', arguments: { command: 'pwd' } },
    ]);
  });
});

