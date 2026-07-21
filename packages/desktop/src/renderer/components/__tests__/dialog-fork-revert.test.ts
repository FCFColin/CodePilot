// dialog-fork-revert.test.ts — P5-1 / P5-2 Fork/Revert 对话框纯逻辑测试
//
// 覆盖:
//   - formatMessagePreview: 角色标签 + 截断 + 空内容兜底
//   - filterForkableMessages: 过滤 tool 角色 + 空内容
//   - formatCheckpointLabel: 有/无时间戳格式化
//   - 集成场景: 消息列表 → 过滤 → 预览 (验收标准)
//
// 注: 仅测试纯函数 (从 dialog-utils.ts 导入), 不渲染组件 —
// @kobalte/core 在 bun test 无 DOM 环境下加载会触发 client-only API,
// 故 .tsx 中的纯逻辑已拆分至 dialog-utils.ts (遵循 command-palette-utils.ts 既有约定)。

import { describe, it, expect } from 'bun:test';
import {
  formatMessagePreview,
  filterForkableMessages,
  formatCheckpointLabel,
  type ForkMessage,
  type RevertCheckpoint,
} from '../dialog-utils';

// ─── 测试数据 ──────────────────────────────────────────────────────────

function makeMsg(overrides: Partial<ForkMessage> & { id: string }): ForkMessage {
  return {
    role: 'user',
    content: '测试消息',
    seq: 1,
    createdAt: 1700000000000,
    ...overrides,
  };
}

const LONG_TEXT = '这是一段非常长的消息内容'.repeat(20);

// ─── formatMessagePreview ─────────────────────────────────────────────

describe('P5-1 formatMessagePreview 消息预览', () => {
  it('user 角色映射为 [用户]', () => {
    const msg = makeMsg({ id: 'm1', role: 'user', content: '你好' });
    expect(formatMessagePreview(msg)).toBe('[用户] 你好');
  });

  it('assistant 角色映射为 [助手]', () => {
    const msg = makeMsg({ id: 'm2', role: 'assistant', content: '回复' });
    expect(formatMessagePreview(msg)).toBe('[助手] 回复');
  });

  it('system 角色映射为 [系统]', () => {
    const msg = makeMsg({ id: 'm3', role: 'system', content: '系统提示' });
    expect(formatMessagePreview(msg)).toBe('[系统] 系统提示');
  });

  it('tool 角色映射为 [工具]', () => {
    const msg = makeMsg({ id: 'm4', role: 'tool', content: '工具结果' });
    expect(formatMessagePreview(msg)).toBe('[工具] 工具结果');
  });

  it('超过 80 字符截断并追加 …', () => {
    const msg = makeMsg({ id: 'm5', content: LONG_TEXT });
    const result = formatMessagePreview(msg);
    expect(result.length).toBeLessThan(LONG_TEXT.length);
    expect(result.endsWith('…')).toBe(true);
    // 截断后前缀保留 (含 "[用户] " 前缀 5 字符 + 80 字符内容 + "…")
    expect(result).toContain('[用户]');
  });

  it('空内容显示 (空消息)', () => {
    const msg = makeMsg({ id: 'm6', content: '' });
    expect(formatMessagePreview(msg)).toBe('[用户] (空消息)');
  });
});

// ─── filterForkableMessages ───────────────────────────────────────────

describe('P5-1 filterForkableMessages 可分叉消息过滤', () => {
  it('保留 user / assistant / system 角色', () => {
    const messages: ForkMessage[] = [
      makeMsg({ id: 'u1', role: 'user', content: '用户消息', seq: 1 }),
      makeMsg({ id: 'a1', role: 'assistant', content: '助手消息', seq: 2 }),
      makeMsg({ id: 's1', role: 'system', content: '系统消息', seq: 3 }),
    ];
    const result = filterForkableMessages(messages);
    expect(result).toHaveLength(3);
    expect(result.map((m) => m.id)).toEqual(['u1', 'a1', 's1']);
  });

  it('排除 tool 角色', () => {
    const messages: ForkMessage[] = [
      makeMsg({ id: 'u1', role: 'user', content: '用户消息', seq: 1 }),
      makeMsg({ id: 't1', role: 'tool', content: '工具消息', seq: 2 }),
    ];
    const result = filterForkableMessages(messages);
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe('u1');
  });

  it('排除空内容消息', () => {
    const messages: ForkMessage[] = [
      makeMsg({ id: 'u1', role: 'user', content: '用户消息', seq: 1 }),
      makeMsg({ id: 'a1', role: 'assistant', content: '', seq: 2 }),
    ];
    const result = filterForkableMessages(messages);
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe('u1');
  });

  it('保持原顺序', () => {
    const messages: ForkMessage[] = [
      makeMsg({ id: 'u1', role: 'user', content: 'A', seq: 1 }),
      makeMsg({ id: 'a1', role: 'assistant', content: 'B', seq: 2 }),
      makeMsg({ id: 'u2', role: 'user', content: 'C', seq: 3 }),
    ];
    const result = filterForkableMessages(messages);
    expect(result.map((m) => m.id)).toEqual(['u1', 'a1', 'u2']);
  });

  it('空列表返回空数组', () => {
    expect(filterForkableMessages([])).toEqual([]);
  });

  it('全部为 tool + 空内容时返回空数组', () => {
    const messages: ForkMessage[] = [
      makeMsg({ id: 't1', role: 'tool', content: '', seq: 1 }),
      makeMsg({ id: 't2', role: 'tool', content: 'x', seq: 2 }),
      makeMsg({ id: 'u1', role: 'user', content: '', seq: 3 }),
    ];
    expect(filterForkableMessages(messages)).toEqual([]);
  });
});

