// packages/cli/src/commands/mcp.ts
// MCP / 插件类命令: /mcp /connect /plugin
//
// P2-04: 实现 MCP 和插件管理命令
// - /mcp:     管理 MCP 服务器（list/connect/disconnect/tools/status）
// - /connect: 快速连接 MCP 服务器（/mcp connect 的别名）
// - /plugin:  管理插件（list/info/remove/capabilities）
//
// 从原单文件拆分（Task 6.3）：
// - mcp-mcp-cmd.ts:    /mcp 命令 + /connect 别名
// - mcp-plugin-cmd.ts: /plugin 命令
// 本文件仅聚合 mcpCommands 数组，保持公共 API 不变。

import type { SlashCommand } from './types';
import { mcpCommand, connectAliasCommand } from './mcp-mcp-cmd';
import { pluginCommand } from './mcp-plugin-cmd';

// ============================================================================
// 命令聚合（顺序: /mcp, /connect, /plugin — 与原文件一致）
// ============================================================================

export const mcpCommands: readonly SlashCommand[] = [
  mcpCommand,
  connectAliasCommand,
  pluginCommand,
];
