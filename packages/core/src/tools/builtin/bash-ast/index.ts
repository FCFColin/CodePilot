/**
 * bash-ast public API surface.
 *
 * Re-exports the public symbols of the bash-ast module. Internal helpers
 * (AstNode, LoadedParser, walker functions, constants) are not re-exported
 * to preserve the original API contract of `bash-ast.ts`.
 *
 * Import paths:
 *   - Public: `import { analyzeCommandSafety, ... } from "./bash-ast"`
 *   - Internal (rare): `import { AstNode } from "./bash-ast/api"`
 */

export type {
  Redirect,
  SimpleCommand,
  ParseResult,
  SafetyResult,
  SemanticCheckResult,
} from "./api"

export { PARSE_ABORTED } from "./parser-loader"
export {
  parseCommand,
  parseForSecurityFromAst,
  analyzeCommandSafety,
} from "./api"
export { checkSemantics } from "./walker"
export { regexBasedSafetyCheck } from "./regex-fallback"
