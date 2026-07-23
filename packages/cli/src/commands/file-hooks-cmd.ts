// packages/cli/src/commands/file-hooks-cmd.ts
// /hooks 子命令（list/events/domains/edit/remove）
//
// 从 file.ts 拆分（Task 6.4）：按子命令组分离，公共 API fileCommands 不变。

import type { SlashCommand, SubCommand } from './types';
import { Effect } from 'effect';
import { HookService, ALL_HOOK_EVENTS, ALL_HOOK_DOMAINS } from '@codepilot/core';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import { runInLayer } from './_shared';
import { openInEditor } from './file-helpers';

// ============================================================================
// /hooks 子命令定义
// ============================================================================

const hooksSubCommands: readonly SubCommand[] = [
  {
    name: 'list',
    description: '列出所有已注册的钩子',
    handler: async (_args, ctx) => {
      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const hookOpt = yield* Effect.serviceOption(HookService);
          if (hookOpt._tag === 'None') {
            return { available: false as const };
          }
          const names = yield* hookOpt.value
            .list()
            .pipe(Effect.catchAll(() => Effect.succeed([] as const)));
          return { available: true as const, names };
        }),
        ctx.write,
        '获取钩子列表失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ Hook 服务未装配\n');
        return;
      }

      ctx.write('🪝 已注册钩子:\n');
      ctx.write('─'.repeat(50) + '\n');

      if (result.names.length === 0) {
        ctx.write('  (无已注册钩子)\n');
      } else {
        for (const name of result.names) {
          ctx.write(`  • ${name}\n`);
        }
      }
      ctx.write('─'.repeat(50) + '\n');
      ctx.write(`  共 ${result.names.length} 个钩子\n`);
    },
  },
  {
    name: 'events',
    description: '列出所有支持的 Hook 事件类型',
    handler: (_args, ctx) => {
      ctx.write('📋 Hook 事件类型 (14 种):\n');
      ctx.write('─'.repeat(60) + '\n');
      const groups: Array<[string, string, readonly string[]]> = [
        ['tool', '工具调用', ['ToolCallBefore', 'ToolCallAfter']],
        ['session', '会话生命周期', ['SessionStart', 'SessionEnd', 'SessionShutdown']],
        ['compact', '上下文压缩', ['PreCompact', 'PostCompact']],
        ['turn', '单轮结束', ['TurnEnd']],
        ['prompt', '用户输入', ['UserPromptSubmit']],
        ['agent', 'Agent 生命周期', ['AgentStart', 'AgentEnd', 'AgentError', 'AgentAbort']],
        ['error', '错误事件', ['Error']],
      ];
      for (const [domain, label, events] of groups) {
        ctx.write(`  [${domain}] ${label}:\n`);
        for (const e of events) {
          ctx.write(`    • ${e}\n`);
        }
      }
      ctx.write('─'.repeat(60) + '\n');
      ctx.write(`  共 ${ALL_HOOK_EVENTS.length} 种事件，${ALL_HOOK_DOMAINS.length} 个域\n`);
    },
  },
  {
    name: 'domains',
    description: '列出所有 Hook 域',
    handler: (_args, ctx) => {
      ctx.write('📋 Hook 域 (8 个):\n');
      ctx.write('─'.repeat(50) + '\n');
      const domainDescs: Record<string, string> = {
        tool: '工具调用前后 (tool_call_before + tool_call_after)',
        session: '会话生命周期 (session_start + session_end + session_shutdown)',
        compact: '上下文压缩前后 (pre_compact + post_compact)',
        turn: '单轮结束 (turn_end)',
        prompt: '用户输入提交 (user_prompt_submit)',
        agent: 'Agent 生命周期 (agent_start + agent_end + agent_error + agent_abort)',
        error: '错误事件 (error)',
        transform: '通用数据转换 (messages/tools/system_prompt)',
      };
      for (const domain of ALL_HOOK_DOMAINS) {
        ctx.write(`  • ${domain}: ${domainDescs[domain] ?? ''}\n`);
      }
      ctx.write('─'.repeat(50) + '\n');
    },
  },
  {
    name: 'edit',
    description: '编辑钩子配置文件 (~/.codepilot/hooks.yml)',
    handler: async (_args, ctx) => {
      const hooksFile = nodePath.join(nodeOs.homedir(), '.codepilot', 'hooks.yml');
      // 文件不存在时创建默认模板
      try {
        await nodeFs.stat(hooksFile);
      } catch {
        await nodeFs.mkdir(nodePath.dirname(hooksFile), { recursive: true });
        const defaultTemplate = `# CodePilot Hooks 配置 (~/.codepilot/hooks.yml)
# 此文件定义用户级钩子，每个钩子由事件类型 + 命令组成。
# 详见 /hooks events 查看所有事件类型，/hooks domains 查看所有域。
#
# 示例:
# hooks:
#   - event: ToolCallBefore
#     command: "echo \\"工具调用前: $TOOL_NAME\\""
#   - event: SessionStart
#     command: "echo 会话开始"
`;
        await nodeFs.writeFile(hooksFile, defaultTemplate, 'utf-8');
        ctx.write(`✓ 已创建默认配置: ${hooksFile}\n`);
      }
      openInEditor(hooksFile, ctx.write);
      ctx.write('  编辑后重启 CodePilot 生效\n');
    },
  },
  {
    name: 'remove',
    description: '移除已注册的钩子',
    argDescription: '<name>',
    handler: async (args, ctx) => {
      const name = args.trim();
      if (!name) {
        ctx.write('用法: /hooks remove <name>\n');
        return;
      }

      const result = await runInLayer(
        ctx.app,
        Effect.gen(function* () {
          const hookOpt = yield* Effect.serviceOption(HookService);
          if (hookOpt._tag === 'None') {
            return { available: false as const };
          }
          const ok = yield* hookOpt.value
            .unregister(name)
            .pipe(Effect.catchAll(() => Effect.succeed(false)));
          return { available: true as const, removed: ok };
        }),
        ctx.write,
        '移除钩子失败',
      );
      if (!result) return;

      if (!result.available) {
        ctx.write('⚠ Hook 服务未装配\n');
        return;
      }

      if (result.removed) {
        ctx.write(`✓ 已移除钩子: ${name}\n`);
      } else {
        ctx.write(`✗ 移除失败: ${name}（可能未注册）\n`);
      }
    },
  },
];

