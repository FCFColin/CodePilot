"""配置模型定义。

所有 Pydantic BaseModel 配置类集中在此模块。
按领域从上到下排列：Provider → Security → Context → UI → Git → Hooks → RepoMap。
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from codepilot.providers._config import ProviderConfig, ThinkingConfig
from codepilot.security.defaults import (
    default_blocked_paths,
    default_command_blacklist,
    default_command_whitelist,
)
from codepilot.tools.registry import DEFAULT_APPROVAL_OPS

# ============================================================================
# Security 配置
# ============================================================================


class SecurityConfig(BaseModel):
    """安全配置。"""

    workspace_root: str = "."
    allowed_dirs: list[str] = Field(default_factory=list)
    blocked_paths: list[str] = Field(default_factory=default_blocked_paths)
    command_blacklist: list[str] = Field(default_factory=default_command_blacklist)
    # BREAKING CHANGE: 白名单模式默认启用。
    # 旧版本默认为 False（黑名单模式），升级后未显式配置此字段的项目将切换为白名单模式，
    # 仅允许 command_whitelist 中列出的命令执行。如需恢复旧行为，请显式设为 False。
    command_whitelist_mode: bool = True
    command_whitelist: list[str] = Field(default_factory=default_command_whitelist)
    require_approval_for: list[str] = Field(
        default_factory=lambda: list(DEFAULT_APPROVAL_OPS)
    )
    auto_approve_read: bool = True


# ============================================================================
# Context 配置
# ============================================================================


class ContextProviderConfig(BaseModel):
    """上下文提供者配置。"""

    enabled_providers: list[str] = Field(
        default_factory=lambda: [
            "environment", "date", "instructions", "memories",
        ],
        description="启用的上下文提供者列表，空列表表示全部禁用",
    )
    use_repo_map_as_provider: bool = True
    use_git_status: bool = True


class ContextConfig(BaseModel):
    """上下文管理配置。"""

    max_tokens: int = 120000
    compression_threshold: float = Field(default=0.70, ge=0.0, le=1.0)
    critical_threshold: float = Field(default=0.85, ge=0.0, le=1.0)
    preserve_recent_turns: int = 4
    preserve_system_prompt: bool = True
    # 单一压缩开关：summary | truncate | hybrid | layered
    compression_strategy: str = "summary"
    save_full_history: bool = True
    history_file: str = ".codepilot_history.jsonl"
    # 会话级硬性限制（防止无限循环/无限 token 消耗）
    max_session_tokens: int = 500000
    max_iterations: int = 100
    # Context Provider 配置
    providers: ContextProviderConfig = Field(default_factory=ContextProviderConfig)


# ============================================================================
# UI / Git / Hooks / RepoMap 配置
# ============================================================================


class UIConfig(BaseModel):
    """UI 显示配置。"""

    theme: str = "monokai"
    show_token_usage: bool = True
    show_cost_estimate: bool = True
    show_tool_calls: bool = True
    show_thinking: bool = True
    spinner_style: str = "dots"
    max_diff_lines: int = 50


class GitConfig(BaseModel):
    """Git 集成配置。"""

    auto_commit: bool = True
    commit_message_style: Literal["rules", "llm"] = "rules"


class HooksConfig(BaseModel):
    """Hooks 系统配置。

    控制内置 Hook 的启用与重试上限。
    """

    auto_lint: bool = True
    auto_git_commit: bool = True
    max_lint_retries: int = 3


class RepoMapConfig(BaseModel):
    """Repo Map 配置（可选功能）。

    控制仓库结构摘要的生成。需安装 repomap 可选依赖
    （tree-sitter-language-pack、networkx）才能实际生效；
    未安装时 RepoMapper.is_available() 返回 False，相关逻辑静默跳过。
    """

    enabled: bool = True
    max_tokens: int = 1024
    languages: list[str] = Field(default_factory=lambda: ["python"])


# ============================================================================
# 顶层配置
# ============================================================================

# 内置默认 providers
_DEFAULT_PROVIDERS: dict[str, ProviderConfig] = {
    "sensenova": ProviderConfig(
        type="openai",
        base_url="https://token.sensenova.cn/v1",
        model="sensenova-6.7-flash-lite",
        temperature=0.7,
    ),
    "xunfei": ProviderConfig(
        type="openai",
        base_url="https://maas-coding-api.cn-huabei-1.xf-yun.com/v2",
        model="astron-code-latest",
        temperature=1.0,
    ),
    "deepseek": ProviderConfig(
        type="openai",
        base_url="https://api.deepseek.com",
        model="deepseek-reasoner",
    ),
}


class AgentConfig(BaseModel):
    """Agent 配置模型。对应 YAML 中 agents.<name> 的配置。"""

    description: str = ""
    mode: str = "primary"
    prompt: str = ""
    permission: dict[str, str | dict[str, str]] = Field(default_factory=dict)
    model: str | None = None
    max_tool_calls: int = 25


class Config(BaseSettings):
    """顶层配置结构。

    使用 Pydantic v2 BaseSettings 自动加载环境变量：
    - CODEPILOT_PROVIDER → provider
    - CODEPILOT_PROVIDERS__<NAME>__API_KEY → providers.<name>.api_key（嵌套）
    - 其他 CODEPILOT_{SECTION}__{FIELD} 形式的环境变量

    注意：CODEPILOT_API_KEY 为便捷变量，需通过 load_config 手动应用。
    """

    model_config = SettingsConfigDict(
        env_prefix="CODEPILOT_",
        env_nested_delimiter="__",
        env_file=".codepilot.env",
        extra="ignore",
    )

    providers: dict[str, ProviderConfig] = Field(
        default_factory=lambda: dict(_DEFAULT_PROVIDERS)
    )
    provider: str = "sensenova"
    security: SecurityConfig = Field(default_factory=SecurityConfig)
    context: ContextConfig = Field(default_factory=ContextConfig)
    ui: UIConfig = Field(default_factory=UIConfig)
    git: GitConfig = Field(default_factory=GitConfig)
    hooks: HooksConfig = Field(default_factory=HooksConfig)
    repomap: RepoMapConfig = Field(default_factory=RepoMapConfig)
    agent: str = "code"
    agents: dict[str, AgentConfig] = Field(default_factory=dict)
    mcp_servers: dict[str, dict[str, Any]] = Field(default_factory=dict)

    @field_validator("provider")
    @classmethod
    def validate_provider(cls, v: str) -> str:
        """验证 provider 值是否合法。

        provider 必须是 providers 字典中的键。
        注意：此验证器在 providers 字段赋值前执行，
        因此完整验证由 load_config 中的后置校验完成。
        """
        return v
