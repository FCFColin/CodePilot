// packages/cli/src/repl.ts
// 交互式 REPL + 单次执行 + goal 模式

import { Effect, Stream } from "effect"
import type { AppRuntime } from "./app"
import { agent } from "@codepilot/core"
const { AgentLoopService, SessionStore } = agent

// ============================================================================
// runSingle — 单次执行模式
// ============================================================================

export async function runSingle(app: AppRuntime, prompt: string): Promise<void> {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore
    const sid = yield* store.create()
    const svc = yield* AgentLoopService
    const stream = yield* svc.run({ userInput: prompt, sessionId: sid })
    yield* Stream.runDrain(stream)
  })

  await Effect.runPromise(Effect.provide(program, app.layer))
}

// ============================================================================
// runGoal — 目标模式
// ============================================================================

export async function runGoal(app: AppRuntime, goal: string): Promise<void> {
  const program = Effect.gen(function* () {
    const store = yield* SessionStore
    const sid = yield* store.create()
    const svc = yield* AgentLoopService
    const stream = yield* svc.run({ userInput: `目标: ${goal}`, sessionId: sid, goalMode: true, goal })
    yield* Stream.runDrain(stream)
  })

  await Effect.runPromise(Effect.provide(program, app.layer))
}

// ============================================================================
// runRepl — 交互式 REPL
// ============================================================================

export async function runRepl(app: AppRuntime): Promise<void> {
  const readline = await import("readline")
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  let sigint = false
  process.on("SIGINT", () => {
    if (sigint) process.exit(0)
    sigint = true
    process.stdout.write("\n（按 Ctrl+C 再次确认退出）\n")
    rl.prompt()
  })

  const sid = await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const store = yield* SessionStore
        return yield* store.create()
      }),
      app.layer,
    ),
  )

  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, resolve))

  process.stdout.write("CodePilot REPL — 输入 /exit 退出\n\n")

  while (true) {
    const input = await ask("❯ ")
    const trimmed = input.trim()

    if (!trimmed) continue
    if (trimmed === "/exit" || trimmed === "/quit") break

    if (trimmed.startsWith("/")) {
      process.stdout.write(`命令: ${trimmed}\n`)
      continue
    }

    try {
      const program = Effect.gen(function* () {
        const svc = yield* AgentLoopService
        const stream = yield* svc.run({ userInput: trimmed, sessionId: sid })
        yield* Stream.runDrain(stream)
      })
      await Effect.runPromise(Effect.provide(program, app.layer))
    } catch (e) {
      process.stderr.write(`错误: ${e instanceof Error ? e.message : String(e)}\n`)
    }
    process.stdout.write("\n")
  }

  rl.close()
}
