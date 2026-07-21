/**
 * Headless / Print 模式 — 对应 Claude Code 的 `-p` / `--print` 非交互模式。
 *
 * 设计来源：Claude Code headless mode + OpenCode non-interactive。
 *
 * 功能：
 * 1. 从命令行参数或 stdin 读取 prompt
 * 2. 执行一次 Agent 循环（不含交互 REPL）
 * 3. 按指定格式输出到 stdout：
 *    - text: 纯文本输出（默认）
 *    - json: 结构化 JSON 输出（完整 AgentEvent 列表）
 *    - stream-json: NDJSON 流式输出（每个 AgentEvent 一行 JSON，实时输出）
 *
 * 管道输入：
 * - 支持 echo "prompt" | codepilot -p
 * - 支持多行输入（EOF 结束）
 *
 * 退出码：
 * - 0: 成功
 * - 1: 执行错误
 * - 2: 配置错误
 */
import { Effect, Stream } from 'effect';
import type { AppRuntime } from './app';
import { agent } from '@codepilot/core';
const { AgentLoopService, SessionStore } = agent;

type AnyAgentEvent = {
  readonly type: string;
  readonly text?: string;
  readonly name?: string;
  readonly arguments?: Readonly<Record<string, unknown>>;
  readonly result?: string;
  readonly success?: boolean;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly error?: string;
};

// ============================================================================
// 类型
// ============================================================================

export type OutputFormat = 'text' | 'json' | 'stream-json';

export interface HeadlessOptions {
  readonly prompt: string;
  readonly outputFormat: OutputFormat;
  readonly sessionId?: string;
  /** 是否允许工具调用（false 时仅文本回复） */
  readonly allowTools?: boolean;
  /** 最大迭代次数（headless 默认 1） */
  readonly maxIterations?: number;
}

// ============================================================================
// runHeadless — 主入口
// ============================================================================

export async function runHeadless(app: AppRuntime, options: HeadlessOptions): Promise<void> {
  const { prompt, outputFormat, maxIterations = 1 } = options;

  const program = Effect.gen(function* () {
    const store = yield* SessionStore;
    let sid: string;
    if (options.sessionId) {
      const existing = yield* store.get(options.sessionId as any);
      sid = existing?.id ?? (yield* store.create());
    } else {
      sid = yield* store.create();
    }

    const svc = yield* AgentLoopService;
    const stream = yield* svc.run({ userInput: prompt, sessionId: sid });

    if (outputFormat === 'stream-json') {
      // NDJSON 流式输出：每个 AgentEvent 一行 JSON
      yield* Stream.runForEach(stream as Stream.Stream<AnyAgentEvent>, (event: AnyAgentEvent) =>
        Effect.sync(() => {
          process.stdout.write(JSON.stringify(event) + '\n');
        }),
      );
    } else if (outputFormat === 'json') {
      // 完整 JSON 输出：收集所有事件后一次性输出
      const events: AnyAgentEvent[] = [];
      yield* Stream.runForEach(stream as Stream.Stream<AnyAgentEvent>, (event: AnyAgentEvent) =>
        Effect.sync(() => {
          events.push(event);
        }),
      );
      process.stdout.write(JSON.stringify({ sessionId: sid, events }, null, 2) + '\n');
    } else {
      // text 模式：仅输出文本内容（text_delta + error）
      yield* Stream.runForEach(stream as Stream.Stream<AnyAgentEvent>, (event: AnyAgentEvent) =>
        Effect.sync(() => {
          switch (event.type) {
            case 'text_delta':
              process.stdout.write(event.text ?? '');
              break;
            case 'tool_call':
              process.stderr.write(`\n[工具调用: ${event.name}]\n`);
              break;
            case 'tool_result':
              process.stderr.write(`[工具结果: ${event.success ? '成功' : '失败'}]\n`);
              break;
            case 'error':
              process.stderr.write(`\n[错误: ${event.error}]\n`);
              break;
            case 'usage':
              process.stderr.write(
                `\n[Token: input=${event.inputTokens ?? 0}, output=${event.outputTokens ?? 0}]\n`,
              );
              break;
          }
        }),
      );
      process.stdout.write('\n');
    }
  });

  await Effect.runPromise(Effect.provide(program as Effect.Effect<void, never, never>, app.layer));
}

// ============================================================================
// readStdin — 从 stdin 读取管道输入
// ============================================================================

/** 从 stdin 读取所有内容（管道模式） */
export function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data.trim()));
    process.stdin.on('error', reject);
  });
}

// ============================================================================
// 辅助：检测是否在管道环境中
// ============================================================================

/** 检测 stdin 是否有数据可读（管道模式） */
export function isStdinPiped(): boolean {
  return !process.stdin.isTTY;
}
