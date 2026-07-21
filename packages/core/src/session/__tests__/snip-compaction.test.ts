/**
 * Snip Compaction / Preserved Segment 单元测试 — Task P1-16。
 *
 * 覆盖 3 个 SubTask：
 * - **SubTask 16.1**: PreservedSegment.tailUuid — 保留段标记与分区优先级
 * - **SubTask 16.2**: compact_boundary 系统消息标记 — 创建/检测/解析/查找
 * - **SubTask 16.3**: mutableMessages.splice 释放 — snipCompactIfNeeded + deleteMessagesBefore 物理释放
 *
 * 测试策略：
 * - 纯函数（PreservedSegment 构造、compact_boundary、partitionWithPreserved、snipCompactIfNeeded）
 *   用 Effect.runPromise 直接运行（R=never）。
 * - SessionStore.deleteMessagesBefore 集成测试用 SessionStoreTestLive（R=SessionStore）。
 *
 * 与 snapshot-restore.test.ts 风格一致：bun:test + Effect + Layer.provide。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import {
  COMPACT_BOUNDARY_PREFIX,
  createCompactBoundaryContent,
  findLastCompactBoundaryIndex,
  isCompactBoundaryMessage,
  makeRecentPreservedSegment,
  makeToolResultPreservedSegment,
  makeUserMarkedPreservedSegment,
  parseCompactBoundaryTimestamp,
  partitionWithPreserved,
  snipCompactIfNeeded,
  type PreservedSegment,
} from '../snip-compaction';
import { makeSessionId, SessionStore, SessionStoreTestLive, type SessionMessage } from '../store';

// ============================================================================
// 辅助：构造 SessionMessage
// ============================================================================

const SESSION_ID = makeSessionId('sess-test-snip');

/** 构造一条 SessionMessage（仅含必需字段，便于测试）。 */
function makeMessage(
  seq: number,
  role: SessionMessage['role'],
  content: string,
  id?: string,
): SessionMessage {
  return {
    id: id ?? `msg-${seq}`,
    sessionId: SESSION_ID,
    role,
    content,
    seq,
    createdAt: 1000 + seq,
  };
}

/** 构造 N 条交替 user/assistant 消息（模拟对话轮次）。 */
function makeConversation(
  turns: number,
  contentPerMsg: string = 'x'.repeat(100),
): SessionMessage[] {
  const msgs: SessionMessage[] = [];
  for (let i = 0; i < turns; i++) {
    msgs.push(makeMessage(i * 2 + 1, 'user', `user turn ${i + 1}: ${contentPerMsg}`));
    msgs.push(makeMessage(i * 2 + 2, 'assistant', `assistant turn ${i + 1}: ${contentPerMsg}`));
  }
  return msgs;
}

/** 运行纯 Effect（R=never）。 */
const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect);

/** 运行需要 SessionStore 的 Effect。 */
const runWithStore = <A, E>(effect: Effect.Effect<A, E, SessionStore>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(SessionStoreTestLive)) as Effect.Effect<A, E, never>,
  );

// ============================================================================
// SubTask 16.1: PreservedSegment — 保留段标记构造
// ============================================================================

describe('SubTask 16.1: PreservedSegment 构造', () => {
  it('makeRecentPreservedSegment 构造 recent 保留段', () => {
    const seg = makeRecentPreservedSegment('msg-5');
    expect(seg.tailUuid).toBe('msg-5');
    expect(seg.reason).toBe('recent');
    expect(typeof seg.createdAt).toBe('number');
    expect(seg.createdAt).toBeGreaterThan(0);
  });

  it('makeUserMarkedPreservedSegment 构造 user_marked 保留段', () => {
    const seg = makeUserMarkedPreservedSegment('msg-3');
    expect(seg.tailUuid).toBe('msg-3');
    expect(seg.reason).toBe('user_marked');
  });

  it('makeToolResultPreservedSegment 构造 tool_result 保留段', () => {
    const seg = makeToolResultPreservedSegment('msg-7');
    expect(seg.tailUuid).toBe('msg-7');
    expect(seg.reason).toBe('tool_result');
  });

  it('PreservedSegment 类型为 readonly（不可变）', () => {
    const seg = makeRecentPreservedSegment('msg-1');
    // 类型层面 readonly，运行时赋值会静默失败（strict 模式）
    expect(Object.isFrozen(seg)).toBe(false); // 接口 readonly 不等于 Object.freeze
    expect(seg.tailUuid).toBe('msg-1');
  });
});

