// packages/cli/src/commands/mcp.ts
// MCP / 插件类命令: /mcp /connect /plugin
//
// P2-04: 实现 MCP 和插件管理命令
// - /mcp:     管理 MCP 服务器（list/connect/disconnect/tools/status）
// - /connect: 快速连接 MCP 服务器（/mcp connect 的别名）
// - /plugin:  管理插件（list/info/remove/capabilities）

import type { SlashCommand } from './types';
import type { AppRuntime } from '../app';
import { Effect, Schema } from 'effect';
import {
  McpClientService,
  PluginService,
  PluginRegistryService,
  PluginManifestSchema,
} from '@codepilot/core';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

// ============================================================================
// 辅助: 在 app.layer 中运行 Effect 程序
// ============================================================================

async function runInLayer<A>(
  app: AppRuntime,
  program: Effect.Effect<A, unknown, never>,
  write: (text: string) => void,
  errorMsg = '操作失败',
): Promise<A | undefined> {
  try {
    return await Effect.runPromise(
      Effect.provide(program as Effect.Effect<A, never, never>, app.layer),
    );
  } catch (e) {
    write(`${errorMsg}: ${e instanceof Error ? e.message : String(e)}\n`);
    return undefined;
  }
}

// ============================================================================
// 命令定义
// ============================================================================

