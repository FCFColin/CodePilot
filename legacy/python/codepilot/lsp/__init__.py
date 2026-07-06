"""LSP 集成子包。

提供 LSPManager（多语言 LSP 客户端管理）和诊断注册表。
使用 multilspy 作为可选依赖，不可用时降级到 diagnose 工具。
"""

from codepilot.lsp.manager import LSPManager

__all__ = ["LSPManager"]
