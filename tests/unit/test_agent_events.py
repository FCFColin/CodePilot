from __future__ import annotations

from codepilot.agent.events import UIEventService


class _MockCallback:
    def __init__(self) -> None:
        self.calls = []

    async def on_text_delta(self, text: str) -> None:
        self.calls.append(("on_text_delta", text))

    async def on_error(self, error: str) -> None:
        self.calls.append(("on_error", error))

    async def on_tool_call(self, name: str, arguments: dict) -> None:
        self.calls.append(("on_tool_call", name))

    async def on_tool_result(self, name: str, result: str, success: bool) -> None:
        self.calls.append(("on_tool_result", name, success))

    async def on_usage(self, input_tokens: int, output_tokens: int) -> None:
        self.calls.append(("on_usage", input_tokens, output_tokens))

    async def on_thinking_delta(self, text: str) -> None:
        self.calls.append(("on_thinking_delta", text))

    async def on_turn_end(self) -> None:
        self.calls.append(("on_turn_end",))


class TestUIEventService:
    async def test_no_callback_does_nothing(self) -> None:
        svc = UIEventService()
        await svc.emit_text_delta("text")
        await svc.emit_error("err")
        await svc.emit_turn_end()

    async def test_emit_text_delta(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_text_delta("hello")
        assert cb.calls == [("on_text_delta", "hello")]

    async def test_emit_thinking_delta(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_thinking_delta("thinking...")
        assert cb.calls == [("on_thinking_delta", "thinking...")]

    async def test_emit_error(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_error("error msg")
        assert cb.calls == [("on_error", "error msg")]

    async def test_emit_tool_call(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_tool_call("read_file", {"path": "x"})
        assert cb.calls == [("on_tool_call", "read_file")]

    async def test_emit_tool_result(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_tool_result("read_file", "content", True)
        assert cb.calls == [("on_tool_result", "read_file", True)]

    async def test_emit_usage(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_usage(100, 50)
        assert cb.calls == [("on_usage", 100, 50)]

    async def test_emit_turn_end(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_turn_end()
        assert cb.calls == [("on_turn_end",)]

    async def test_callback_exception_does_not_propagate(self) -> None:
        class ErrorCallback:
            async def on_text_delta(self, text: str) -> None:
                raise RuntimeError("callback error")

        svc = UIEventService(ErrorCallback())
        await svc.emit_text_delta("text")  # should not raise

    async def test_multiple_events_in_order(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        await svc.emit_text_delta("a")
        await svc.emit_text_delta("b")
        await svc.emit_turn_end()
        assert cb.calls == [
            ("on_text_delta", "a"),
            ("on_text_delta", "b"),
            ("on_turn_end",),
        ]

    def test_ui_callback_property(self) -> None:
        cb = _MockCallback()
        svc = UIEventService(cb)
        assert svc.ui_callback is cb

    def test_ui_callback_setter(self) -> None:
        cb1 = _MockCallback()
        cb2 = _MockCallback()
        svc = UIEventService(cb1)
        svc.ui_callback = cb2
        assert svc.ui_callback is cb2
