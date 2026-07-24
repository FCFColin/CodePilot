// schema-helpers.ts — 共享列定义辅助
//
// 从 schema.ts 拆出, 避免循环依赖:
//   schema.ts → tables-misc.ts → schema-helpers.ts (无循环)
//   tables-session.ts → schema-helpers.ts (无循环)

import { sql } from 'drizzle-orm';
import { integer } from 'drizzle-orm/sqlite-core';

/** created_at 列: 毫秒时间戳, 默认 unixepoch * 1000 */
export const createdAtColumn = () =>
  integer('created_at')
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

/** updated_at 列: 毫秒时间戳, 默认 unixepoch * 1000 */
export const updatedAtColumn = () =>
  integer('updated_at')
    .notNull()
    .default(sql`(unixepoch() * 1000)`);
