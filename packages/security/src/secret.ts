import { Effect, Schema } from "effect"
import type { Brand } from "effect/Brand"

/** Symbol key 用于存放敏感明文（外部代码无法通过字符串属性访问读取） */
const SECRET_SYMBOL = Symbol("SecretStr")

/**
 * SafeSecret — SecretStr 的运行时载体（对应 pydantic.SecretStr）。
 *
 * 设计要点：
 * - 敏感值由 Symbol 包装，外部代码无法通过字符串属性访问读取
 * - 仅可通过 `getSecret()` 方法访问明文
 * - `toString()` / `toJSON()` / `util.inspect` 均返回 `[REDACTED]`
 *   覆盖以下泄露路径：
 *   - 字符串拼接（`"key=" + secret`）触发 toString()
 *   - 模板字符串（`` `key=${secret}` ``）触发 toString()
 *   - JSON.stringify(secret) 触发 toJSON()
 *   - console.log(secret) / util.inspect 触发 inspect custom symbol
 */
export class SafeSecret {
  private [SECRET_SYMBOL]: string
  private constructor(value: string) {
    this[SECRET_SYMBOL] = value
  }
  /** 内部构造路径（仅限本模块使用；外部请用 makeSecretStr） */
  static __internalMake(value: string): SafeSecret {
    return new SafeSecret(value)
  }
  /** 合法访问明文（对应 pydantic SecretStr.get_secret_value()） */
  getSecret(): string {
    return this[SECRET_SYMBOL]
  }
  /** 拦截字符串拼接 / String() 强制转换 */
  toString(): string {
    return "[REDACTED]"
  }
  /** 拦截 JSON.stringify（返回值会被 JSON.stringify 二次序列化为字符串字面量） */
  toJSON(): string {
    return "[REDACTED]"
  }
  /** 拦截 console.log / util.inspect（Node 自定义 inspect symbol） */
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "[REDACTED]"
  }
}

const SafeSecretSchema: Schema.Schema<SafeSecret, SafeSecret> = Schema.declare(
  (u): u is SafeSecret => u instanceof SafeSecret,
)

export const SecretStr: Schema.Schema<SafeSecret, string, never> = Schema.String.pipe(
  Schema.transformOrFail(
    SafeSecretSchema,
    {
      decode: (s) => Effect.succeed(SafeSecret.__internalMake(s)),
      encode: (a) => Effect.succeed(a.getSecret()),
    },
  ),
)

export type SecretStr = SafeSecret

export const makeSecretStr = (value: string): SecretStr => SafeSecret.__internalMake(value)

export const SecretBranded = SecretStr.pipe(Schema.brand("Secret"))
export type SecretBranded = SafeSecret & Brand<"Secret">

export const makeSecretBranded = (value: string): SecretBranded =>
  SafeSecret.__internalMake(value) as SecretBranded

export const getSecretValue = (s: SecretStr | undefined): string =>
  s?.getSecret() ?? ""
