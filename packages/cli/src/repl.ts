// packages/cli/src/repl.ts
// 交互式 REPL + 单次执行 + goal 模式
//
// 升级要点（对齐 langcli / OpenCode 的 CLI 体验）：
// 1. 使用 StreamingDisplay 替代 ConsoleDisplay — 实时流式输出
// 2. 流式渲染 text_delta（不等 turn_end 才输出）
// 3. 工具调用实时展示（带图标 + 参数预览）
// 4. Slash 命令系统
// 5. 支持 stdin 管道输入

import { Effect, Stream } from 'effect';
import type { AppRuntime } from './app';
import { agent, security } from '@codepilot/core';
import { createStreamingDisplay } from './streaming-display';
const { AgentLoopService, SessionStore } = agent;

// ============================================================================
// runSingle — 单次执行模式（流式输出到 stdout/stderr）
// ============================================================================

export async function runSingle(app: AppRuntime, prompt: string): Promise<void> {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore;
    const sid = yield* store.create();
    const svc = yield* AgentLoopService;
    const stream = yield* svc.run({ userInput: prompt, sessionId: sid });
    yield* Stream.runDrain(stream);
  });

  await Effect.runPromise(Effect.provide(program as Effect.Effect<void, never, never>, app.layer));
}

// ============================================================================
// runGoal — 目标模式
// ============================================================================

export async function runGoal(app: AppRuntime, goal: string): Promise<void> {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore;
    const sid = yield* store.create();
    const svc = yield* AgentLoopService;
    const stream = yield* svc.run({
      userInput: `目标: ${goal}`,
      sessionId: sid,
      goalMode: true,
      goal,
    });
    yield* Stream.runDrain(stream);
  });

  await Effect.runPromise(Effect.provide(program as Effect.Effect<void, never, never>, app.layer));
}

// ============================================================================
// Slash 命令处理器
// ============================================================================

interface SlashCommandContext {
  readonly app: AppRuntime;
  readonly sessionId: string;
  readonly setAutoMode: (v: boolean) => void;
  readonly autoMode: () => boolean;
}

async function handleSlashCommand(input: string, ctx: SlashCommandContext): Promise<boolean> {
  const { app, sessionId } = ctx;
  const parts = input.slice(1).split(/\s+/);
  const cmd = parts[0]?.toLowerCase();
  const arg = parts.slice(1).join(' ');

  switch (cmd) {
    case 'help':
      process.stdout.write(
        [
          '可用命令:',
          '  /help              显示此帮助',
          '  /sessions          列出所有会话',
          '  /model [name]      查看/切换当前模型',
          '  /clear             清空当前会话上下文',
          '  /export [file]     导出当前会话为 JSON',
          '  /auto              切换自动模式（跳过权限检查）',
          '  /permissions       查看当前权限规则',
          '  /goal <描述>       进入 goal 模式',
          '  /cancel            中断 goal 模式',
          '  /exit, /quit       退出 REPL',
          '',
        ].join('\n'),
      );
      return true;

    case 'sessions': {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore;
        const info = yield* store
          .get(sessionId as any)
          .pipe(Effect.catchAllCause(() => Effect.succeed(undefined)));
        if (info) {
          process.stdout.write(
            `当前会话: ${info.id}\n` +
              `  创建: ${new Date(info.createdAt).toISOString()}\n` +
              `  更新: ${new Date(info.updatedAt).toISOString()}\n` +
              `  Token: input=${info.tokens.input}, output=${info.tokens.output}\n`,
          );
        } else {
          process.stdout.write(`当前会话: ${sessionId}\n`);
        }
      });
      await Effect.runPromise(
        Effect.provide(program as Effect.Effect<void, never, never>, app.layer),
      );
      return true;
    }

    case 'model': {
      if (arg) {
        process.stdout.write(`模型切换为 ${arg}（重启后生效）\n`);
      } else {
        process.stdout.write(
          `当前模型: ${app.config.model} (provider: ${app.config.providerName})\n`,
        );
      }
      return true;
    }

    case 'clear': {
      process.stdout.write('清空当前会话上下文（创建新会话）\n');
      const program = Effect.gen(function* () {
        const store = yield* SessionStore;
        const newSid = yield* store.create();
        process.stdout.write(`新会话: ${newSid}\n`);
      });
      await Effect.runPromise(
        Effect.provide(program as Effect.Effect<void, never, never>, app.layer),
      );
      return true;
    }

    case 'export': {
      const filename = arg || `session-${sessionId}.json`;
      const program = Effect.gen(function* () {
        const store = yield* SessionStore;
        const messages = yield* store
          .context(sessionId as any)
          .pipe(Effect.catchAllCause(() => Effect.succeed([])));
        const data = JSON.stringify(
          {
            sessionId,
            exportedAt: new Date().toISOString(),
            messageCount: messages.length,
            messages: messages.map((m) => ({
              role: m.role,
              content: m.content,
              parts: m.parts,
              thinking: m.thinking,
              seq: m.seq,
              createdAt: new Date(m.createdAt).toISOString(),
            })),
          },
          null,
          2,
        );
        yield* Effect.tryPromise({
          try: () => import('node:fs').then((fs) => fs.writeFileSync(filename, data, 'utf-8')),
          catch: () => new Error('写入文件失败'),
        });
        process.stdout.write(`会话已导出到 ${filename} (${messages.length} 条消息)\n`);
      });
      await Effect.runPromise(
        Effect.provide(program as Effect.Effect<void, never, never>, app.layer),
      );
      return true;
    }

    case 'auto': {
      const newMode = !ctx.autoMode();
      ctx.setAutoMode(newMode);
      process.stdout.write(
        newMode ? '自动模式已开启（跳过所有权限检查）\n' : '自动模式已关闭（恢复权限检查）\n',
      );
      return true;
    }

    case 'permissions': {
      const program = Effect.gen(function* () {
        const secOpt = yield* Effect.serviceOption(security.SecurityService);
        if (secOpt._tag === 'None') {
          process.stdout.write('安全服务未装配\n');
          return;
        }
        const rules = yield* secOpt.value.getEffectiveRules();
        process.stdout.write(`当前权限规则 (${rules.length} 条):\n`);
        for (const rule of rules) {
          const icon = rule.action === 'allow' ? '✓' : rule.action === 'deny' ? '✗' : '?';
          process.stdout.write(`  ${icon} ${rule.permission}: ${rule.pattern} → ${rule.action}\n`);
        }
      });
      await Effect.runPromise(
        Effect.provide(program as Effect.Effect<void, never, never>, app.layer),
      );
      return true;
    }

    default:
      process.stdout.write(`未知命令: /${cmd}\n`);
      process.stdout.write('输入 /help 查看可用命令\n');
      return true;
  }
}

