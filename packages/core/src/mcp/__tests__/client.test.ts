import { describe, it, expect } from "bun:test"
import { Effect, Either } from "effect"
import {
  McpClientService,
  makeTestLayer,
} from "../client"
import { wrapMcpTool } from "../registry"
import {
  buildMcpToolName,
  MCP_COMMAND_KEYS,
  MCP_PATH_KEYS,
  McpError,
  parseMcpToolName,
  type McpToolInfo,
} from "../types"
import { expandEnvVars, isHttpConfig, isStdioConfig } from "../transport"
import { ToolRegistryService } from "../../tool/service"
import { ToolRegistryLive } from "../../tool/registry"
import {
  textResult,
  type ToolContext,
} from "../../tool/types"

// ---------------------------------------------------------------------------
// 工具命名规则
// ---------------------------------------------------------------------------

describe("MCP 工具命名约定", () => {
  it("buildMcpToolName 用双下划线拼接", () => {
    expect(buildMcpToolName("weather", "forecast")).toBe("weather__forecast")
    expect(buildMcpToolName("srv", "t__ool")).toBe("srv__t__ool")
  })

  it("parseMcpToolName 正确拆分 (server, originalName)", () => {
    const r = parseMcpToolName("weather__forecast")
    expect(r).toEqual({ server: "weather", originalName: "forecast" })
  })

  it("parseMcpToolName 不含分隔符返回 null", () => {
    expect(parseMcpToolName("just-name")).toBeNull()
  })

  it("parseMcpToolName 只切第一个分隔符", () => {
    const r = parseMcpToolName("srv__tool__with__underscores")
    expect(r).toEqual({
      server: "srv",
      originalName: "tool__with__underscores",
    })
  })
})

// ---------------------------------------------------------------------------
// McpError 工厂
// ---------------------------------------------------------------------------

describe("McpError 工厂方法", () => {
  it("connection 带服务器名", () => {
    const e = McpError.connection("srv1", "boom")
    expect(e._tag).toBe("McpConnectionError")
    expect(e.serverName).toBe("srv1")
    expect(e.message).toContain("boom")
  })

  it("timeout 记录超时值", () => {
    const e = McpError.timeout("srv__t", 5000)
    expect(e._tag).toBe("McpTimeoutError")
    expect(e.message).toContain("5000ms")
  })

  it("circuitOpen 同时记录 server 与 tool", () => {
    const e = McpError.circuitOpen("srv__t", "srv")
    expect(e._tag).toBe("McpCircuitBreakerOpenError")
    expect(e.serverName).toBe("srv")
    expect(e.toolName).toBe("srv__t")
  })

  it("ssrfBlocked 带 server", () => {
    const e = McpError.ssrfBlocked("srv", "http://evil")
    expect(e._tag).toBe("McpSsrfBlockedError")
    expect(e.message).toContain("srv")
  })
})

// ---------------------------------------------------------------------------
// transport.ts — env 插值 & config 守卫
// ---------------------------------------------------------------------------

describe("expandEnvVars", () => {
  it("展开 ${VAR} 引用", () => {
    const r = expandEnvVars(
      { PATH: "${HOME}/bin", NAME: "literal" },
      { HOME: "/u/x" } as NodeJS.ProcessEnv,
    )
    expect(r.PATH).toBe("/u/x/bin")
    expect(r.NAME).toBe("literal")
  })

  it("未定义变量保持原样", () => {
    const r = expandEnvVars(
      { X: "${UNDEFINED_VAR}" },
      {},
    )
    expect(r.X).toBe("${UNDEFINED_VAR}")
  })

  it("无插值的值原样返回", () => {
    const r = expandEnvVars({ A: "value", B: "no vars" })
    expect(r.A).toBe("value")
    expect(r.B).toBe("no vars")
  })
})

