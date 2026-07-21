/**
 * Snip Compaction / Preserved Segment — Task P1-16。
 *
 * 职责：
 * - **SubTask 16.1**: `PreservedSegment.tailUuid` — 标记需要保留的消息段（不被压缩）。
 * - **SubTask 16.2**: `compact_boundary` 系统消息标记 — 在压缩边界插入 system 消息。
 * - **SubTask 16.3**: `mutableMessages.splice(0, mutableBoundaryIdx)` 释放内存 — 实际释放被压缩的消息。
 *
 * 设计参考：langcli `services/compact/compact.ts` 的 `annotateBoundaryWithPreservedSegment`
 * 与 `createCompactBoundaryMessage`，以及 opencode 的 snip compaction 思路。
 *
 * CodePilot 化简：
 * - PreservedSegment 用 `tailUuid`（对应 SessionMessage.id）定位保留段尾部（含）。
 *   对标 langcli 的 `{ headUuid, anchorUuid, tailUuid }` 三元组化简为单字段（CodePilot
 *   的 SessionRunner 不需要 anchorUuid 链回逻辑，因为 history 由 seq 单调递增保证顺序）。
 * - compact_boundary 系统消息以纯文本 `[compact_boundary: <ISO ts>]` 形式写入
 *   SessionStore（role=system），无需扩展 SessionMessage schema（约束：不修改 DB schema）。
 * - snipCompactIfNeeded 为纯函数：在内存数组上执行 splice 并返回 boundarySeq，
 *   物理释放由 SessionStore.deleteMessagesBefore 在 llm.ts 的 compactIfNeeded 中调用。
 *
 * - 错误通道类型显式声明（AGENTS.md）
 * - 纯函数 + Effect 包装，无独立 Service（与 history.ts 风格一致）
 */
import { Effect, Schema } from 'effect';
import type { SessionMessage } from './store';

// ============================================================================
// SubTask 16.1: PreservedSegment — 保留消息段标记
// ============================================================================

/**
 * 保留消息段标记 — 标记一段连续消息必须原样保留（不被压缩）。
 *
 * - `tailUuid`: 此段保留到哪条消息（含，对应 SessionMessage.id）。
 *   从 history 头部到 tailUuid 对应消息为止的所有消息视为"保留段"。
 * - `reason`: 保留原因（用于调试与遥测）。
 *   - `user_marked`: 用户显式标记保留（如 pinned 消息）。
 *   - `tool_result`: 工具结果段保留（避免工具调用与结果分离）。
 *   - `recent`: 最近 N 轮保留（extractive 压缩策略的默认保留区）。
 * - `createdAt`: 标记创建时间（用于过期清理与排序）。
 *
 * 存储约束（Task P1-16）：preservedSegment 用内存 Ref 或 JSON 文件存储，
 * 不修改数据库 schema。SessionRunner 内用 `Ref<Array<PreservedSegment>>` 维护。
 */
export interface PreservedSegment {
  readonly tailUuid: string;
  readonly reason: 'user_marked' | 'tool_result' | 'recent';
  readonly createdAt: number;
}

/**
 * 创建 `recent` 保留段（extractive 压缩默认保留最近 N 轮）。
 * tailUuid 由调用方从 history 末尾定位后传入。
 */
export function makeRecentPreservedSegment(tailUuid: string): PreservedSegment {
  return { tailUuid, reason: 'recent', createdAt: Date.now() };
}

/**
 * 创建 `user_marked` 保留段（用户显式标记保留）。
 */
export function makeUserMarkedPreservedSegment(tailUuid: string): PreservedSegment {
  return { tailUuid, reason: 'user_marked', createdAt: Date.now() };
}

/**
 * 创建 `tool_result` 保留段（工具结果段保留）。
 */
export function makeToolResultPreservedSegment(tailUuid: string): PreservedSegment {
  return { tailUuid, reason: 'tool_result', createdAt: Date.now() };
}

// ============================================================================
// SubTask 16.2: compact_boundary 系统消息标记
// ============================================================================

/**
 * compact_boundary 系统消息内容前缀。
 *
 * 消息格式：`[compact_boundary: <ISO timestamp>]`
 * 写入 SessionStore 时 role=system，content 为此前缀 + ISO 时间戳。
 *
 * 设计：纯文本格式便于：
 * - 无需扩展 SessionMessage schema（约束：不修改 DB schema）。
 * - `isCompactBoundaryMessage` 用前缀匹配检测。
 * - `parseCompactBoundaryTimestamp` 提取时间戳用于排序与去重。
 */
