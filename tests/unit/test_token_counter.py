"""TokenCounter 单元测试（扩展覆盖）。

覆盖 token_counter.py 中未覆盖的关键路径：
- 文本 token 计数（空串、长文本、Unicode）
- 消息 token 计数（含 role 开销）
- 多消息列表计数
- tiktoken 不可用时的回退估算
- count_tokens 多类型内容计数
- 模块级函数 count_message_tokens / count_messages_tokens
"""

from __future__ import annotations

from typing import Any

from codepilot.context.token_counter import (
    TokenCounter,
    count_message_tokens,
    count_messages_tokens,
    count_string_tokens,
)
from codepilot.providers.base import Message

# ============================================================================
# 测试类
# ============================================================================


class TestTokenCountingBasic:
    """基础文本 token 计数测试。"""

    def test_empty_string_returns_zero(self) -> None:
        """空字符串 token 数为 0。"""
        counter = TokenCounter()
        assert counter.count_text("") == 0

    def test_known_text_count(self) -> None:
        """已知文本的 token 计数正确（tiktoken 精确计数）。"""
        counter = TokenCounter()
        # "hello world" 在 cl100k_base 编码下为 2 个 token
        assert counter.count_text("hello world") == 2

    def test_very_long_string_count(self) -> None:
        """长文本 token 计数为正且随长度增加。"""
        counter = TokenCounter()
        short_text = "a" * 100
        long_text = "a" * 10000
        short_count = counter.count_text(short_text)
        long_count = counter.count_text(long_text)
        assert short_count > 0
        assert long_count > short_count
        # 长文本 token 数应远大于短文本
        assert long_count >= short_count * 50

    def test_unicode_text_count(self) -> None:
        """Unicode 文本（中文）token 计数正确。"""
        counter = TokenCounter()
        # 中文文本应有非零 token 数
        chinese_text = "你好世界，这是一个测试"
        count = counter.count_text(chinese_text)
        assert count > 0
        # 中文 token 数通常多于等长英文字符的 token 数
        english_text = "Hello world, this is a test"
        assert counter.count_text(chinese_text) != counter.count_text(english_text)

    def test_non_string_input_converted(self) -> None:
        """非字符串输入被转为字符串后计数。"""
        counter = TokenCounter()
        count = counter.count_text(12345)  # type: ignore[arg-type]
        assert count > 0


class TestTokenCountingModels:
    """不同模型场景的 token 计数测试。

    TokenCounter 使用 cl100k_base 编码（gpt-4 系列编码），
    对 claude/deepseek 等模型同样提供近似计数。
    """

    def test_count_consistent_across_calls(self) -> None:
        """相同文本多次计数结果一致（缓存命中）。"""
        counter = TokenCounter()
        text = "这是一段用于测试的文本内容，包含中英文 mixed content"
        first = counter.count_text(text)
        second = counter.count_text(text)
        assert first == second

    def test_gpt_style_text_count(self) -> None:
        """gpt-4 风格文本（英文代码）token 计数合理。"""
        counter = TokenCounter()
        code_text = "def hello_world():\n    print('Hello, World!')\n    return 42"
        count = counter.count_text(code_text)
        assert count > 0
        # 代码文本 token 数应在合理范围
        assert 5 < count < 100

    def test_claude_style_text_count(self) -> None:
        """claude 风格文本（长对话）token 计数合理。"""
        counter = TokenCounter()
        dialogue = (
            "Human: Can you help me with Python?\n"
            "Assistant: Of course! What do you need help with?\n"
            "Human: I want to parse JSON.\n"
            "Assistant: You can use the json module."
        )
        count = counter.count_text(dialogue)
        assert count > 0

    def test_deepseek_style_text_count(self) -> None:
        """deepseek 风格文本（中英混合）token 计数合理。"""
        counter = TokenCounter()
        mixed_text = "请帮我实现一个 function，要求：\n1. 输入为 list[int]\n2. 返回 sum"
        count = counter.count_text(mixed_text)
        assert count > 0


