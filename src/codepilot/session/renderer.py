from typing import Protocol, runtime_checkable


@runtime_checkable
class Renderer(Protocol):
    """会话渲染器协议。

    实现者提供 format_name 标识格式，render 将 SessionRecord 渲染为字符串。
    """

    @property
    def format_name(self) -> str:
        """格式标识，如 'markdown', 'json', 'html'。"""
        ...

    def render(self, record: dict) -> str:
        """将会话记录渲染为字符串。"""
        ...
