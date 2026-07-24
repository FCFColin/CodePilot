import { Effect, Schema } from 'effect';
import type { SandboxService, PinnedDnsService } from '@codepilot/security';
import type { McpClientService } from '../types/mcp-types';

/**
 * Tool module type definitions.
 *
 * Design notes:
 * - Follows ADR-024 (全盘 Effect-TS): all tool I/O is expressed via Effect.
 * - ToolService / ToolRegistryService live in service.ts (Context.Tag).
 * - This file holds plain types & error classes shared across the module.
 */

/**
 * Task 1.4 (S7): 内置工具在执行时可能消费的安全 Service 需求联合类型。
 *
 * - SandboxService: bash / power_shell / guardPathWithSandbox 消费（命令/路径校验）
 * - PinnedDnsService: fetch / web_fetch / web_search / web 上下文提供者消费（SSRF 校验）
 * - McpClientService: MCP 工具消费
 * - 其他 core 服务（GitService, MemoryService 等）通过 Effect 的 R 通道传递
 *
 * 工具 execute 返回 Effect.Effect<ToolResult, ToolError, ToolRequirements>，
 * R 通道明确声明安全消费为强依赖（不再 serviceOption 降级）。
 * 调用方（ToolExecutorService / AgentLoopService）需通过 Layer 装配提供这些 Service。
 */
export type ToolRequirements = SandboxService | PinnedDnsService | McpClientService | unknown;

/** Branded-style tool name. Validated by validateToolName. */
export type ToolName = string;

/** Pattern for valid tool names: ASCII letter start, alnum/underscore/dash body. */
export const TOOL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function validateToolName(name: string): boolean {
  return TOOL_NAME_PATTERN.test(name);
}

/**
 * Context passed to each tool execution. Mirrors the OpenCode Tool.Context
 * shape but uses plain strings for IDs (no schema-branding dependency here).
 */
export interface ToolContext {
  readonly sessionID: string;
  readonly agentID: string;
  readonly messageID: string;
  readonly toolCallID: string;
  /** Working directory hint for filesystem-aware tools. */
  readonly workdir?: string;
  /** Optional permission ruleset names (integration point with security module). */
  readonly permissions?: ReadonlyArray<string>;
  /** Caller-provided metadata bag (e.g. tool-call timing hints). */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Rich content block returned by tools alongside the textual `output`. */
export type ToolContent =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'file';
      readonly data: string;
      readonly mime: string;
      readonly name?: string;
    };

