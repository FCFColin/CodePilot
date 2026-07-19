// sidecar-client.test.ts - T5.3: utilityProcess IPC sidecar 客户端测试
//
// 测试范围:
// - createRpcDispatcher: RPC 调度器纯逻辑 (请求/响应匹配、超时、批量拒绝)
// - httpPathToRpcMethod: HTTP path → RPC method 转换 (通过 callSidecar 间接测试)
// - SidecarNotReadyError: 错误类
// - setSidecarClient / isSidecarReady / getSidecarEndpoint / clearSidecarEndpoint: 全局状态管理
// - callSidecar: HTTP-style API → RPC 调用 (使用 mock SidecarClient)
// - createSidecarClient: 状态机 (使用 mock forkImpl)
//
// 不依赖 electron (所有 electron API 通过 forkImpl 注入或 mock)
// 参考: audit-v2 #24 (P1 严重, HTTP+Basic Auth 未接入)

import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import {
  createRpcDispatcher,
  createSidecarClient,
  callSidecar,
  clearSidecarEndpoint,
  getSidecarEndpoint,
  isSidecarReady,
  killSidecar,
  setSidecarClient,
  setSidecarEndpoint,
  SidecarNotReadyError,
  type SidecarClient,
  type SidecarRequest,
  type SidecarResponse,
  type SidecarEvent,
  type UtilityProcessChild,
  type UtilityProcessFork,
} from "../sidecar-client"

// ---------------------------------------------------------------------------
// 辅助: 创建 mock SidecarClient (用于 callSidecar 测试)
// ---------------------------------------------------------------------------

