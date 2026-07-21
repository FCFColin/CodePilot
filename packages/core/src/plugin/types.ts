// @codepilot/core — Plugin 模块类型定义
//
// 设计要点:
// - PluginManifest 描述插件元信息（name/version/capabilities/provider_ids/model_ids/timeouts）
// - PluginCapabilities 声明 9 种 hook 能力（Python 源码原样保留）
// - PluginModule 是插件作者实现的接口（setup/teardown/hooks/transforms 全部返回 Effect）
// - PluginRuntime 对接 OpenCode v2 { id, effect } 接口
// - Skill 作为 Plugin 的 transform 域（见 skill 模块）

import { Effect, Schema } from 'effect';

// ============================================================================
// 错误类型
// ============================================================================

export type PluginErrorTag =
  | 'PluginNotFoundError'
  | 'PluginLoadError'
  | 'PluginHookError'
  | 'PluginTimeoutError'
  | 'PluginRegistrationError';

/**
 * 插件错误变体。每个变体是独立的 Schema.TaggedError 类，
 * 通过 `PluginError` 联合类型组合。
 * `PluginError` const 提供向后兼容的工厂方法。
 */

export class PluginNotFoundError extends Schema.TaggedError<PluginNotFoundError>()(
  'PluginNotFoundError',
  {
    pluginName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

export class PluginLoadError extends Schema.TaggedError<PluginLoadError>()('PluginLoadError', {
  pluginName: Schema.optional(Schema.String),
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

export class PluginHookError extends Schema.TaggedError<PluginHookError>()('PluginHookError', {
  pluginName: Schema.optional(Schema.String),
  hookName: Schema.optional(Schema.String),
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

export class PluginTimeoutError extends Schema.TaggedError<PluginTimeoutError>()(
  'PluginTimeoutError',
  {
    pluginName: Schema.optional(Schema.String),
    hookName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

export class PluginRegistrationError extends Schema.TaggedError<PluginRegistrationError>()(
  'PluginRegistrationError',
  {
    pluginName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

/** 联合类型：所有插件错误变体。 */
export type PluginError =
  | PluginNotFoundError
  | PluginLoadError
  | PluginHookError
  | PluginTimeoutError
  | PluginRegistrationError;

/** 向后兼容的工厂方法——所有现有调用点继续工作。 */
export const PluginError = {
  notFound: (name: string): PluginNotFoundError =>
    new PluginNotFoundError({ message: `Plugin not found: ${name}`, pluginName: name }),
  load: (name: string, message: string, cause?: unknown): PluginLoadError =>
    new PluginLoadError({ message, pluginName: name, cause }),
  hook: (name: string, hook: string, message: string, cause?: unknown): PluginHookError =>
    new PluginHookError({ message, pluginName: name, hookName: hook, cause }),
  timeout: (name: string, hook: string, timeoutMs: number): PluginTimeoutError =>
    new PluginTimeoutError({
      message: `Plugin hook timeout after ${timeoutMs}ms: ${name}.${hook}`,
      pluginName: name,
      hookName: hook,
    }),
  registration: (name: string, message: string): PluginRegistrationError =>
    new PluginRegistrationError({ message, pluginName: name }),
};

// ============================================================================
// 插件能力（对应 Python PluginCapabilities — 9 种 hook）
// ============================================================================

/** Hook 名称字面量集合（对应 Python PluginCapabilities 9 个字段）。 */
export const PLUGIN_HOOK_NAMES = [
  'pre_tool_use',
  'post_tool_use',
  'pre_compact',
  'post_compact',
  'session_start',
  'session_end',
  'transform_messages',
  'transform_tools',
  'transform_system_prompt',
] as const;

export type PluginHookName = (typeof PLUGIN_HOOK_NAMES)[number];

/** 插件能力声明（对应 Python PluginCapabilities）。 */
export interface PluginCapabilities {
  readonly pre_tool_use: boolean;
  readonly post_tool_use: boolean;
  readonly pre_compact: boolean;
  readonly post_compact: boolean;
  readonly session_start: boolean;
  readonly session_end: boolean;
  readonly transform_messages: boolean;
  readonly transform_tools: boolean;
  readonly transform_system_prompt: boolean;
}

/** 默认能力：全部 false（对应 Python PluginCapabilities 默认值）。 */
export const DEFAULT_PLUGIN_CAPABILITIES: PluginCapabilities = {
  pre_tool_use: false,
  post_tool_use: false,
  pre_compact: false,
  post_compact: false,
  session_start: false,
  session_end: false,
  transform_messages: false,
  transform_tools: false,
  transform_system_prompt: false,
};

// ============================================================================
// 插件清单（对应 Python PluginManifest）
// ============================================================================

/** 插件名称校验模式（与 ToolName 一致）。 */
export const PLUGIN_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function validatePluginName(name: string): boolean {
  return PLUGIN_NAME_PATTERN.test(name);
}

/**
 * 插件清单（对应 Python PluginManifest）。
 *
 * - name: 插件唯一标识符
 * - version: 插件版本（默认 "0.1.0"）
 * - capabilities: 插件能力声明
 * - provider_ids: 定向匹配的 provider ID（空=全部匹配）
 * - model_ids: 定向匹配的模型 ID（空=全部匹配）
 * - entry_point: 插件入口（TS 模块路径或文件路径）
 * - import_timeout_ms: 导入超时（默认 5000ms）
 * - hook_timeout_ms: hook 执行超时（默认 3000ms）
 */
export interface PluginManifest {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly capabilities: PluginCapabilities;
  readonly provider_ids: ReadonlyArray<string>;
  readonly model_ids: ReadonlyArray<string>;
  readonly entry_point: string;
  readonly import_timeout_ms: number;
  readonly hook_timeout_ms: number;
}

/** 默认清单字段（对应 Python PluginManifest 默认值，不含必填的 name）。 */
export const DEFAULT_PLUGIN_MANIFEST: Omit<PluginManifest, 'name'> = {
  version: '0.1.0',
  description: '',
  capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES },
  provider_ids: [],
  model_ids: [],
  entry_point: '',
  import_timeout_ms: 5000,
  hook_timeout_ms: 3000,
};

// ============================================================================
// Hook 上下文与结果
// ============================================================================

/** Hook 上下文（对应 Python host.execute_hook 的 context 参数）。 */
export interface PluginHookContext {
  readonly hook: PluginHookName;
  readonly provider?: string;
  readonly model?: string;
  readonly [key: string]: unknown;
}

/** 单个插件 hook 执行结果。 */
export interface PluginHookResult {
  readonly plugin_name: string;
  readonly result: unknown;
  readonly error?: string;
}

// ============================================================================
// 插件模块接口（插件作者实现）
// ============================================================================

/**
 * 插件模块接口（对应 Python 插件模块约定）。
 *
 * 全部方法可选；插件按需实现。所有方法返回 Effect（ADR-024 全盘 Effect-TS）。
 */
export interface PluginModule {
  /** 插件初始化（对应 Python setup）。 */
  setup?: () => Effect.Effect<void, PluginError>;
  /** 插件清理（对应 Python teardown）。 */
  teardown?: () => Effect.Effect<void, PluginError>;

  // --- 事件 hooks ---
  pre_tool_use?: (ctx: PluginHookContext) => Effect.Effect<unknown, PluginError>;
  post_tool_use?: (ctx: PluginHookContext) => Effect.Effect<unknown, PluginError>;
  pre_compact?: (ctx: PluginHookContext) => Effect.Effect<unknown, PluginError>;
  post_compact?: (ctx: PluginHookContext) => Effect.Effect<unknown, PluginError>;
  session_start?: (ctx: PluginHookContext) => Effect.Effect<unknown, PluginError>;
  session_end?: (ctx: PluginHookContext) => Effect.Effect<unknown, PluginError>;

  // --- transform hooks ---
  transform_messages?: (
    messages: ReadonlyArray<Record<string, unknown>>,
    provider?: string,
    model?: string,
  ) => Effect.Effect<ReadonlyArray<Record<string, unknown>>, PluginError>;
  transform_tools?: (
    tools: ReadonlyArray<Record<string, unknown>>,
    provider?: string,
    model?: string,
  ) => Effect.Effect<ReadonlyArray<Record<string, unknown>>, PluginError>;
  transform_system_prompt?: (
    systemPrompt: string,
    provider?: string,
    model?: string,
  ) => Effect.Effect<string, PluginError>;
}

// ============================================================================
// 已加载的插件实例（对应 Python PluginInstance）
// ============================================================================

export interface PluginInstance {
  readonly manifest: PluginManifest;
  module: PluginModule | null;
  isLoaded: boolean;
}

// ============================================================================
// OpenCode v2 Plugin { id, effect } 接口对接
// ============================================================================

/**
 * 插件宿主上下文（对接 OpenCode v2 PluginHost）。
 *
 * 插件通过 `effect(host)` 接收此上下文，可调用其他域的 API（agent/catalog/command 等）。
 * 此处仅保留 plugin 自身的 add/remove（最小对接面），其他域按需扩展。
 */
export interface PluginHostContext {
  readonly plugin: {
    readonly add: (input: {
      readonly id: string;
      readonly effect: (host: PluginHostContext) => Effect.Effect<void, PluginError>;
    }) => Effect.Effect<void, PluginError>;
    readonly remove: (id: string) => Effect.Effect<void, PluginError>;
  };
}

/**
 * OpenCode v2 Plugin 运行时接口（{ id, effect }）。
 *
 * 对应 OpenCode v2 `PluginRuntime`：每个插件以 Effect 形式注册其副作用。
 * CodePilot 扩展：通过 PluginManifest 的 capabilities/provider_ids/model_ids 表达更细粒度的能力声明。
 */
export interface PluginRuntime {
  readonly id: string;
  readonly effect: (host: PluginHostContext) => Effect.Effect<void, PluginError>;
}

/** 将 PluginRuntime 转换为 PluginManifest（保留 id 作为 name，capabilities 全开）。 */
export function runtimeToManifest(runtime: PluginRuntime): PluginManifest {
  return {
    ...DEFAULT_PLUGIN_MANIFEST,
    name: runtime.id,
    capabilities: {
      ...DEFAULT_PLUGIN_CAPABILITIES,
      // transform_* 默认开启（OpenCode v2 风格）
      transform_messages: true,
      transform_tools: true,
      transform_system_prompt: true,
    },
  };
}

// ============================================================================
// P1-9: Plugin SDK v2 — 4 种 hook 域（agent / command / reference / skill）
// ============================================================================
//
// 设计要点:
// - PluginHookKind: 4 种 hook 域字面量（区别于 PluginHookName 的 9 个旧 hook）
// - 每种 hook 域有独立的 Input/Output Schema + Handler 类型
// - 全部返回 Effect（effect 单版本, 不做 promise 双版本, spec P1-9 范围）
// - 不追求 aisdk / catalog / integration hooks（P2 范围）

/** P1-9: Plugin SDK v2 新增的 4 种 hook 域字面量。 */
export const PluginHookKind = Schema.Literal('agent', 'command', 'reference', 'skill');
export type PluginHookKind = Schema.Schema.Type<typeof PluginHookKind>;

// --- Agent Hook（agent 生命周期: 启动/停止/切换模式）---

export const AgentHookEvent = Schema.Literal('start', 'stop', 'mode_change');
export type AgentHookEvent = Schema.Schema.Type<typeof AgentHookEvent>;

export const AgentHookInputSchema = Schema.Struct({
  event: AgentHookEvent,
  agentId: Schema.optional(Schema.String),
  mode: Schema.optional(Schema.String),
}).annotations({ identifier: 'AgentHookInput' });

export const AgentHookOutputSchema = Schema.Struct({
  handled: Schema.Boolean,
  result: Schema.optional(Schema.Unknown),
}).annotations({ identifier: 'AgentHookOutput' });

export type AgentHookInput = Schema.Schema.Type<typeof AgentHookInputSchema>;
export type AgentHookOutput = Schema.Schema.Type<typeof AgentHookOutputSchema>;
export type AgentHookHandler = (
  input: AgentHookInput,
) => Effect.Effect<AgentHookOutput, PluginError>;

// --- Command Hook（命令执行: before/after）---

export const CommandHookPhase = Schema.Literal('before', 'after');
export type CommandHookPhase = Schema.Schema.Type<typeof CommandHookPhase>;

export const CommandHookInputSchema = Schema.Struct({
  phase: CommandHookPhase,
  command: Schema.String,
  args: Schema.Array(Schema.String),
}).annotations({ identifier: 'CommandHookInput' });

export const CommandHookOutputSchema = Schema.Struct({
  handled: Schema.Boolean,
  result: Schema.optional(Schema.Unknown),
  modifiedArgs: Schema.optional(Schema.Array(Schema.String)),
}).annotations({ identifier: 'CommandHookOutput' });

export type CommandHookInput = Schema.Schema.Type<typeof CommandHookInputSchema>;
export type CommandHookOutput = Schema.Schema.Type<typeof CommandHookOutputSchema>;
export type CommandHookHandler = (
  input: CommandHookInput,
) => Effect.Effect<CommandHookOutput, PluginError>;

// --- Reference Hook（引用解析: 文件/符号/URL）---

export const ReferenceTargetKind = Schema.Literal('file', 'symbol', 'url');
export type ReferenceTargetKind = Schema.Schema.Type<typeof ReferenceTargetKind>;

export const ReferenceHookInputSchema = Schema.Struct({
  kind: ReferenceTargetKind,
  target: Schema.String,
}).annotations({ identifier: 'ReferenceHookInput' });

export const ReferenceHookOutputSchema = Schema.Struct({
  resolved: Schema.Boolean,
  content: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
}).annotations({ identifier: 'ReferenceHookOutput' });

export type ReferenceHookInput = Schema.Schema.Type<typeof ReferenceHookInputSchema>;
export type ReferenceHookOutput = Schema.Schema.Type<typeof ReferenceHookOutputSchema>;
export type ReferenceHookHandler = (
  input: ReferenceHookInput,
) => Effect.Effect<ReferenceHookOutput, PluginError>;

// --- Skill Hook（skill 调用: 加载/执行）---

export const SkillHookPhase = Schema.Literal('load', 'execute');
export type SkillHookPhase = Schema.Schema.Type<typeof SkillHookPhase>;

export const SkillHookInputSchema = Schema.Struct({
  phase: SkillHookPhase,
  skillId: Schema.String,
  args: Schema.optional(Schema.Array(Schema.Unknown)),
}).annotations({ identifier: 'SkillHookInput' });

export const SkillHookOutputSchema = Schema.Struct({
  handled: Schema.Boolean,
  result: Schema.optional(Schema.Unknown),
}).annotations({ identifier: 'SkillHookOutput' });

export type SkillHookInput = Schema.Schema.Type<typeof SkillHookInputSchema>;
export type SkillHookOutput = Schema.Schema.Type<typeof SkillHookOutputSchema>;
export type SkillHookHandler = (
  input: SkillHookInput,
) => Effect.Effect<SkillHookOutput, PluginError>;

// --- 通用 invoke 结果类型（handler 调用记录, 失败不短路）---

/** 单次 hook handler 调用结果（成功时 output 有值, 失败时 output 为 null 且 error 有值）。 */
export interface HookInvocation<O> {
  readonly handlerName: string;
  readonly output: O | null;
  readonly error?: string;
}
