// session-input-helpers.ts — session_input 表 CRUD helpers
//
// 对应 spec: bridge-benchmark-gaps-v1 Task 1 SubTask 1.3
//
// 单独文件 (而非 schema-helpers.ts) 以避免循环依赖:
//   tables-session.ts → schema-helpers.ts (createdAtColumn, 模块求值时调用)
//   若本文件内容放入 schema-helpers.ts, 会形成 schema-helpers ↔ tables-session 循环,
//   导致 tables-session.ts 求值时 createdAtColumn 处于 TDZ 抛出 ReferenceError。
//   schema-helpers.ts 头部注释已明确记录 "无循环" 设计约束。

import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { sessionInput } from './tables-session';
import type { Database } from './schema';

// ─── 类型导出 ──────────────────────────────────────────────────

export type SessionInputRow = typeof sessionInput.$inferSelect;
export type SessionInputInsert = typeof sessionInput.$inferInsert;
export type SessionInputType = 'user' | 'steer' | 'queue';
export type SessionInputStatus = 'pending' | 'promoted' | 'dropped';

// ─── CRUD helpers ──────────────────────────────────────────────

/**
 * 创建 session_input 记录。
 *
 * - id 自动生成 (randomUUID, 满足 text PK + nanoid 语义)
 * - status 初始为 "pending"
 * - createdAt 显式设置 (与 DB 默认 (unixepoch()*1000) 语义一致, 保证返回行完整)
 *
 * 对应 spec: createSessionInput({ session_id, input_type, content }) -> session_input row
 */
export async function createSessionInput(
  db: Database,
  input: { sessionId: string; inputType: SessionInputType; content: string },
): Promise<SessionInputRow> {
  const now = Date.now();
  const row: SessionInputInsert = {
    id: randomUUID(),
    sessionId: input.sessionId,
    inputType: input.inputType,
    content: input.content,
    status: 'pending',
    createdAt: now,
    promotedAt: null,
  };
  await db.insert(sessionInput).values(row).run();
  return row as SessionInputRow;
}

/**
 * 获取 session 的 pending 输入 (按 created_at 升序)。
 *
 * 对应 spec: getSessionInputPending(session_id) -> pending rows ordered by created_at
 */
export async function getSessionInputPending(
  db: Database,
  sessionId: string,
): Promise<SessionInputRow[]> {
  return db
    .select()
    .from(sessionInput)
    .where(and(eq(sessionInput.sessionId, sessionId), eq(sessionInput.status, 'pending')))
    .orderBy(asc(sessionInput.createdAt))
    .all();
}

/**
 * 标记 session_input 为 promoted (同时记录 promotedAt)。
 *
 * 对应 spec: markSessionInputPromoted(id)
 */
export async function markSessionInputPromoted(db: Database, id: string): Promise<void> {
  await db
    .update(sessionInput)
    .set({ status: 'promoted', promotedAt: Date.now() })
    .where(eq(sessionInput.id, id))
    .run();
}

/**
 * 标记 session_input 为 dropped。
 *
 * 对应 spec: markSessionInputDropped(id)
 */
export async function markSessionInputDropped(db: Database, id: string): Promise<void> {
  await db.update(sessionInput).set({ status: 'dropped' }).where(eq(sessionInput.id, id)).run();
}

/**
 * 列出 session 的全部输入 (按 created_at 升序, 不区分 status)。
 *
 * 对应 spec: listSessionInputBySession(session_id)
 */
export async function listSessionInputBySession(
  db: Database,
  sessionId: string,
): Promise<SessionInputRow[]> {
  return db
    .select()
    .from(sessionInput)
    .where(eq(sessionInput.sessionId, sessionId))
    .orderBy(asc(sessionInput.createdAt))
    .all();
}
