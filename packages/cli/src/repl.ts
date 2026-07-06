// packages/cli/src/repl.ts
// 交互式 REPL + 单次执行 + goal 模式
// 对应 Python: app.py run_repl / run_single / run_goal

import { Effect, Stream } from "effect"
import type { AppRuntime } from "./app"
import type { AgentEvent } from "@codepilot/core"
import { AgentLoopService, SessionStore } from "@codepilot/core"

// ============================================================================
// runSingle — 单次执行模式
// ============================================================================

/**
 * 单次执行：发送一个 prompt，收集并输出结果，然后退出。
 */
export async function runSingle(app: AppRuntime, prompt: string): Promise<void> {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore
    const sid = yield* store.create()
    const svc = yield* AgentLoopService
    const stream = yield* svc.run({ userInput: prompt, sessionId: sid })
    yield* Stream.runDrain(stream)
  })

  await Effect.runPromise(Effect.provide(program, app.runtime as never))
}

// ============================================================================
// runGoal — 目标模式
// ============================================================================

/**
 * 目标模式：持续运行直到 goal 完成。
 */
export async function runGoal(app: AppRuntime, goal: string): Promise<void> {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore
    const sid = yield* store.create()
    const svc = yield* AgentLoopService
    const stream = yield* svc.run({ userInput: `目标: ${goal}`, sessionId: sid, mode: "goal" })
    yield* Stream.runDrain(stream)
  })

  await Effect.runPromise(Effect.provide(program, app.runtime as never))
}

// ============================================================================
// runRepl — 交互式 REPL
// ============================================================================

/**
 * 交互式 REPL 循环。
 * 读取 stdin 输入，每行作为一个 prompt 发送给 AgentLoop。
 */
export async function runRepl(app: AppRuntime): Promise<void> {
  const readline = await import("readline")
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  // 创建一个持久会话
  const sid = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* SessionStore
      return yield* store.create()
    }).pipe(Effect.provide(app.runtime as never)),
  )

  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, resolve))

  process.stdout.write("CodePilot REPL — 输入 /exit 退出\n\n")

  while (true) {
    const input = await ask("❯ ")
    const trimmed = input.trim()

    if (!trimmed) continue
    if (trimmed === "/exit" || trimmed === "/quit") break

    // slash 命令（简化版）
    if (trimmed.startsWith("/")) {
      process.stdout.write(`命令: ${trimmed}\n`)
      continue
    }

    // 执行 prompt
    try {
      const program = Effect.gen(function* () {
        const svc = yield* AgentLoopService
        const stream = yield* svc.run({ userInput: trimmed, sessionId: sid })
        yield* Stream.runDrain(stream)
      })
      await Effect.runPromise(Effect.provide(program, app.runtime as never))
    } catch (e) {
      process.stderr.write(`错误: ${e instanceof Error ? e.message : String(e)}\n`)
    }
    process.stdout.write("\n")
  }

  rl.close()
}
