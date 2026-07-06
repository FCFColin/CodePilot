// @codepilot/core — Plugin Schema 定义
// 对应 Python: src/codepilot/plugin/manifest.py (PluginManifest + PluginCapabilities)
// ADR-024: Pydantic BaseModel → Effect Schema
//
// Schema 与 types.ts 中的 TS 接口结构一致；解码后产出符合 PluginManifest/PluginCapabilities
// 接口的值。使用 req() 辅助表达"必填字段 + 构造/解码默认值"（与 config/schema.ts 一致）。

import { Schema } from "effect"

// 默认值辅助：required 字段 + 构造与解码默认值（对应 Pydantic Field(default=...)）
// 注意 withDefaults 期望 def 返回 Exclude<A, undefined>（非 undefined），
// 此处通过类型断言消除 optional 引入的 undefined 分支
const req = <A, I, R>(schema: Schema.Schema<A, I, R>, def: () => A) =>
  schema.pipe(
    Schema.optional,
    Schema.withDefaults({
      constructor: def as () => Exclude<A, undefined>,
      decoding: def as () => Exclude<A, undefined>,
    }),
  )

// ============================================================================
// PluginCapabilities Schema（对应 Python PluginCapabilities — 9 个 boolean 字段）
// ============================================================================

export const PluginCapabilitiesSchema = Schema.Struct({
  pre_tool_use: req(Schema.Boolean, () => false),
  post_tool_use: req(Schema.Boolean, () => false),
  pre_compact: req(Schema.Boolean, () => false),
  post_compact: req(Schema.Boolean, () => false),
  session_start: req(Schema.Boolean, () => false),
  session_end: req(Schema.Boolean, () => false),
  transform_messages: req(Schema.Boolean, () => false),
  transform_tools: req(Schema.Boolean, () => false),
  transform_system_prompt: req(Schema.Boolean, () => false),
}).annotations({ identifier: "PluginCapabilities" })

// ============================================================================
// PluginManifest Schema（对应 Python PluginManifest）
// ============================================================================

export const PluginManifestSchema = Schema.Struct({
  name: Schema.String.annotations({ description: "插件名称（唯一标识符）" }),
  version: req(Schema.String, () => "0.1.0"),
  description: req(Schema.String, () => ""),
  capabilities: req(PluginCapabilitiesSchema, () => ({
    pre_tool_use: false,
    post_tool_use: false,
    pre_compact: false,
    post_compact: false,
    session_start: false,
    session_end: false,
    transform_messages: false,
    transform_tools: false,
    transform_system_prompt: false,
  })),
  provider_ids: req(Schema.Array(Schema.String), () => []),
  model_ids: req(Schema.Array(Schema.String), () => []),
  entry_point: req(Schema.String, () => ""),
  import_timeout_ms: req(Schema.Number.pipe(Schema.positive()), () => 5000),
  hook_timeout_ms: req(Schema.Number.pipe(Schema.positive()), () => 3000),
}).annotations({ identifier: "PluginManifest" })

// ============================================================================
// 解码/编码辅助
// ============================================================================

import type { PluginManifest, PluginCapabilities } from "./types"

/** 解码未知值为 PluginManifest（失败时抛出 ParseError）。 */
export const decodeManifest = Schema.decodeUnknownSync(PluginManifestSchema)

/** 安全解码：返回 Either。 */
export const decodeManifestEither = Schema.decodeUnknownEither(PluginManifestSchema)

/** 编码 PluginManifest 为标准 JSON 兼容格式。 */
export const encodeManifest = Schema.encodeSync(PluginManifestSchema)

export type { PluginManifest, PluginCapabilities }
