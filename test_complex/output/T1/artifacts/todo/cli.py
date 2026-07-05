"""CLI entry point for the Todo manager."""

import os
import click

from .database import init_db, add_todo, list_todos, mark_done, delete_todo, DEFAULT_DB_PATH
from .utils import format_todo, print_table


@click.group()
@click.option("--db", default=None, help="Path to the SQLite database file.")
@click.version_option(version="1.0.0", prog_name="todo")
def cli(db):
    """📋 A simple command-line todo manager."""
    # Make db_path available to subcommands via context.
    ctx = click.get_current_context()
    ctx.obj = {"db_path": db or DEFAULT_DB_PATH}
    # Ensure the database is initialized on every invocation.
    init_db(ctx.obj["db_path"])


@cli.command()
@click.argument("title", required=True)
@click.option("-d", "--description", default="", help="Optional description.")
@click.pass_context
def add(ctx, title, description):
    """Add a new todo item.

    TITLE: The title of the todo.
    """
    db_path = ctx.obj["db_path"]
    todo = add_todo(title, description, db_path)
    click.echo(f"✅ Added: {todo}")


@cli.command("list")
@click.option("--all", "-a", is_flag=True, default=False, help="Show completed todos as well.")
@click.pass_context
def cmd_list(ctx, all):
    """List all pending (or all) todo items."""
    db_path = ctx.obj["db_path"]
    todos = list_todos(show_done=all, db_path=db_path)

    if not todos:
        click.echo("📭 No todos found.")
        return

    click.echo(f"{'ID':<4} {'Status':<8} {'Title':<30} {'Description'}")
    click.echo("-" * 70)
    for t in todos:
        status = "done" if t.done else "pending"
        desc = t.description[:25] + "..." if len(t.description) > 25 else t.description
        click.echo(f"{t.id:<4} {status:<8} {t.title:<30} {desc}")

    click.echo(f"\n📊 Total: {len(todos)} todo(s)")


@cli.command()
@click.argument("todo_id", type=int)
@click.pass_context
def done(ctx, todo_id):
    """Mark a todo as completed by its ID."""
    db_path = ctx.obj["db_path"]
    todo = mark_done(todo_id, db_path)

    if todo is None:
        click.echo(f"❌ Todo with ID {todo_id} not found.")
        return

    click.echo(f"✅ Completed: {todo}")


@cli.command()
@click.argument("todo_id", type=int)
@click.pass_context
def delete(ctx, todo_id):
    """Delete a todo by its ID."""
    db_path = ctx.obj["db_path"]
    deleted = delete_todo(todo_id, db_path)

    if not deleted:
        click.echo(f"❌ Todo with ID {todo_id} not found.")
        return

    click.echo(f"🗑️  Deleted todo #{todo_id}")


if __name__ == "__main__":
    cli()
