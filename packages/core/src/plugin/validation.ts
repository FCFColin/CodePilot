// @codepilot/core — Plugin Manifest 验证 (T4.6, ARCH-005)
// 扩展 capabilities / provider_ids / model_ids / timeout 字段的运行时验证
//
// 验证规则:
// 1. name: 符合 PLUGIN_NAME_PATTERN (已有, 此处复用)
// 2. capabilities: 9 个字段均为 boolean
// 3. provider_ids / model_ids: 字符串数组
// 4. import_timeout_ms / hook_timeout_ms: 正数

import { Effect } from "effect"
import {
  DEFAULT_PLUGIN_CAPABILITIES,
  type PluginCapabilities,
  type PluginManifest,
  PluginError,
  PLUGIN_HOOK_NAMES,
  validatePluginName,
} from "./types"

// ============================================================================
// capabilities 验证
// ============================================================================

/** 验证 PluginCapabilities: 9 个字段均为 boolean */
export function validateCapabilities(caps: unknown): caps is PluginCapabilities {
  if (caps === null || typeof caps !== "object") return false
  const c = caps as Record<string, unknown>
  for (const key of PLUGIN_HOOK_NAMES) {
    if (typeof c[key] !== "boolean") return false
  }
  return true
}

// ============================================================================
// 字符串数组验证
// ============================================================================

function isStringArray(val: unknown): val is ReadonlyArray<string> {
  return Array.isArray(val) && val.every((v) => typeof v === "string")
}

// ============================================================================
// 超时验证
// ============================================================================

function isPositiveNumber(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val > 0
}

// ============================================================================
// 完整 Manifest 验证
// ============================================================================

/**
 * 验证 PluginManifest 全部字段。
 * 返回 Effect.fail(PluginError) 当验证失败, Effect.void 当通过。
 *
 * 对应 Python PluginManifest 的 Pydantic 校验 (运行时等价)。
 */
export function validatePluginManifest(manifest: PluginManifest): Effect.Effect<void, PluginError> {
  // 1. name
  if (!validatePluginName(manifest.name)) {
    return Effect.fail(
      PluginError.registration(manifest.name, `Invalid plugin name: ${manifest.name}`),
    )
  }

  // 2. capabilities
  if (!validateCapabilities(manifest.capabilities)) {
    return Effect.fail(
      PluginError.registration(
        manifest.name,
        "Invalid capabilities: all 9 hook fields must be boolean",
      ),
    )
  }

  // 3. provider_ids
  if (!isStringArray(manifest.provider_ids)) {
    return Effect.fail(
      PluginError.registration(
        manifest.name,
        "Invalid provider_ids: must be an array of strings",
      ),
    )
  }

  // 4. model_ids
  if (!isStringArray(manifest.model_ids)) {
    return Effect.fail(
      PluginError.registration(
        manifest.name,
        "Invalid model_ids: must be an array of strings",
      ),
    )
  }

  // 5. timeouts
  if (!isPositiveNumber(manifest.import_timeout_ms)) {
    return Effect.fail(
      PluginError.registration(
        manifest.name,
        `Invalid import_timeout_ms: must be a positive number, got ${manifest.import_timeout_ms}`,
      ),
    )
  }
  if (!isPositiveNumber(manifest.hook_timeout_ms)) {
    return Effect.fail(
      PluginError.registration(
        manifest.name,
        `Invalid hook_timeout_ms: must be a positive number, got ${manifest.hook_timeout_ms}`,
      ),
    )
  }

  return Effect.void
}

/** 默认 capabilities 副本 (供测试使用) */
export { DEFAULT_PLUGIN_CAPABILITIES }
