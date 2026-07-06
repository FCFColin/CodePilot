// OutputFilterService (Layer 3) - 输出过滤与脱敏
// 迁移自 codepilot_security/output_filter.py + _redactor.py
import { Context, Effect, Layer, Data } from "effect"
import {
  REDACTED_PLACEHOLDER,
  SENSITIVE_KEY_PATTERNS,
  MAX_TOOL_RESULT_LENGTH,
} from "./types"

// ---------------------------------------------------------------------------
// 脱敏正则 (迁移自 _redactor.py)
// ---------------------------------------------------------------------------

const VALUE_REDACT_PATTERNS: RegExp[] = Array.from(SENSITIVE_KEY_PATTERNS).map(
  (kw) => new RegExp(`(${kw})['"\\s]*[:=]\\s*\\S+`, "gi"),
)

const ENV_VAR_PATTERN =
  /\b([A-Z][A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|KEY|CREDENTIAL)[A-Z0-9_]*)=\S+/gi

const ENV_NAME_PATTERN = /\b([A-Z][A-Z0-9_]{2,})=\S+/g

const PATH_PATTERNS: RegExp[] = [
  /[A-Za-z]:[/\\][^\s'"]+/gi,
  /\/(?:home|usr|var|etc|opt|tmp|root|app|src|build)\/[^\s'"]+/g,
]

// ---------------------------------------------------------------------------
// 脱敏函数
// ---------------------------------------------------------------------------

/** 脱敏敏感值 (api_key=xxx, password=yyy 等) */
export function redactSensitiveValues(text: string): string {
  let result = text
  for (const pattern of VALUE_REDACT_PATTERNS) {
    result = result.replace(pattern, (_m, p1) => `${p1}=${REDACTED_PLACEHOLDER}`)
  }
  return result
}

/** 脱敏环境变量 (FOO_BAR=baz123) */
export function redactEnvVars(text: string): string {
  let result = text.replace(ENV_VAR_PATTERN, (_m, p1) => `${p1}=${REDACTED_PLACEHOLDER}`)
  result = result.replace(ENV_NAME_PATTERN, (_m, p1) => `${p1}=${REDACTED_PLACEHOLDER}`)
  return result
}

/** 脱敏文件路径 */
export function redactPaths(text: string): string {
  let result = text
  for (const pattern of PATH_PATTERNS) {
    result = result.replace(pattern, REDACTED_PLACEHOLDER)
  }
  return result
}

/** 统一脱敏 (路径 -> 环境变量 -> 敏感值) */
export function sanitizeText(text: string): string {
  let result = text
  result = redactPaths(result)
  result = redactEnvVars(result)
  result = redactSensitiveValues(result)
  return result
}

// ---------------------------------------------------------------------------
// OutputFilterService Effect Service (Layer 3)
// ---------------------------------------------------------------------------

export class OutputFilterService extends Context.Tag("OutputFilterService")<
  OutputFilterService,
  {
    /** 过滤错误响应中的敏感信息 */
    readonly sanitizeErrorResponse: (
      error: Error | string,
      includeTraceback?: boolean,
    ) => Effect.Effect<string, never, never>
    /** 过滤工具执行结果中的敏感信息 */
    readonly sanitizeToolResult: (
      result: string,
      maxLength?: number,
    ) => Effect.Effect<string, never, never>
    /** 脱敏任意文本 */
    readonly sanitize: (text: string) => Effect.Effect<string, never, never>
  }
>() {}

export const OutputFilterLive = Layer.succeed(OutputFilterService, {
  sanitizeErrorResponse: (error, includeTraceback = false) =>
    Effect.sync(() => {
      let raw: string
      if (error instanceof Error) {
        if (includeTraceback && error.stack) {
          raw = error.stack
        } else {
          raw = `${error.name}: ${error.message}`
        }
      } else {
        raw = String(error)
      }
      return sanitizeText(raw)
    }),
  sanitizeToolResult: (result, maxLength = MAX_TOOL_RESULT_LENGTH) =>
    Effect.sync(() => {
      let sanitized = sanitizeText(result)
      if (sanitized.length > maxLength) {
        sanitized = sanitized.slice(0, maxLength) + "\n...[truncated]"
      }
      return sanitized
    }),
  sanitize: (text) => Effect.sync(() => sanitizeText(text)),
})