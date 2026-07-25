// MCP 模块类型定义
// 迁移自 src/codepilot/mcp/{client,server,_tool_invoker,sandbox_proxy}.py
// ADR-025 (全盘 OpenCode 协议栈): 对接 @modelcontextprotocol/sdk
import { Schema } from 'effect';

// ---------------------------------------------------------------------------
// 错误类型 — 7 个独立 Schema.TaggedErrorClass (与 OpenCode 上游范式对齐)
// ---------------------------------------------------------------------------

/** MCP 子系统统一错误。`_tag` 鉴别错误类别，匹配项目 `ToolError` 约定。 */
export type McpErrorTag =
  | 'McpConnectionError'
  | 'McpToolNotFoundError'
  | 'McpToolExecutionError'
  | 'McpTimeoutError'
  | 'McpCircuitBreakerOpenError'
  | 'McpSsrfBlockedError'
  | 'McpValidationError';

/** MCP 连接错误（对齐 Python ConnectionError） */
export class McpConnectionError extends Schema.TaggedError<McpConnectionError>()(
  'McpConnectionError',
  {
    message: Schema.String,
    serverName: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/** MCP 工具未找到错误 */
export class McpToolNotFoundError extends Schema.TaggedError<McpToolNotFoundError>()(
  'McpToolNotFoundError',
  {
    message: Schema.String,
    toolName: Schema.optional(Schema.String),
  },
) {}

/** MCP 工具执行错误 */
export class McpToolExecutionError extends Schema.TaggedError<McpToolExecutionError>()(
  'McpToolExecutionError',
  {
    message: Schema.String,
    toolName: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/** MCP 调用超时错误（对齐 Python TimeoutError） */
export class McpTimeoutError extends Schema.TaggedError<McpTimeoutError>()('McpTimeoutError', {
  message: Schema.String,
  toolName: Schema.optional(Schema.String),
}) {}

/** MCP 熔断器打开错误 */
export class McpCircuitBreakerOpenError extends Schema.TaggedError<McpCircuitBreakerOpenError>()(
  'McpCircuitBreakerOpenError',
  {
    message: Schema.String,
    serverName: Schema.optional(Schema.String),
    toolName: Schema.optional(Schema.String),
  },
) {}

/** MCP SSRF 拦截错误 */
export class McpSsrfBlockedError extends Schema.TaggedError<McpSsrfBlockedError>()(
  'McpSsrfBlockedError',
  {
    message: Schema.String,
    serverName: Schema.optional(Schema.String),
  },
) {}

/** MCP 校验错误 */
export class McpValidationError extends Schema.TaggedError<McpValidationError>()(
  'McpValidationError',
  {
    message: Schema.String,
  },
) {}

/** MCP 错误类型联合 */
export type McpError =
  | McpConnectionError
  | McpToolNotFoundError
  | McpToolExecutionError
  | McpTimeoutError
  | McpCircuitBreakerOpenError
  | McpSsrfBlockedError
  | McpValidationError;

/** McpError 工厂 namespace (保留向后兼容的调用方式: McpError.connection() 等) */
export const McpError = {
  connection(server: string, message: string, cause?: unknown): McpConnectionError {
    return new McpConnectionError({ message, serverName: server, cause });
  },
  toolNotFound(prefixed: string): McpToolNotFoundError {
    return new McpToolNotFoundError({
      message: `MCP tool not found: ${prefixed}`,
      toolName: prefixed,
    });
  },
  execution(prefixed: string, message: string, cause?: unknown): McpToolExecutionError {
    return new McpToolExecutionError({ message, toolName: prefixed, cause });
  },
  timeout(prefixed: string, timeoutMs: number): McpTimeoutError {
    return new McpTimeoutError({
      message: `MCP tool '${prefixed}' timed out after ${timeoutMs}ms`,
      toolName: prefixed,
    });
  },
  circuitOpen(prefixed: string, server: string): McpCircuitBreakerOpenError {
    return new McpCircuitBreakerOpenError({
      message: `MCP server '${server}' circuit breaker is open (tool: ${prefixed})`,
      serverName: server,
      toolName: prefixed,
    });
  },
  ssrfBlocked(server: string, url: string): McpSsrfBlockedError {
    return new McpSsrfBlockedError({
      message: `MCP server '${server}' URL failed SSRF validation: ${url}`,
      serverName: server,
    });
  },
  validation(message: string): McpValidationError {
    return new McpValidationError({ message });
  },
};

/** McpError 类型守卫（替代原 instanceof McpError 检查） */
export function isMcpError(e: unknown): e is McpError {
  return (
    e instanceof McpConnectionError ||
    e instanceof McpToolNotFoundError ||
    e instanceof McpToolExecutionError ||
    e instanceof McpTimeoutError ||
    e instanceof McpCircuitBreakerOpenError ||
    e instanceof McpSsrfBlockedError ||
    e instanceof McpValidationError
  );
}

// ---------------------------------------------------------------------------
// 服务器配置
// ---------------------------------------------------------------------------

/** stdio 模式服务器配置 (启动子进程) */
export interface McpStdioServerConfig {
  readonly type: 'stdio';
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
  /** 工作目录 (可选) */
  readonly cwd?: string;
  /** 启动超时 (ms)，默认 30000 */
  readonly startupTimeoutMs?: number;
}

/** HTTP / streamable_http 模式服务器配置 */
export interface McpHttpServerConfig {
  readonly type: 'http';
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** 请求超时 (ms)，默认 30000 */
  readonly requestTimeoutMs?: number;
}

export type McpServerConfig = McpStdioServerConfig | McpHttpServerConfig;

/** 注册表形态的 MCP 服务器配置 (按名称索引) */
export type McpServerConfigMap = Readonly<Record<string, McpServerConfig>>;

// ---------------------------------------------------------------------------
// 工具信息
// ---------------------------------------------------------------------------

/**
 * MCP 工具描述。命名规则: `{server}__{tool}` (双下划线分隔)。
 * 与 Python 实现保持一致 — agent 通过 prefixed name 调用。
 */
export interface McpToolInfo {
  /** 所属 MCP 服务器名称 */
  readonly server: string;
  /** 工具全名 `{server}__{originalName}` */
  readonly name: string;
  /** 工具描述 (来自 MCP 服务器) */
  readonly description: string;
  /** JSON Schema 描述的输入参数 */
  readonly inputSchema: Record<string, unknown>;
  /** MCP 服务器上报的原始工具名 (无前缀) */
  readonly originalName: string;
}

/** MCP 工具调用结果 */
export interface McpToolResult {
  /** 主输出文本 (合并所有 text content) */
  readonly output: string;
  /** 是否为错误结果 */
  readonly isError: boolean;
  /** 来源服务器名 */
  readonly server: string;
  /** 原始工具名 */
  readonly tool: string;
  /** 原始 content 数组 (供需要结构化访问的调用方使用) */
  readonly content?: ReadonlyArray<unknown>;
}

// ---------------------------------------------------------------------------
// 状态 / 监控
// ---------------------------------------------------------------------------

export interface McpServerStatus {
  readonly connected: boolean;
  readonly tools: number;
  /** 最近一次错误 (若有) */
  readonly lastError?: string;
}

export interface McpClientStatus {
  readonly connected: boolean;
  readonly servers: Readonly<Record<string, McpServerStatus>>;
}

// ---------------------------------------------------------------------------
// 健康检查 (P3-B-3)
// ---------------------------------------------------------------------------

export interface McpServerHealth {
  /** 服务器是否可达 (实时探测) */
  readonly reachable: boolean;
  /** 探测往返延迟 (ms)，仅可达时有值 */
  readonly latencyMs?: number;
  /** 最近一次错误描述 (不可达时有值) */
  readonly lastError?: string;
}

export interface McpHealthReport {
  readonly servers: Readonly<Record<string, McpServerHealth>>;
}

// ---------------------------------------------------------------------------
// 工具命名约定
// ---------------------------------------------------------------------------

/** 服务器名与原始工具名的分隔符 (双下划线，对齐 Python 实现) */
export const MCP_NAME_SEPARATOR = '__';

/**
 * 构造 MCP 工具全名: `{server}__{originalName}`。
 * 当 originalName 已含分隔符时只附加一次。
 */
export function buildMcpToolName(server: string, originalName: string): string {
  return `${server}${MCP_NAME_SEPARATOR}${originalName}`;
}

/**
 * 拆分 MCP 工具全名为 (server, originalName)。
 * 若不包含分隔符返回 null。
 */
export function parseMcpToolName(
  prefixed: string,
): { server: string; originalName: string } | null {
  const idx = prefixed.indexOf(MCP_NAME_SEPARATOR);
  if (idx < 0) return null;
  return {
    server: prefixed.slice(0, idx),
    originalName: prefixed.slice(idx + MCP_NAME_SEPARATOR.length),
  };
}

// ---------------------------------------------------------------------------
// 沙箱代理 - 路径/命令键集合 (迁移自 sandbox_proxy.py)
// ---------------------------------------------------------------------------

export const MCP_PATH_KEYS: ReadonlySet<string> = new Set([
  'path',
  'file_path',
  'file',
  'filename',
  'filepath',
  'directory',
  'dir',
  'folder',
  'destination',
  'dest',
  'output_path',
  'output',
  'input_path',
  'input',
]);

export const MCP_COMMAND_KEYS: ReadonlySet<string> = new Set([
  'command',
  'cmd',
  'shell_command',
  'shell',
  'script',
  'exec',
  'run',
]);

/** 沙箱校验结果 (复用 security 模块 ValidationResult 形状) */
export interface McpValidationResult {
  readonly isSafe: boolean;
  readonly reason: string;
}
