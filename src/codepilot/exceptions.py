"""自定义异常体系。

所有 CodePilot 内部错误 SHALL 派生自 CodePilotError，
便于上层统一捕获与处理。禁止裸 except，禁止 except Exception pass。

企业理由：RFC 7807 Problem Details 要求错误有明确的类型标识。
结构化错误码便于日志分析、监控告警和国际化。
"""

from enum import StrEnum


class ErrorCode(StrEnum):
    """结构化错误码。

    企业理由：RFC 7807 Problem Details 要求错误有明确的类型标识。
    结构化错误码便于日志分析、监控告警和国际化。
    """

    CONFIG_MISSING_KEY = "config_missing_key"
    CONFIG_INVALID = "config_invalid"
    PROVIDER_TIMEOUT = "provider_timeout"
    PROVIDER_AUTH_FAILED = "provider_auth_failed"
    PROVIDER_RATE_LIMITED = "provider_rate_limited"
    PROVIDER_CIRCUIT_OPEN = "provider_circuit_open"
    TOOL_EXECUTION_FAILED = "tool_execution_failed"
    TOOL_NOT_FOUND = "tool_not_found"
    SECURITY_BLOCKED = "security_blocked"
    SECURITY_PATH_BLOCKED = "security_path_blocked"
    SECURITY_COMMAND_BLOCKED = "security_command_blocked"
    SESSION_ERROR = "session_error"
    CONTEXT_COMPRESSION_FAILED = "context_compression_failed"
    MCP_CONNECTION_FAILED = "mcp_connection_failed"
    MCP_TOOL_TIMEOUT = "mcp_tool_timeout"
    RATE_LIMIT_EXCEEDED = "rate_limit_exceeded"


class CodePilotError(Exception):
    """所有 CodePilot 异常的基类。"""

    error_code: ErrorCode | None = None


class ConfigError(CodePilotError):
    """配置错误。"""

    error_code = ErrorCode.CONFIG_INVALID


class ProviderError(CodePilotError):
    """Provider 调用错误。"""

    error_code = ErrorCode.PROVIDER_TIMEOUT


class ToolError(CodePilotError):
    """工具执行错误。"""

    error_code = ErrorCode.TOOL_EXECUTION_FAILED


class SecurityError(CodePilotError):
    """安全校验错误。"""

    error_code = ErrorCode.SECURITY_BLOCKED


# ============================================================================
# Provider 异常子类
# ============================================================================


class ProviderTimeoutError(ProviderError):
    """Provider 请求超时。"""

    error_code = ErrorCode.PROVIDER_TIMEOUT


class ProviderAuthError(ProviderError):
    """Provider 认证失败。"""

    error_code = ErrorCode.PROVIDER_AUTH_FAILED


class ProviderRateLimitedError(ProviderError):
    """Provider 限流。"""

    error_code = ErrorCode.PROVIDER_RATE_LIMITED


class ProviderCircuitOpenError(ProviderError):
    """Provider 熔断器开启。"""

    error_code = ErrorCode.PROVIDER_CIRCUIT_OPEN


# ============================================================================
# Security 异常子类
# ============================================================================


class SecurityPathBlockedError(SecurityError):
    """路径被安全策略拦截。"""

    error_code = ErrorCode.SECURITY_PATH_BLOCKED


class SecurityCommandBlockedError(SecurityError):
    """命令被安全策略拦截。"""

    error_code = ErrorCode.SECURITY_COMMAND_BLOCKED


# ============================================================================
# MCP 异常子类
# ============================================================================


class MCPConnectionError(CodePilotError):
    """MCP 服务器连接失败。"""

    error_code = ErrorCode.MCP_CONNECTION_FAILED


class MCPToolTimeoutError(CodePilotError):
    """MCP 工具调用超时。"""

    error_code = ErrorCode.MCP_TOOL_TIMEOUT