function createMockSidecarClient(overrides: Partial<SidecarClient> = {}): SidecarClient {
  const handlers = new Map<string, (params?: unknown) => Promise<unknown>>()
  return {
    start: async () => {},
    request: async <T = unknown>(method: string, params?: unknown): Promise<T> => {
      const handler = handlers.get(method)
      if (!handler) throw new Error(`mock: unknown method ${method}`)
      return (await handler(params)) as T
    },
    getStatus: () => "running",
    stop: async () => {},
    onStatusChange: () => () => {},
    onEvent: () => () => {},
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// 辅助: 创建 mock utilityProcess.fork (用于 createSidecarClient 测试)
// ---------------------------------------------------------------------------

interface MockChildOptions {
  /** 子进程启动后是否自动发送 ready 事件 */
  autoReady?: boolean
  /** ready 事件延迟 (毫秒) */
  readyDelayMs?: number
  /** 启动后立即退出 (模拟启动失败) */
  exitImmediately?: boolean
  /** 退出码 */
  exitCode?: number
  /** RPC 方法处理 (子进程侧) */
  handleRequest?: (req: SidecarRequest) => unknown
}

function createMockFork(opts: MockChildOptions = {}): UtilityProcessFork & {
  children: UtilityProcessChild[]
  lastChild: UtilityProcessChild | null
} {
  const children: UtilityProcessChild[] = []
  const fork: UtilityProcessFork = (_modulePath, _args, _options) => {
    const messageListeners = new Set<(message: unknown) => void>()
    const exitListeners = new Set<(code: number) => void>()
    const postMessageQueue: unknown[] = []

    const child: UtilityProcessChild = {
      postMessage: (message: unknown) => {
        // 模拟子进程处理请求
        const req = message as SidecarRequest
        if (req && typeof req.id === "string" && typeof req.method === "string") {
          if (opts.handleRequest) {
            try {
              const result = opts.handleRequest(req)
              const response: SidecarResponse = { id: req.id, ok: true, result }
              // 异步回送响应
              setTimeout(() => {
                for (const listener of messageListeners) listener(response)
              }, 0)
            } catch (err) {
              const response: SidecarResponse = {
                id: req.id,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              }
              setTimeout(() => {
                for (const listener of messageListeners) listener(response)
              }, 0)
            }
          }
        }
      },
      on: ((event: string, listener: unknown) => {
        if (event === "message") {
          messageListeners.add(listener as (message: unknown) => void)
        } else if (event === "exit") {
          exitListeners.add(listener as (code: number) => void)
        }
        return child
      }) as UtilityProcessChild["on"],
      kill: () => {
        // 模拟进程退出
        setTimeout(() => {
          for (const listener of exitListeners) listener(opts.exitCode ?? 0)
        }, 0)
        return true
      },
      pid: 12345,
    }

    children.push(child)

    // 自动发送 ready 事件
    if (opts.autoReady !== false) {
      const readyEvent: SidecarEvent = { event: "ready", payload: { pid: 12345 } }
      setTimeout(() => {
        for (const listener of messageListeners) listener(readyEvent)
      }, opts.readyDelayMs ?? 0)
    }

    // 立即退出 (模拟启动失败)
    if (opts.exitImmediately) {
      setTimeout(() => {
        for (const listener of exitListeners) listener(opts.exitCode ?? 1)
      }, 0)
    }

    return child
  }
  return Object.assign(fork, { children, get lastChild() { return children[children.length - 1] ?? null } })
}

// ---------------------------------------------------------------------------
// 1. createRpcDispatcher - RPC 调度器纯逻辑
// ---------------------------------------------------------------------------

describe("createRpcDispatcher - RPC 调度器", () => {
  it("dispatch 创建带唯一 id 的待处理请求", async () => {
    const dispatcher = createRpcDispatcher(5000)
    const pending = dispatcher.dispatch("test-method", { foo: "bar" })
    expect(pending.id).toMatch(/^[0-9a-f-]{36}$/i) // UUID
    expect(dispatcher.pendingCount()).toBe(1)
    // 清理 (await rejection 避免 unhandled rejection)
    pending.cancel("test cleanup")
    await expect(pending.promise).rejects.toThrow("test cleanup")
  })

  it("handleMessage 匹配响应并 resolve promise", async () => {
    const dispatcher = createRpcDispatcher(5000)
    const pending = dispatcher.dispatch("test-method")
    const response: SidecarResponse = { id: pending.id, ok: true, result: "test-result" }
    const event = dispatcher.handleMessage(response)
    expect(event).toBeNull() // 响应不返回事件
    const result = await pending.promise
    expect(result).toBe("test-result")
    expect(dispatcher.pendingCount()).toBe(0)
  })

  it("handleMessage 处理失败响应并 reject promise", async () => {
    const dispatcher = createRpcDispatcher(5000)
    const pending = dispatcher.dispatch("test-method")
    const response: SidecarResponse = { id: pending.id, ok: false, error: "test error" }
    dispatcher.handleMessage(response)
    await expect(pending.promise).rejects.toThrow("test error")
  })

  it("handleMessage 处理事件消息 (含 event 字段)", () => {
    const dispatcher = createRpcDispatcher(5000)
    const event: SidecarEvent = { event: "ready", payload: { pid: 123 } }
    const result = dispatcher.handleMessage(event)
    expect(result).toEqual(event)
  })

  it("handleMessage 忽略无效消息", () => {
    const dispatcher = createRpcDispatcher(5000)
    expect(dispatcher.handleMessage(null)).toBeNull()
    expect(dispatcher.handleMessage("string")).toBeNull()
    expect(dispatcher.handleMessage(42)).toBeNull()
    expect(dispatcher.handleMessage({})).toBeNull()
    expect(dispatcher.handleMessage({ id: 123 })).toBeNull() // id 非 string
    expect(dispatcher.handleMessage({ event: 123 })).toBeNull() // event 非 string
  })

  it("handleMessage 忽略未知 id 的响应", () => {
    const dispatcher = createRpcDispatcher(5000)
    const response: SidecarResponse = { id: "unknown-id", ok: true, result: "x" }
    expect(dispatcher.handleMessage(response)).toBeNull()
    expect(dispatcher.pendingCount()).toBe(0)
  })

  it("超时自动 reject 待处理请求", async () => {
    const dispatcher = createRpcDispatcher(50) // 50ms 超时
    const pending = dispatcher.dispatch("slow-method")
    await expect(pending.promise).rejects.toThrow(/timeout.*slow-method/)
    expect(dispatcher.pendingCount()).toBe(0)
  })

  it("cancel 主动取消请求", async () => {
    const dispatcher = createRpcDispatcher(5000)
    const pending = dispatcher.dispatch("test-method")
    pending.cancel("cancelled by test")
    await expect(pending.promise).rejects.toThrow("cancelled by test")
    expect(dispatcher.pendingCount()).toBe(0)
  })

  it("rejectAll 批量拒绝所有待处理请求", async () => {
    const dispatcher = createRpcDispatcher(5000)
    const p1 = dispatcher.dispatch("method-1")
    const p2 = dispatcher.dispatch("method-2")
    const p3 = dispatcher.dispatch("method-3")
    expect(dispatcher.pendingCount()).toBe(3)
    dispatcher.rejectAll("sidecar crashed")
    await expect(p1.promise).rejects.toThrow("sidecar crashed")
    await expect(p2.promise).rejects.toThrow("sidecar crashed")
    await expect(p3.promise).rejects.toThrow("sidecar crashed")
    expect(dispatcher.pendingCount()).toBe(0)
  })

  it("多个并发请求按 id 分别匹配响应", async () => {
    const dispatcher = createRpcDispatcher(5000)
    const p1 = dispatcher.dispatch("method-1")
    const p2 = dispatcher.dispatch("method-2")
    // 乱序回送响应
    dispatcher.handleMessage({ id: p2.id, ok: true, result: "result-2" })
    dispatcher.handleMessage({ id: p1.id, ok: true, result: "result-1" })
    expect(await p1.promise).toBe("result-1")
    expect(await p2.promise).toBe("result-2")
  })
})

// ---------------------------------------------------------------------------
// 2. SidecarNotReadyError - 错误类
// ---------------------------------------------------------------------------

describe("SidecarNotReadyError", () => {
  it("默认消息", () => {
    const err = new SidecarNotReadyError()
    expect(err.message).toBe("sidecar not ready")
    expect(err.name).toBe("SidecarNotReadyError")
    expect(err).toBeInstanceOf(Error)
  })

  it("自定义消息", () => {
    const err = new SidecarNotReadyError("custom message")
    expect(err.message).toBe("custom message")
  })

  it("instanceof 判别", () => {
    const err = new SidecarNotReadyError()
    expect(err instanceof SidecarNotReadyError).toBe(true)
    expect(err instanceof Error).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 3. 全局状态管理 (setSidecarClient / isSidecarReady / getSidecarEndpoint / clearSidecarEndpoint)
// ---------------------------------------------------------------------------

describe("全局状态管理", () => {
  beforeEach(() => {
    clearSidecarEndpoint()
  })

  afterEach(() => {
    clearSidecarEndpoint()
  })

  it("初始状态: isSidecarReady=false, endpoint.port=null", () => {
    expect(isSidecarReady()).toBe(false)
    expect(getSidecarEndpoint()).toEqual({ port: null, password: null })
  })

  it("setSidecarClient(null) 清除状态", () => {
    setSidecarClient(null)
    expect(isSidecarReady()).toBe(false)
    expect(getSidecarEndpoint().port).toBeNull()
  })

  it("setSidecarClient(client) 注入但 status!=running 时 isSidecarReady=false", () => {
    const client = createMockSidecarClient({ getStatus: () => "starting" })
    setSidecarClient(client)
    expect(isSidecarReady()).toBe(false)
    // endpoint.port 在 setSidecarClient 时设为 0 (占位), 但 isSidecarReady 看 status
    expect(getSidecarEndpoint().port).toBe(0)
  })

  it("setSidecarClient(client) 注入且 status=running 时 isSidecarReady=true", () => {
    const client = createMockSidecarClient({ getStatus: () => "running" })
    setSidecarClient(client)
    expect(isSidecarReady()).toBe(true)
    expect(getSidecarEndpoint().port).toBe(0) // IPC 占位值
    expect(getSidecarEndpoint().password).toBeNull()
  })

  it("clearSidecarEndpoint 重置全局状态", () => {
    const client = createMockSidecarClient()
    setSidecarClient(client)
    clearSidecarEndpoint()
    expect(isSidecarReady()).toBe(false)
    expect(getSidecarEndpoint()).toEqual({ port: null, password: null })
  })

  it("setSidecarEndpoint 在 sidecar-client 未注入时记录 endpoint", () => {
    setSidecarEndpoint(8080, "secret")
    expect(getSidecarEndpoint()).toEqual({ port: 8080, password: "secret" })
  })

  it("setSidecarEndpoint 在 sidecar-client 已注入时无操作", () => {
    const client = createMockSidecarClient()
    setSidecarClient(client)
    setSidecarEndpoint(9999, "ignored")
    // endpoint 仍为 setSidecarClient 设置的占位值
    expect(getSidecarEndpoint()).toEqual({ port: 0, password: null })
  })

  it("killSidecar 在 sidecar-client 未注入时返回 killed=false", () => {
    const result = killSidecar()
    expect(result.killed).toBe(false)
    expect(result.reason).toBeDefined()
  })

  it("killSidecar 在 sidecar-client 已注入时返回 killed=true", () => {
    const client = createMockSidecarClient()
    setSidecarClient(client)
    const result = killSidecar()
    expect(result.killed).toBe(true)
    expect(result.reason).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// 4. callSidecar - HTTP-style API → RPC 调用
// ---------------------------------------------------------------------------

describe("callSidecar - HTTP path → RPC method 转换", () => {
  beforeEach(() => {
    clearSidecarEndpoint()
  })

  afterEach(() => {
    clearSidecarEndpoint()
  })

  it("sidecar 未就绪时抛 SidecarNotReadyError", async () => {
    expect(isSidecarReady()).toBe(false)
    await expect(callSidecar("/sessions")).rejects.toBeInstanceOf(SidecarNotReadyError)
  })

  it("GET /sessions → session:list", async () => {
    const client = createMockSidecarClient({
      request: async <T>(_method: string): Promise<T> => {
        return [{ id: "s1", title: "Session 1" }] as T
      },
    })
    setSidecarClient(client)
    const result = await callSidecar<Array<{ id: string; title: string }>>("/sessions")
    expect(result).toEqual([{ id: "s1", title: "Session 1" }])
  })

  it("POST /sessions → session:create (含 body)", async () => {
    let receivedMethod = ""
    let receivedParams: unknown
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method
        receivedParams = params
        return { id: "new-session" } as T
      },
    })
    setSidecarClient(client)
    const result = await callSidecar<{ id: string }>("/sessions", {
      method: "POST",
      body: { title: "New Session" },
    })
    expect(receivedMethod).toBe("session:create")
    expect(receivedParams).toEqual({ title: "New Session" })
    expect(result).toEqual({ id: "new-session" })
  })

  it("DELETE /sessions/:id → session:delete", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return undefined as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/sessions/abc-123", { method: "DELETE" })
    expect(receivedMethod).toBe("session:delete")
  })

  it("PATCH /sessions/:id → session:update (含 body)", async () => {
    let receivedMethod = ""
    let receivedParams: unknown
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method
        receivedParams = params
        return undefined as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/sessions/abc", { method: "PATCH", body: { title: "Updated" } })
    expect(receivedMethod).toBe("session:update")
    expect(receivedParams).toEqual({ title: "Updated" })
  })

  it("GET /config → config:get (无 query)", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return {} as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/config")
    expect(receivedMethod).toBe("config:get")
  })

  it("GET /config?key=foo → config:get (query 提取为 params)", async () => {
    let receivedParams: unknown
    const client = createMockSidecarClient({
      request: async <T>(_method: string, params?: unknown): Promise<T> => {
        receivedParams = params
        return null as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/config?key=foo")
    expect(receivedParams).toBe("foo")
  })

  it("PUT /config → config:set (含 body)", async () => {
    let receivedMethod = ""
    let receivedParams: unknown
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method
        receivedParams = params
        return undefined as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/config", { method: "PUT", body: { key: "k", value: "v" } })
    expect(receivedMethod).toBe("config:set")
    expect(receivedParams).toEqual({ key: "k", value: "v" })
  })

  it("POST /config/reset → config:reset", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return undefined as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/config/reset", { method: "POST" })
    expect(receivedMethod).toBe("config:reset")
  })

  it("GET /providers → provider:list", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return [] as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/providers")
    expect(receivedMethod).toBe("provider:list")
  })

  it("POST /providers/:id/test → provider:test", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return { ok: true } as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/providers/anthropic/test", { method: "POST" })
    expect(receivedMethod).toBe("provider:test")
  })

  it("PUT /providers/default → provider:set-default", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return undefined as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/providers/default", { method: "PUT", body: { id: "anthropic" } })
    expect(receivedMethod).toBe("provider:set-default")
  })

  it("GET /tools → tool:list", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return [] as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/tools")
    expect(receivedMethod).toBe("tool:list")
  })

  it("POST /llm/complete → llm:complete (含 body)", async () => {
    let receivedMethod = ""
    let receivedParams: unknown
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method
        receivedParams = params
        return { text: "response" } as T
      },
    })
    setSidecarClient(client)
    const result = await callSidecar<{ text: string }>("/llm/complete", {
      method: "POST",
      body: { prompt: "hi", model: "gpt-4" },
    })
    expect(receivedMethod).toBe("llm:complete")
    expect(receivedParams).toEqual({ prompt: "hi", model: "gpt-4" })
    expect(result).toEqual({ text: "response" })
  })

  it("不支持的 path 抛错", async () => {
    const client = createMockSidecarClient()
    setSidecarClient(client)
    await expect(callSidecar("/unknown")).rejects.toThrow(/unsupported path\/method/)
    await expect(callSidecar("/sessions", { method: "PUT" })).rejects.toThrow(/unsupported path\/method/)
  })

  it("默认 method 为 GET", async () => {
    let receivedMethod = ""
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method
        return [] as T
      },
    })
    setSidecarClient(client)
    await callSidecar("/sessions") // 不传 method, 默认 GET
    expect(receivedMethod).toBe("session:list")
  })
})

