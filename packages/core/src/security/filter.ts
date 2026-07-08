// OutputFilterService (Layer 3) - 输出过滤与脱敏
// 迁移自 codepilot_security/output_filter.py + _redactor.py
import { Context, Effect, Layer, Data } from "effect"
import {
  REDACTED_PLACEHOLDER,
  MAX_TOOL_RESULT_LENGTH,
} from "./types"
import { REDACTED_PLACEHOLDER, SENSITIVE_KEY_PATTERNS } from "./types"

const VALUE_REDACT_RE = new RegExp(
  "(" + Array.from(SENSITIVE_KEY_PATTERNS).join("|") + `)['"\\s]*[:=]\\s*\\S+`,
  "gi",
)

const ENV_VAR_RE = /\b([A-Z][A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|KEY|CREDENTIAL)[A-Z0-9_]*)=\S+/gi
const ENV_NAME_RE = /\b([A-Z][A-Z0-9_]{2,})=\S+/g

export function redactSensitiveValues(text: string): string {
  return text.replace(VALUE_REDACT_RE, (m, p1) => p1 + "=" + REDACTED_PLACEHOLDER)
}

export function redactEnvVars(text: string): string {
  let r = text.replace(ENV_VAR_RE, (m, p1) => p1 + "=" + REDACTED_PLACEHOLDER)
  r = r.replace(ENV_NAME_RE, (m, p1) => p1 + "=" + REDACTED_PLACEHOLDER)
  return r
}

// ---------------------------------------------------------------------------
// 脱敏工具
// ---------------------------------------------------------------------------

const PATH_PATTERNS: RegExp[] = [
  /[A-Za-z]:[/\\][^\s'"]+/gi,
  /\/(?:home|usr|var|etc|opt|tmp|root|app|src|build)\/[^\s'"]+/g,
]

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