// ============================================================================
// /hooks — 查看/管理钩子 (P2-04)
// ============================================================================

export const hooksCommand: SlashCommand = {
  name: 'hooks',
  description: '查看或管理钩子',
  usage: '/hooks [list|events|domains|edit|remove <name>]',
  category: 'config',
  argDescription: '[list|events|domains|edit|remove <name>]',
  subCommands: hooksSubCommands,
  handler: async (args, ctx) => {
    const parts = args.trim().split(/\s+/);
    const sub = parts[0] ?? '';
    const findSub = (name: string) => hooksSubCommands.find((s) => s.name === name);

    if (sub === '' || sub === 'list') {
      const cmd = findSub('list');
      if (cmd) await cmd.handler('', ctx);
    } else if (sub === 'events') {
      const cmd = findSub('events');
      if (cmd) cmd.handler('', ctx);
    } else if (sub === 'domains') {
      const cmd = findSub('domains');
      if (cmd) cmd.handler('', ctx);
    } else if (sub === 'edit') {
      const cmd = findSub('edit');
      if (cmd) await cmd.handler('', ctx);
    } else if (sub === 'remove' && parts[1]) {
      const cmd = findSub('remove');
      if (cmd) await cmd.handler(parts.slice(1).join(' '), ctx);
    } else {
      ctx.write('用法: /hooks [list|events|domains|edit|remove <name>]\n');
    }
  },
};
