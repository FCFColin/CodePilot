// packages/cli/src/commands/mcp-plugin-cmd.ts
// /plugin 子命令（list/install/info/remove/capabilities）
//
// 从 mcp.ts 拆分（Task 6.3）：按子命令组分离，公共 API mcpCommands 不变。

import type { SlashCommand, SubCommand } from './types';
import { Effect, Schema } from 'effect';
import {
  PluginService,
  PluginRegistryService,
  PluginManifestSchema,
} from '@codepilot/core';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { runInLayer } from './_shared';

// ============================================================================
// /plugin 子命令定义
// ============================================================================

const pluginSubCommands: readonly SubCommand[] = [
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
];

// ============================================================================
// /plugin — 管理插件
// ============================================================================

export const pluginCommand: SlashCommand = {
  name: 'plugin',
  description: '管理插件',
  usage: '/plugin [list|install <name>|info <name>|remove <name>|capabilities <name>]',
  category: 'config',
  argDescription: '[list|install <name>|info <name>|remove <name>|capabilities <name>]',
  subCommands: pluginSubCommands,
  handler: async (args, ctx) => {
    const parts = args.trim().split(/\s+/);
    if (parts.length === 0 || parts[0] === '') {
      // 默认: list
      const listCmd = pluginSubCommands[0];
      if (listCmd) {
        await listCmd.handler('', ctx);
      }
    } else if (parts[0] === 'list') {
      const listCmd = pluginSubCommands[0];
      if (listCmd) await listCmd.handler('', ctx);
    } else if (parts[0] === 'install' && parts[1]) {
      const installCmd = pluginSubCommands[1];
      if (installCmd) installCmd.handler(parts.slice(1).join(' '), ctx);
    } else if (parts[0] === 'info' && parts[1]) {
      const infoCmd = pluginSubCommands[2];
      if (infoCmd) await infoCmd.handler(parts.slice(1).join(' '), ctx);
    } else if (parts[0] === 'remove' && parts[1]) {
      const removeCmd = pluginSubCommands[3];
      if (removeCmd) await removeCmd.handler(parts.slice(1).join(' '), ctx);
    } else if (parts[0] === 'capabilities' && parts[1]) {
      const capCmd = pluginSubCommands[4];
      if (capCmd) await capCmd.handler(parts.slice(1).join(' '), ctx);
    } else {
      ctx.write(
        '用法: /plugin [list|install <name>|info <name>|remove <name>|capabilities <name>]\n',
      );
    }
  },
};
