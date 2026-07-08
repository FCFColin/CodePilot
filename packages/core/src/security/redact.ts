// 脱敏工具 (共享于 sandbox.ts 和 filter.ts)
import { REDACTED_PLACEHOLDER, SENSITIVE_KEY_PATTERNS } from "./types"

const VALUE_REDACT_RE = new RegExp(
  "(" + Array.from(SENSITIVE_KEY_PATTERNS).join("|") + `)['"\\s]*[:=]\\s*\\S+`,
  "gi",
)

export const ENV_VAR_RE = /\b([A-Z][A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|KEY|CREDENTIAL)[A-Z0-9_]*)=\S+/gi
export const ENV_NAME_RE = /\b([A-Z][A-Z0-9_]{2,})=\S+/g

export function redactSensitiveValues(text: string): string {
  return text.replace(VALUE_REDACT_RE, (m, p1) => p1 + "=" + REDACTED_PLACEHOLDER)
}

export function redactEnvVars(text: string): string {
  let r = text.replace(ENV_VAR_RE, (m, p1) => p1 + "=" + REDACTED_PLACEHOLDER)
  r = r.replace(ENV_NAME_RE, (m, p1) => p1 + "=" + REDACTED_PLACEHOLDER)
  return r
}