// ============================================================================
// SubTask 16.1: partitionWithPreserved — 保留段分区优先级
// ============================================================================

describe('SubTask 16.1: partitionWithPreserved 保留段优先级', () => {
  it('无 preservedSegment 时退化为默认分区（保留最后 N*2 条）', () => {
    const msgs = makeConversation(6); // 12 条消息
    const result = partitionWithPreserved(msgs, 4, []);
    // 默认保留最后 4*2=8 条，待压缩 4 条
    expect(result.toCompress.length).toBe(4);
    expect(result.toKeep.length).toBe(8);
    expect(result.boundarySeq).toBe(msgs[4]!.seq);
  });

  it('preservedSegment 覆盖区比默认保留区更靠前时，以 preservedSegment 为准', () => {
    const msgs = makeConversation(6); // 12 条，seq 1..12
    // 标记 msg-2（seq=2）为保留段尾部 → 从头部到 seq=2 都保留
    // 默认保留区从 seq=5 开始（12-8=4，索引 4 即 seq=5）
    // preservedMinSeq=2 < defaultSplitIdx(4)，应以 preservedSegment 为准
    const segs: PreservedSegment[] = [makeUserMarkedPreservedSegment('msg-2')];
    const result = partitionWithPreserved(msgs, 4, segs);
    // 保留区从 seq=2 开始（含 seq=2），待压缩区只有 seq=1
    expect(result.toCompress.length).toBe(1);
    expect(result.toKeep.length).toBe(11);
    expect(result.boundarySeq).toBe(2);
  });

  it('preservedSegment 覆盖区比默认保留区更靠后时，保持默认分区', () => {
    const msgs = makeConversation(6); // seq 1..12
    // 标记 msg-10（seq=10）为保留段尾部，默认保留区从 seq=5 开始
    // preservedMinSeq=10 > defaultSplitIdx(4)，不触发 preservedSegment 优先
    const segs: PreservedSegment[] = [makeRecentPreservedSegment('msg-10')];
    const result = partitionWithPreserved(msgs, 4, segs);
    expect(result.toCompress.length).toBe(4);
    expect(result.toKeep.length).toBe(8);
    expect(result.boundarySeq).toBe(5);
  });

  it('多个 preservedSegment 取最靠前的 tailUuid', () => {
    const msgs = makeConversation(6); // seq 1..12
    const segs: PreservedSegment[] = [
      makeUserMarkedPreservedSegment('msg-8'), // seq=8
      makeToolResultPreservedSegment('msg-3'), // seq=3（最靠前）
      makeRecentPreservedSegment('msg-6'), // seq=6
    ];
    const result = partitionWithPreserved(msgs, 4, segs);
    // 最靠前 tailUuid seq=3，保留区从 seq=3 开始
    expect(result.toCompress.length).toBe(2); // seq 1,2
    expect(result.toKeep.length).toBe(10);
    expect(result.boundarySeq).toBe(3);
  });

  it('preservedSegment.tailUuid 在 messages 中找不到时跳过该段', () => {
    const msgs = makeConversation(4); // seq 1..8
    const segs: PreservedSegment[] = [makeUserMarkedPreservedSegment('nonexistent-id')];
    const result = partitionWithPreserved(msgs, 4, segs);
    // 无效保留段被跳过，退化为默认分区
    expect(result.toCompress.length).toBe(0); // 8 条，保留 8 条，待压缩 0
    expect(result.toKeep.length).toBe(8);
    expect(result.boundarySeq).toBe(null);
  });

  it('空消息序列返回空分区', () => {
    const result = partitionWithPreserved([], 4, []);
    expect(result.toCompress.length).toBe(0);
    expect(result.toKeep.length).toBe(0);
    expect(result.boundarySeq).toBe(null);
  });
});

// ============================================================================
// SubTask 16.2: compact_boundary 系统消息标记
// ============================================================================

