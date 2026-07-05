import pytest

from codepilot.providers._impl._request_builder import (
    _convert_content_block,
    _convert_content_block_openai,
    _convert_content_anthropic,
    _convert_content_openai,
)


class TestAnthropicImageConversion:
    def test_content_block_image(self):
        block = {"type": "image", "media_type": "image/png", "data": "abc123"}
        result = _convert_content_block(block)
        assert result["type"] == "image"
        assert result["source"]["type"] == "base64"
        assert result["source"]["media_type"] == "image/png"
        assert result["source"]["data"] == "abc123"

    def test_content_block_text_passthrough(self):
        block = {"type": "text", "text": "hello"}
        result = _convert_content_block(block)
        assert result is block

    def test_convert_content_string(self):
        assert _convert_content_anthropic("hello") == "hello"

    def test_convert_content_list_with_image(self):
        content = [
            {"type": "text", "text": "describe this"},
            {"type": "image", "media_type": "image/jpeg", "data": "xyz"},
        ]
        result = _convert_content_anthropic(content)
        assert len(result) == 2
        assert result[0]["type"] == "text"
        assert result[1]["type"] == "image"
        assert result[1]["source"]["data"] == "xyz"


class TestOpenAIImageConversion:
    def test_image_block_to_image_url(self):
        block = {"type": "image", "media_type": "image/webp", "data": "def456"}
        result = _convert_content_block_openai(block)
        assert result["type"] == "image_url"
        assert "data:image/webp;base64,def456" in result["image_url"]["url"]

    def test_text_block_passthrough(self):
        block = {"type": "text", "text": "hi"}
        result = _convert_content_block_openai(block)
        assert result is block

    def test_convert_content_list_with_image(self):
        content = [
            {"type": "text", "text": "what is this"},
            {"type": "image", "media_type": "image/png", "data": "base64data"},
        ]
        result = _convert_content_openai(content)
        assert len(result) == 2
        assert result[0]["type"] == "text"
        assert result[1]["type"] == "image_url"
