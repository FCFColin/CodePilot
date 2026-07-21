#!/usr/bin/env bun
// packages/cli/src/index.ts
// CLI 主入口 — 对应 Python cli.py main()

import { parseArgs, showHelp, showVersion } from './args';
import { configFromArgs, createApp, type AppConfig, type AppRuntime } from './app';
import { runSingle, runGoal, runRepl } from './repl';
import { runTui } from './tui';
import { runHeadless, readStdin, isStdinPiped, type OutputFormat } from './headless';
import { runServer } from './commands/server';

// ============================================================================
// main — CLI 主入口
// ============================================================================

async function main(): Promise<void> {
  const args = parseArgs();

  // --version
  if (args.version) {
    showVersion();
    process.exit(0);
  }

  // --help
  if (args.help) {
    showHelp();
    process.exit(0);
  }

  // 构造配置
  const config = configFromArgs(args);

  // Server 模式：启动 HTTP Server
  if (args.server) {
    await runServer({
      host: args.host,
      port: args.port,
      password: args.password,
      provider: args.provider,
      model: args.model,
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      workspace: config.workspace,
    });
    return;
  }

  // dry-run 模式：显示系统提示词和可用工具，不执行
  if (args.dryRun) {
    process.stdout.write('=== Dry Run ===\n');
    process.stdout.write(`Provider: ${config.providerName}\n`);
    process.stdout.write(`Model: ${config.model}\n`);
    process.stdout.write(`Workspace: ${config.workspace}\n`);
    process.stdout.write(`API Key: ${config.apiKey ? '***' : '(未设置)'}\n`);
    process.exit(0);
  }

  // 检查 API Key
  if (!config.apiKey) {
    process.stderr.write(
      '错误: 未设置 API Key。请通过 --api-key 或 ANTHROPIC_API_KEY 环境变量提供。\n',
    );
    process.exit(2);
  }

  // 创建应用
  let app: AppRuntime;
  try {
    app = await createApp(config);
  } catch (e) {
    process.stderr.write(`初始化失败: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(3);
  }

  // 根据参数选择执行模式
  try {
    if (args.print) {
      // Headless / Print 模式
      let prompt = args.prompt ?? '';
      if (!prompt && isStdinPiped()) {
        prompt = await readStdin();
      }
      if (!prompt) {
        process.stderr.write('错误: --print 模式需要提供 prompt（参数或管道输入）\n');
        process.exit(2);
      }
      const outputFormat: OutputFormat = args.outputFormat ?? (args.json ? 'json' : 'text');
      await runHeadless(app, {
        prompt,
        outputFormat,
        sessionId: args.session,
      });
    } else if (args.goal) {
      // goal 模式
      await runGoal(app, args.goal);
    } else if (args.prompt) {
      // 单次执行模式
      await runSingle(app, args.prompt);
    } else if (args.noTui) {
      // --no-tui: 降级到 readline REPL
      await runRepl(app);
    } else {
      // 默认进入全屏 TUI
      await runTui(app);
    }
  } catch (e) {
    if (e instanceof Error && e.message.includes('SIGINT')) {
      process.stdout.write('\n再见！\n');
      process.exit(0);
    }
    process.stderr.write(`执行错误: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
}

// 入口
if (import.meta.main) {
  main().catch((e) => {
    process.stderr.write(`致命错误: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  });
}

export { parseArgs, createApp, configFromArgs, runSingle, runGoal, runRepl, runTui, runHeadless };
export type { CliArgs } from './args';
export type { AppConfig, AppRuntime } from './app';
export type { OutputFormat } from './headless';