/** Result returned by a tool execution. */
export interface ToolResult {
  /** Primary model-facing textual output. */
  readonly output: string;
  /** Optional structured payload (validated against the tool's output schema). */
  readonly structured?: unknown;
  /** Optional rich content blocks (text/file). */
  readonly content?: ReadonlyArray<ToolContent>;
  /** Marks this result as an error for the model conversation loop. */
  readonly isError?: boolean;
  /** Optional metadata returned to the caller. */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Discriminator for ToolError variants. */
export type ToolErrorTag =
  | 'ToolNotFoundError'
  | 'ToolValidationError'
  | 'ToolExecutionError'
  | 'ToolPermissionError'
  | 'ToolRegistrationError';

/**
 * Unified tool error variants. Each variant is a separate Schema.TaggedError
 * class (ADR-024 全盘 Effect-TS), combined into the `ToolError` union type.
 * The `ToolError` const provides backward-compatible factory methods.
 */

export class ToolNotFoundError extends Schema.TaggedError<ToolNotFoundError>()(
  'ToolNotFoundError',
  {
    toolName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

export class ToolValidationError extends Schema.TaggedError<ToolValidationError>()(
  'ToolValidationError',
  {
    toolName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

export class ToolExecutionError extends Schema.TaggedError<ToolExecutionError>()(
  'ToolExecutionError',
  {
    toolName: Schema.optional(Schema.String),
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

export class ToolPermissionError extends Schema.TaggedError<ToolPermissionError>()(
  'ToolPermissionError',
  {
    toolName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

export class ToolRegistrationError extends Schema.TaggedError<ToolRegistrationError>()(
  'ToolRegistrationError',
  {
    toolName: Schema.optional(Schema.String),
    message: Schema.String,
  },
) {}

/** Union type of all tool error variants. */
export type ToolError =
  | ToolNotFoundError
  | ToolValidationError
  | ToolExecutionError
  | ToolPermissionError
  | ToolRegistrationError;

/** Backward-compatible factory methods - all existing call sites continue to work. */
export const ToolError = {
  notFound: (name: string): ToolNotFoundError =>
    new ToolNotFoundError({ message: `Tool not found: ${name}`, toolName: name }),
  validation: (name: string, message: string): ToolValidationError =>
    new ToolValidationError({ message, toolName: name }),
  execution: (name: string, message: string, cause?: unknown): ToolExecutionError =>
    new ToolExecutionError({ message, toolName: name, cause }),
  permission: (name: string, message: string): ToolPermissionError =>
    new ToolPermissionError({ message, toolName: name }),
  registration: (name: string, message: string): ToolRegistrationError =>
    new ToolRegistrationError({ message, toolName: name }),
};

/** Convenience constructors for ToolResult. */
export const textResult = (output: string, opts?: Partial<ToolResult>): ToolResult => ({
  output,
  ...opts,
});

export const errorResult = (message: string, opts?: Partial<ToolResult>): ToolResult => ({
  output: message,
  isError: true,
  ...opts,
});

/**
 * A self-contained tool definition. Each built-in tool is created via
 * `ToolService.of(ToolDefinition)` — i.e. the definition *is* the service
 * instance, so the registry can hold plain values without needing a Layer
 * per tool.
 *
 * Phase 3 (Tool 系统升级): 对齐 Claude Code 的能力——
 * 校验、并发控制、截断、渲染提示。
 */
export interface ToolDefinition {
  // === 基础 ===
  readonly name: string;
  readonly description: string;
  /** JSON Schema object describing expected input shape (for LLM tool discovery). */
  readonly inputSchema?: Record<string, unknown>;
  readonly execute: (
    input: unknown,
    ctx: ToolContext,
  ) => Effect.Effect<ToolResult, ToolError, ToolRequirements>;

  // === 校验（Phase 3 新增）===
  /** 输入校验，在 execute 前调用。返回 false 时附带 errorMessage 给 LLM。 */
  readonly validateInput?: (
    input: unknown,
    ctx: ToolContext,
  ) => Effect.Effect<ValidationResult, never, ToolRequirements>;

  // === 控制特性（Phase 3 新增）===
  /** 是否并发安全（只读工具返回 true，有副作用的返回 false）。默认 false。 */
  readonly isConcurrencySafe?: (input: unknown) => boolean;
  /** 是否只读（不修改任何文件/状态）。默认 false。 */
  readonly isReadOnly?: (input: unknown) => boolean;
  /** 是否破坏性操作（删除/覆盖）。默认 false。 */
  readonly isDestructive?: (input: unknown) => boolean;
  /** 是否需要用户交互。默认 false。 */
  readonly requiresUserInteraction?: () => boolean;

  // === 截断（Phase 3 新增）===
  /** 工具输出最大字符数，超出时写入 ManagedToolOutputFile。默认 50000。 */
  readonly maxResultSizeChars?: number;

  // === 渲染提示（Phase 3 新增，供 TUI 使用）===
  /** 工具面向用户的显示名。默认取 name。 */
  readonly userFacingName?: (input: unknown) => string;
  /** 工具活动描述（spinner 展示）。如 "Reading src/foo.ts"。 */
  readonly getActivityDescription?: (input: unknown) => string | null;
  /** 简短摘要（紧凑视图）。如 "ls -la"。 */
  readonly getToolUseSummary?: (input: unknown) => string | null;
}

/** Effect generator helper for tool bodies. */
export type ToolEffect<A> = Effect.Effect<A, ToolError>;

// ============================================================================
// Phase 3: 校验结果类型
// ============================================================================

export type ValidationResult =
  | { readonly result: true }
  | { readonly result: false; readonly message: string; readonly errorCode: number };

/** 工具输出默认截断阈值。 */
export const DEFAULT_MAX_RESULT_SIZE_CHARS = 30_000;
