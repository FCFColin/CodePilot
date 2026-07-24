/**
 * bash-ast public API surface (consolidated).
 *
 * This module consolidates what was previously split across five files:
 *   - types.ts       → AST node type definitions
 *   - constants.ts   → Allowlists, dangerous sets, pre-check regexes
 *   - helpers.ts     → Pure helper functions
 *   - api.ts         → Top-level Effect-wrapped entry points
 *   - index.ts       → Re-export surface (now lives in ./index.ts directly)
 *
 * External consumers should import from `./bash-ast` (index.ts). Internal
 * modules (walker.ts) import types/constants/helpers from this file via an
 * ESM live-binding circular import — safe because all cross-module references
 * are function declarations / top-level consts accessed only at runtime.
 *
 * Public entry points:
 * - parseCommand: parse a bash string into a flat list of SimpleCommand[].
 * - parseForSecurityFromAst: pure (non-Effect) AST → ParseResult with pre-checks.
 * - analyzeCommandSafety: full safety analysis (parse + semantics + patterns).
 */

import { Effect } from 'effect';
import { ToolError } from '../../../tool-framework';
import { PARSE_ABORTED, parseCommandRaw } from './parser-loader';
import { regexBasedSafetyCheck } from './regex-fallback';
import { checkDangerousPatterns, checkSemantics, walkProgram } from './walker';

// ============================================================================
// Type Definitions (formerly types.ts)
// ============================================================================

/** Minimal AST node shape (structurally compatible with web-tree-sitter Node). */
export interface AstNode {
  readonly type: string;
  readonly text: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly children: readonly AstNode[];
}

export interface Redirect {
  op: string;
  target: string;
  fd?: number;
}

export interface SimpleCommand {
  /** argv[0] is the command name, rest are arguments with quotes resolved. */
  readonly argv: string[];
  /** Leading VAR=val assignments (env-prefix). */
  readonly envVars: ReadonlyArray<{ name: string; value: string }>;
  /** Output/input redirects. */
  readonly redirects: Redirect[];
  /** Original source span for this command (for UI display). */
  readonly text: string;
}

export type ParseResult =
  | { readonly kind: 'simple'; readonly commands: SimpleCommand[] }
  | { readonly kind: 'too-complex'; readonly reason: string; readonly nodeType?: string }
  | { readonly kind: 'parse-unavailable' };

export interface SafetyResult {
  readonly safe: boolean;
  readonly commands: SimpleCommand[];
  readonly reason?: string;
}

export type SemanticCheckResult = { ok: true } | { ok: false; reason: string };

/** Internal shape of the lazily-loaded tree-sitter parser wrapper. */
export interface LoadedParser {
  parse: (input: string) => { rootNode: AstNode } | null;
}

// ============================================================================
// Structural Allowlists & Dangerous Sets (formerly constants.ts)
// ============================================================================

/**
 * Structural node types that represent composition of commands. We recurse
 * through these to find leaf `command` nodes. Semicolon-separated commands
 * appear as direct siblings under `program` (no wrapper node).
 */
export const STRUCTURAL_TYPES = new Set(['program', 'list', 'pipeline', 'redirected_statement']);

/** Operator tokens that separate commands. Leaf nodes carrying no payload. */
export const SEPARATOR_TYPES = new Set(['&&', '||', '|', ';', '&', '|&', '\n']);

/**
 * Placeholder for $() output. The actual output is runtime-determined; the
 * inner command(s) are checked against permission rules separately. Using a
 * placeholder keeps the outer argv clean.
 */
export const CMDSUB_PLACEHOLDER = '__CMDSUB_OUTPUT__';

/**
 * Placeholder for simple_expansion ($VAR) references to variables set earlier
 * in the same command via variable_assignment. Value is runtime-unknown but
 * tracked (exists in scope).
 */
export const VAR_PLACEHOLDER = '__TRACKED_VAR__';

