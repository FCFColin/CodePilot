"""SQLite database layer for the Todo app."""

import sqlite3
import os
from contextlib import contextmanager
from typing import List, Optional

from .models import Todo

DEFAULT_DB_PATH = os.path.join(os.path.expanduser("~"), ".todo.db")

CREATE_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS todos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    description TEXT DEFAULT '',
    done        INTEGER DEFAULT 0,
    created_at  TEXT   NOT NULL,
    updated_at  TEXT   NOT NULL
);
"""


@contextmanager
def get_connection(db_path: str = DEFAULT_DB_PATH):
    """Yield a sqlite3 connection with row_factory set."""
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
    finally:
        conn.close()


def init_db(db_path: str = DEFAULT_DB_PATH) -> None:
    """Create the todos table if it doesn't exist."""
    with get_connection(db_path) as conn:
        conn.execute(CREATE_TABLE_SQL)
        conn.commit()


def add_todo(title: str, description: str = "", db_path: str = DEFAULT_DB_PATH) -> Todo:
    """Insert a new todo and return it."""
    now = Todo().created_at
    with get_connection(db_path) as conn:
        cursor = conn.execute(
            "INSERT INTO todos (title, description, done, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
            (title, description, now, now),
        )
        conn.commit()
        return Todo(
            id=cursor.lastrowid,
            title=title,
            description=description,
            done=False,
            created_at=now,
            updated_at=now,
        )


def list_todos(
    show_done: bool = False, db_path: str = DEFAULT_DB_PATH
) -> List[Todo]:
    """Return all todo items. If show_done is False, exclude completed ones."""
    with get_connection(db_path) as conn:
        sql = "SELECT * FROM todos"
        if not show_done:
            sql += " WHERE done = 0"
        sql += " ORDER BY id ASC"
        rows = conn.execute(sql).fetchall()
        return [Todo.from_row(dict(r)) for r in rows]


def mark_done(todo_id: int, db_path: str = DEFAULT_DB_PATH) -> Optional[Todo]:
    """Set a todo's done flag to True. Returns the updated todo or None."""
    now = Todo().created_at
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
        if row is None:
            return None
        conn.execute(
            "UPDATE todos SET done = 1, updated_at = ? WHERE id = ?", (now, todo_id)
        )
        conn.commit()
        updated = dict(row)
        updated["done"] = True
        updated["updated_at"] = now
        return Todo.from_row(updated)


def delete_todo(todo_id: int, db_path: str = DEFAULT_DB_PATH) -> bool:
    """Delete a todo by id. Returns True if a row was deleted."""
    with get_connection(db_path) as conn:
        cursor = conn.execute("DELETE FROM todos WHERE id = ?", (todo_id,))
        conn.commit()
        return cursor.rowcount > 0
