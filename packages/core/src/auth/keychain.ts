// @codepilot/core — Keychain Service（P1-5 多源认证最小版）
//
// 跨平台抽象：
//   - macOS：`security` CLI（Keychain Access）
//   - Windows：`cmdkey` CLI（Credential Manager）
//   - Linux：文件存储（~/.config/codepilot/secrets.json，0600 权限）
//
// 实际 CLI 调用为 stub（TODO 标注），仅保留平台判断与接口契约。
//
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + Layer.effect + Schema.TaggedError

import { Context, Effect, Layer, Schema } from "effect"

// ============================================================================
// KeychainError
// ============================================================================

export class KeychainError extends Schema.TaggedError<KeychainError>()("KeychainError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// 平台标识
// ============================================================================

export type KeychainPlatform = "darwin" | "win32" | "linux"

/** 当前平台（process.platform 的窄化视图） */
export const detectPlatform = (): KeychainPlatform => {
  const p = process.platform
  if (p === "darwin" || p === "win32" || p === "linux") return p
  // 未知平台兜底为 linux（文件存储）
  return "linux"
}

// ============================================================================
// KeychainService Service
// ============================================================================

export class KeychainService extends Context.Tag("KeychainService")<
  KeychainService,
  {
    /** 写入 secret（若已存在则覆盖） */
    readonly setSecret: (
      service: string,
      account: string,
      secret: string,
    ) => Effect.Effect<void, KeychainError>
    /** 读取 secret；不存在返回 null */
    readonly getSecret: (
      service: string,
      account: string,
    ) => Effect.Effect<string | null, KeychainError>
    /** 删除 secret；不存在视为成功 */
    readonly deleteSecret: (
      service: string,
      account: string,
    ) => Effect.Effect<void, KeychainError>
    /** 当前平台 */
    readonly getPlatform: () => KeychainPlatform
  }
>() {}

// ============================================================================
// 内部辅助：CLI 执行 stub
// ============================================================================

/**
 * 执行平台 CLI 命令的 stub。
 * TODO(P1-5): 用 node:child_process exec + Effect.tryPromise 包装真实调用。
 */
const execCli = (args: ReadonlyArray<string>): Effect.Effect<string, KeychainError> =>
  Effect.fail(
    new KeychainError({
      message: `CLI 执行尚未实现（stub）：${args.join(" ")}`,
    }),
  )

// ============================================================================
// KeychainServiceLive — 跨平台生产实现（CLI 调用为 stub）
// ============================================================================

export const KeychainServiceLive = Layer.effect(
  KeychainService,
  Effect.gen(function* () {
    const platform = detectPlatform()

    return KeychainService.of({
      getPlatform: () => platform,

      setSecret: (service, account, secret) =>
        Effect.gen(function* () {
          // TODO(P1-5): 实现真实 CLI 调用
          // - darwin:  `security add-generic-password -s <service> -a <account> -w <secret> -U`
          // - win32:   `cmdkey /generic:<service> /user:<account> /pass:<secret>`
          // - linux:   写入 ~/.config/codepilot/secrets.json（0600）
          yield* execCli([
            "set-secret",
            platform,
            service,
            account,
            `<${secret.length} chars>`,
          ])
        }),

      getSecret: (service, account) =>
        Effect.gen(function* () {
          // TODO(P1-5): 实现真实 CLI 调用
          // - darwin:  `security find-generic-password -s <service> -a <account> -w`
          // - win32:   `cmdkey /list:<service>` 并解析（cmdkey 不直接返回密码，
          //            Windows 推荐用 PowerShell Credential Manager API）
          // - linux:   读取 secrets.json 中对应条目
          yield* execCli(["get-secret", platform, service, account])
          // stub 模式下未命中
          return null
        }),

      deleteSecret: (service, account) =>
        Effect.gen(function* () {
          // TODO(P1-5): 实现真实 CLI 调用
          // - darwin:  `security delete-generic-password -s <service> -a <account>`
          // - win32:   `cmdkey /delete:<service>`
          // - linux:   从 secrets.json 移除并落盘
          yield* execCli(["delete-secret", platform, service, account])
        }),
    })
  }),
)

// ============================================================================
// KeychainServiceTest — 测试用 in-memory 实现
// ============================================================================

export const KeychainServiceTest = Layer.effect(
  KeychainService,
  Effect.gen(function* () {
    // 内存存储：key = `${service}\x00${account}`
    const store = new Map<string, string>()
    const k = (s: string, a: string) => `${s}\x00${a}`

    return KeychainService.of({
      getPlatform: () => "linux",
      setSecret: (service, account, secret) =>
        Effect.sync(() => {
          store.set(k(service, account), secret)
        }),
      getSecret: (service, account) =>
        Effect.sync(() => store.get(k(service, account)) ?? null),
      deleteSecret: (service, account) =>
        Effect.sync(() => {
          store.delete(k(service, account))
        }),
    })
  }),
)