/**
 * Known-safe environment variables that bash sets automatically. Values are
 * controlled by the shell/OS, not arbitrary user input.
 */
export const SAFE_ENV_VARS = new Set([
  'HOME',
  'PWD',
  'OLDPWD',
  'USER',
  'LOGNAME',
  'SHELL',
  'PATH',
  'HOSTNAME',
  'UID',
  'EUID',
  'PPID',
  'RANDOM',
  'SECONDS',
  'LINENO',
  'TMPDIR',
  'BASH_VERSION',
  'BASHPID',
  'SHLVL',
  'HISTFILE',
]);

/** Special shell variables ($?, $$, $!, $#, $0-$9). Shell-controlled values. */
export const SPECIAL_VAR_NAMES = new Set(['?', '$', '!', '#', '0', '-']);

/** Node types that execute arbitrary code or expand to unknown values. */
export const DANGEROUS_TYPES = new Set([
  'command_substitution',
  'process_substitution',
  'expansion',
  'simple_expansion',
  'brace_expression',
  'subshell',
  'compound_statement',
  'for_statement',
  'while_statement',
  'until_statement',
  'if_statement',
  'case_statement',
  'function_definition',
  'test_command',
  'ansi_c_string',
  'translated_string',
  'herestring_redirect',
  'heredoc_redirect',
]);

/** Shell builtins that evaluate arguments as code (eval, source, exec, ...). */
export const EVAL_LIKE_BUILTINS = new Set([
  'eval',
  'source',
  '.',
  'exec',
  'command',
  'builtin',
  'fc',
  'coproc',
  'noglob',
  'nocorrect',
  'trap',
  'enable',
  'mapfile',
  'readarray',
  'hash',
  'bind',
  'complete',
  'compgen',
  'alias',
  'let',
]);

/** Zsh module builtins (loaded via zmodload, not on PATH). */
export const ZSH_DANGEROUS_BUILTINS = new Set([
  'zmodload',
  'emulate',
  'sysopen',
  'sysread',
  'syswrite',
  'sysseek',
  'zpty',
  'ztcp',
  'zsocket',
  'zf_rm',
  'zf_mv',
  'zf_ln',
  'zf_chmod',
  'zf_chown',
  'zf_mkdir',
  'zf_rmdir',
  'zf_chgrp',
]);

/** Shell reserved words — can never be legitimate argv[0]. */
export const SHELL_KEYWORDS = new Set([
  'if',
  'then',
  'elif',
  'else',
  'fi',
  'while',
  'until',
  'for',
  'in',
  'do',
  'done',
  'case',
  'esac',
  'function',
  'select',
]);

/** Redirect operator tokens → canonical operator. */
export const REDIRECT_OPS: Record<string, string> = {
  '>': '>',
  '>>': '>>',
  '<': '<',
  '>&': '>&',
  '<&': '<&',
  '>|': '>|',
  '&>': '&>',
  '&>>': '&>>',
  '<<<': '<<<',
};

// ============================================================================
// Pre-check Regexes — tree-sitter/bash differentials
// ============================================================================

// eslint-disable-next-line no-control-regex
export const CONTROL_CHAR_RE = /[\x00-\x08\x0B-\x1F\x7F]/;
export const UNICODE_WHITESPACE_RE =
  /[\u00A0\u1680\u2000-\u200B\u2028\u2029\u202F\u205F\u3000\uFEFF]/;
