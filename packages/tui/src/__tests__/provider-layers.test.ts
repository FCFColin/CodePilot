// provider-layers.test.ts - Phase 3 T3.2 MVP: 5 个核心 Provider Effect Layer 集成测试
//
// 验证:
// - TuiConfigLive / SdkLive / ProjectLive / KvLive / ToastLive 各自可独立运行
// - TuiProviderLayersLive 聚合 Layer 可一次性 provide 5 个 Service
// - EFFECT_LAYERED_PROVIDERS = 5, TOTAL_PROVIDER_COUNT = 28

import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  TuiConfigService,
  TuiConfigLive,
  SdkService,
  SdkLive,
  ProjectService,
  ProjectLive,
  KvService,
  KvLive,
  ToastService,
  ToastLive,
  TuiProviderLayersLive,
  EFFECT_LAYERED_PROVIDERS,
  TOTAL_PROVIDER_COUNT,
  PENDING_LAYERED_PROVIDERS,
} from "../provider-layers"

describe("provider-layers.ts - 5 个核心 Provider Effect Layer (T3.2 MVP)", () => {
  // -------------------------------------------------------------------------
  // TuiConfigLive
  // -------------------------------------------------------------------------

  describe("TuiConfigLive (第 12 层 TuiConfigProvider)", () => {
    it("get 读取默认 mouse=false", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* TuiConfigService
          return yield* cfg.get("mouse")
        }).pipe(Effect.provide(TuiConfigLive)),
      )
      expect(result).toBe(false)
    })

    it("get 读取默认 leader_timeout=750", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* TuiConfigService
          return yield* cfg.get("leader_timeout")
        }).pipe(Effect.provide(TuiConfigLive)),
      )
      expect(result).toBe(750)
    })

    it("update 修改配置后 get 返回新值", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* TuiConfigService
          yield* cfg.update({ mouse: true })
          return yield* cfg.get("mouse")
        }).pipe(Effect.provide(TuiConfigLive)),
      )
      expect(result).toBe(true)
    })

    it("getAll 返回完整 TuiConfig", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* TuiConfigService
          return yield* cfg.getAll()
        }).pipe(Effect.provide(TuiConfigLive)),
      )
      expect(result.mouse).toBe(false)
      expect(result.leader_timeout).toBe(750)
    })
  })

  // -------------------------------------------------------------------------
  // SdkLive
  // -------------------------------------------------------------------------

  describe("SdkLive (第 14 层 SDKProvider)", () => {
    it("getUrl 默认返回 http://localhost:0", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const sdk = yield* SdkService
          return yield* sdk.getUrl()
        }).pipe(Effect.provide(SdkLive)),
      )
      expect(result).toBe("http://localhost:0")
    })

    it("getDirectory 默认 undefined", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const sdk = yield* SdkService
          return yield* sdk.getDirectory()
        }).pipe(Effect.provide(SdkLive)),
      )
      expect(result).toBeUndefined()
    })

    it("setUrl 更新后 getUrl 返回新值", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const sdk = yield* SdkService
          yield* sdk.setUrl("http://1.2.3.4:9999")
          return yield* sdk.getUrl()
        }).pipe(Effect.provide(SdkLive)),
      )
      expect(result).toBe("http://1.2.3.4:9999")
    })
  })

  // -------------------------------------------------------------------------
  // ProjectLive
  // -------------------------------------------------------------------------

  describe("ProjectLive (第 16 层 ProjectProvider)", () => {
    it("getCurrent 初始 undefined", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const p = yield* ProjectService
          return yield* p.getCurrent()
        }).pipe(Effect.provide(ProjectLive)),
      )
      expect(result).toBeUndefined()
    })

    it("register + get 注册并读取工作区", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const p = yield* ProjectService
          yield* p.register({ id: "ws-1", info: { path: "/tmp" } })
          return yield* p.get("ws-1")
        }).pipe(Effect.provide(ProjectLive)),
      )
      expect(result).toEqual({ path: "/tmp" })
    })

    it("setCurrent + getCurrent 设置并读取当前工作区", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const p = yield* ProjectService
          yield* p.setCurrent("ws-current")
          return yield* p.getCurrent()
        }).pipe(Effect.provide(ProjectLive)),
      )
      expect(result).toBe("ws-current")
    })

    it("list 返回所有注册的工作区", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const p = yield* ProjectService
          yield* p.register({ id: "a", info: 1 })
          yield* p.register({ id: "b", info: 2 })
          return yield* p.list()
        }).pipe(Effect.provide(ProjectLive)),
      )
      expect(result.length).toBe(2)
    })
  })

  // -------------------------------------------------------------------------
  // KvLive
  // -------------------------------------------------------------------------

  describe("KvLive (第 9 层 KVProvider)", () => {
    it("get 不存在的 key 返回 fallback", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const kv = yield* KvService
          return yield* kv.get("missing", "default")
        }).pipe(Effect.provide(KvLive)),
      )
      expect(result).toBe("default")
    })

    it("set + get 写入后读取", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const kv = yield* KvService
          yield* kv.set("foo", "bar")
          return yield* kv.get("foo", "")
        }).pipe(Effect.provide(KvLive)),
      )
      expect(result).toBe("bar")
    })

    it("remove 删除后 get 返回 fallback", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const kv = yield* KvService
          yield* kv.set("temp", 42)
          yield* kv.remove("temp")
          return yield* kv.get("temp", -1)
        }).pipe(Effect.provide(KvLive)),
      )
      expect(result).toBe(-1)
    })

    it("keys 列出所有 key", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const kv = yield* KvService
          yield* kv.set("k1", 1)
          yield* kv.set("k2", 2)
          return yield* kv.keys()
        }).pipe(Effect.provide(KvLive)),
      )
      expect(result).toContain("k1")
      expect(result).toContain("k2")
      expect(result.length).toBe(2)
    })
  })

  // -------------------------------------------------------------------------
  // ToastLive
  // -------------------------------------------------------------------------

  describe("ToastLive (第 10 层 ToastProvider)", () => {
    it("show 返回 toast id", async () => {
      const id = await Effect.runPromise(
        Effect.gen(function* () {
          const t = yield* ToastService
          return yield* t.show("hello", "info")
        }).pipe(Effect.provide(ToastLive)),
      )
      expect(typeof id).toBe("string")
      expect(id.length).toBeGreaterThan(0)
    })

    it("list 默认为空", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const t = yield* ToastService
          return yield* t.list()
        }).pipe(Effect.provide(ToastLive)),
      )
      expect(result.length).toBe(0)
    })

    it("show 后 list 包含该 toast", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const t = yield* ToastService
          yield* t.show("warning msg", "warn")
          return yield* t.list()
        }).pipe(Effect.provide(ToastLive)),
      )
      expect(result.length).toBe(1)
      expect(result[0]!.message).toBe("warning msg")
      expect(result[0]!.variant).toBe("warn")
    })

    it("dismiss 通过 id 删除 toast", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const t = yield* ToastService
          const id = yield* t.show("temp")
          yield* t.dismiss(id)
          return yield* t.list()
        }).pipe(Effect.provide(ToastLive)),
      )
      expect(result.length).toBe(0)
    })

    it("clear 清空所有 toast", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const t = yield* ToastService
          yield* t.show("a")
          yield* t.show("b")
          yield* t.show("c")
          yield* t.clear()
          return yield* t.list()
        }).pipe(Effect.provide(ToastLive)),
      )
      expect(result.length).toBe(0)
    })

    it("show 默认 variant=info", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const t = yield* ToastService
          yield* t.show("default variant")
          return yield* t.list()
        }).pipe(Effect.provide(ToastLive)),
      )
      expect(result[0]!.variant).toBe("info")
    })
  })

  // -------------------------------------------------------------------------
  // 聚合 Layer
  // -------------------------------------------------------------------------

  describe("TuiProviderLayersLive 聚合 Layer", () => {
    it("一次性 provide 5 个 Service", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* TuiConfigService
          const sdk = yield* SdkService
          const proj = yield* ProjectService
          const kv = yield* KvService
          const toast = yield* ToastService
          yield* kv.set("k", "v")
          yield* toast.show("hello")
          const cfgMouse = yield* cfg.get("mouse")
          const sdkUrl = yield* sdk.getUrl()
          const cur = yield* proj.getCurrent()
          const val = yield* kv.get("k", "")
          const toasts = yield* toast.list()
          return { cfgMouse, sdkUrl, cur, val, toastCount: toasts.length }
        }).pipe(Effect.provide(TuiProviderLayersLive)),
      )
      expect(result.cfgMouse).toBe(false)
      expect(result.sdkUrl).toBe("http://localhost:0")
      expect(result.cur).toBeUndefined()
      expect(result.val).toBe("v")
      expect(result.toastCount).toBe(1)
    })
  })

  // -------------------------------------------------------------------------
  // 常量验证
  // -------------------------------------------------------------------------

  describe("常量验证", () => {
    it("EFFECT_LAYERED_PROVIDERS 包含 5 个 Provider", () => {
      expect(EFFECT_LAYERED_PROVIDERS.length).toBe(5)
    })

    it("EFFECT_LAYERED_PROVIDERS 包含核心 5 个 Provider 名称", () => {
      expect(EFFECT_LAYERED_PROVIDERS).toContain("TuiConfigProvider")
      expect(EFFECT_LAYERED_PROVIDERS).toContain("SDKProvider")
      expect(EFFECT_LAYERED_PROVIDERS).toContain("ProjectProvider")
      expect(EFFECT_LAYERED_PROVIDERS).toContain("KVProvider")
      expect(EFFECT_LAYERED_PROVIDERS).toContain("ToastProvider")
    })

    it("TOTAL_PROVIDER_COUNT = 28 (与 components/App.tsx 对齐)", () => {
      expect(TOTAL_PROVIDER_COUNT).toBe(28)
    })

    it("PENDING_LAYERED_PROVIDERS 包含 23 个 (28-5=23)", () => {
      expect(PENDING_LAYERED_PROVIDERS.length).toBe(23)
    })

    it("5 + 23 = 28 (全部覆盖)", () => {
      expect(EFFECT_LAYERED_PROVIDERS.length + PENDING_LAYERED_PROVIDERS.length).toBe(28)
    })
  })
})
