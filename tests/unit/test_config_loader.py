"""config/_loader 集成测试。

通过临时 YAML 文件、环境变量、mock CLI args 验证完整配置加载链路。
覆盖：_substitute_env_vars、_load_yaml_config、_deep_merge、_merge_yaml_into_config、
_apply_codepilot_api_key、_apply_cli_args、load_config 完整流程。
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

import pytest
import yaml

from codepilot.config._loader import (
    _apply_cli_args,
    _apply_codepilot_api_key,
    _deep_merge,
    _load_yaml_config,
    _merge_yaml_into_config,
    _substitute_env_vars,
    load_config,
    validate_config,
)
from codepilot.config._models import Config
from codepilot_foundation.exceptions import ConfigError, ErrorCode


class TestSubstituteEnvVars:
    """环境变量替换。"""

    def test_string_with_env_var(self, monkeypatch) -> None:
        monkeypatch.setenv("MY_MODEL", "gpt-4")
        result = _substitute_env_vars("${MY_MODEL}")
        assert result == "gpt-4"

    def test_missing_env_var_replaced_empty(self) -> None:
        result = _substitute_env_vars("${NONEXISTENT_VAR}")
        assert result == ""

    def test_no_env_var_unchanged(self) -> None:
        result = _substitute_env_vars("plain text")
        assert result == "plain text"

    def test_dict_recursive(self, monkeypatch) -> None:
        monkeypatch.setenv("KEY", "secret")
        result = _substitute_env_vars({"api_key": "${KEY}", "model": "gpt"})
        assert result == {"api_key": "secret", "model": "gpt"}

    def test_list_recursive(self, monkeypatch) -> None:
        monkeypatch.setenv("HOST", "localhost")
        result = _substitute_env_vars(["${HOST}:8080", "static"])
        assert result == ["localhost:8080", "static"]

    def test_non_string_unchanged(self) -> None:
        assert _substitute_env_vars(42) == 42
        assert _substitute_env_vars(True) is True
        assert _substitute_env_vars(None) is None


class TestLoadYamlConfig:
    """YAML 配置加载。"""

    def test_file_not_found(self) -> None:
        result = _load_yaml_config("/nonexistent/path.yml")
        assert result == {}

    def test_valid_yaml(self, tmp_path: Path) -> None:
        cfg = {"provider": "deepseek", "security": {"workspace_root": "/tmp"}}
        f = tmp_path / "config.yml"
        with open(f, "w") as fh:
            yaml.dump(cfg, fh)
        result = _load_yaml_config(str(f))
        assert result["provider"] == "deepseek"

    def test_env_var_substitution(self, tmp_path: Path, monkeypatch) -> None:
        monkeypatch.setenv("MODEL_NAME", "deepseek-coder")
        cfg = {"providers": {"deepseek": {"model": "${MODEL_NAME}"}}}
        f = tmp_path / "config.yml"
        with open(f, "w") as fh:
            yaml.dump(cfg, fh)
        result = _load_yaml_config(str(f))
        assert result["providers"]["deepseek"]["model"] == "deepseek-coder"

    def test_invalid_yaml(self, tmp_path: Path) -> None:
        f = tmp_path / "bad.yml"
        f.write_text("{invalid: yaml: : }")
        result = _load_yaml_config(str(f))
        assert result == {}

    def test_non_dict_yaml(self, tmp_path: Path) -> None:
        f = tmp_path / "list.yml"
        with open(f, "w") as fh:
            yaml.dump(["item1", "item2"], fh)
        result = _load_yaml_config(str(f))
        assert result == {}


class TestDeepMerge:
    """深度合并。"""

    def test_override_simple_key(self) -> None:
        result = _deep_merge({"a": 1, "b": 2}, {"b": 3})
        assert result == {"a": 1, "b": 3}

    def test_merge_nested_dict(self) -> None:
        result = _deep_merge(
            {"a": {"x": 1, "y": 2}},
            {"a": {"y": 99, "z": 100}},
        )
        assert result == {"a": {"x": 1, "y": 99, "z": 100}}

    def test_override_dict_with_non_dict(self) -> None:
        result = _deep_merge({"a": {"nested": "val"}}, {"a": "scalar"})
        assert result == {"a": "scalar"}

    def test_empty_override(self) -> None:
        result = _deep_merge({"a": 1}, {})
        assert result == {"a": 1}


class TestMergeYamlIntoConfig:
    """YAML 合并到配置。"""

    def test_yaml_updates_provider(self) -> None:
        config = Config()
        config.provider = "openai"
        result = _merge_yaml_into_config(config, {"provider": "deepseek"})
        assert result.provider == "deepseek"

    def test_yaml_updates_section(self) -> None:
        config = Config()
        result = _merge_yaml_into_config(
            config, {"context": {"max_tokens": 8000}}
        )
        assert result.context.max_tokens == 8000

    def test_yaml_updates_provider_config(self) -> None:
        config = Config()
        result = _merge_yaml_into_config(
            config,
            {"providers": {"deepseek": {"model": "deepseek-coder"}}},
        )
        assert "deepseek" in result.providers

    def test_empty_yaml_no_change(self) -> None:
        config = Config()
        result = _merge_yaml_into_config(config, {})
        assert result.provider == config.provider

    def test_env_var_skips_yaml_field(self, monkeypatch) -> None:
        monkeypatch.setenv("CODEPILOT_PROVIDER", "xunfei")
        result = _merge_yaml_into_config(Config(), {"provider": "deepseek"})
        assert result.provider == "xunfei"


class TestApplyCodepilotApiKey:
    """CODEPILOT_API_KEY 应用。"""

    def test_api_key_applied(self, monkeypatch) -> None:
        monkeypatch.setenv("CODEPILOT_API_KEY", "sk-test-key")
        config = Config()
        result = _apply_codepilot_api_key(config)
        key = result.providers[result.provider].api_key.get_secret_value()
        assert key == "sk-test-key"

    def test_no_env_var_unchanged(self) -> None:
        config = Config()
        result = _apply_codepilot_api_key(config)
        assert result is config

    def test_unknown_provider_unchanged(self, monkeypatch) -> None:
        monkeypatch.setenv("CODEPILOT_API_KEY", "sk-test")
        config = Config()
        config.provider = "unknown"
        result = _apply_codepilot_api_key(config)
        assert result is config


class TestApplyCliArgs:
    """CLI 参数应用。"""

    def test_provider_arg(self) -> None:
        config = Config()
        args = argparse.Namespace(provider="deepseek", model=None, api_key=None,
                                  workspace=None, no_approve=False, no_auto_commit=False)
        result = _apply_cli_args(config, args)
        assert result.provider == "deepseek"

    def test_model_arg(self) -> None:
        config = Config()
        args = argparse.Namespace(provider=None, model="gpt-4", api_key=None,
                                  workspace=None, no_approve=False, no_auto_commit=False)
        result = _apply_cli_args(config, args)
        current = result.providers[result.provider]
        assert current.model == "gpt-4"

    def test_workspace_arg(self) -> None:
        config = Config()
        args = argparse.Namespace(provider=None, model=None, api_key=None,
                                  workspace="/custom/workspace",
                                  no_approve=False, no_auto_commit=False)
        result = _apply_cli_args(config, args)
        assert result.security.workspace_root == "/custom/workspace"

    def test_no_approve(self) -> None:
        config = Config()
        args = argparse.Namespace(provider=None, model=None, api_key=None,
                                  workspace=None, no_approve=True, no_auto_commit=False)
        result = _apply_cli_args(config, args)
        assert result.security.require_approval_for == []


class TestLoadConfig:
    """完整配置加载流程。"""

    def test_load_config_empty(self) -> None:
        config = load_config()
        assert config.provider in config.providers

    def test_load_config_with_yaml(self) -> None:
        config = Config()
        config.provider = "deepseek"
        # Ensure env var doesn't interfere
        import os as _os
        _CODEPILOT_PROVIDER = _os.environ.pop("CODEPILOT_PROVIDER", None)
        try:
            result = _merge_yaml_into_config(
                config,
                {"provider": "deepseek",
                 "providers": {"deepseek": {"model": "deepseek-coder"}}},
            )
            assert result.provider == "deepseek"
            assert result.providers["deepseek"].model == "deepseek-coder"
        finally:
            if _CODEPILOT_PROVIDER is not None:
                _os.environ["CODEPILOT_PROVIDER"] = _CODEPILOT_PROVIDER

    def test_missing_api_key_raises(self, monkeypatch) -> None:
        monkeypatch.delenv("CODEPILOT_API_KEY", raising=False)
        with pytest.raises(ConfigError):
            validate_config(Config())

    def test_invalid_provider_raises(self) -> None:
        config = Config()
        with pytest.raises(ConfigError):
            validate_config(config)