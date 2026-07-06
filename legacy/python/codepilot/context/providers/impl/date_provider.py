from __future__ import annotations

from datetime import date

from codepilot.context.providers.base import ContextProvider


class DateProvider:
    """提供当前日期信息。"""

    name = "date"
    description = "Current date and time"

    def __init__(self, timezone: str = "UTC+8") -> None:
        self._timezone = timezone
        self._cached: str | None = None
        self._cached_date: date | None = None

    async def get_content(self) -> str:
        today = date.today()
        if self._cached is not None and self._cached_date == today:
            return self._cached
        self._cached_date = today
        self._cached = f"Current date: {today.isoformat()} ({self._timezone})"
        return self._cached

    async def should_refresh(self) -> bool:
        return True  # 每次调用都检查是否跨天
