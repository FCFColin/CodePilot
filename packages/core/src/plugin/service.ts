// @codepilot/core — Plugin Effect Services
// 对应 Python: src/codepilot/plugin/{host,registry}.py
// ADR-024 (全盘 Effect-TS): 通过 Context.Tag 暴露服务接口，Live 实现在 registry.ts
//
// 三层服务:
// 1. PluginRegistryService — 注册表（register/unregister/get/list/findByCapability/findMatching）
//    对应 Python PluginRegistry
// 2. PluginHostService — 宿主（initialize/executeHook/transform*/teardown）
//    对应 Python PluginHost
// 3. PluginService — 高层 API（load/execute）
//    对接任务 Effect 3.x API 示例：load(manifest) + execute(id, input)

import { Context, Effect } from "effect"
import type {
  PluginHookContext,
  PluginHookName,
  PluginHookResult,
  PluginInstance,
  PluginManifest,
  PluginModule,
  PluginError,
} from "./types"

// ============================================================================
// PluginRegistryService — 注册表（对应 Python PluginRegistry）
// ============================================================================

export interface PluginRegistryInterface {
  /** 注册插件清单（对应 register）。Re-register 同名会覆盖。 */
  readonly register: (manifest: PluginManifest) => Effect.Effect<void, PluginError>
  /** 取消注册（对应 unregister）。返回是否成功移除。 */
  readonly unregister: (name: string) => Effect.Effect<boolean, PluginError>
  /** 按名获取插件实例（对应 get）。未注册返回 null。 */
  readonly get: (name: string) => Effect.Effect<PluginInstance | null, PluginError>
  /** 列出所有已注册插件（对应 list_plugins）。 */
  readonly list: () => Effect.Effect<ReadonlyArray<PluginInstance>, PluginError>
  /** 按能力查找插件（对应 find_by_capability）。 */
  readonly findByCapability: (
    capability: PluginHookName,
  ) => Effect.Effect<ReadonlyArray<PluginInstance>, PluginError>
  /** 按 provider/model 定向匹配查找插件（对应 find_matching）。 */
  readonly findMatching: (
    provider?: string,
    model?: string,
  ) => Effect.Effect<ReadonlyArray<PluginInstance>, PluginError>
  /** 加载插件模块（对应 PluginInstance.load）。 */
  readonly loadModule: (name: string) => Effect.Effect<PluginModule | null, PluginError>
}

export class PluginRegistryService extends Context.Tag("PluginRegistryService")<
  PluginRegistryService,
  PluginRegistryInterface
>() {}

// ============================================================================
// PluginHostService — 宿主（对应 Python PluginHost）
// ============================================================================

export interface PluginHostInterface {
  /** 初始化宿主：加载并匹配插件（对应 initialize）。 */
  readonly initialize: (provider?: string, model?: string) => Effect.Effect<void, PluginError>
  /** 执行指定 hook（对应 execute_hook）。 */
  readonly executeHook: (
    hookName: PluginHookName,
    ctx: PluginHookContext,
  ) => Effect.Effect<ReadonlyArray<PluginHookResult>, PluginError>
  /** 消息转换（对应 transform_messages）。 */
  readonly transformMessages: (
    messages: ReadonlyArray<Record<string, unknown>>,
    provider?: string,
    model?: string,
  ) => Effect.Effect<ReadonlyArray<Record<string, unknown>>, PluginError>
  /** 工具定义转换（对应 transform_tools）。 */
  readonly transformTools: (
    tools: ReadonlyArray<Record<string, unknown>>,
    provider?: string,
    model?: string,
  ) => Effect.Effect<ReadonlyArray<Record<string, unknown>>, PluginError>
  /** 系统提示转换（对应 transform_system_prompt）。 */
  readonly transformSystemPrompt: (
    systemPrompt: string,
    provider?: string,
    model?: string,
  ) => Effect.Effect<string, PluginError>
  /** 清理所有已初始化插件（对应 teardown）。 */
  readonly teardown: () => Effect.Effect<void, PluginError>
}

export class PluginHostService extends Context.Tag("PluginHostService")<
  PluginHostService,
  PluginHostInterface
>() {}

// ============================================================================
// PluginService — 高层 API（对接任务 Effect 3.x API 示例）
// ============================================================================

/**
 * 高层插件服务：load(manifest) + execute(id, input)。
 *
 * - load: 注册清单并加载模块
 * - execute: 对指定插件执行 hook（input 为 PluginHookContext）
 *
 * 注意：与 ToolService 类似，PluginService 是面向调用方的便捷 Tag；
 * 底层由 PluginRegistryService + PluginHostService 组合提供能力。
 */
export interface PluginServiceInterface {
  /** 注册并加载插件清单（注册 + 加载模块 + setup）。 */
  readonly load: (manifest: PluginManifest) => Effect.Effect<void, PluginError>
  /** 对指定插件执行 hook（input 包含 hook 名与上下文）。 */
  readonly execute: (
    id: string,
    input: PluginHookContext,
  ) => Effect.Effect<unknown, PluginError>
}

export class PluginService extends Context.Tag("PluginService")<
  PluginService,
  PluginServiceInterface
>() {}