export const mcpCommands: readonly SlashCommand[] = [
  // ==========================================================================
  // /mcp — 管理 MCP 服务器
  // ==========================================================================
  {
    name: 'mcp',
    description: '管理 MCP 服务器',
    usage: '/mcp [list|connect <server>|disconnect <server>|tools [server]|status]',
    category: 'config',
    argDescription: '[list|connect <server>|disconnect <server>|tools [server]|status]',
    subCommands: [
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
          const serverNames = Object.keys(status.servers);

          ctx.write('🔌 MCP 服务器列表:\n');
          ctx.write('─'.repeat(60) + '\n');

          if (serverNames.length === 0) {
            ctx.write('  (无已配置的 MCP 服务器)\n');
            ctx.write('  使用 /mcp connect <server> 连接服务器\n');
          } else {
            ctx.write(`  ${'名称'.padEnd(25)} ${'状态'.padEnd(12)} 工具数\n`);
            ctx.write('─'.repeat(60) + '\n');
            for (const name of serverNames) {
              const s = status.servers[name];
              const statusIcon = s.connected ? '✓ 已连接' : '✗ 断开';
              const toolCount = s.tools.toString();
              ctx.write(`  ${name.padEnd(25)} ${statusIcon.padEnd(12)} ${toolCount}\n`);
              if (s.lastError) {
                ctx.write(`    └ 最近错误: ${s.lastError}\n`);
              }
            }
          }

          ctx.write('─'.repeat(60) + '\n');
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
    ],
    handler: async (args, ctx) => {
      const sub = args.trim().split(/\s+/)[0] || '';
      if (!sub || sub === 'list') {
        // 默认行为: list
        const listCmd = mcpCommands[0].subCommands?.[0];
        if (listCmd) {
          await listCmd.handler('', ctx);
        }
      } else {
        ctx.write(`未知子命令: ${sub}\n`);
        ctx.write('用法: /mcp [list|connect <server>|disconnect <server>|tools [server]|status]\n');
      }
    },
  },

  // ==========================================================================
  // /connect — 快速连接 MCP 服务器 (/mcp connect 的别名)
  // ==========================================================================
  {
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
      const connectCmd = mcpCommands[0].subCommands?.[1];
      if (connectCmd) {
        await connectCmd.handler(name, ctx);
      }
    },
  },

  // ==========================================================================
  // /plugin — 管理插件
  // ==========================================================================
  {
    name: 'plugin',
    description: '管理插件',
    usage: '/plugin [list|install <name>|info <name>|remove <name>|capabilities <name>]',
    category: 'config',
    argDescription: '[list|install <name>|info <name>|remove <name>|capabilities <name>]',
    subCommands: [
      {
        name: 'list',
        description: '列出已安装插件',
        handler: async (_args, ctx) => {
          const result = await runInLayer(
            ctx.app,
            Effect.gen(function* () {
              const regOpt = yield* Effect.serviceOption(PluginRegistryService);
              if (regOpt._tag === 'None') {
                return { available: false as const };
              }
              const plugins = yield* regOpt.value
                .list()
                .pipe(Effect.catchAll(() => Effect.succeed([] as const)));
              return { available: true as const, plugins };
            }),
            ctx.write,
            '获取插件列表失败',
          );
          if (!result) return;

          if (!result.available) {
            ctx.write('⚠ 插件注册服务未装配\n');
            return;
          }

          const plugins = result.plugins;
          ctx.write(`📦 插件列表 (${plugins.length}):\n`);
          ctx.write('─'.repeat(70) + '\n');

          if (plugins.length === 0) {
            ctx.write('  (无已注册插件)\n');
          } else {
            ctx.write(`  ${'名称'.padEnd(25)} ${'版本'.padEnd(10)} ${'状态'.padEnd(10)} 描述\n`);
            ctx.write('─'.repeat(70) + '\n');
            for (const p of plugins) {
              const status = p.isLoaded ? '✓ 已加载' : '○ 未加载';
              const desc =
                p.manifest.description.length > 30
                  ? p.manifest.description.slice(0, 30) + '...'
                  : p.manifest.description;
              ctx.write(
                `  ${p.manifest.name.padEnd(25)} ${p.manifest.version.padEnd(10)} ${status.padEnd(10)} ${desc}\n`,
              );
            }
          }
          ctx.write('─'.repeat(70) + '\n');
        },
      },
      {
        name: 'install',
        description: '安装指定插件',
        argDescription: '<path>',
        handler: async (args, ctx) => {
          const path = args.trim();
          if (!path) {
            ctx.write('用法: /plugin install <path>\n');
            return;
          }

          const result = await runInLayer(
            ctx.app,
            Effect.gen(function* () {
              const manifestPath = join(path, 'plugin.json');
              let content: string;
              try {
                content = yield* Effect.promise(() => readFile(manifestPath, 'utf-8'));
              } catch {
                try {
                  content = yield* Effect.promise(() =>
                    readFile(join(path, 'manifest.json'), 'utf-8'),
                  );
                } catch {
                  return {
                    ok: false as const,
                    error: `未找到 plugin.json 或 manifest.json: ${path}`,
                  };
                }
              }

              let parsed: Record<string, unknown>;
              try {
                parsed = JSON.parse(content);
              } catch (e) {
                return {
                  ok: false as const,
                  error: `JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
                };
              }

              const manifest = yield* Schema.decodeUnknown(PluginManifestSchema)(parsed);

              const pluginOpt = yield* Effect.serviceOption(PluginService);
              if (pluginOpt._tag === 'Some') {
                yield* pluginOpt.value.load(manifest);
                return { ok: true as const, name: manifest.name };
              }

              const regOpt = yield* Effect.serviceOption(PluginRegistryService);
              if (regOpt._tag === 'None') {
                return { ok: false as const, error: '插件服务未装配' };
              }
              yield* regOpt.value.register(manifest);
              return { ok: true as const, name: manifest.name };
            }),
            ctx.write,
            '安装插件失败',
          );

          if (!result) return;

          if (result.ok) {
            ctx.write(`✓ 插件 ${result.name} 安装成功\n`);
          } else {
            ctx.write(`✗ ${result.error}\n`);
          }
        },
      },
      {
        name: 'info',
        description: '显示指定插件的详细信息',
        argDescription: '<name>',
        handler: async (args, ctx) => {
          const name = args.trim();
          if (!name) {
            ctx.write('用法: /plugin info <name>\n');
            return;
          }

          const result = await runInLayer(
            ctx.app,
            Effect.gen(function* () {
              const regOpt = yield* Effect.serviceOption(PluginRegistryService);
              if (regOpt._tag === 'None') {
                return { available: false as const };
              }
              const instance = yield* regOpt.value
                .get(name)
                .pipe(Effect.catchAll(() => Effect.succeed(null)));
              return { available: true as const, instance };
            }),
            ctx.write,
            '获取插件信息失败',
          );
          if (!result) return;

          if (!result.available) {
            ctx.write('⚠ 插件注册服务未装配\n');
            return;
          }

          if (!result.instance) {
            ctx.write(`✗ 未找到插件: ${name}\n`);
            return;
          }

          const p = result.instance;
          ctx.write('📦 插件详情:\n');
          ctx.write('─'.repeat(50) + '\n');
          ctx.write(`  名称:     ${p.manifest.name}\n`);
          ctx.write(`  版本:     ${p.manifest.version}\n`);
          ctx.write(`  描述:     ${p.manifest.description}\n`);
          ctx.write(`  状态:     ${p.isLoaded ? '✓ 已加载' : '○ 未加载'}\n`);
          ctx.write(`  入口:     ${p.manifest.entry_point || '(未指定)'}\n`);
          if (p.manifest.provider_ids.length > 0) {
            ctx.write(`  Provider: ${p.manifest.provider_ids.join(', ')}\n`);
          }
          if (p.manifest.model_ids.length > 0) {
            ctx.write(`  Models:   ${p.manifest.model_ids.join(', ')}\n`);
          }
          ctx.write(`  导入超时: ${p.manifest.import_timeout_ms}ms\n`);
          ctx.write(`  Hook超时: ${p.manifest.hook_timeout_ms}ms\n`);
          ctx.write('─'.repeat(50) + '\n');
        },
      },
      {
        name: 'remove',
        description: '移除已注册插件',
        argDescription: '<name>',
        handler: async (args, ctx) => {
          const name = args.trim();
          if (!name) {
            ctx.write('用法: /plugin remove <name>\n');
            return;
          }

          const result = await runInLayer(
            ctx.app,
            Effect.gen(function* () {
              const regOpt = yield* Effect.serviceOption(PluginRegistryService);
              if (regOpt._tag === 'None') {
                return { available: false as const };
              }
              const ok = yield* regOpt.value
                .unregister(name)
                .pipe(Effect.catchAll(() => Effect.succeed(false)));
              return { available: true as const, removed: ok };
            }),
            ctx.write,
            '移除插件失败',
          );
          if (!result) return;

          if (!result.available) {
            ctx.write('⚠ 插件注册服务未装配\n');
            return;
          }

          if (result.removed) {
            ctx.write(`✓ 已移除插件: ${name}\n`);
          } else {
            ctx.write(`✗ 移除失败: ${name}（可能未注册）\n`);
          }
        },
      },
      {
        name: 'capabilities',
        description: '显示插件能力声明',
        argDescription: '<name>',
        handler: async (args, ctx) => {
          const name = args.trim();
          if (!name) {
            ctx.write('用法: /plugin capabilities <name>\n');
            return;
          }

          const result = await runInLayer(
            ctx.app,
            Effect.gen(function* () {
              const regOpt = yield* Effect.serviceOption(PluginRegistryService);
              if (regOpt._tag === 'None') {
                return { available: false as const };
              }
              const instance = yield* regOpt.value
                .get(name)
                .pipe(Effect.catchAll(() => Effect.succeed(null)));
              return { available: true as const, instance };
            }),
            ctx.write,
            '获取插件能力失败',
          );
          if (!result) return;

          if (!result.available) {
            ctx.write('⚠ 插件注册服务未装配\n');
            return;
          }

          if (!result.instance) {
            ctx.write(`✗ 未找到插件: ${name}\n`);
            return;
          }

          const caps = result.instance.manifest.capabilities;
          ctx.write(`🔌 插件能力: ${name}\n`);
          ctx.write('─'.repeat(50) + '\n');
          const capList: Array<[string, boolean]> = [
            ['pre_tool_use', caps.pre_tool_use],
            ['post_tool_use', caps.post_tool_use],
            ['pre_compact', caps.pre_compact],
            ['post_compact', caps.post_compact],
            ['session_start', caps.session_start],
            ['session_end', caps.session_end],
            ['transform_messages', caps.transform_messages],
            ['transform_tools', caps.transform_tools],
            ['transform_system_prompt', caps.transform_system_prompt],
          ];
          for (const [cap, enabled] of capList) {
            ctx.write(`  ${enabled ? '✓' : '✗'} ${cap}\n`);
          }
          ctx.write('─'.repeat(50) + '\n');
        },
      },
    ],
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/);
      if (parts.length === 0 || parts[0] === '') {
        // 默认: list
        const listCmd = mcpCommands[2].subCommands?.[0];
        if (listCmd) {
          await listCmd.handler('', ctx);
        }
      } else if (parts[0] === 'list') {
        const listCmd = mcpCommands[2].subCommands?.[0];
        if (listCmd) await listCmd.handler('', ctx);
      } else if (parts[0] === 'install' && parts[1]) {
        const installCmd = mcpCommands[2].subCommands?.[1];
        if (installCmd) installCmd.handler(parts.slice(1).join(' '), ctx);
      } else if (parts[0] === 'info' && parts[1]) {
        const infoCmd = mcpCommands[2].subCommands?.[2];
        if (infoCmd) await infoCmd.handler(parts.slice(1).join(' '), ctx);
      } else if (parts[0] === 'remove' && parts[1]) {
        const removeCmd = mcpCommands[2].subCommands?.[3];
        if (removeCmd) await removeCmd.handler(parts.slice(1).join(' '), ctx);
      } else if (parts[0] === 'capabilities' && parts[1]) {
        const capCmd = mcpCommands[2].subCommands?.[4];
        if (capCmd) await capCmd.handler(parts.slice(1).join(' '), ctx);
      } else {
        ctx.write(
          '用法: /plugin [list|install <name>|info <name>|remove <name>|capabilities <name>]\n',
        );
      }
    },
  },
];