describe('SubTask 16.2: compact_boundary 系统消息', () => {
  it('createCompactBoundaryContent 生成正确格式', () => {
    const ts = Date.parse('2026-07-17T12:00:00.000Z');
    const content = createCompactBoundaryContent(ts);
    expect(content.startsWith(COMPACT_BOUNDARY_PREFIX)).toBe(true);
    expect(content).toBe('[compact_boundary: 2026-07-17T12:00:00.000Z]');
  });

  it('createCompactBoundaryContent 默认使用当前时间', () => {
    const before = Date.now();
    const content = createCompactBoundaryContent();
    const after = Date.now();
    const parsed = parseCompactBoundaryTimestamp(content);
    expect(parsed).not.toBeNull();
    expect(parsed!).toBeGreaterThanOrEqual(before);
    expect(parsed!).toBeLessThanOrEqual(after);
  });

  it('isCompactBoundaryMessage 检测 system+前缀 消息', () => {
    const boundaryMsg = makeMessage(1, 'system', createCompactBoundaryContent());
    expect(isCompactBoundaryMessage(boundaryMsg)).toBe(true);
  });

  it('isCompactBoundaryMessage 拒绝非 system 消息', () => {
    const userMsg = makeMessage(1, 'user', createCompactBoundaryContent());
    expect(isCompactBoundaryMessage(userMsg)).toBe(false);
  });

  it('isCompactBoundaryMessage 拒绝非 boundary 前缀的 system 消息', () => {
    const sysMsg = makeMessage(1, 'system', '[对话摘要 - 2026-07-17]');
    expect(isCompactBoundaryMessage(sysMsg)).toBe(false);
  });

  it('parseCompactBoundaryTimestamp 正确解析 ISO 时间戳', () => {
    const ts = Date.parse('2026-07-17T12:00:00.000Z');
    const content = createCompactBoundaryContent(ts);
    const parsed = parseCompactBoundaryTimestamp(content);
    expect(parsed).toBe(ts);
  });

  it('parseCompactBoundaryTimestamp 对非 boundary 内容返回 null', () => {
    expect(parseCompactBoundaryTimestamp('普通消息')).toBeNull();
    expect(parseCompactBoundaryTimestamp('[对话摘要]')).toBeNull();
  });

  it('parseCompactBoundaryTimestamp 对损坏的 boundary 内容返回 null', () => {
    // 缺少 ]
    expect(parseCompactBoundaryTimestamp('[compact_boundary: 2026-07-17')).toBeNull();
    // 时间戳无效
    expect(parseCompactBoundaryTimestamp('[compact_boundary: invalid-date]')).toBeNull();
  });

  it('findLastCompactBoundaryIndex 找到最后一条 boundary', () => {
    const msgs = [
      makeMessage(1, 'user', 'hello'),
      makeMessage(2, 'system', createCompactBoundaryContent(1000)),
      makeMessage(3, 'assistant', 'response'),
      makeMessage(4, 'system', createCompactBoundaryContent(2000)),
      makeMessage(5, 'user', 'next'),
    ];
    expect(findLastCompactBoundaryIndex(msgs)).toBe(3);
  });

  it('findLastCompactBoundaryIndex 无 boundary 时返回 -1', () => {
    const msgs = [makeMessage(1, 'user', 'hello'), makeMessage(2, 'system', '普通系统消息')];
    expect(findLastCompactBoundaryIndex(msgs)).toBe(-1);
  });

  it('findLastCompactBoundaryIndex 空数组返回 -1', () => {
    expect(findLastCompactBoundaryIndex([])).toBe(-1);
  });

  it('已有 compact_boundary 后的消息不再压缩（partitionWithPreserved）', () => {
    const msgs = [
      makeMessage(1, 'user', 'x'.repeat(100)),
      makeMessage(2, 'system', createCompactBoundaryContent()), // boundary
      makeMessage(3, 'assistant', 'x'.repeat(100)),
      makeMessage(4, 'user', 'x'.repeat(100)),
    ];
    // 默认保留最后 8 条（4 轮），但只有 4 条消息；boundary 在索引 1
    // lastBoundaryIdx+1 = 2 > defaultSplitIdx(0 - 4 = -4 → 0)，应调整为 2
    const result = partitionWithPreserved(msgs, 4, []);
    expect(result.toCompress.length).toBe(2); // 索引 0,1
    expect(result.toKeep.length).toBe(2); // 索引 2,3
    expect(result.boundarySeq).toBe(3);
  });
});

// ============================================================================
// SubTask 16.3: snipCompactIfNeeded — 纯函数 splice 释放
// ============================================================================