export const BACKSLASH_WHITESPACE_RE = /\\[ \t]|[^ \t\n\\]\\\n/;
export const ZSH_TILDE_BRACKET_RE = /~\[/;
export const ZSH_EQUALS_EXPANSION_RE = /(?:^|[\s;&|])=[a-zA-Z_]/;
export const BRACE_EXPANSION_RE = /\{[^{}\s]*(,|\.\.)[^{}\s]*\}/;
export const BRACE_WITH_QUOTE_RE = /\{[^}]*['"]/;
export const BARE_VAR_UNSAFE_RE = /[ \t\n*?[]/;
export const NEWLINE_HASH_RE = /\n[ \t]*#/;
export const PROC_ENVIRON_RE = /\/proc\/.*\/environ/;
export const ARITH_LEAF_RE =
  /^(?:[0-9]+|0[xX][0-9a-fA-F]+|[0-9]+#[0-9a-zA-Z]+|[-+*/%^&|~!<>=?:(),]+|<<|>>|\*\*|&&|\|\||[<>=!]=|\$\(\(|\)\))$/;

export const STDBUF_SHORT_SEP_RE = /^-[ioe]$/;
export const STDBUF_SHORT_FUSED_RE = /^-[ioe]./;
export const STDBUF_LONG_RE = /^--(input|output|error)=/;

/** Dollar sign char code (avoids lint rules about literal `$` in source). */
export const DOLLAR = String.fromCharCode(0x24);

/** Maximum command length the parser will accept; longer input is rejected. */
export const MAX_COMMAND_LENGTH = 10000;

// ============================================================================
// Pure Helpers (formerly helpers.ts)
// ============================================================================

export function containsAnyPlaceholder(value: string): boolean {
  return value.includes(CMDSUB_PLACEHOLDER) || value.includes(VAR_PLACEHOLDER);
}

export function stripRawString(text: string): string {
  return text.slice(1, -1);
}

export function tooComplex(node: AstNode): ParseResult {
  const reason =
    node.type === 'ERROR'
      ? 'Parse error'
      : DANGEROUS_TYPES.has(node.type)
        ? `Contains ${node.type}`
        : `Unhandled node type: ${node.type}`;
  return { kind: 'too-complex', reason, nodeType: node.type };
}

/** Mask `{` inside quoted contexts so BRACE_WITH_QUOTE_RE doesn't FP on JSON. */
export function maskBracesInQuotedContexts(cmd: string): string {
  if (!cmd.includes('{')) return cmd;
  const out: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let i = 0;
  while (i < cmd.length) {
    const c = cmd[i]!;
    if (inSingle) {
      if (c === "'") inSingle = false;
      out.push(c === '{' ? ' ' : c);
      i++;
    } else if (inDouble) {
      if (c === '\\' && (cmd[i + 1] === '"' || cmd[i + 1] === '\\')) {
        out.push(c, cmd[i + 1]!);
        i += 2;
      } else {
        if (c === '"') inDouble = false;
        out.push(c === '{' ? ' ' : c);
        i++;
      }
    } else {
      if (c === '\\' && i + 1 < cmd.length) {
        out.push(c, cmd[i + 1]!);
        i += 2;
      } else {
        if (c === "'") inSingle = true;
        else if (c === '"') inDouble = true;
        out.push(c);
        i++;
      }
    }
  }
  return out.join('');
}

export function applyVarToScope(
  varScope: Map<string, string>,
  ev: { name: string; value: string; isAppend: boolean },
): void {
  const existing = varScope.get(ev.name) ?? '';
  const combined = ev.isAppend ? existing + ev.value : ev.value;
  varScope.set(ev.name, containsAnyPlaceholder(combined) ? VAR_PLACEHOLDER : combined);
}

// ============================================================================
// Top-level Effect-wrapped API
// ============================================================================

/**
 * Parse a bash command string and extract a flat list of simple commands.
 * Returns 'too-complex' if the command uses features we can't statically
 * analyze. Returns 'parse-unavailable' if tree-sitter WASM isn't loaded.
 */
export function parseCommand(cmd: string): Effect.Effect<ParseResult, ToolError> {
  return Effect.gen(function* () {
    if (cmd === '') return { kind: 'simple' as const, commands: [] };
    if (cmd.length > MAX_COMMAND_LENGTH) {
      return { kind: 'parse-unavailable' as const };
    }

    const root = yield* Effect.tryPromise({
      try: () => parseCommandRaw(cmd),
      catch: () => ToolError.execution('bash-ast', 'AST parser threw unexpectedly'),
    });

    if (root === null) return { kind: 'parse-unavailable' as const };
    if (typeof root === 'symbol') {
      return {
        kind: 'too-complex' as const,
        reason: 'Parser aborted (timeout or resource limit) — possible adversarial input',
        nodeType: 'PARSE_ABORT',
      };
    }
    return parseForSecurityFromAst(cmd, root);
  });
}

/**
 * Pure (non-Effect) AST → ParseResult with tree-sitter/bash differential
 * pre-checks. Exported for testing and direct use when an AstNode is already
 * available.
 */
export function parseForSecurityFromAst(cmd: string, root: AstNode): ParseResult {
  // Pre-checks: characters that cause tree-sitter and bash to disagree.
  if (CONTROL_CHAR_RE.test(cmd)) {
    return { kind: 'too-complex', reason: 'Contains control characters' };
  }
  if (UNICODE_WHITESPACE_RE.test(cmd)) {
    return { kind: 'too-complex', reason: 'Contains Unicode whitespace' };
  }
  if (BACKSLASH_WHITESPACE_RE.test(cmd)) {
    return { kind: 'too-complex', reason: 'Contains backslash-escaped whitespace' };
  }
  if (ZSH_TILDE_BRACKET_RE.test(cmd)) {
    return { kind: 'too-complex', reason: 'Contains zsh ~[ dynamic directory syntax' };
  }
  if (ZSH_EQUALS_EXPANSION_RE.test(cmd)) {
    return { kind: 'too-complex', reason: 'Contains zsh =cmd equals expansion' };
  }
  if (BRACE_WITH_QUOTE_RE.test(maskBracesInQuotedContexts(cmd))) {
    return {
      kind: 'too-complex',
      reason: 'Contains brace with quote character (expansion obfuscation)',
    };
  }

  const trimmed = cmd.trim();
  if (trimmed === '') return { kind: 'simple', commands: [] };

  return walkProgram(root);
}

/**
 * Analyze a bash command for safety using AST analysis.
 *
 * Returns SafetyResult with:
 * - safe=true: command is safe to execute (normal commands like ls/git/echo).
 * - safe=false: command is dangerous or too-complex to analyze statically.
 *
 * Strategy:
 * 1. Parse with tree-sitter-bash AST.
 * 2. If parse-unavailable → fallback to regexBasedSafetyCheck.
 * 3. If too-complex → safe=false (FAIL-CLOSED).
 * 4. If simple → run checkSemantics + checkDangerousPatterns on argv.
 */
export function analyzeCommandSafety(cmd: string): Effect.Effect<SafetyResult, ToolError> {
  return Effect.gen(function* () {
    const parseResult = yield* parseCommand(cmd).pipe(
      Effect.catchAll(() => Effect.succeed<ParseResult>({ kind: 'parse-unavailable' })),
    );

    if (parseResult.kind === 'parse-unavailable') {
      const regex = regexBasedSafetyCheck(cmd);
      return { safe: regex.safe, commands: [], reason: regex.reason };
    }

    if (parseResult.kind === 'too-complex') {
      return { safe: false, commands: [], reason: parseResult.reason };
    }

    // kind === "simple"
    const semantic = checkSemantics(parseResult.commands);
    if (!semantic.ok) {
      return { safe: false, commands: parseResult.commands, reason: semantic.reason };
    }

    const patterns = checkDangerousPatterns(parseResult.commands);
    if (!patterns.safe) {
      return { safe: false, commands: parseResult.commands, reason: patterns.reason };
    }

    return { safe: true, commands: parseResult.commands };
  });
}

// PARSE_ABORTED is re-exported here so the public API surface (index.ts) can
// source all symbols from api.ts; the canonical definition lives in
// parser-loader.ts.
export { PARSE_ABORTED };
