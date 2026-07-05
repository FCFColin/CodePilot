"""Todo data model."""

from dataclasses import dataclass, field, asdict
from datetime import datetime
from typing import Optional


@dataclass
class Todo:
    """Represents a single todo item."""

    id: Optional[int] = None
    title: str = ""
    description: str = ""
    done: bool = False
    created_at: str = field(default_factory=lambda: datetime.now().isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now().isoformat())

    @classmethod
    def from_row(cls, row: dict) -> "Todo":
        """Create a Todo instance from a database row dict."""
        return cls(**row)

    def to_dict(self) -> dict:
        """Return a dict representation."""
        return asdict(self)

    def __str__(self) -> str:
        status = "✅" if self.done else "⬜"
        return f"[{self.id}] {status} {self.title}"
