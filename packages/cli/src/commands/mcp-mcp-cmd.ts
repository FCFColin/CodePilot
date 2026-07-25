// packages/cli/src/commands/mcp-mcp-cmd.ts
// /mcp 子命令（list/connect/disconnect/tools/status）+ /connect 别名
//
// 从 mcp.ts 拆分（Task 6.3）：按子命令组分离，公共 API mcpCommands 不变。

import type { SlashCommand, SubCommand } from './types';
import { Effect } from 'effect';
import { McpClientService } from '@codepilot/core';
import { runInLayer } from './_shared';

// ============================================================================
// /mcp 子命令定义
// ============================================================================

const mcpSubCommands: readonly SubCommand[] = [
  {
    name: 'list',
    description: '列出所有 MCP 服务器及连接状态',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const mcpOpt = yield* Effect.serviceOption(McpClientService);
          if (mcpOpt._tag === 'None') {
            return { available: false as const };
          }
          const status = yield* mcpOpt.value.getStatus();
          // P3-B-3: 实时健康探测 (可达性 + 延迟)
          const health = yield* mcpOpt.value.healthCheck();
          return { available: true as const, status, health };
        }),
        ctx.write,
        '获取 MCP 状态失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ MCP 服务未装配\n');
        return;
      }

      const status = result.status;
      const health = result.health;
      const serverNames = Object.keys(status.servers);

      ctx.write('🔌 MCP 服务器列表:\n');
      ctx.write('─'.repeat(70) + '\n');

      if (serverNames.length === 0) {
        ctx.write('  (无已配置的 MCP 服务器)\n');
        ctx.write('  使用 /mcp connect <server> 连接服务器\n');
      } else {
        ctx.write(`  ${'名称'.padEnd(22)} ${'连接'.padEnd(10)} ${'健康'.padEnd(10)} 延迟    工具数\n`);
        ctx.write('─'.repeat(70) + '\n');
        for (const name of serverNames) {
          const s = status.servers[name];
          const connIcon = s.connected ? '✓ 已连接' : '✗ 断开';
          const h = health.servers[name];
          const healthIcon = h?.reachable ? '● 可达' : '○ 不可达';
          const latency = h?.latencyMs != null ? `${h.latencyMs}ms` : '-';
          const toolCount = s.tools.toString();
          ctx.write(
            `  ${name.padEnd(22)} ${connIcon.padEnd(10)} ${healthIcon.padEnd(10)} ${latency.padEnd(7)} ${toolCount}\n`,
          );
          // 优先显示健康探测错误 (实时)，其次显示连接错误
          const err = h?.lastError ?? s.lastError;
          if (err) {
            ctx.write(`    └ 错误: ${err}\n`);
          }
        }
      }

      ctx.write('─'.repeat(70) + '\n');
      ctx.write(`  总体状态: ${status.connected ? '已连接' : '未连接'}\n`);
    },
  },
  {
    name: 'connect',
    description: '连接到指定 MCP 服务器',
    argDescription: '<server>',
    handler: async (args, ctx) => {
      const name = args.trim();
      if (!name) {
        ctx.write('用法: /mcp connect <server>\n');
        return;
      }

      ctx.write(`▶ 正在连接 MCP 服务器 ${name}...\n`);
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const mcpOpt = yield* Effect.serviceOption(McpClientService);
          if (mcpOpt._tag === 'None') {
            return { available: false as const };
          }
          const tools = yield* mcpOpt.value.reconnect(name).pipe(
            Effect.map(() => true),
            Effect.catchAll(() => Effect.succeed(false)),
          );
          return { available: true as const, connected: tools };
        }),
        ctx.write,
        '连接 MCP 服务器失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ MCP 服务未装配\n');
        return;
      }

      if (result.connected) {
        ctx.write(`✓ 已连接到 ${name}\n`);
      } else {
        ctx.write(`✗ 连接 ${name} 失败\n`);
      }
    },
  },
  {
    name: 'disconnect',
    description: '断开与指定 MCP 服务器的连接',
    argDescription: '<server>',
    handler: async (args, ctx) => {
      const name = args.trim();
      if (!name) {
        ctx.write('用法: /mcp disconnect <server>\n');
        return;
      }

      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const mcpOpt = yield* Effect.serviceOption(McpClientService);
          if (mcpOpt._tag === 'None') {
            return { available: false as const };
          }
          const ok = yield* mcpOpt.value
            .disconnect(name)
            .pipe(Effect.catchAll(() => Effect.succeed(false)));
          return { available: true as const, disconnected: ok };
        }),
        ctx.write,
        '断开 MCP 服务器失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ MCP 服务未装配\n');
        return;
      }

      if (result.disconnected) {
        ctx.write(`✓ 已断开 ${name}\n`);
      } else {
        ctx.write(`✗ 断开 ${name} 失败（可能未连接）\n`);
      }
    },
  },
  {
    name: 'tools',
    description: '列出 MCP 服务器提供的工具',
    argDescription: '[server]',
    handler: async (args, ctx) => {
      const serverName = args.trim();

      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const mcpOpt = yield* Effect.serviceOption(McpClientService);
          if (mcpOpt._tag === 'None') {
            return { available: false as const };
          }
          const tools = yield* mcpOpt.value.listAllTools();
          return { available: true as const, tools };
        }),
        ctx.write,
        '获取 MCP 工具列表失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ MCP 服务未装配\n');
        return;
      }

      const tools = serverName
        ? result.tools.filter((t) => t.server === serverName)
        : result.tools;

      if (tools.length === 0) {
        ctx.write(
          serverName
            ? `○ MCP 服务器 ${serverName} 无可用工具（可能未连接）\n`
            : '○ 当前无可用 MCP 工具\n',
        );
        return;
      }

      ctx.write(`🔧 MCP 工具列表 (${tools.length}):\n`);
      ctx.write('─'.repeat(70) + '\n');
      for (const t of tools) {
        ctx.write(`  ${t.name}\n`);
        ctx.write(`    服务器: ${t.server}\n`);
        if (t.description) {
          const desc =
            t.description.length > 60 ? t.description.slice(0, 60) + '...' : t.description;
          ctx.write(`    描述: ${desc}\n`);
        }
      }
      ctx.write('─'.repeat(70) + '\n');
    },
  },
  {
    name: 'status',
    description: '显示 MCP 客户端总体状态',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const mcpOpt = yield* Effect.serviceOption(McpClientService);
          if (mcpOpt._tag === 'None') {
            return { available: false as const };
          }
          const status = yield* mcpOpt.value.getStatus();
          return { available: true as const, status };
        }),
        ctx.write,
        '获取 MCP 状态失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ MCP 服务未装配\n');
        return;
      }

      const status = result.status;
      ctx.write('📊 MCP 客户端状态:\n');
      ctx.write('─'.repeat(50) + '\n');
      ctx.write(`  总体连接: ${status.connected ? '✓ 已连接' : '✗ 未连接'}\n`);
      const serverNames = Object.keys(status.servers);
      ctx.write(`  服务器数: ${serverNames.length}\n`);

      let totalTools = 0;
      let connectedCount = 0;
      for (const name of serverNames) {
        const s = status.servers[name];
        if (s.connected) connectedCount++;
        totalTools += s.tools;
      }
      ctx.write(`  已连接:   ${connectedCount}/${serverNames.length}\n`);
      ctx.write(`  工具总数: ${totalTools}\n`);
      ctx.write('─'.repeat(50) + '\n');
    },
  },
];

