"""Utility helpers for the Todo CLI."""

from datetime import datetime


def format_timestamp(ts: str) -> str:
    """Format an ISO timestamp into a human-readable string."""
    try:
        dt = datetime.fromisoformat(ts)
        return dt.strftime("%Y-%m-%d %H:%M:%S")
    except (ValueError, TypeError):
        return ts or "N/A"


def format_todo(todo, show_id: bool = True, show_description: bool = True) -> str:
    """Return a nicely formatted string for a single todo."""
    status = "✅" if todo.done else "⬜"
    line = f"[{todo.id}] {status} {todo.title}"
    if show_description and todo.description:
        line += f"\n    📝 {todo.description}"
    line += f"\n    🕐 created: {format_timestamp(todo.created_at)}"
    if todo.done:
        line += f" | completed: {format_timestamp(todo.updated_at)}"
    return line


def print_table(headers: list, rows: list, widths: list = None) -> None:
    """Print a simple text table without any external dependencies."""
    if not rows and not headers:
        return
    if widths is None:
        widths = [max(len(str(h)), *(len(str(r[i])) for r in rows)) for i, h in enumerate(headers)]
    header_line = "  ".join(h.ljust(w) for h, w in zip(headers, widths))
    print(header_line)
    print("-" * len(header_line))
    for row in rows:
        print("  ".join(str(cell).ljust(w) for cell, w in zip(row, widths)))
