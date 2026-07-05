"""Tests for model-aware token counter."""
import pytest
from codepilot.context.token_counter import TokenCounter, _MODEL_ENCODINGS


class TestTokenCounterModel:
    def test_default_init_uses_cl100k(self):
        counter = TokenCounter()
        assert counter._encoder.name == "cl100k_base"

    def test_gpt4o_uses_o200k(self):
        counter = TokenCounter(model="gpt-4o")
        assert counter._encoder.name == "o200k_base"

    def test_known_model_uses_correct_encoding(self):
        for model, expected_enc in _MODEL_ENCODINGS.items():
            counter = TokenCounter(model=model)
            assert counter._encoder.name == expected_enc, f"{model} should use {expected_enc}"

    def test_unknown_model_falls_back(self):
        counter = TokenCounter(model="unknown-model")
        assert counter._encoder.name == "cl100k_base"

    def test_count_tokens_with_model_override(self):
        counter = TokenCounter()
        text = "你好世界" * 100
        count_default = counter.count_tokens(text)
        count_o200k = counter.count_tokens(text, model="gpt-4o")
        assert count_o200k != count_default  # different encodings give different counts