export const COMPACT_BOUNDARY_PREFIX = '[compact_boundary:';

/**
 * 创建 compact_boundary 系统消息内容。
 *
 * @param timestamp 压缩边界时间戳（默认 Date.now()）
 * @returns 形如 `[compact_boundary: 2026-07-17T12:00:00.000Z]` 的内容
 */
export function createCompactBoundaryContent(timestamp: number = Date.now()): string {
  return `${COMPACT_BOUNDARY_PREFIX} ${new Date(timestamp).toISOString()}]`;
}

/**
 * 检测消息是否为 compact_boundary 系统消息标记。
 *
 * 判定条件：role === "system" 且 content 以 COMPACT_BOUNDARY_PREFIX 开头。
 */
export function isCompactBoundaryMessage(message: SessionMessage): boolean {
  return message.role === 'system' && message.content.startsWith(COMPACT_BOUNDARY_PREFIX);
}

/**
 * 从 compact_boundary 消息内容中解析时间戳。
 *
 * @returns 解析失败返回 null
 */
export function parseCompactBoundaryTimestamp(content: string): number | null {
  if (!content.startsWith(COMPACT_BOUNDARY_PREFIX)) return null;
  const start = COMPACT_BOUNDARY_PREFIX.length;
  const end = content.indexOf(']', start);
  if (end === -1) return null;
  const tsStr = content.slice(start, end).trim();
  const ts = Date.parse(tsStr);
  return Number.isNaN(ts) ? null : ts;
}

/**
 * 在消息序列中查找最后一条 compact_boundary 消息的索引。
 *
 * 用于：
 * - 压缩时跳过已有 boundary 之后的消息（避免重复压缩保留区）。
 * - history 投影时识别最近的压缩分界点。
 *
 * @returns 索引，未找到返回 -1
 */
export function findLastCompactBoundaryIndex(messages: ReadonlyArray<SessionMessage>): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && isCompactBoundaryMessage(m)) return i;
  }
  return -1;
}

// ============================================================================
// SubTask 16.3: partitionWithPreserved — 带保留段的压缩分区
// ============================================================================

/**
 * Snip 压缩分区结果。
 *
 * - `toCompress`: 待压缩区（早期消息，将被摘要替代并物理释放）。
 * - `toKeep`: 保留区（最近 N 轮原文 + preservedSegment 覆盖的段，不压缩）。
 * - `boundarySeq`: 压缩分界点的 seq（toKeep 中第一条消息的 seq），
 *   用于 `deleteMessagesBefore(sessionId, boundarySeq)` 物理释放 toCompress。
 *   若 toCompress 为空则为 null。
 */
export interface SnipCompactionPartition {
  readonly toCompress: ReadonlyArray<SessionMessage>;
  readonly toKeep: ReadonlyArray<SessionMessage>;
  readonly boundarySeq: number | null;
}

/**
 * 计算保留段覆盖的最小 seq（即 preservedSegment.tailUuid 对应消息的 seq）。
 *
 * 若有多个保留段，取所有 tailUuid 对应 seq 的最小值（最靠前的保留段尾部），
 * 因为从头部到该 tailUuid 的所有消息都需保留。
 *
 * 若任一 tailUuid 在 messages 中找不到对应消息，跳过该段（防御性处理）。
 *
 * @returns 保留段覆盖的最小 seq；无有效保留段返回 null
 */
function computePreservedMinSeq(
  messages: ReadonlyArray<SessionMessage>,
  preservedSegments: ReadonlyArray<PreservedSegment>,
): number | null {
  if (preservedSegments.length === 0) return null;
  let minSeq: number | null = null;
  for (const seg of preservedSegments) {
    const msg = messages.find((m) => m.id === seg.tailUuid);
    if (!msg) continue;
    if (minSeq === null || msg.seq < minSeq) {
      minSeq = msg.seq;
    }
  }
  return minSeq;
}

