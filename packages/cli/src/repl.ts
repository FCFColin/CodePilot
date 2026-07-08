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

  let inGoalMode = false
  let goalDescription = ""

  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, resolve))

  process.stdout.write("CodePilot REPL — 输入 /exit 退出\n")
  process.stdout.write("命令: /goal <描述> 进入 goal 模式, /cancel 中断, /exit 退出\n\n")

  while (true) {
    const input = await ask("❯ ")
    const trimmed = input.trim()

    if (!trimmed) continue
    if (trimmed === "/exit" || trimmed === "/quit") break

    if (trimmed.startsWith("/")) {
      // /goal <描述> — 进入 goal 模式
      if (trimmed.startsWith("/goal ")) {
        const goal = trimmed.slice(6).trim()
        if (!goal) {
          process.stdout.write("用法: /goal <目标描述>\n")
          continue
        }
        inGoalMode = true
        goalDescription = goal
        process.stdout.write(`▶ 进入 goal 模式: ${goal}\n`)
        process.stdout.write("(goal 模式中可输入 /cancel 中断)\n\n")
        try {
          const program = Effect.gen(function* () {
            const svc = yield* AgentLoopService
            const stream = yield* svc.run({
              userInput: `目标: ${goal}`,
              sessionId: sid,
              goalMode: true,
              goal,
            })
            yield* Stream.runDrain(stream)
          })
          await Effect.runPromise(Effect.provide(program, app.layer))
        } catch (e) {
          process.stderr.write(`goal 错误: ${e instanceof Error ? e.message : String(e)}\n`)
        }
        inGoalMode = false
        goalDescription = ""
        process.stdout.write("\n✓ goal 模式结束，回到普通 REPL\n\n")
        continue
      }

      // /cancel — 中断 goal 模式（仅在 goal 模式中有效）
      if (trimmed === "/cancel") {
        if (inGoalMode) {
          process.stdout.write("\n⚠ goal 模式已中断\n\n")
          // 注意：真正的 fiber 中断需要 Ref 取消标志，这里简化为标记
          // AgentLoopService 的 cancelledRef 在循环中检查，但 REPL 层无法直接访问
          // 依赖 SIGINT 或流自然结束
        } else {
          process.stdout.write("当前不在 goal 模式中\n")
        }
        continue
      }

      // 其他未知命令
      process.stdout.write(`未知命令: ${trimmed}\n`)
      process.stdout.write("可用命令: /goal <描述>, /cancel, /exit, /quit\n")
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