class TestMessageTokenCounting:
    """消息 token 计数测试。"""

    def test_message_includes_role_overhead(self) -> None:
        """单条消息 token 计数包含 role 开销（约 4 token）。"""
        counter = TokenCounter()
        text = "hello"
        text_tokens = counter.count_text(text)
        msg = Message(role="user", content=text)
        msg_tokens = counter.count_message(msg)
        # 消息 token = role 开销 + role token + content token
        assert msg_tokens > text_tokens
        # role 开销为 4，加上 role="user" 的 token
        assert msg_tokens >= text_tokens + 4

    def test_message_dict_input(self) -> None:
        """dict 格式消息 token 计数正确。"""
        counter = TokenCounter()
        msg_dict: dict[str, Any] = {"role": "assistant", "content": "回复内容"}
        count = counter.count_message(msg_dict)
        assert count > 0

    def test_message_with_empty_content(self) -> None:
        """空 content 消息仍含 role 开销。"""
        counter = TokenCounter()
        msg = Message(role="user", content="")
        count = counter.count_message(msg)
        # 至少包含 role 开销 + role token
        assert count >= 4

    def test_message_with_none_content(self) -> None:
        """content 为 None 时不报错，仅计 role 开销。"""
        counter = TokenCounter()
        msg = Message(role="user", content=None)
        count = counter.count_message(msg)
        assert count >= 4

    def test_message_with_list_content(self) -> None:
        """list 类型 content（Anthropic content blocks）正确计数。"""
        counter = TokenCounter()
        msg = Message(
            role="assistant",
            content=[
                {"type": "text", "text": "第一段文本"},
                {"type": "text", "text": "第二段文本"},
            ],
        )
        count = counter.count_message(msg)
        assert count > 0
        # 应大于任一单独文本块的计数
        single_block_count = counter.count_text("第一段文本")
        assert count > single_block_count


class TestMultipleMessagesCounting:
    """多消息列表 token 计数测试。"""

    def test_multiple_messages_sum(self) -> None:
        """多消息列表 token 数为各消息 token 之和。"""
        counter = TokenCounter()
        messages = [
            Message(role="user", content="问题一"),
            Message(role="assistant", content="回答一"),
            Message(role="user", content="问题二"),
            Message(role="assistant", content="回答二"),
        ]
        total = counter.count_messages(messages)
        # 各消息 token 之和
        expected = sum(counter.count_message(m) for m in messages)
        assert total == expected

    def test_empty_messages_list_returns_zero(self) -> None:
        """空消息列表 token 数为 0。"""
        counter = TokenCounter()
        assert counter.count_messages([]) == 0

    def test_single_message_list(self) -> None:
        """单条消息列表 token 数等于该消息 token 数。"""
        counter = TokenCounter()
        msg = Message(role="user", content="测试内容")
        assert counter.count_messages([msg]) == counter.count_message(msg)


class TestCountTokensPolymorphic:
    """count_tokens 多态计数测试。"""

    def test_count_tokens_string(self) -> None:
        """count_tokens 对 str 直接计数。"""
        counter = TokenCounter()
        assert counter.count_tokens("hello") == counter.count_text("hello")

    def test_count_tokens_dict_as_message(self) -> None:
        """count_tokens 对 dict 视为消息计数。"""
        counter = TokenCounter()
        msg_dict: dict[str, Any] = {"role": "user", "content": "hi"}
        assert counter.count_tokens(msg_dict) == counter.count_message(msg_dict)

    def test_count_tokens_list_of_strings(self) -> None:
        """count_tokens 对字符串列表逐项计数。"""
        counter = TokenCounter()
        items = ["hello", "world"]
        total = counter.count_tokens(items)
        assert total == counter.count_text("hello") + counter.count_text("world")

    def test_count_tokens_list_of_messages(self) -> None:
        """count_tokens 对消息 dict 列表按消息计数。"""
        counter = TokenCounter()
        items: list[dict[str, Any]] = [
            {"role": "user", "content": "hi"},
            {"role": "assistant", "content": "hello"},
        ]
        total = counter.count_tokens(items)
        assert total == counter.count_message(items[0]) + counter.count_message(
            items[1]
        )

    def test_count_tokens_content_blocks(self) -> None:
        """count_tokens 对 content block 列表（无 role 键）逐项计数。"""
        counter = TokenCounter()
        blocks = [
            {"type": "text", "text": "文本块 1"},
            {"type": "text", "text": "文本块 2"},
        ]
        total = counter.count_tokens(blocks)
        assert total > 0


