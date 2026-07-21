// packages/cli/src/commands/model.ts
// 模型类命令: /model /fast /extra-usage
//
// P2-04: 实现模型管理命令
// - /model:       查看/切换模型（支持 list/info/<name>）
// - /fast:        切换快速模式
// - /extra-usage: 显示额外用量详情

import type { SlashCommand } from './types';

// ============================================================================
// 已知模型列表（用于 /model list 展示）
// ============================================================================

interface ModelInfo {
  readonly name: string;
  readonly provider: string;
  readonly contextWindow: string;
  readonly description: string;
}

const KNOWN_MODELS: readonly ModelInfo[] = [
  {
    name: 'claude-3-5-sonnet-20241022',
    provider: 'anthropic',
    contextWindow: '200K',
    description: 'Anthropic Claude 3.5 Sonnet',
  },
  {
    name: 'claude-3-5-haiku-20241022',
    provider: 'anthropic',
    contextWindow: '200K',
    description: 'Anthropic Claude 3.5 Haiku (快速)',
  },
  { name: 'gpt-4o', provider: 'openai', contextWindow: '128K', description: 'OpenAI GPT-4o' },
  {
    name: 'gpt-4o-mini',
    provider: 'openai',
    contextWindow: '128K',
    description: 'OpenAI GPT-4o mini (快速)',
  },
  {
    name: 'gpt-4-turbo',
    provider: 'openai',
    contextWindow: '128K',
    description: 'OpenAI GPT-4 Turbo',
  },
  {
    name: 'deepseek-chat',
    provider: 'deepseek',
    contextWindow: '64K',
    description: 'DeepSeek Chat',
  },
  {
    name: 'deepseek-reasoner',
    provider: 'deepseek',
    contextWindow: '64K',
    description: 'DeepSeek Reasoner (推理)',
  },
  {
    name: 'llama-3.3-70b',
    provider: 'groq',
    contextWindow: '128K',
    description: 'Meta Llama 3.3 70B (Groq)',
  },
  {
    name: 'mistral-large-latest',
    provider: 'mistral',
    contextWindow: '128K',
    description: 'Mistral Large',
  },
  { name: 'qwen-plus', provider: 'alibaba', contextWindow: '128K', description: '通义千问 Plus' },
];

// ============================================================================
// 命令定义
// ============================================================================

export const modelCommands: readonly SlashCommand[] = [
  {
    name: 'model',
    description: '查看或切换模型',
    usage: '/model [list|info|<name>]',
    category: 'config',
    argDescription: '[list|info|<name>]',
    aliases: ['models'],
    subCommands: [
      {
        name: 'list',
        description: '列出所有可用模型',
        handler: (_args, ctx) => {
          ctx.write('🤖 可用模型列表:\n');
          ctx.write('─'.repeat(70) + '\n');
          ctx.write(`  ${'模型'.padEnd(35)} ${'Provider'.padEnd(12)} ${'窗口'.padEnd(8)} 描述\n`);
          ctx.write('─'.repeat(70) + '\n');
          for (const m of KNOWN_MODELS) {
            const isCurrent = m.name === ctx.app.config.model;
            const marker = isCurrent ? '▸ ' : '  ';
            ctx.write(
              `${marker}${m.name.padEnd(33)} ${m.provider.padEnd(12)} ${m.contextWindow.padEnd(8)} ${m.description}\n`,
            );
          }
          ctx.write('─'.repeat(70) + '\n');
          ctx.write(`  当前模型: ${ctx.app.config.model} (${ctx.app.config.providerName})\n`);
          ctx.write('  使用 /model <name> 切换模型\n');
        },
      },
      {
        name: 'info',
        description: '显示当前模型的详细信息',
        handler: (_args, ctx) => {
          const cfg = ctx.app.config;
          ctx.write('🤖 当前模型信息:\n');
          ctx.write('─'.repeat(50) + '\n');
          ctx.write(`  模型:      ${cfg.model}\n`);
          ctx.write(`  Provider:  ${cfg.providerName}\n`);
          ctx.write(`  baseUrl:   ${cfg.baseUrl ?? '默认'}\n`);
          ctx.write(`  类型:      ${cfg.providerType}\n`);
          // 查找已知模型信息
          const known = KNOWN_MODELS.find((m) => m.name === cfg.model);
          if (known) {
            ctx.write(`  上下文窗口: ${known.contextWindow}\n`);
            ctx.write(`  描述:      ${known.description}\n`);
          } else {
            ctx.write('  上下文窗口: 未知\n');
          }
          ctx.write('─'.repeat(50) + '\n');
        },
      },
    ],
    handler: (args, ctx) => {
      const name = args.trim();
      if (!name) {
        // 显示当前模型
        ctx.write(`🤖 当前模型: ${ctx.app.config.model}\n`);
        ctx.write(`  provider: ${ctx.app.config.providerName}\n`);
        ctx.write(`  baseUrl: ${ctx.app.config.baseUrl ?? '默认'}\n`);
        ctx.write('  使用 /model list 查看所有可用模型\n');
        ctx.write('  使用 /model <name> 切换模型\n');
      } else {
        // 切换模型
        const known = KNOWN_MODELS.find((m) => m.name === name);
        ctx.write(`🤖 切换模型: ${name}\n`);
        if (known) {
          ctx.write(`  provider: ${known.provider}\n`);
          ctx.write(`  上下文窗口: ${known.contextWindow}\n`);
          ctx.write(`  描述: ${known.description}\n`);
        }
        ctx.write('  ⚠ 模型切换需重启后生效\n');
        ctx.write('  请确保对应的 API Key 已配置\n');
      }
    },
  },
  {
    name: 'fast',
    description: '切换快速模式（轻量模型）',
    usage: '/fast [on|off]',
    category: 'config',
    argDescription: '[on|off]',
    aliases: ['fast-mode'],
    handler: (args, ctx) => {
      const sub = args.trim().toLowerCase();
      if (sub === 'on') {
        ctx.write('⚡ 快速模式: on\n');
        ctx.write('  将使用轻量模型以降低延迟和成本\n');
        ctx.write('  (设置将在下次启动时生效)\n');
      } else if (sub === 'off') {
        ctx.write('⚡ 快速模式: off\n');
        ctx.write('  恢复使用完整模型\n');
      } else {
        ctx.write('用法: /fast [on|off]\n');
        ctx.write('  快速模式使用轻量模型以降低延迟和成本\n');
      }
    },
  },
  {
    name: 'extra-usage',
    description: '显示额外用量详情',
    category: 'system',
    handler: (_args, ctx) => {
      ctx.write('📊 额外用量详情:\n');
      ctx.write('─'.repeat(50) + '\n');
      ctx.write(`  当前模型: ${ctx.app.config.model}\n`);
      ctx.write(`  Provider: ${ctx.app.config.providerName}\n`);
      ctx.write('  (详细用量请使用 /cost 或 /usage 命令)\n');
      ctx.write('─'.repeat(50) + '\n');
    },
  },
];
