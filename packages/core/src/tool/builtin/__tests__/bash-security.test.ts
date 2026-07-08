// Task 3.1.5 (S7 安全防护消费) — BashTool 命令过滤验证测试
// 断言:
//  1. 装配 SandboxService 时，黑名单/提权/命令替换等命令被拒（ToolPermissionError）
//  2. 装配 SandboxService 时，白名单/安全命令仍可执行
//  3. 未装配 SandboxService 时，降级为原行为（命令过滤关闭，命令照常执行）
import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { execute } from "../bash"
import { ToolContext } from "../../types"
import { SandboxService, SandboxLive } from "../../../security/sandbox"

const ctx: ToolContext = {
  sessionID: "s1",
  agentID: "a1",
  messageID: "m1",
  toolCallID: "t1",
}

// 装配 SandboxService（命令过滤启用）
const sandboxLayer = SandboxLive({ workspaceRoot: process.cwd() })

const runWithSandbox = (input: unknown) =>
  Effect.runPromise(Effect.either(Effect.provide(execute(input, ctx), sandboxLayer)))

// 不装配 SandboxService（降级：命令过滤关闭）
const runWithoutSandbox = (input: unknown) =>
  Effect.runPromise(Effect.either(execute(input, ctx)))

describe("BashTool security consumption (Task 3.1.1)", () => {
  describe("with SandboxService assembled — blacklisted/dangerous commands rejected", () => {
    it("rejects 'rm -rf /' (blacklist)", async () => {
      const either = await runWithSandbox({ command: "rm -rf /" })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("rejected by security filter")
        expect(either.left.message).toContain("blacklisted")
      }
    })

    it("rejects 'sudo ls' (privilege escalation)", async () => {
      const either = await runWithSandbox({ command: "sudo ls" })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("privilege")
      }
    })

    it("rejects 'echo $(whoami)' (command substitution)", async () => {
      const either = await runWithSandbox({ command: "echo $(whoami)" })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("substitution")
      }
    })

    it("rejects 'mkfs /dev/sda' (blacklist)", async () => {
      const either = await runWithSandbox({ command: "mkfs /dev/sda" })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("blacklisted")
      }
    })

    it("rejects 'shutdown now' (blacklist)", async () => {
      const either = await runWithSandbox({ command: "shutdown now" })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("blacklisted")
      }
    })

    it("rejects 'dd if=/dev/zero of=/dev/sda' (blacklist)", async () => {
      const either = await runWithSandbox({
        command: "dd if=/dev/zero of=/dev/sda",
      })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("blacklisted")
      }
    })

    it("rejects 'echo hi; sudo ls' (chain segment privilege escalation)", async () => {
      const either = await runWithSandbox({ command: "echo hi; sudo ls" })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("chain segment")
      }
    })

    it("rejects 'bash -c ...' (command executor with -c)", async () => {
      const either = await runWithSandbox({ command: "bash -c 'echo hi'" })
      expect(either._tag).toBe("Left")
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolPermissionError")
        expect(either.left.message).toContain("executor")
      }
    })
  })

  describe("with SandboxService assembled — safe commands still execute", () => {
    it("runs 'echo hello' (whitelisted)", async () => {
      const either = await runWithSandbox({ command: "echo hello" })
      expect(either._tag).toBe("Right")
      if (either._tag === "Right") {
        expect(either.right.output).toContain("hello")
        expect(either.right.isError).toBeFalsy()
      }
    })

    it("runs 'git --version' (whitelisted)", async () => {
      const either = await runWithSandbox({ command: "git --version" })
      expect(either._tag).toBe("Right")
    })
  })

  describe("without SandboxService — graceful degradation (filter disabled)", () => {
    it("runs 'echo hello' without filtering", async () => {
      const either = await runWithoutSandbox({ command: "echo hello" })
      expect(either._tag).toBe("Right")
      if (either._tag === "Right") {
        expect(either.right.output).toContain("hello")
      }
    })

    it("does NOT filter command substitution when SandboxService absent", async () => {
      // 降级：无 SandboxService 时命令替换不被拦截（原行为）
      const either = await runWithoutSandbox({ command: "echo $(echo degraded)" })
      expect(either._tag).toBe("Right")
    })
  })
})