/**
 * 将 history 切分为 [待压缩区, 保留区]，考虑 preservedSegment。
 *
 * 策略：
 * 1. 默认保留最后 `preserveRecentTurns * 2` 条消息（与 partitionForCompaction 一致）。
 * 2. 若 preservedSegment 覆盖的尾部 seq 比默认保留区更靠前（即保留段更长），
 *    则以 preservedSegment 为准（保留段优先级高于默认保留轮数）。
 * 3. 已有 compact_boundary 消息之后的消息不再压缩（避免重复压缩）。
 *
 * @param messages 按 seq 升序的消息序列
 * @param preserveRecentTurns 默认保留最近 N 轮（user+assistant 各一条）
 * @param preservedSegments 保留段标记数组
 */
export function partitionWithPreserved(
  messages: ReadonlyArray<SessionMessage>,
  preserveRecentTurns: number,
  preservedSegments: ReadonlyArray<PreservedSegment> = [],
): SnipCompactionPartition {
  if (messages.length === 0) {
    return { toCompress: [], toKeep: [], boundarySeq: null };
  }

  // 默认保留区：最后 preserveRecentTurns * 2 条
  const preserveCount = preserveRecentTurns * 2;
  let defaultSplitIdx = messages.length - preserveCount;

  // preservedSegment 覆盖的最小 seq
  const preservedMinSeq = computePreservedMinSeq(messages, preservedSegments);

  // 若 preservedSegment 覆盖区比默认保留区更靠前，以 preservedSegment 为准
  if (preservedMinSeq !== null) {
    const preservedIdx = messages.findIndex((m) => m.seq === preservedMinSeq);
    if (preservedIdx !== -1 && preservedIdx < defaultSplitIdx) {
      defaultSplitIdx = preservedIdx;
    }
  }

  // 已有 compact_boundary 之后的消息不再压缩
  const lastBoundaryIdx = findLastCompactBoundaryIndex(messages);
  if (lastBoundaryIdx !== -1 && lastBoundaryIdx + 1 > defaultSplitIdx) {
    defaultSplitIdx = lastBoundaryIdx + 1;
  }

  // 边界保护：待压缩区至少为空（不能负数）
  if (defaultSplitIdx < 0) defaultSplitIdx = 0;
  // 边界保护：待压缩区不能覆盖全部消息（至少保留 1 条）
  if (defaultSplitIdx >= messages.length) {
    return { toCompress: [], toKeep: [...messages], boundarySeq: null };
  }

  const toCompress = messages.slice(0, defaultSplitIdx);
  const toKeep = messages.slice(defaultSplitIdx);
  // 待压缩区为空时无实际分界点（boundarySeq=null 表示无压缩发生）
  if (toCompress.length === 0) {
    return { toCompress: [], toKeep, boundarySeq: null };
  }
  const boundarySeq = toKeep.length > 0 ? toKeep[0]!.seq : null;

  return { toCompress, toKeep, boundarySeq };
}

// ============================================================================
// SnipCompactionError — Schema.TaggedError（AGENTS.md 约束）
// ============================================================================

/**
 * Snip 压缩错误 — partitionWithPreserved / snipCompactIfNeeded 中的逻辑错误。
 *
 * 注：物理释放（deleteMessagesBefore）的错误由 SessionStore 的 DrizzleDbError 承载，
 * 不在此处定义。
 */
export class SnipCompactionError extends Schema.TaggedError<SnipCompactionError>()(
  'SnipCompactionError',
  {
    message: Schema.String,
    sessionId: Schema.String,
  },
) {}

// ============================================================================
// SubTask 16.3: snipCompactIfNeeded — 纯函数 splice 释放
// ============================================================================

/**
 * Snip 压缩结果。
 *
 * - `messages`: 压缩后的消息序列（boundary 消息 + 摘要 + toKeep）。
 *   调用方负责将此序列写回 store（append boundary + summary，deleteMessagesBefore）。
 * - `executed`: 是否执行了压缩。
 * - `tokensFreed`: 估算释放的 token 数（toCompress 的 token 总量 - 摘要 token 量）。
 * - `boundarySeq`: 压缩分界点 seq（用于 deleteMessagesBefore）。
 * - `boundaryMessage`: 压缩边界 system 消息内容（用于 store.append）。
 * - `summaryContent`: 摘要 system 消息内容（用于 store.append）。
 */
export interface SnipCompactionResult {
  readonly messages: ReadonlyArray<SessionMessage>;
  readonly executed: boolean;
  readonly tokensFreed: number;
  readonly boundarySeq: number | null;
  readonly boundaryMessage: string | null;
  readonly summaryContent: string | null;
}