class TestFallbackEstimation:
    """tiktoken 不可用时的回退估算测试。"""

    def test_estimate_returns_positive(self) -> None:
        """_estimate 对非空文本返回正数。"""
        count = TokenCounter._estimate("hello world")
        assert count > 0

    def test_estimate_empty_returns_zero(self) -> None:
        """_estimate 对空文本返回 0。"""
        assert TokenCounter._estimate("") == 0

    def test_estimate_scales_with_length(self) -> None:
        """_estimate 随文本长度增加。"""
        short = TokenCounter._estimate("a" * 10)
        long = TokenCounter._estimate("a" * 1000)
        assert long > short


class TestModuleLevelFunctions:
    """模块级函数测试。"""

    def test_count_string_tokens(self) -> None:
        """count_string_tokens 使用默认计数器计数。"""
        assert count_string_tokens("hello world") == 2
        assert count_string_tokens("") == 0

    def test_count_message_tokens_dict(self) -> None:
        """count_message_tokens 对 dict 消息计数。"""
        msg: dict[str, Any] = {"role": "user", "content": "hello"}
        count = count_message_tokens(msg)
        # 含固定开销 4 + role 1 + content tokens
        assert count >= 5

    def test_count_message_tokens_with_list_content(self) -> None:
        """count_message_tokens 处理 list content。"""
        msg: dict[str, Any] = {
            "role": "assistant",
            "content": [{"type": "text", "text": "回复内容"}],
        }
        count = count_message_tokens(msg)
        assert count > 0

    def test_count_messages_tokens_sum(self) -> None:
        """count_messages_tokens 为各消息 token 之和。"""
        messages: list[dict[str, Any]] = [
            {"role": "user", "content": "hi"},
            {"role": "assistant", "content": "hello"},
        ]
        total = count_messages_tokens(messages)
        expected = sum(count_message_tokens(m) for m in messages)
        assert total == expected

    def test_count_messages_tokens_empty(self) -> None:
        """count_messages_tokens 对空列表返回 0。"""
        assert count_messages_tokens([]) == 0