describe('SubTask 16.3: snipCompactIfNeeded 纯函数', () => {
  it('未超阈值时不压缩', async () => {
    const msgs = makeConversation(3); // 6 条
    const result = await run(snipCompactIfNeeded(msgs, 1000, 10000, 4, []));
    expect(result.executed).toBe(false);
    expect(result.tokensFreed).toBe(0);
    expect(result.boundarySeq).toBeNull();
    expect(result.boundaryMessage).toBeNull();
    expect(result.summaryContent).toBeNull();
    expect(result.messages.length).toBe(6);
  });

  it('超阈值且消息充足时执行压缩', async () => {
    // 使用多行长内容确保 extractive 摘要（取前 3 行）能减少 token 量。
    // P0-4 摘要策略 split("\n").slice(0,3) 对单行长内容不生效，故用 10 行内容。
    const longContent = Array.from({ length: 10 }, (_, i) => `line ${i}: ${'x'.repeat(100)}`).join(
      '\n',
    );
    const msgs = makeConversation(6, longContent); // 12 条，每条 ~1100 字符 → ~275 token/条
    const result = await run(snipCompactIfNeeded(msgs, 3000, 100, 4, []));
    expect(result.executed).toBe(true);
    expect(result.boundarySeq).not.toBeNull();
    expect(result.boundaryMessage).not.toBeNull();
    expect(result.boundaryMessage!.startsWith(COMPACT_BOUNDARY_PREFIX)).toBe(true);
    expect(result.summaryContent).not.toBeNull();
    expect(result.summaryContent!.startsWith('[对话摘要 -')).toBe(true);
    // 保留区 8 条（4 轮），messages 字段返回保留区
    expect(result.messages.length).toBe(8);
    // tokensFreed > 0（压缩释放了 token；多行内容确保摘要取前 3 行后 token 量减少）
    expect(result.tokensFreed).toBeGreaterThan(0);
  });

  it('超阈值但消息不足时（保留区覆盖全部）不压缩', async () => {
    const msgs = makeConversation(2); // 4 条，保留 4 轮需 8 条 → 全部保留
    const result = await run(snipCompactIfNeeded(msgs, 1000, 100, 4, []));
    expect(result.executed).toBe(false);
    expect(result.boundarySeq).toBeNull();
  });

  it('preservedSegment 覆盖区导致待压缩区为空时不压缩', async () => {
    const msgs = makeConversation(6); // 12 条
    // 标记首条消息为保留段尾部 → 从头部到首条都保留，但首条就是第一条
    // preservedMinSeq = msgs[0].seq = 1，preservedIdx = 0
    // defaultSplitIdx = 12 - 8 = 4，preservedIdx(0) < 4，调整为 0
    // 待压缩区 = msgs.slice(0, 0) = []，不压缩
    const segs: PreservedSegment[] = [makeUserMarkedPreservedSegment(msgs[0]!.id)];
    const result = await run(snipCompactIfNeeded(msgs, 1000, 100, 4, segs));
    expect(result.executed).toBe(false);
  });

  it('preservedSegment 扩展保留区时压缩边界前移', async () => {
    const msgs = makeConversation(6); // seq 1..12
    // 标记 seq=2 为保留段尾部
    // 默认 boundarySeq=5，preservedSegment 调整后 boundarySeq=2
    const segs: PreservedSegment[] = [makeUserMarkedPreservedSegment('msg-2')];
    const result = await run(snipCompactIfNeeded(msgs, 1000, 100, 4, segs));
    expect(result.executed).toBe(true);
    expect(result.boundarySeq).toBe(2);
    // 保留区 11 条（seq 2..12），待压缩 1 条（seq 1）
    expect(result.messages.length).toBe(11);
  });

  it('压缩后摘要包含被压缩消息的 role 前缀', async () => {
    const msgs = makeConversation(6);
    const result = await run(snipCompactIfNeeded(msgs, 1000, 100, 4, []));
    // 摘要应包含 [user] 和 [assistant] 前缀
    expect(result.summaryContent).toContain('[user]');
    expect(result.summaryContent).toContain('[assistant]');
  });
});

// ============================================================================
// SubTask 16.3: SessionStore.deleteMessagesBefore 物理释放集成测试
// ============================================================================

