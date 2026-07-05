"""命令行参数与 API Key 覆盖。"""

from __future__ import annotations

import argparse
import os
from typing import Any

import structlog
from pydantic import SecretStr

from codepilot.config._models import Config, ProviderConfig

logger = structlog.get_logger(__name__)


def apply_codepilot_api_key(config: Config) -> Config:
    api_key = os.environ.get("CODEPILOT_API_KEY")
    if not api_key:
        return config
    provider = config.provider
    if provider not in config.providers:
        return config
    new_prov = config.providers[provider].model_copy(update={"api_key": SecretStr(api_key)})
    new_providers = dict(config.providers)
    new_providers[provider] = new_prov
    return config.model_copy(update={"providers": new_providers})


def apply_cli_args(config: Config, args: argparse.Namespace) -> Config:
    updates: dict[str, Any] = {}
    provider = getattr(args, "provider", None)
    if provider:
        updates["provider"] = provider
    current_provider = updates.get("provider", config.provider)
    model = getattr(args, "model", None)
    if model and current_provider in config.providers:
        new_prov = config.providers[current_provider].model_copy(update={"model": model})
        new_providers = dict(config.providers)
        new_providers[current_provider] = new_prov
        updates["providers"] = new_providers
    api_key = getattr(args, "api_key", None)
    if api_key and current_provider in config.providers:
        new_prov = config.providers[current_provider].model_copy(update={"api_key": SecretStr(api_key)})
        new_providers = dict(config.providers)
        new_providers[current_provider] = new_prov
        updates["providers"] = new_providers
    workspace = getattr(args, "workspace", None)
    if workspace:
        new_security = config.security.model_copy(update={"workspace_root": workspace})
        updates["security"] = new_security
    no_approve = getattr(args, "no_approve", False)
    if no_approve:
        base_security = updates.get("security", config.security)
        new_security = base_security.model_copy(update={"require_approval_for": []})
        updates["security"] = new_security
    no_auto_commit = getattr(args, "no_auto_commit", False)
    if no_auto_commit:
        new_git = config.git.model_copy(update={"auto_commit": False})
        updates["git"] = new_git
    return config.model_copy(update=updates)


def resolve_workspace_root(config: Config) -> Config:
    import os as _os
    raw = config.security.workspace_root or "."
    resolved = _os.path.realpath(raw)
    if resolved != config.security.workspace_root:
        new_security = config.security.model_copy(update={"workspace_root": resolved})
        return config.model_copy(update={"security": new_security})
    return config
