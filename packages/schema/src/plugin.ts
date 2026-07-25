// plugin 模块 Schema (P1-10)
// 定义插件清单 / 配置 Schema
// 与 core/src/plugin/types.ts 互补, 此处为独立包最小版本
import { Schema } from "effect"

// ============================================================================
// 插件类型
// ============================================================================

export const PluginType = Schema.Literal(
  "builtin",
  "external",
  "local",
  "npm",
)
export type PluginType = Schema.Schema.Type<typeof PluginType>

// ============================================================================
// 插件清单 (PluginManifest)
// ============================================================================

export const PluginManifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  description: Schema.String,
  author: Schema.optional(Schema.String),
  type: PluginType,
  entry: Schema.String,
  main: Schema.optional(Schema.String),
  dependencies: Schema.optional(Schema.Array(Schema.String)),
  permissions: Schema.optional(Schema.Array(Schema.String)),
  enabled: Schema.Boolean,
})
export type PluginManifest = typeof PluginManifest.Type

// ============================================================================
// 插件配置 (PluginConfig)
// ============================================================================

export const PluginConfig = Schema.Struct({
  name: Schema.String,
  enabled: Schema.Boolean,
  config: Schema.optional(Schema.Unknown),
  priority: Schema.optional(Schema.Int),
})
export type PluginConfig = typeof PluginConfig.Type