describe("McpServerConfig 类型守卫", () => {
  it("stdio 配置识别", () => {
    expect(
      isStdioConfig({ type: "stdio", command: "x" }),
    ).toBe(true)
    expect(
      isStdioConfig({ type: "http", url: "http://x" }),
    ).toBe(false)
  })

  it("http 配置识别", () => {
    expect(
      isHttpConfig({ type: "http", url: "http://x" }),
    ).toBe(true)
    expect(
      isHttpConfig({ type: "stdio", command: "x" }),
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 路径/命令键集合 (迁移自 sandbox_proxy.py)
// ---------------------------------------------------------------------------

describe("MCP 沙箱键集合", () => {
  it("MCP_PATH_KEYS 含基本路径键", () => {
    expect(MCP_PATH_KEYS.has("path")).toBe(true)
    expect(MCP_PATH_KEYS.has("file_path")).toBe(true)
    expect(MCP_PATH_KEYS.has("directory")).toBe(true)
    expect(MCP_PATH_KEYS.has("dest")).toBe(true)
  })

  it("MCP_COMMAND_KEYS 含基本命令键", () => {
    expect(MCP_COMMAND_KEYS.has("command")).toBe(true)
    expect(MCP_COMMAND_KEYS.has("cmd")).toBe(true)
    expect(MCP_COMMAND_KEYS.has("shell")).toBe(true)
    expect(MCP_COMMAND_KEYS.has("exec")).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// McpClientService (Test Layer)
// ---------------------------------------------------------------------------

const TEST_TOOLS: Readonly<Record<string, ReadonlyArray<McpToolInfo>>> = {
  weather: [
    {
      server: "weather",
      name: "weather__forecast",
      description: "Get weather forecast",
      inputSchema: { type: "object", properties: {} },
      originalName: "forecast",
    },
    {
      server: "weather",
      name: "weather__alert",
      description: "Get weather alert",
      inputSchema: { type: "object", properties: {} },
      originalName: "alert",
    },
  ],
  files: [
    {
      server: "files",
      name: "files__read",
      description: "Read a file",
      inputSchema: { type: "object", properties: {} },
      originalName: "read",
    },
  ],
}

const runWithClient = <A, E>(
  program: Effect.Effect<A, E, McpClientService>,
) =>
  Effect.runPromise(
    Effect.provide(program, makeTestLayer(TEST_TOOLS)),
  )

describe("McpClientService (TestLayer)", () => {
  it("connectAll 返回所有服务器的工具", async () => {
    const r = await runWithClient(
      Effect.gen(function* () {
        const c = yield* McpClientService
        return yield* c.connectAll()
      }),
    )
    expect(Object.keys(r)).toContain("weather")
    expect(Object.keys(r)).toContain("files")
    expect(r.weather.length).toBe(2)
    expect(r.files.length).toBe(1)
  })

  it("listAllTools 合并所有服务器工具", async () => {
    const r = await runWithClient(
      Effect.gen(function* () {
        const c = yield* McpClientService
        return yield* c.listAllTools()
      }),
    )
    expect(r.length).toBe(3)
    expect(r.map((t) => t.name)).toContain("weather__forecast")
    expect(r.map((t) => t.name)).toContain("files__read")
  })

  it("callTool 通过全名调用并返回文本", async () => {
    const r = await runWithClient(
      Effect.gen(function* () {
        const c = yield* McpClientService
        return yield* c.callTool("weather__forecast", {})
      }),
    )
    expect(r.server).toBe("weather")
    expect(r.tool).toBe("forecast")
    expect(r.isError).toBe(false)
    expect(r.output).toContain("forecast")
  })

  it("callTool 拒绝无分隔符的工具名", async () => {
    const either = await runWithClient(
      Effect.gen(function* () {
        const c = yield* McpClientService
        return yield* Effect.either(c.callTool("noseparator", {}))
      }),
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("McpToolNotFoundError")
    }
  })

  it("callTool 拒绝未知服务器", async () => {
    const either = await runWithClient(
      Effect.gen(function* () {
        const c = yield* McpClientService
        return yield* Effect.either(c.callTool("unknown__tool", {}))
      }),
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("McpToolNotFoundError")
    }
  })

  it("callTool 拒绝未知工具名 (服务器存在)", async () => {
    const either = await runWithClient(
      Effect.gen(function* () {
        const c = yield* McpClientService
        return yield* Effect.either(c.callTool("weather__unknown", {}))
      }),
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("McpToolNotFoundError")
    }
  })

  it("getStatus 返回已连接状态", async () => {
    const r = await runWithClient(
      Effect.gen(function* () {
        const c = yield* McpClientService
        return yield* c.getStatus()
      }),
    )
    expect(r.connected).toBe(true)
    expect(r.servers.weather.connected).toBe(true)
    expect(r.servers.weather.tools).toBe(2)
    expect(r.servers.files.tools).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// wrapMcpTool — MCP 工具桥接到 ToolRegistry
// ---------------------------------------------------------------------------

const CTX: ToolContext = {
  sessionID: "s1",
  agentID: "a1",
  messageID: "m1",
  toolCallID: "t1",
}

describe("wrapMcpTool 桥接", () => {
  it("包装为 ToolDefinition 并通过 registry 调用", async () => {
    const info: McpToolInfo = TEST_TOOLS.weather[0]
    const wrapped = wrapMcpTool(info)
    expect(wrapped.name).toBe("weather__forecast")

    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService
      yield* registry.register(wrapped)
      yield* registry.register({
        name: "non-mcp",
        description: "regular tool",
        execute: () => Effect.succeed(textResult("hi")),
      })
      const list = yield* registry.list()
      return yield* registry.execute("weather__forecast", {}, CTX)
    })

    const result = await Effect.runPromise(
      Effect.provide(
        program,
        makeTestLayer(TEST_TOOLS),
      ).pipe(
        Effect.provide(ToolRegistryLive),
      ),
    )
    expect(result.output).toContain("forecast")
    expect(result.isError).toBeFalsy()
  })

  it("execute 错误转为 ToolExecutionError", async () => {
    const info: McpToolInfo = {
      server: "bad",
      name: "bad__fail",
      description: "always fails",
      inputSchema: { type: "object", properties: {} },
      originalName: "fail",
    }
    const failingLayer = makeTestLayer(
      { bad: [info] },
      () => Effect.fail(McpError.execution("bad__fail", "boom")),
    )
    const wrapped = wrapMcpTool(info)

    const program = Effect.gen(function* () {
      const registry = yield* ToolRegistryService
      yield* registry.register(wrapped)
      return yield* Effect.either(registry.execute("bad__fail", {}, CTX))
    })

    const either = await Effect.runPromise(
      Effect.provide(program, failingLayer).pipe(
        Effect.provide(ToolRegistryLive),
      ),
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toContain("boom")
    }
  })
})
