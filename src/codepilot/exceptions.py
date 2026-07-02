"""自定义异常体系。

所有 CodePilot 内部错误 SHALL 派生自 CodePilotError，
便于上层统一捕获与处理。禁止裸 except，禁止 except Exception pass。

设计理由：结构化错误码便于日志分析和问题定位。
所有 CodePilot 内部错误 SHALL 派生自 CodePilotError。
"""

from enum import StrEnum


class ErrorCode(StrEnum):
    """结构化错误码。

    设计理由：结构化错误码便于日志分析和问题定位。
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

    # 文件操作
    FILE_NOT_FOUND = "file_not_found"
    FILE_BINARY_DETECTED = "file_binary_detected"
    FILE_TOO_LARGE = "file_too_large"

    # HTTP 请求
    HTTP_TIMEOUT = "http_timeout"
    HTTP_INVALID_URL = "http_invalid_url"
    HTTP_FETCH_FAILED = "http_fetch_failed"

    # Shell 命令
    SHELL_START_FAILED = "shell_start_failed"
    SHELL_TIMEOUT = "shell_timeout"
    SHELL_INTERACTIVE_FORBIDDEN = "shell_interactive_forbidden"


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


# ============================================================================
# File 异常子类
# ============================================================================


class FileError(ToolError):
    """文件操作错误。"""

    error_code = ErrorCode.FILE_NOT_FOUND


class FileBinaryDetectedError(FileError):
    """检测到二进制文件，拒绝操作。"""

    error_code = ErrorCode.FILE_BINARY_DETECTED


# ============================================================================
# HTTP 异常子类
# ============================================================================


class HTTPError(ToolError):
    """HTTP 请求错误。"""

    error_code = ErrorCode.HTTP_FETCH_FAILED


class HTTPTimeoutError(HTTPError):
    """HTTP 请求超时。"""

    error_code = ErrorCode.HTTP_TIMEOUT


# ============================================================================
# Shell 异常子类
# ============================================================================


class ShellError(ToolError):
    """Shell 命令执行错误。"""

    error_code = ErrorCode.SHELL_START_FAILED


class ShellTimeoutError(ShellError):
    """Shell 命令执行超时。"""

    error_code = ErrorCode.SHELL_TIMEOUT
