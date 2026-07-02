"""Provider 管理命令：/model, /provider, /providers。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from rich.table import Table

if TYPE_CHECKING:
    from codepilot.app import App


class ProviderCommands:
    """Provider 管理命令集合。"""

    def __init__(self, app: App) -> None:
        self.app = app

    async def handle_model_command(self, arg: str) -> bool:
        """处理 /model 命令。"""
        display = self.app.display
        if not arg:
            current = self.app.config.providers[self.app.config.provider].model
            display.console.print(f"[cyan]当前模型: {current}[/cyan]")
            display.console.print("[dim]用法: /model <model_name>[/dim]")
            return False

        new_prov = self.app.config.providers[self.app.config.provider].model_copy(
            update={"model": arg}
        )
        new_providers = dict(self.app.config.providers)
        new_providers[self.app.config.provider] = new_prov
        self.app.config.providers = new_providers
        self.app._recreate_provider_and_loop()
        display.console.print(f"[green]已切换模型到: {arg}[/green]")
        return False

    async def handle_provider_command(self, arg: str) -> bool:
        """处理 /provider 命令。"""
        display = self.app.display
        if not arg:
            prov = self.app.config.provider
            display.console.print(f"[cyan]当前 provider: {prov}[/cyan]")
            available = ", ".join(self.app.config.providers.keys())
            display.console.print(f"[dim]可用: {available}[/dim]")
            return False

        if arg not in self.app.config.providers:
            available = ", ".join(self.app.config.providers.keys())
            display.console.print(
                f"[bold red]不支持的 provider: {arg}（可用: {available}）[/bold red]"
            )
            return False

        self.app.config.provider = arg
        self.app._recreate_provider_and_loop()
        self.app.display.provider_name = arg
        display.console.print(f"[green]已切换 provider 到: {arg}[/green]")
        return False

    async def handle_providers_command(self, arg: str) -> bool:
        """处理 /providers 命令，显示所有已配置的 provider。"""
        table = Table(title="已配置的 Providers")
        table.add_column("名称", style="cyan")
        table.add_column("类型", style="green")
        table.add_column("Base URL", style="blue")
        table.add_column("模型", style="magenta")
        table.add_column("状态", style="yellow")

        current_provider = self.app.config.provider

        for name, pcfg in self.app.config.providers.items():
            is_active = "→ 当前" if name == current_provider else ""
            table.add_row(
                name,
                pcfg.type,
                pcfg.base_url or "(默认)",
                pcfg.model or "(默认)",
                is_active,
            )

        self.app.display.console.print(table)
        return False


__all__ = ["ProviderCommands"]
