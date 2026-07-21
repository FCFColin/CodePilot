// packages/cli/src/commands/skill.ts
// 技能类命令: /skills

import type { SlashCommand } from './types';

export const skillCommands: readonly SlashCommand[] = [
  {
    name: 'skills',
    description: '管理已注册的技能/工具',
    usage: '/skills [list|search <query>|<name>]',
    category: 'config',
    argDescription: '[list|search <query>|<name>]',
    aliases: ['skill'],
    subCommands: [
      {
        name: 'list',
        description: '列出所有已注册的技能/工具',
        handler: (_args, ctx) => {
          const tools = ctx.app.toolRegistry.list();
          ctx.write(`🛠 已注册工具 (${tools.length}):\n`);
          for (const t of tools) {
            ctx.write(`  ${t.name} — ${t.description}\n`);
          }
        },
      },
      {
        name: 'search',
        description: '搜索已注册的技能/工具',
        argDescription: '<query>',
        handler: (args, ctx) => {
          const query = args.trim().toLowerCase();
          if (!query) {
            ctx.write('用法: /skills search <query>\n');
            return;
          }
          const tools = ctx.app.toolRegistry.list();
          const filtered = tools.filter(
            (t) =>
              t.name.toLowerCase().includes(query) || t.description.toLowerCase().includes(query),
          );
          ctx.write(`🛠 搜索结果 (${filtered.length}):\n`);
          for (const t of filtered) {
            ctx.write(`  ${t.name} — ${t.description}\n`);
          }
        },
      },
    ],
    handler: (args, ctx) => {
      const sub = args.trim();
      if (!sub || sub === 'list') {
        const tools = ctx.app.toolRegistry.list();
        ctx.write(`🛠 已注册工具 (${tools.length}):\n`);
        for (const t of tools) {
          ctx.write(`  ${t.name} — ${t.description}\n`);
        }
      } else {
        const tool = ctx.app.toolRegistry.get(sub);
        if (tool) {
          ctx.write(`🛠 ${tool.name} — ${tool.description}\n`);
        } else {
          ctx.write(`未找到工具: ${sub}\n`);
        }
      }
    },
  },
];