// ---------------------------------------------------------------------------
// 5. createSidecarClient - 状态机 (使用 mock forkImpl)
// ---------------------------------------------------------------------------

describe("createSidecarClient - 状态机", () => {
  it("entryPath 不存在时抛错", () => {
    expect(() =>
      createSidecarClient({
        entryPath: "/nonexistent/path/sidecar-entry.js",
        forkImpl: createMockFork(),
      }),
    ).toThrow(/sidecar entry not found/)
  })

  it("初始状态为 pending", () => {
    // 创建临时文件作为 entryPath
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts` // 自身文件存在
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: createMockFork({ autoReady: false }),
    })
    expect(client.getStatus()).toBe("pending")
  })

  it("start() 后收到 ready 事件 → 状态变为 running", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({ autoReady: true, readyDelayMs: 10 })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    })
    expect(client.getStatus()).toBe("pending")
    await client.start()
    expect(client.getStatus()).toBe("running")
  })

  it("start() 后子进程立即退出 → 状态变为 crashed", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({ autoReady: false, exitImmediately: true, exitCode: 1 })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    })
    await expect(client.start()).rejects.toThrow(/sidecar failed to start|exited before ready/)
    expect(client.getStatus()).toBe("crashed")
  })

  it("start() 超时 → 状态变为 crashed", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({ autoReady: false }) // 不发送 ready, 也不退出
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 50, // 50ms 超时
    })
    await expect(client.start()).rejects.toThrow(/startup timeout/)
    expect(client.getStatus()).toBe("crashed")
  })

  it("running 状态下 request() 发送 RPC 并接收响应", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({
      autoReady: true,
      handleRequest: (req) => {
        if (req.method === "ping") return { pong: true }
        if (req.method === "echo") return { echo: req.params }
        throw new Error(`unknown method: ${req.method}`)
      },
    })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
      requestTimeoutMs: 1000,
    })
    await client.start()
    expect(client.getStatus()).toBe("running")

    const pingResult = await client.request<{ pong: boolean }>("ping")
    expect(pingResult).toEqual({ pong: true })

    const echoResult = await client.request<{ echo: unknown }>("echo", { msg: "hello" })
    expect(echoResult).toEqual({ echo: { msg: "hello" } })
  })

  it("running 状态下 request() 收到错误响应时 reject", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({
      autoReady: true,
      handleRequest: () => {
        throw new Error("handler error")
      },
    })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
      requestTimeoutMs: 1000,
    })
    await client.start()
    await expect(client.request("test-method")).rejects.toThrow("handler error")
  })

  it("非 running 状态下 request() 抛错", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: createMockFork({ autoReady: false }),
      startTimeoutMs: 1000,
    })
    expect(client.getStatus()).toBe("pending")
    await expect(client.request("ping")).rejects.toThrow(/sidecar not running/)
  })

  it("stop() 终止子进程并设置状态为 stopped", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({ autoReady: true })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    })
    await client.start()
    expect(client.getStatus()).toBe("running")
    await client.stop()
    expect(client.getStatus()).toBe("stopped")
  })

  it("onStatusChange 监听状态变更", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({ autoReady: true, readyDelayMs: 10 })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    })
    const statuses: string[] = []
    client.onStatusChange((s) => statuses.push(s))
    await client.start()
    await client.stop()
    // 状态序列: starting → running → stopped
    expect(statuses).toContain("starting")
    expect(statuses).toContain("running")
    expect(statuses).toContain("stopped")
  })

  it("onEvent 监听 sidecar 事件", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({ autoReady: true, readyDelayMs: 10 })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    })
    const events: SidecarEvent[] = []
    client.onEvent((e) => events.push(e))
    await client.start()
    // 应收到 ready 事件
    expect(events.some((e) => e.event === "ready")).toBe(true)
  })

  it("重复 start() 在已运行时无操作", async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`
    const mockFork = createMockFork({ autoReady: true })
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    })
    await client.start()
    expect(client.getStatus()).toBe("running")
    await client.start() // 重复调用
    expect(client.getStatus()).toBe("running")
    expect(mockFork.children.length).toBe(1) // 只 fork 一次
  })
})
