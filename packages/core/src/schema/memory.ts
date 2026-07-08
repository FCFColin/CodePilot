// memory 模块 Schema 定义 (T3.5 #86)
// 对应 memory/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 memories 表持久化 + IPC 传输使用
//
// T8.1: 增强 MemoryJsonEntry / MemoryJsonFile Schema，作为 memories.json 格式的
// 规范化定义（scope / content / created_at / tags 四字段统一）。
import { Schema } from "effect"

/** Memory 作用域 (对应 memory/types.ts MemoryScope)。 */
export const MemoryScope = Schema.Literal("project", "general")
export type MemoryScope = Schema.Schema.Type<typeof MemoryScope>

/** 记忆条目 (对应 memory/types.ts MemoryEntry)。 */
export class MemoryEntry extends Schema.Class<MemoryEntry>("MemoryEntry")({
  id: Schema.optional(Schema.Int),
  key: Schema.String,
  content: Schema.String,
  scope: MemoryScope,
  workspace_root: Schema.optional(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
  schema_version: Schema.Int,
  tags: Schema.Array(Schema.String),
}) {}

/**
 * memories.json 单条条目的 Effect Schema (T8.1.1)。
 *
 * 与 MemoryEntry 的差异：无 id 字段（JSON 导出不含自增主键）。
 * 四个核心字段统一：scope / content / created_at / tags。
 */
export const MemoryJsonEntry = Schema.Struct({
  key: Schema.String,
  content: Schema.String,
  scope: MemoryScope,
  workspace_root: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
  schema_version: Schema.Int,
  tags: Schema.Array(Schema.String),
})
export type MemoryJsonEntry = Schema.Schema.Type<typeof MemoryJsonEntry>

/**
 * memories.json 文件格式 Schema (T8.1.1)。
 *
 * 整个文件为一个 JSON 数组，每个元素为 MemoryJsonEntry。
 * 用于验证导出/导入的 JSON 格式是否符合规范。
 */
export const MemoryJsonFile = Schema.Array(MemoryJsonEntry)
export type MemoryJsonFile = Schema.Schema.Type<typeof MemoryJsonFile>

/** list() 过滤选项 (对应 memory/types.ts MemoryListOptions)。 */
export class MemoryListOptions extends Schema.Class<MemoryListOptions>("MemoryListOptions")({
  scope: Schema.optional(MemoryScope),
  workspace_root: Schema.optional(Schema.String),
}) {}

/** 单个记忆渲染文本行 (对应 memory/types.ts MemoryTextRender)。 */
export class MemoryTextRender extends Schema.Class<MemoryTextRender>("MemoryTextRender")({
  text: Schema.String,
  scope: MemoryScope,
}) {}