class TestCountBlockTypes:
    """_count_block 方法各 block 类型测试，覆盖 tool_use/tool_result/thinking 路径。"""

    def test_count_block_none(self) -> None:
        """_count_block 对 None 返回 0。"""
        counter = TokenCounter()
        assert counter._count_block(None) == 0

    def test_count_block_string(self) -> None:
        """_count_block 对字符串直接计数。"""
        counter = TokenCounter()
        assert counter._count_block("hello") == counter.count_text("hello")

    def test_count_block_text_type(self) -> None:
        """_count_block 对 type=text 的 block 计 text 字段。"""
        counter = TokenCounter()
        block = {"type": "text", "text": "文本内容"}
        assert counter._count_block(block) == counter.count_text("文本内容")

    def test_count_block_tool_use_type(self) -> None:
        """_count_block 对 type=tool_use 的 block 计 name + input。"""
        counter = TokenCounter()
        block = {"type": "tool_use", "name": "read_file", "input": {"path": "/tmp"}}
        count = counter._count_block(block)
        assert count > 0
        # 应包含 name 和 input 的 token
        import json as _json

        expected = counter.count_text("read_file") + counter.count_text(
            _json.dumps({"path": "/tmp"})
        )
        assert count == expected

    def test_count_block_tool_result_string_content(self) -> None:
        """_count_block 对 type=tool_result 且 content 为 str 的 block 计 content。"""
        counter = TokenCounter()
        block = {"type": "tool_result", "content": "工具执行结果"}
        assert counter._count_block(block) == counter.count_text("工具执行结果")

    def test_count_block_tool_result_list_content(self) -> None:
        """_count_block 对 type=tool_result 且 content 为 list 的 block 递归计数。"""
        counter = TokenCounter()
        block = {
            "type": "tool_result",
            "content": [
                {"type": "text", "text": "结果 1"},
                {"type": "text", "text": "结果 2"},
            ],
        }
        count = counter._count_block(block)
        assert count > 0
        assert count == counter.count_text("结果 1") + counter.count_text("结果 2")

    def test_count_block_tool_result_other_content(self) -> None:
        """_count_block 对 type=tool_result 且 content 为其他类型返回 0。"""
        counter = TokenCounter()
        block = {"type": "tool_result", "content": 123}
        assert counter._count_block(block) == 0

    def test_count_block_thinking_type(self) -> None:
        """_count_block 对 type=thinking 的 block 计 thinking 字段。"""
        counter = TokenCounter()
        block = {"type": "thinking", "thinking": "思考过程内容"}
        assert counter._count_block(block) == counter.count_text("思考过程内容")

    def test_count_block_generic_dict_with_text(self) -> None:
        """_count_block 对通用 dict（含 text 字段）计 text。"""
        counter = TokenCounter()
        block = {"text": "通用文本"}
        assert counter._count_block(block) == counter.count_text("通用文本")

    def test_count_block_generic_dict_with_content(self) -> None:
        """_count_block 对通用 dict（含 content 字段）计 content。"""
        counter = TokenCounter()
        block = {"content": "内容字段"}
        assert counter._count_block(block) == counter.count_text("内容字段")

    def test_count_block_generic_dict_with_list_content(self) -> None:
        """_count_block 对通用 dict（content 为 list）递归计数。"""
        counter = TokenCounter()
        block = {"content": [{"type": "text", "text": "嵌套文本"}]}
        count = counter._count_block(block)
        assert count == counter.count_text("嵌套文本")

    def test_count_block_dict_with_type_only(self) -> None:
        """_count_block 对仅含 type 的 dict 计 type 字符串。"""
        counter = TokenCounter()
        block = {"type": "custom_type"}
        assert counter._count_block(block) == counter.count_text("custom_type")

    def test_count_block_empty_dict(self) -> None:
        """_count_block 对空 dict 返回 0。"""
        counter = TokenCounter()
        assert counter._count_block({}) == 0

    def test_count_block_other_type(self) -> None:
        """_count_block 对其他类型转字符串计数。"""
        counter = TokenCounter()
        count = counter._count_block(12345)
        assert count == counter.count_text("12345")


class TestCountTokensEdgeCases:
    """count_tokens 方法边界情况测试。"""

    def test_count_tokens_nested_list(self) -> None:
        """count_tokens 对嵌套列表递归计数。"""
        counter = TokenCounter()
        nested = [["hello", "world"], ["foo"]]
        total = counter.count_tokens(nested)
        expected = (
            counter.count_text("hello")
            + counter.count_text("world")
            + counter.count_text("foo")
        )
        assert total == expected

    def test_count_tokens_list_with_other_type(self) -> None:
        """count_tokens 对含非 str/dict/list 元素的列表转字符串计数。"""
        counter = TokenCounter()
        items = [123, 456]
        total = counter.count_tokens(items)
        assert total == counter.count_text("123") + counter.count_text("456")

    def test_count_tokens_other_type(self) -> None:
        """count_tokens 对非 str/list/dict 类型转字符串计数。"""
        counter = TokenCounter()
        assert counter.count_tokens(12345) == counter.count_text("12345")

    def test_count_tokens_int_content_in_message(self) -> None:
        """count_message 对 int content 转字符串计数。"""
        counter = TokenCounter()
        msg = Message(role="user", content=12345)
        count = counter.count_message(msg)
        assert count >= 4  # role 开销
        assert count == 4 + counter.count_text("user") + counter.count_text("12345")


