"""配置模型定义。

所有 Pydantic BaseModel 配置类集中在此模块。
按领域从上到下排列：Provider → Security → Context → UI → Git → Hooks → RepoMap → Config。
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from codepilot.security.defaults import (
    default_blocked_paths,
    default_command_blacklist,
    default_command_whitelist,
)
from codepilot.tools.registry import DEFAULT_APPROVAL_OPS

# ============================================================================
# Provider 配置
# ============================================================================


class ThinkingConfig(BaseModel):
    """深度思考模式配置。"""

    enabled: bool = False
    reasoning_effort: str = "high"  # high | max


class ProviderConfig(BaseModel):
    """通用 Provider 配置（支持 OpenAI 兼容和 Anthropic 兼容端点）。"""

    type: Literal["openai", "anthropic"] = "openai"
    api_key: SecretStr = SecretStr("")
    base_url: str = ""
    model: str = ""
    max_tokens: int = 8192
    temperature: float = 0.7
    top_p: float = 1.0
    stream: bool = True
    thinking: ThinkingConfig = Field(default_factory=ThinkingConfig)
    connect_timeout: float = 10.0
    request_timeout: float = 60.0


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


class ContextConfig(BaseModel):
    """上下文管理配置。"""

    max_tokens: int = 120000
    compression_threshold: float = 0.70
    critical_threshold: float = 0.85
    preserve_recent_turns: int = 4
    preserve_system_prompt: bool = True
    # 单一压缩开关：summary | truncate | hybrid | layered
    compression_strategy: str = "summary"
    save_full_history: bool = True
    history_file: str = ".codepilot_history.jsonl"
    # 已废弃：保留作向后兼容别名，等价于 compression_strategy="layered"
    use_layered_compression: bool = False

    @model_validator(mode="after")
    def _normalize_compression(self) -> ContextConfig:
        """统一压缩配置：旧布尔开关与 compression_strategy 互为别名。

        以 compression_strategy 为单一真值源；任一被设为 layered 时同步另一个，
        消除"两个开关各说各话"的歧义。
        """
        is_layered = self.compression_strategy == "layered"
        if self.use_layered_compression and not is_layered:
            self.compression_strategy = "layered"
        elif is_layered and not self.use_layered_compression:
            self.use_layered_compression = True
        return self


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
    provider: str = "xunfei"
    security: SecurityConfig = Field(default_factory=SecurityConfig)
    context: ContextConfig = Field(default_factory=ContextConfig)
    ui: UIConfig = Field(default_factory=UIConfig)
    git: GitConfig = Field(default_factory=GitConfig)
    hooks: HooksConfig = Field(default_factory=HooksConfig)
    repomap: RepoMapConfig = Field(default_factory=RepoMapConfig)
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