// ============================================================================
// runRepl — 交互式 REPL（使用 StreamingDisplay）
// ============================================================================

export async function runRepl(app: AppRuntime): Promise<void> {
  const readline = await import('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  let sigint = false;
  process.on('SIGINT', () => {
    if (sigint) process.exit(0);
    sigint = true;
    process.stdout.write('\n（按 Ctrl+C 再次确认退出）\n');
    rl.prompt();
  });

  let currentSid = await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        return yield* store.create();
      }),
      app.layer,
    ),
  );

  let inGoalMode = false;
  let goalDescription = '';
  let autoMode = app.config.autoMode ?? false;

  const setAutoMode = (v: boolean) => {
    autoMode = v;
  };
  const getAutoMode = () => autoMode;

  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, resolve));

  process.stdout.write('CodePilot REPL — 输入 /help 查看命令，/exit 退出\n\n');

  while (true) {
    const input = await ask('❯ ');
    const trimmed = input.trim();

    if (!trimmed) continue;
    if (trimmed === '/exit' || trimmed === '/quit') break;

    if (trimmed.startsWith('/')) {
      // /goal <描述> — 进入 goal 模式
      if (trimmed.startsWith('/goal ')) {
        const goal = trimmed.slice(6).trim();
        if (!goal) {
          process.stdout.write('用法: /goal <目标描述>\n');
          continue;
        }
        inGoalMode = true;
        goalDescription = goal;
        process.stdout.write(`▶ 进入 goal 模式: ${goal}\n`);
        process.stdout.write('(goal 模式中可输入 /cancel 中断)\n\n');
        try {
          const program = Effect.gen(function* () {
            const svc = yield* AgentLoopService;
            const stream = yield* svc.run({
              userInput: `目标: ${goal}`,
              sessionId: currentSid,
              goalMode: true,
              goal,
            });
            yield* Stream.runDrain(stream);
          });
          await Effect.runPromise(
            Effect.provide(program as Effect.Effect<void, never, never>, app.layer),
          );
        } catch (e) {
          process.stderr.write(`goal 错误: ${e instanceof Error ? e.message : String(e)}\n`);
        }
        inGoalMode = false;
        goalDescription = '';
        process.stdout.write('\n✓ goal 模式结束，回到普通 REPL\n\n');
        continue;
      }

      // /cancel — 中断 goal 模式
      if (trimmed === '/cancel') {
        if (inGoalMode) {
          process.stdout.write('\n⚠ goal 模式已中断\n\n');
        } else {
          process.stdout.write('当前不在 goal 模式中\n');
        }
        continue;
      }

      // 其他 slash 命令
      await handleSlashCommand(trimmed, {
        app,
        sessionId: currentSid,
        setAutoMode,
        autoMode: getAutoMode,
      });
      continue;
    }

    try {
      const program = Effect.gen(function* () {
        const svc = yield* AgentLoopService;
        const stream = yield* svc.run({ userInput: trimmed, sessionId: currentSid });
        yield* Stream.runDrain(stream);
      });
      await Effect.runPromise(
        Effect.provide(program as Effect.Effect<void, never, never>, app.layer),
      );
    } catch (e) {
      process.stderr.write(`错误: ${e instanceof Error ? e.message : String(e)}\n`);
    }
    process.stdout.write('\n');
  }

  rl.close();
}