class TestLRUCache:
    """LRU 缓存机制测试。"""

    def test_cache_hit_returns_same_value(self) -> None:
        """缓存命中时返回相同值。"""
        counter = TokenCounter()
        text = "缓存测试文本"
        first = counter.count_text(text)
        # 第二次应命中缓存
        assert text in counter._cache.values() or len(counter._cache) > 0
        second = counter.count_text(text)
        assert first == second

    def test_cache_key_is_sha256(self) -> None:
        """缓存键为文本 sha256 hash。"""
        import hashlib

        text = "测试哈希"
        key = TokenCounter._cache_key(text)
        expected = hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()
        assert key == expected

    def test_cache_put_and_get(self) -> None:
        """_cache_put 和 _cache_get 正确存取。"""
        counter = TokenCounter()
        counter._cache_put("key1", 42)
        assert counter._cache_get("key1") == 42

    def test_cache_get_miss_returns_none(self) -> None:
        """_cache_get 未命中返回 None。"""
        counter = TokenCounter()
        assert counter._cache_get("nonexistent") is None

    def test_cache_put_updates_existing(self) -> None:
        """_cache_put 对已存在键刷新顺序。"""
        counter = TokenCounter()
        counter._cache_put("key1", 1)
        counter._cache_put("key2", 2)
        # 再次 put key1 应刷新到末尾
        counter._cache_put("key1", 10)
        # key1 应在 key2 之后
        keys = list(counter._cache.keys())
        assert keys.index("key1") > keys.index("key2")

    def test_cache_eviction_when_exceeding_limit(self) -> None:
        """缓存超过上限时淘汰最旧条目。"""
        from codepilot.context.token_counter import _CACHE_MAX_SIZE

        counter = TokenCounter()
        # 填满缓存
        for i in range(_CACHE_MAX_SIZE + 5):
            counter._cache_put(f"key_{i}", i)
        # 缓存不应超过上限
        assert len(counter._cache) <= _CACHE_MAX_SIZE
        # 最旧的应被淘汰
        assert "key_0" not in counter._cache


class TestModuleLevelFunctionsExtended:
    """模块级函数扩展测试。"""

    def test_count_message_tokens_tool_use_block(self) -> None:
        """count_message_tokens 处理 tool_use block。"""
        msg: dict[str, Any] = {
            "role": "assistant",
            "content": [
                {"type": "tool_use", "name": "write_file", "input": {"path": "a.py"}}
            ],
        }
        count = count_message_tokens(msg)
        assert count > 0

    def test_count_message_tokens_tool_result_block(self) -> None:
        """count_message_tokens 处理 tool_result block。"""
        msg: dict[str, Any] = {
            "role": "user",
            "content": [{"type": "tool_result", "content": "文件已写入"}],
        }
        count = count_message_tokens(msg)
        assert count > 0

    def test_count_message_tokens_tool_result_list_content(self) -> None:
        """count_message_tokens 处理 tool_result list content。"""
        msg: dict[str, Any] = {
            "role": "user",
            "content": [
                {
                    "type": "tool_result",
                    "content": [{"text": "结果文本"}],
                }
            ],
        }
        count = count_message_tokens(msg)
        assert count > 0

    def test_count_message_tokens_thinking_block(self) -> None:
        """count_message_tokens 处理 thinking block。"""
        msg: dict[str, Any] = {
            "role": "assistant",
            "content": [{"type": "thinking", "thinking": "思考中..."}],
        }
        count = count_message_tokens(msg)
        assert count > 0

    def test_count_message_tokens_empty_content(self) -> None:
        """count_message_tokens 对空 content 仅计固定开销。"""
        msg: dict[str, Any] = {"role": "user", "content": ""}
        count = count_message_tokens(msg)
        # 固定开销 4 + role 1
        assert count >= 5
