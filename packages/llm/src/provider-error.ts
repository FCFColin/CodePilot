// @codepilot/llm - Provider error detection: context overflow
// Task 5.2: ref opencode provider-error.ts (34 lines), expanded to 24 patterns.
// Detects context overflow errors from LLM provider HTTP responses.

export const CONTEXT_OVERFLOW_PATTERNS: ReadonlyArray<RegExp> = [
  /context.*length/i, /context.*window/i, /maximum.*context/i,
  /token.*limit/i, /tokens.*limit/i, /input.*length/i,
  /prompt.*length/i, /prompt.*too.*long/i, /request.*too.*large/i,
  /payload.*too.*large/i, /413/i, /context_length_exceeded/i,
  /input.*tokens.*exceed/i, /max_input_tokens/i, /max_tokens.*exceed/i,
  /content.*filter/i, /safety/i, /content.*policy/i,
  /rate.*limit/i, /quota.*exceeded/i, /resource.*exhausted/i,
  /service.*unavailable/i, /overloaded/i, /capacity/i,
];

export interface ProviderError {
  readonly status: number;
  readonly body?: string;
  readonly message?: string;
}

export function isContextOverflow(error: ProviderError): boolean {
  const text = error.body ?? error.message ?? '';
  if (!text) return false;
  return CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(text));
}

export function isContextOverflowFailure(error: unknown): error is ProviderError {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { status?: unknown; body?: unknown; message?: unknown };
  if (typeof e.status !== 'number') return false;
  if (e.body !== undefined && typeof e.body !== 'string') return false;
  if (e.message !== undefined && typeof e.message !== 'string') return false;
  return isContextOverflow(e as ProviderError);
}
