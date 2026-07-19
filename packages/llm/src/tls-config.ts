// @codepilot/llm — TLS 配置注入（Task P1-12 集成）
//
// 职责：
//   - 提供可选的 TlsConfigService Context.Tag，承载 mTLS 客户端证书 + 自定义 CA
//   - 从环境变量加载 PEM 内容（与 @codepilot/core/auth 行为对齐）：
//       CODEPILOT_CLIENT_CERT / CODEPILOT_CLIENT_KEY / CODEPILOT_CLIENT_KEY_PASSPHRASE
//       CODEPILOT_CA_CERT / NODE_EXTRA_CA_CERTS
//   - 提供 applyTlsToFetchInit() helper，把 TLS 选项注入到 fetch init：
//       - Bun 运行时：写入 init.tls 字段（Bun fetch 原生支持）
//       - Node.js 运行时：写入 init.dispatcher 字段（需调用方提供 undici Agent）
//   - providers 通过 Effect.serviceOption(TlsConfigService) 获取（可选依赖，
//     未注册时不影响现有行为，保持向后兼容）
//
// 设计约束：
//   - llm 包不依赖 core（依赖方向：core → llm），故本模块独立实现 TLS 加载
//   - 不引入新依赖（仅 node:fs / node:tls，dispatcher 仅在 Node.js 运行时按需 lazy require）
//   - 私钥密码仅内存传递，不写入日志
//   - Effect 模式：Context.Tag + Layer.effect + Schema.TaggedError

import { Context, Effect, Layer, Schema } from "effect"

// ============================================================================
// TlsConfigError
// ============================================================================

