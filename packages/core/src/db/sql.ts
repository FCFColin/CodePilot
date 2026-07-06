// Drizzle SQLite schema 入口
// 参考 OpenCode 19 表结构,本任务仅创建骨架
import { drizzle } from "drizzle-orm/libsql"
import { createClient } from "@libsql/client"
import * as schema from "./schema"

export type Database = ReturnType<typeof drizzle<typeof schema>>

export function createDb(url: string = "file::memory:") {
  const client = createClient({ url })
  return drizzle(client, { schema })
}

export { schema }