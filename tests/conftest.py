"""共享测试辅助函数。

集中管理各测试模块的工厂函数，避免重复定义。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import pytest
from pydantic import SecretStr

from codepilot.config import (
    Config,
    ContextConfig,
    ProviderConfig,
    SecurityConfig,
)


@pytest.fixture(autouse=True)
def _reset_rate_limiters() -> None:
    """每个测试前重置模块级速率限制器，防止单例状态跨测试污染。"""
    from codepilot.rate_limiter import llm_rate_limiter, tool_rate_limiter

    llm_rate_limiter.reset()
    tool_rate_limiter.reset()


def _clear_codepilot_env() -> None:
    """清除所有 CODEPILOT_ 前缀的环境变量，避免污染测试。"""
    for key in list(os.environ.keys()):
        if key.startswith("CODEPILOT_"):
            del os.environ[key]


def _make_config(
    tmp_path: Path | None = None,
    provider: str = "xunfei",
) -> Config:
    """构造测试用 Config。

    Args:
        tmp_path: 临时目录，设置 workspace_root。为 None 时使用默认 SecurityConfig。
        provider: 默认 provider 名称。
    """
    _clear_codepilot_env()
    kwargs: dict[str, Any] = {
        "provider": provider,
        "providers": {
            "xunfei": ProviderConfig(
                api_key=SecretStr("sk-test-xunfei"),
                base_url="https://maas-coding-api.cn-huabei-1.xf-yun.com/v2",
                model="astron-code-latest",
                temperature=1.0,
            ),
            "deepseek": ProviderConfig(
                type="openai",
                api_key=SecretStr("sk-test-deepseek"),
                base_url="https://api.deepseek.com",
                model="deepseek-reasoner",
            ),
            "anthropic": ProviderConfig(
                type="anthropic",
                api_key=SecretStr("sk-test-anthropic"),
                base_url="https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
                model="astron-code-latest",
            ),
        },
    }
    if tmp_path is not None:
        kwargs["security"] = SecurityConfig(
            workspace_root=str(tmp_path),
            blocked_paths=[],
        )
    return Config(**kwargs)


def _make_context_config(
    max_tokens: int = 1000,
    compression_threshold: float = 0.70,
    critical_threshold: float = 0.85,
    preserve_recent_turns: int = 2,
) -> ContextConfig:
    """构造测试用 ContextConfig。"""
    return ContextConfig(
        max_tokens=max_tokens,
        compression_threshold=compression_threshold,
        critical_threshold=critical_threshold,
        preserve_recent_turns=preserve_recent_turns,
    )
