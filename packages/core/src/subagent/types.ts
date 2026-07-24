// SubAgent 模块类型定义。全盘 Effect-TS（ADR-024）：
// readonly interface（对应 Python @dataclass）+ Schema.TaggedError。
import { Schema, type Effect, type Scope } from 'effect';
import type { ToolRequirements } from '../tool-framework';
import type { CacheSafeParams } from '@codepilot/llm';

// 限额常量（对应 Python SubAgentTask 的 Field 默认值）
export const DEFAULT_MAX_TOOL_CALLS = 10 as const;
export const DEFAULT_MAX_ITERATIONS = 15 as const;
export const DEFAULT_MAX_CONTEXT_TOKENS = 32000 as const;

// P0-B: 并发与配额默认值。
// maxConcurrency 限制单次 spawnParallel / coordinate 内并行子代理数，
// maxTotalSubAgents 限制 ActiveTracker 同时追踪的活跃子代理总数。
export const DEFAULT_MAX_CONCURRENCY = 4 as const;
export const DEFAULT_MAX_TOTAL_SUBAGENTS = 16 as const;

/**
 * 子代理默认配置常量（P0-B）。
 * 调用方可展开此对象后按需覆盖字段，确保未指定字段使用默认值。
 */
export const DEFAULT_SUBAGENT_CONFIG = {
  maxToolCalls: DEFAULT_MAX_TOOL_CALLS,
  maxIterations: DEFAULT_MAX_ITERATIONS,
  maxContextTokens: DEFAULT_MAX_CONTEXT_TOKENS,
  maxConcurrency: DEFAULT_MAX_CONCURRENCY,
  maxTotalSubAgents: DEFAULT_MAX_TOTAL_SUBAGENTS,
} as const;

/** 子代理默认只读工具集，避免误修改文件。 */
export const DEFAULT_READONLY_TOOLS: ReadonlyArray<string> = [
  'read_file',
  'list_files',
  'search_code',
  'web_fetch',
  'get_context',
];

export const DEFAULT_SUBAGENT_SYSTEM_PROMPT =
  'You are a subagent. Focus on the assigned task and provide ' +
  'a concise, focused result. Use available tools as needed. ' +
  'Do not modify files unless explicitly required.';

export const RESEARCH_SYSTEM_PROMPT =
  'You are a research subagent. Your job is to investigate the codebase ' +
  'and answer questions concisely.\n\n' +
  'Use read-only tools (read_file, search_code, list_files, web_fetch) to ' +
  'gather information. Do NOT modify any files.\n\n' +
  'When you have enough information, provide a focused answer. ' +
  'Be concise and cite specific file paths and line numbers.';

// ============================================================================
// 团队成员 Agent 定义（Task 3: 从 agent/agent-registry.ts 迁入）
// 与 agent 模块的 AgentDefinition（注册表条目）区别：
// - 本文件 AgentDefinition 是团队协作成员（systemPrompt/teamRole/capabilities）
// - agent/agent-registry.ts 的 AgentDefinition 是注册表条目（mode/steps/permissions/model）
// ============================================================================

/** Agent 在团队中的角色。 */
export type TeamRole = 'leader' | 'worker' | 'observer' | 'standalone';

/** 团队成员 Agent 定义（coordinator 任务分解 / 团队编排使用）。 */
export interface AgentDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly systemPrompt: string;
  readonly allowedTools?: ReadonlyArray<string>;
  readonly disallowedTools?: ReadonlyArray<string>;
  readonly maxToolCallsPerTurn?: number;
  readonly maxIterations?: number;
  readonly readOnly?: boolean;
  readonly teamRole?: TeamRole;
  readonly teamId?: string;
  readonly capabilities?: ReadonlyArray<string>;
  readonly canCoordinate?: boolean;
}

/** 子代理任务定义（对应 Python SubAgentTask dataclass）。 */
export interface SubAgentTask {
  readonly task: string;
  readonly systemPrompt?: string;
  /** 工具池限制（空=只读工具集 DEFAULT_READONLY_TOOLS）。 */
  readonly toolNames?: ReadonlyArray<string>;
  readonly maxToolCalls?: number;
  readonly maxIterations?: number;
  readonly maxContextTokens?: number;
  /**
   * 父 agent 的 prompt cache 安全参数（Task P1-5）。
   * fork agent 时由父 agent 提取并注入，使子 agent 命中父的 ephemeral cache 前缀。
   */
  readonly cacheSafeParams?: CacheSafeParams;
}

/** 子代理执行结果（spawn 总是返回此结构，内部错误被捕获为 success=false）。 */
export interface SubAgentResult {
  readonly task: string;
  readonly success: boolean;
  readonly output: string;
  readonly error?: string;
}

/** 子代理协议（对应 Python base.py Subagent Protocol）。 */
export interface SubAgentProtocol {
  readonly name: string;
  readonly description: string;
  readonly run: (
    task: string,
  ) => Effect.Effect<string, SubAgentError, ToolRequirements | Scope.Scope>;
}

/** 子代理运行快照（由 ActiveTrackerService 维护，用于 UI 展示）。 */
export interface RunInfo {
  readonly name: string;
  readonly startedAt: number;
}

/**
 * 子代理错误（用 Effect.fail 抛出）。
 * spawn 内部会捕获 agent loop 错误并转为 SubAgentResult(success=false)，
 * 此错误仅用于配置错误或服务装配失败等不可恢复场景。
 * Task 22 扩展：teamId / agentId 可选字段用于团队/消息场景下的错误定位。
 * P0-B 扩展：code 字段用于机器可读的错误分类（如 'quota_exceeded'）。
 */
export class SubAgentError extends Schema.TaggedError<SubAgentError>()('SubAgentError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
  teamId: Schema.optional(Schema.String),
  agentId: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
}) {}