// ============================================================================
// /mcp — 管理 MCP 服务器
// ============================================================================

export const mcpCommand: SlashCommand = {
  name: 'mcp',
  description: '管理 MCP 服务器',
  usage: '/mcp [list|connect <server>|disconnect <server>|tools [server]|status]',
  category: 'config',
  argDescription: '[list|connect <server>|disconnect <server>|tools [server]|status]',
  subCommands: mcpSubCommands,
  handler: async (args, ctx) => {
    const sub = args.trim().split(/\s+/)[0] || '';
    if (!sub || sub === 'list') {
      // 默认行为: list
      const listCmd = mcpSubCommands[0];
      if (listCmd) {
        await listCmd.handler('', ctx);
      }
    } else {
      ctx.write(`未知子命令: ${sub}\n`);
      ctx.write('用法: /mcp [list|connect <server>|disconnect <server>|tools [server]|status]\n');
    }
  },
};

// ============================================================================
// /connect — 快速连接 MCP 服务器 (/mcp connect 的别名)
// ============================================================================

export const connectAliasCommand: SlashCommand = {
  name: 'connect',
  description: '连接到 MCP 服务器',
  usage: '/connect <server-name>',
  category: 'config',
  argDescription: '<server-name>',
  visible: false,
  handler: async (args, ctx) => {
    const name = args.trim();
    if (!name) {
      ctx.write('用法: /connect <server-name>\n');
      return;
    }
    // 委托给 /mcp connect
    const connectCmd = mcpSubCommands[1];
    if (connectCmd) {
      await connectCmd.handler(name, ctx);
    }
  },
};