// ─── formatCheckpointLabel ────────────────────────────────────────────

describe('P5-2 formatCheckpointLabel 检查点标签', () => {
  it('无 createdAt 时仅返回 label', () => {
    const cp: RevertCheckpoint = {
      id: 'c1',
      messageId: 'm1',
      label: '检查点 1',
    };
    expect(formatCheckpointLabel(cp)).toBe('检查点 1');
  });

  it('有 createdAt 时附加时间戳 (YYYY-MM-DD HH:mm:ss 格式)', () => {
    const cp: RevertCheckpoint = {
      id: 'c1',
      messageId: 'm1',
      label: '检查点 1',
      createdAt: 1700000000000, // 2023-11-14 22:13:20 UTC
    };
    const result = formatCheckpointLabel(cp);
    // 结果包含 label + 时间括号; 具体时间因时区不硬断言, 仅校验格式
    expect(result.startsWith('检查点 1 (')).toBe(true);
    expect(result.endsWith(')')).toBe(true);
    // 校验日期格式 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}
    const match = result.match(/\((\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\)$/);
    expect(match).not.toBeNull();
  });

  it('createdAt 为 0 时也附加时间戳 (epoch)', () => {
    const cp: RevertCheckpoint = {
      id: 'c0',
      messageId: 'm0',
      label: '起点',
      createdAt: 0,
    };
    const result = formatCheckpointLabel(cp);
    expect(result.startsWith('起点 (')).toBe(true);
  });
});

// ─── 集成: 验收标准 ───────────────────────────────────────────────────

describe('P5-1 / P5-2 验收: 消息列表 → 过滤 → 预览', () => {
  it('过滤后仅保留可分叉消息, 每条生成预览', () => {
    const messages: ForkMessage[] = [
      makeMsg({ id: 's1', role: 'system', content: '系统初始化', seq: 0 }),
      makeMsg({ id: 'u1', role: 'user', content: '请帮我写代码', seq: 1 }),
      makeMsg({ id: 'a1', role: 'assistant', content: '好的, 这是代码', seq: 2 }),
      makeMsg({ id: 't1', role: 'tool', content: '工具执行结果', seq: 3 }),
      makeMsg({ id: 'a2', role: 'assistant', content: '', seq: 4 }),
      makeMsg({ id: 'u2', role: 'user', content: '请修改一下', seq: 5 }),
    ];
    const forkable = filterForkableMessages(messages);
    // 过滤掉 tool + 空内容: 剩 s1, u1, a1, u2
    expect(forkable).toHaveLength(4);
    const previews = forkable.map(formatMessagePreview);
    expect(previews[0]).toBe('[系统] 系统初始化');
    expect(previews[1]).toBe('[用户] 请帮我写代码');
    expect(previews[2]).toBe('[助手] 好的, 这是代码');
    expect(previews[3]).toBe('[用户] 请修改一下');
  });

  it('无消息时过滤返回空数组 (空状态)', () => {
    expect(filterForkableMessages([])).toEqual([]);
  });

  it('检查点列表标签均可格式化', () => {
    const checkpoints: RevertCheckpoint[] = [
      { id: 'c1', messageId: 'm1', label: '检查点 A' },
      { id: 'c2', messageId: 'm2', label: '检查点 B', createdAt: 1700000000000 },
    ];
    const labels = checkpoints.map(formatCheckpointLabel);
    expect(labels[0]).toBe('检查点 A');
    expect(labels[1]).toContain('检查点 B (');
  });
});