/**
 * 估算消息序列的 token 总量（每 4 字符 ~1 token，与 history.tokenEstimate 一致）。
 */
function estimateTokens(messages: ReadonlyArray<SessionMessage>): number {
  return messages.reduce((sum, m) => sum + Math.ceil(m.content.length / 4), 0);
}

/**
 * 构建 extractive 摘要内容（保留每条消息前 3 行）。
 *
 * 与 P0-4 compactIfNeeded 的摘要策略一致，确保压缩行为不破坏现有契约。
 */
function buildExtractiveSummary(messages: ReadonlyArray<SessionMessage>): string {
  const summary = messages
    .map((m) => {
      const lines = m.content.split('\n').slice(0, 3).join('\n');
      return `[${m.role}]: ${lines}...`;
    })
    .join('\n\n');
  return `[对话摘要 - ${new Date().toISOString()}]\n${summary}`;
}

/**
 * Snip 压缩主函数 — 在内存数组上执行 splice 并返回压缩结果。
 *
 * 纯函数：不操作 SessionStore。调用方（compactIfNeeded in llm.ts）负责：
 * 1. 读取 history（store.context）
 * 2. 调用 snipCompactIfNeeded 判断并执行内存 splice
 * 3. 若 executed：store.append(boundary) + store.append(summary) + store.deleteMessagesBefore(boundarySeq)
 *
 * 触发条件：`currentTokens > threshold`（与 P0-4 compactIfNeeded 一致）。
 *
 * @param messages 按 seq 升序的消息序列
 * @param currentTokens 当前 token 总量（由调用方估算，避免重复计算）
 * @param threshold 压缩阈值
 * @param preserveRecentTurns 保留最近 N 轮（默认 4，与 P0-4 一致）
 * @param preservedSegments 保留段标记数组（SubTask 16.1）
 * @returns SnipCompactionResult
 */
export const snipCompactIfNeeded = (
  messages: ReadonlyArray<SessionMessage>,
  currentTokens: number,
  threshold: number,
  preserveRecentTurns: number = 4,
  preservedSegments: ReadonlyArray<PreservedSegment> = [],
): Effect.Effect<SnipCompactionResult, never, never> =>
  Effect.gen(function* () {
    // 未超阈值，不压缩
    if (currentTokens <= threshold) {
      return {
        messages,
        executed: false,
        tokensFreed: 0,
        boundarySeq: null,
        boundaryMessage: null,
        summaryContent: null,
      } as const;
    }

    const { toCompress, toKeep, boundarySeq } = partitionWithPreserved(
      messages,
      preserveRecentTurns,
      preservedSegments,
    );

    // 待压缩区为空（保留段覆盖全部或消息数不足），不压缩
    if (toCompress.length === 0 || boundarySeq === null) {
      return {
        messages,
        executed: false,
        tokensFreed: 0,
        boundarySeq: null,
        boundaryMessage: null,
        summaryContent: null,
      } as const;
    }

    // SubTask 16.2: 生成 compact_boundary 系统消息内容
    const boundaryTimestamp = Date.now();
    const boundaryMessage = createCompactBoundaryContent(boundaryTimestamp);

    // 生成 extractive 摘要（与 P0-4 策略一致）
    const summaryContent = buildExtractiveSummary(toCompress);

    // 估算释放的 token 数
    const compressedTokens = estimateTokens(toCompress);
    const summaryTokens = Math.ceil(summaryContent.length / 4);
    const boundaryTokens = Math.ceil(boundaryMessage.length / 4);
    const tokensFreed = Math.max(0, compressedTokens - summaryTokens - boundaryTokens);

    // SubTask 16.3: 在内存数组上执行 splice（mutableMessages.splice(0, boundaryIdx)）
    // 这里用 slice 模拟 splice 的结果（纯函数，不修改输入数组）：
    // 压缩后序列 = [boundary 消息占位, 摘要占位, ...toKeep]
    // 占位消息由调用方在 store.append 时实例化（含 id/seq/createdAt）。
    // 此处返回 toKeep 作为 messages，boundary/summary 通过 boundaryMessage/summaryContent 字段传递。
    const messagesAfterCompaction = toKeep;

    return {
      messages: messagesAfterCompaction,
      executed: true,
      tokensFreed,
      boundarySeq,
      boundaryMessage,
      summaryContent,
    } as const;
  });