describe('SubTask 16.3: SessionStore.deleteMessagesBefore 物理释放', () => {
  it('deleteMessagesBefore 删除 seq < 指定值的早期消息', async () => {
    const result = await runWithStore(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        // 写入 6 条消息（seq 1..6）
        for (let i = 1; i <= 6; i++) {
          yield* store.append({
            sessionId: sid,
            role: i % 2 === 1 ? 'user' : 'assistant',
            content: `msg ${i}`,
          });
        }
        // 删除 seq < 4 的消息（保留 seq 4,5,6）
        const deleted = yield* store.deleteMessagesBefore(sid, 4);
        const remaining = yield* store.context(sid);
        return { deleted, remaining };
      }),
    );
    expect(result.deleted).toBe(3); // 删除 seq 1,2,3
    expect(result.remaining.length).toBe(3);
    expect(result.remaining[0]!.seq).toBe(4);
    expect(result.remaining[2]!.seq).toBe(6);
  });

  it('deleteMessagesBefore 边界 seq 不存在时仍按数值比较删除', async () => {
    const result = await runWithStore(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        for (let i = 1; i <= 4; i++) {
          yield* store.append({
            sessionId: sid,
            role: 'user',
            content: `msg ${i}`,
          });
        }
        // seq 为 1,2,3,4；删除 seq < 3（保留 seq 3,4）
        const deleted = yield* store.deleteMessagesBefore(sid, 3);
        return { deleted };
      }),
    );
    expect(result.deleted).toBe(2); // seq 1,2
  });

  it('deleteMessagesBefore 后 seqCounter 不重置（后续 append 仍单调递增）', async () => {
    const result = await runWithStore(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        for (let i = 1; i <= 4; i++) {
          yield* store.append({
            sessionId: sid,
            role: 'user',
            content: `msg ${i}`,
          });
        }
        // 删除 seq < 3（保留 seq 3,4）
        yield* store.deleteMessagesBefore(sid, 3);
        // 再 append 一条，seq 应为 5（不是 1）
        const newMsg = yield* store.append({
          sessionId: sid,
          role: 'assistant',
          content: 'new msg',
        });
        return { seq: newMsg.seq };
      }),
    );
    expect(result.seq).toBe(5);
  });

  it('deleteMessagesBefore 对空 session 返回 0', async () => {
    const result = await runWithStore(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        const deleted = yield* store.deleteMessagesBefore(sid, 10);
        return { deleted };
      }),
    );
    expect(result.deleted).toBe(0);
  });

  it('完整 snip compaction 流程：压缩后 store 保留 boundary+summary+保留区', async () => {
    const result = await runWithStore(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sid = yield* store.create();
        // 写入 12 条消息（6 轮），每条 ~100 字符
        for (let i = 1; i <= 12; i++) {
          yield* store.append({
            sessionId: sid,
            role: i % 2 === 1 ? 'user' : 'assistant',
            content: `msg ${i}: ${'x'.repeat(100)}`,
          });
        }
        const beforeStats = yield* store.stats(sid);
        // 模拟 compactIfNeeded 流程
        const messages = yield* store.context(sid);
        const snipResult = yield* snipCompactIfNeeded(
          messages,
          beforeStats.totalTokens,
          100, // 低阈值强制触发压缩
          4,
          [],
        );
        expect(snipResult.executed).toBe(true);
        // append boundary + summary（seq 单调递增，新消息 seq 在保留区之后）
        if (snipResult.boundaryMessage) {
          yield* store.append({
            sessionId: sid,
            role: 'system',
            content: snipResult.boundaryMessage,
          });
        }
        if (snipResult.summaryContent) {
          yield* store.append({
            sessionId: sid,
            role: 'system',
            content: snipResult.summaryContent,
          });
        }
        // 物理释放早期消息
        const deleted = yield* store.deleteMessagesBefore(sid, snipResult.boundarySeq!);
        const afterMessages = yield* store.context(sid);
        const afterStats = yield* store.stats(sid);
        return {
          deleted,
          beforeCount: beforeStats.messageCount,
          afterCount: afterStats.messageCount,
          afterMessages: afterMessages.map((m) => ({
            role: m.role,
            seq: m.seq,
            isBoundary: m.content.startsWith(COMPACT_BOUNDARY_PREFIX),
            isSummary: m.content.startsWith('[对话摘要'),
          })),
          boundarySeq: snipResult.boundarySeq,
        };
      }),
    );
    // 删除了 4 条早期消息（seq 1,2,3,4），保留 8 条（seq 5..12）
    expect(result.deleted).toBe(4);
    // 压缩前 12 条，压缩后 = 8（保留区）+ 2（boundary+summary）= 10 条
    expect(result.afterCount).toBe(10);
    // seq 单调递增模型：保留区（seq 5..12）在前，boundary + summary（seq 13,14）在后
    // 保留区第一条 seq === boundarySeq
    expect(result.afterMessages[0]!.seq).toBe(result.boundarySeq);
    // 保留区 8 条（索引 0..7）
    expect(result.afterMessages[7]!.seq).toBe(12);
    // boundary 在索引 8（seq 13）
    expect(result.afterMessages[8]!.isBoundary).toBe(true);
    expect(result.afterMessages[8]!.role).toBe('system');
    // summary 在索引 9（seq 14）
    expect(result.afterMessages[9]!.isSummary).toBe(true);
    expect(result.afterMessages[9]!.role).toBe('system');
  });
});