export class TlsConfigError extends Schema.TaggedError<TlsConfigError>()(
  "TlsConfigError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

// ============================================================================
// TlsFetchOptions — 通用 TLS 选项（与 node:tls.SecureContextOptions 字段子集）
// ============================================================================

export interface TlsFetchOptions {
  cert?: string | ReadonlyArray<string>
  key?: string | ReadonlyArray<string>
  ca?: string | ReadonlyArray<string> | Buffer
  passphrase?: string
}

/**
 * fetch init 中可注入 TLS 选项的字段（跨运行时）。
 *
 * 注意：不 extends RequestInit 以避免与 undici Dispatcher 类型冲突；
 * 调用方在使用时通过类型断言合并到 RequestInit。
 */
export interface FetchInitWithTls {
  method?: string
  // HeadersInit / BodyInit 在 llm 包 lib（ES2022 only）中不存在，用 unknown
  headers?: unknown
  body?: unknown
  /** Bun 原生 fetch 的 TLS 选项字段 */
  tls?: TlsFetchOptions
  /** Node.js undici dispatcher（仅 Node.js 运行时使用） */
  dispatcher?: unknown
  [key: string]: unknown
}

// ============================================================================
// 运行时检测
// ============================================================================

/** 是否运行在 Bun 中（typeof Bun !== 'undefined'）。 */
export const isBunRuntime = (): boolean =>
  typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"

// ============================================================================
// TlsConfigService — Context.Tag Service
// ============================================================================

export class TlsConfigService extends Context.Tag("TlsConfigService")<
  TlsConfigService,
  {
    /**
     * 获取 TLS 选项。未配置 mTLS/CA 时返回 null（调用方走默认 fetch 行为）。
     * 返回的对象可直接用于 Bun fetch 的 tls 字段。
     */
    readonly getTlsOptions: () => Effect.Effect<TlsFetchOptions | null, never>
    /** 是否已配置 mTLS（cert+key 同时存在）。 */
    readonly isMtlsEnabled: () => Effect.Effect<boolean, never>
    /** 是否已配置自定义 CA。 */
    readonly hasCustomCa: () => Effect.Effect<boolean, never>
    /** 清空缓存（测试用）。 */
    readonly clearCache: () => Effect.Effect<void, never>
  }
>() {}

// ============================================================================
// 内部：从环境变量加载 PEM
// ============================================================================

const PEM_CERT_BEGIN = "-----BEGIN CERTIFICATE-----"
const PEM_KEY_BEGIN_PATTERNS = [
  "-----BEGIN PRIVATE KEY-----",
  "-----BEGIN RSA PRIVATE KEY-----",
  "-----BEGIN EC PRIVATE KEY-----",
  "-----BEGIN ENCRYPTED PRIVATE KEY-----",
]

const isPemCert = (s: string): boolean =>
  typeof s === "string" &&
  s.includes(PEM_CERT_BEGIN) &&
  s.includes("-----END CERTIFICATE-----")

const isPemKey = (s: string): boolean =>
  typeof s === "string" && PEM_KEY_BEGIN_PATTERNS.some((p) => s.includes(p))

const readFileSafe = async (
  filePath: string,
): Promise<string | null> => {
  try {
    const fs = await import("node:fs/promises")
    return await fs.readFile(filePath, { encoding: "utf8" })
  } catch {
    return null
  }
}

interface LoadedTls {
  readonly cert?: string
  readonly key?: string
  readonly ca?: string
  readonly passphrase?: string
}

const loadFromEnv = async (): Promise<LoadedTls> => {
  const result: { cert?: string; key?: string; ca?: string; passphrase?: string } = {}

  const certPath = process.env.CODEPILOT_CLIENT_CERT
  if (certPath) {
    const content = await readFileSafe(certPath)
    if (content && isPemCert(content)) result.cert = content
  }

  const keyPath = process.env.CODEPILOT_CLIENT_KEY
  if (keyPath) {
    const content = await readFileSafe(keyPath)
    if (content && isPemKey(content)) result.key = content
  }

  if (process.env.CODEPILOT_CLIENT_KEY_PASSPHRASE) {
    result.passphrase = process.env.CODEPILOT_CLIENT_KEY_PASSPHRASE
  }

  const caPath = process.env.CODEPILOT_CA_CERT ?? process.env.NODE_EXTRA_CA_CERTS
  if (caPath) {
    const content = await readFileSafe(caPath)
    if (content && isPemCert(content)) result.ca = content
  }

  return result
}

// ============================================================================
// TlsConfigServiceLive — 生产实现
// ============================================================================

export const TlsConfigServiceLive = Layer.effect(
  TlsConfigService,
  Effect.gen(function* () {
    // 单次加载缓存（环境变量在进程生命周期内不变）
    let cached: TlsFetchOptions | null | undefined = undefined

    const loadOnce: () => Effect.Effect<TlsFetchOptions | null, never> = () =>
      Effect.gen(function* () {
        if (cached !== undefined) return cached
        // 用 either 把错误转为 Left，保持错误通道为 never
        const either = yield* Effect.tryPromise({
          try: () => loadFromEnv(),
          catch: () => new Error("loadFromEnv failed"),
        }).pipe(Effect.either)
        const loaded: LoadedTls | null =
          either._tag === "Right" ? either.right : null
        const hasMtls = Boolean(loaded?.cert && loaded?.key)
        const hasCa = Boolean(loaded?.ca)
        if (!hasMtls && !hasCa) {
          cached = null
        } else {
          const opts: TlsFetchOptions = {}
          if (loaded!.cert) opts.cert = loaded!.cert
          if (loaded!.key) opts.key = loaded!.key
          if (loaded!.ca) opts.ca = loaded!.ca
          if (loaded!.passphrase) opts.passphrase = loaded!.passphrase
          cached = opts
        }
        return cached
      })

    return TlsConfigService.of({
      getTlsOptions: loadOnce,

      isMtlsEnabled: () =>
        Effect.gen(function* () {
          const opts = yield* loadOnce()
          return Boolean(opts?.cert && opts?.key)
        }),

      hasCustomCa: () =>
        Effect.gen(function* () {
          const opts = yield* loadOnce()
          return Boolean(opts?.ca)
        }),

      clearCache: () =>
        Effect.sync(() => {
          cached = undefined
        }),
    })
  }),
)

// ============================================================================
// TlsConfigServiceTest — 测试用 stub
// ============================================================================

export const makeTlsConfigServiceTest = (
  options: TlsFetchOptions | null = null,
): Layer.Layer<TlsConfigService> =>
  Layer.succeed(
    TlsConfigService,
    TlsConfigService.of({
      getTlsOptions: () => Effect.succeed(options),
      isMtlsEnabled: () =>
        Effect.succeed(Boolean(options?.cert && options?.key)),
      hasCustomCa: () => Effect.succeed(Boolean(options?.ca)),
      clearCache: () => Effect.void,
    }),
  )

// ============================================================================
// applyTlsToFetchInit — 把 TLS 选项注入到 fetch init
// ============================================================================

/**
 * 把 TLS 选项注入到 fetch init（运行时感知）。
 *
 * - Bun：写入 init.tls（Bun fetch 原生支持 mTLS）
 * - Node.js：写入 init.dispatcher（调用方负责提供 undici Agent；本函数仅附加
 *   tls 选项到 init，调用方可在调用前用 makeUndiciDispatcher 创建 dispatcher）
 *
 * 未配置 TLS 时返回原 init（不修改）。
 */
export const applyTlsToFetchInit = (
  init: RequestInit,
  tlsOptions: TlsFetchOptions | null,
): FetchInitWithTls => {
  if (!tlsOptions) return init as FetchInitWithTls
  // 跨运行时：附加 tls 字段（Bun 原生读取，Node.js 调用方按需包装为 dispatcher）
  return { ...init, tls: tlsOptions } as FetchInitWithTls
}

/**
 * 创建 Node.js undici Agent（dispatcher）作为 fetch 的 dispatcher。
 * 仅在 Node.js 运行时使用；Bun 运行时返回 null（用 init.tls 即可）。
 *
 * 注意：本函数 lazy require undici，避免在 Bun 环境加载该依赖。
 * 若 undici 未安装（极少见，Node 18+ 内置），返回 null 并由调用方走默认 fetch。
 */
export const makeNodeDispatcher = (
  tlsOptions: TlsFetchOptions,
): Effect.Effect<unknown | null, TlsConfigError> =>
  Effect.try({
    try: () => {
      if (isBunRuntime()) return null
      // lazy require 避免在 Bun 环境加载
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const undici = require("undici") as {
        Agent: new (opts: unknown) => unknown
      }
      return new undici.Agent({
        connect: {
          cert: tlsOptions.cert,
          key: tlsOptions.key,
          ...(tlsOptions.ca && { ca: tlsOptions.ca }),
          ...(tlsOptions.passphrase && { passphrase: tlsOptions.passphrase }),
        },
      })
    },
    catch: (e) =>
      new TlsConfigError({
        message: `创建 Node.js undici dispatcher 失败: ${
          e instanceof Error ? e.message : String(e)
        }`,
        cause: e,
      }),
  })

/**
 * 完整的 TLS-aware fetch 包装：
 *   1. 从 Context 中读取 TlsConfigService（可选依赖，未注册则直接 fetch）
 *   2. 应用 TLS 选项到 init
 *   3. 调用 fetch
 *
 * providers 可用此 helper 替代裸 fetch，自动获得 mTLS 支持。
 */
export const tlsFetch = (
  url: string | URL,
  init: RequestInit = {},
): Effect.Effect<Response, TlsConfigError, TlsConfigService> =>
  Effect.gen(function* () {
    const tlsService = yield* TlsConfigService
    const tlsOptions = yield* tlsService.getTlsOptions()
    if (!tlsOptions) {
      return yield* Effect.tryPromise({
        try: () => fetch(url, init),
        catch: (e) =>
          new TlsConfigError({
            message: `fetch 失败: ${e instanceof Error ? e.message : String(e)}`,
            cause: e,
          }),
      })
    }

    const initWithTls = applyTlsToFetchInit(init, tlsOptions)

    // Bun：直接用 init.tls
    if (isBunRuntime()) {
      return yield* Effect.tryPromise({
        try: () => fetch(url, initWithTls as RequestInit),
        catch: (e) =>
          new TlsConfigError({
            message: `mTLS fetch 失败: ${
              e instanceof Error ? e.message : String(e)
            }`,
            cause: e,
          }),
      })
    }

    // Node.js：尝试创建 undici dispatcher
    const dispatcher = yield* makeNodeDispatcher(tlsOptions)
    const finalInit: RequestInit = {
      ...initWithTls,
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit
    return yield* Effect.tryPromise({
      try: () => fetch(url, finalInit),
      catch: (e) =>
        new TlsConfigError({
          message: `mTLS fetch 失败: ${
            e instanceof Error ? e.message : String(e)
          }`,
          cause: e,
        }),
    })
  })
