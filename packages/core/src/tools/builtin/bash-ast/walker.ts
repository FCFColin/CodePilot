/**
 * bash-ast walker + leaf walkers + semantics (consolidated).
 *
 * This module consolidates what was previously split across three files:
 *   - walker.ts        → Structural walker (program / list / pipeline / command)
 *   - walker-leaves.ts → Leaf-node walkers (argument / string / redirect / var)
 *   - semantics.ts     → Post-argv semantic and dangerous-pattern checks
 *
 * The structural walker and leaf walkers form a mutual recursion
 * (command_substitution / redirected_statement call back into collectCommands).
 * Previously this was an ESM live-binding circular import between two files;
 * after consolidation it is a same-file mutual recursion among function
 * declarations — safe because function declarations are hoisted.
 *
 * Types / constants / helpers are imported from ./api via an ESM live-binding
 * circular import (api.ts imports walkProgram / checkSemantics /
 * checkDangerousPatterns from this file). This is safe because all
 * cross-module references are top-level consts / function declarations
 * accessed only at runtime, never at module load time.
 */

import type { AstNode, ParseResult, Redirect, SemanticCheckResult, SimpleCommand } from './api';
import {
  ARITH_LEAF_RE,
  BARE_VAR_UNSAFE_RE,
  BRACE_EXPANSION_RE,
  CMDSUB_PLACEHOLDER,
  DOLLAR,
  EVAL_LIKE_BUILTINS,
  NEWLINE_HASH_RE,
  PROC_ENVIRON_RE,
  REDIRECT_OPS,
  SAFE_ENV_VARS,
  SEPARATOR_TYPES,
  SHELL_KEYWORDS,
  SPECIAL_VAR_NAMES,
  STDBUF_LONG_RE,
  STDBUF_SHORT_FUSED_RE,
  STDBUF_SHORT_SEP_RE,
  STRUCTURAL_TYPES,
  VAR_PLACEHOLDER,
  ZSH_DANGEROUS_BUILTINS,
  applyVarToScope,
  containsAnyPlaceholder,
  stripRawString,
  tooComplex,
} from './api';

// ============================================================================
// Structural Walker — walkProgram / collectCommands / walkCommand
// ============================================================================

export function walkProgram(root: AstNode): ParseResult {
  const commands: SimpleCommand[] = [];
  const varScope = new Map<string, string>();
  const err = collectCommands(root, commands, varScope);
  if (err) return err;
  return { kind: 'simple', commands };
}

export function collectCommands(
  node: AstNode,
  commands: SimpleCommand[],
  varScope: Map<string, string>,
): ParseResult | null {
  if (node.type === 'command') {
    const result = walkCommand(node, [], commands, varScope);
    if (result.kind !== 'simple') return result;
    commands.push(...result.commands);
    return null;
  }

  if (node.type === 'redirected_statement') {
    return walkRedirectedStatement(node, commands, varScope);
  }

  if (node.type === 'comment') return null;

  if (STRUCTURAL_TYPES.has(node.type)) {
    // `||`, `|`, `|&`, `&` reset varScope (subshell / conditional).
    // `&&` and `;` carry scope (sequential).
    const isPipeline = node.type === 'pipeline';
    let needsSnapshot = false;
    if (!isPipeline) {
      for (const c of node.children) {
        if (c && (c.type === '||' || c.type === '&')) {
          needsSnapshot = true;
          break;
        }
      }
    }
    const snapshot = needsSnapshot ? new Map(varScope) : null;
    let scope = isPipeline ? new Map(varScope) : varScope;
    for (const child of node.children) {
      if (!child) continue;
      if (SEPARATOR_TYPES.has(child.type)) {
        if (
          child.type === '||' ||
          child.type === '|' ||
          child.type === '|&' ||
          child.type === '&'
        ) {
          scope = new Map(snapshot ?? varScope);
        }
        continue;
      }
      const err = collectCommands(child, commands, scope);
      if (err) return err;
    }
    return null;
  }

  if (node.type === 'negated_command') {
    for (const child of node.children) {
      if (!child) continue;
      if (child.type === '!') continue;
      return collectCommands(child, commands, varScope);
    }
    return null;
  }

  if (node.type === 'declaration_command') {
    return walkDeclarationCommand(node, commands, varScope);
  }

  if (node.type === 'variable_assignment') {
    const ev = walkVariableAssignment(node, commands, varScope);
    if (typeof ev !== 'object' || !('name' in ev)) return ev as ParseResult;
    applyVarToScope(varScope, ev);
    return null;
  }

  // for_statement / if_statement / while_statement / subshell / etc.
  // → FAIL-CLOSED: too-complex (ask user).
  return tooComplex(node);
}

function walkCommand(
  node: AstNode,
  extraRedirects: Redirect[],
  innerCommands: SimpleCommand[],
  varScope: Map<string, string>,
): ParseResult {
  const argv: string[] = [];
  const envVars: { name: string; value: string }[] = [];
  const redirects: Redirect[] = [...extraRedirects];

  for (const child of node.children) {
    if (!child) continue;
    switch (child.type) {
      case 'variable_assignment': {
        const ev = walkVariableAssignment(child, innerCommands, varScope);
        if (typeof ev !== 'object' || !('name' in ev)) return ev as ParseResult;
        envVars.push({ name: ev.name, value: ev.value });
        break;
      }
      case 'command_name': {
        const arg = walkArgument(child.children[0] ?? child, innerCommands, varScope);
        if (typeof arg !== 'string') return arg;
        argv.push(arg);
        break;
      }
      case 'word':
      case 'number':
      case 'raw_string':
      case 'string':
      case 'concatenation':
      case 'arithmetic_expansion': {
        const arg = walkArgument(child, innerCommands, varScope);
        if (typeof arg !== 'string') return arg;
        argv.push(arg);
        break;
      }
      case 'simple_expansion': {
        const v = resolveSimpleExpansion(child, varScope, false);
        if (typeof v !== 'string') return v;
        argv.push(v);
        break;
      }
      case 'file_redirect': {
        const r = walkFileRedirect(child, innerCommands, varScope);
        if (typeof r !== 'object' || !('op' in r)) return r as ParseResult;
        redirects.push(r as Redirect);
        break;
      }
      case 'herestring_redirect': {
        const err = walkHerestringRedirect(child, innerCommands, varScope);
        if (err) return err;
        break;
      }
      default:
        return tooComplex(child);
    }
  }

  // Rebuild .text from argv if it contains $VAR or newlines (so downstream
  // rule matching on .text sees the resolved values, not raw $VAR).
  const text =
    /\$[A-Za-z_]/.test(node.text) || node.text.includes('\n')
      ? argv
          .map((a) =>
            a === '' || /["'\\ \t\n$`;|&<>(){}*?[\]~#]/.test(a)
              ? `'${a.replace(/'/g, "'\\''")}'`
              : a,
          )
          .join(' ')
      : node.text;

  return { kind: 'simple', commands: [{ argv, envVars, redirects, text }] };
}

// ============================================================================
// walkDeclarationCommand (export/declare/local/readonly/typeset)
// ============================================================================

function walkDeclarationCommand(
  node: AstNode,
  commands: SimpleCommand[],
  varScope: Map<string, string>,
): ParseResult | null {
  const argv: string[] = [];
  for (const child of node.children) {
    if (!child) continue;
    switch (child.type) {
      case 'export':
      case 'local':
      case 'readonly':
      case 'declare':
      case 'typeset':
        argv.push(child.text);
        break;
      case 'word':
      case 'number':
      case 'raw_string':
      case 'string':
      case 'concatenation': {
        const arg = walkArgument(child, commands, varScope);
        if (typeof arg !== 'string') return arg;
        // Reject declare -n/-i/-a/-A (nameref/integer/array change semantics).
        if (
          (argv[0] === 'declare' || argv[0] === 'typeset' || argv[0] === 'local') &&
          /^-[a-zA-Z]*[niaA]/.test(arg)
        ) {
          return {
            kind: 'too-complex',
            reason: `declare flag ${arg} changes assignment semantics (nameref/integer/array)`,
            nodeType: 'declaration_command',
          };
        }
        argv.push(arg);
        break;
      }
      case 'variable_assignment': {
        const ev = walkVariableAssignment(child, commands, varScope);
        if (typeof ev !== 'object' || !('name' in ev)) return ev as ParseResult;
        applyVarToScope(varScope, ev);
        argv.push(`${ev.name}=${ev.value}`);
        break;
      }
      case 'variable_name':
        argv.push(child.text);
        break;
      default:
        return tooComplex(child);
    }
  }
  commands.push({ argv, envVars: [], redirects: [], text: node.text });
  return null;
}

// ============================================================================
// Leaf Walkers — walkArgument / walkString / walkArithmetic
// ============================================================================

export function walkArgument(
  node: AstNode | null | undefined,
  innerCommands: SimpleCommand[],
  varScope: Map<string, string>,
): string | ParseResult {
  if (!node) {
    return { kind: 'too-complex', reason: 'Null argument node' };
  }

  switch (node.type) {
    case 'word': {
      if (BRACE_EXPANSION_RE.test(node.text)) {
        return {
          kind: 'too-complex',
          reason: 'Word contains brace expansion syntax',
          nodeType: 'word',
        };
      }
      return node.text.replace(/\\(.)/g, '$1');
    }
    case 'number': {
      // NN#<expansion> arithmetic base syntax → reject.
      if (node.children.length > 0) {
        return {
          kind: 'too-complex',
          reason: 'Number node contains expansion (NN# arithmetic base syntax)',
          nodeType: node.children[0]?.type,
        };
      }
      return node.text;
    }
    case 'raw_string':
      return stripRawString(node.text);
    case 'string':
      return walkString(node, innerCommands, varScope);
    case 'concatenation': {
      if (BRACE_EXPANSION_RE.test(node.text)) {
        return { kind: 'too-complex', reason: 'Brace expansion', nodeType: 'concatenation' };
      }
      let result = '';
      for (const child of node.children) {
        if (!child) continue;
        const part = walkArgument(child, innerCommands, varScope);
        if (typeof part !== 'string') return part;
        result += part;
      }
      return result;
    }
    case 'arithmetic_expansion': {
      const err = walkArithmetic(node);
      if (err) return err;
      return node.text;
    }
    case 'simple_expansion': {
      return resolveSimpleExpansion(node, varScope, false);
    }
    default:
      return tooComplex(node);
  }
}

/**
 * Extract the variable name from a simple_expansion node.
 * Returns { name, isSpecial } or null if no variable_name/special_variable_name child.
 */
export function getExpansionVarName(node: AstNode): { name: string; isSpecial: boolean } | null {
  for (const c of node.children) {
    if (!c) continue;
    if (c.type === 'variable_name') return { name: c.text, isSpecial: false };
    if (c.type === 'special_variable_name') return { name: c.text, isSpecial: true };
  }
  return null;
}

export function walkString(
  node: AstNode,
  innerCommands: SimpleCommand[],
  varScope: Map<string, string>,
): string | ParseResult {
  let result = '';
  let cursor = -1;
  let sawDynamicPlaceholder = false;
  let sawLiteralContent = false;

  for (const child of node.children) {
    if (!child) continue;
    // Index gap = dropped newline(s) between children.
    if (cursor !== -1 && child.startIndex > cursor && child.type !== '"') {
      result += '\n'.repeat(child.startIndex - cursor);
      sawLiteralContent = true;
    }
    cursor = child.endIndex;
    switch (child.type) {
      case '"':
        cursor = child.endIndex;
        break;
      case 'string_content':
        result += child.text.replace(/\\([$`"\\])/g, '$1');
        sawLiteralContent = true;
        break;
      case DOLLAR:
        result += DOLLAR;
        sawLiteralContent = true;
        break;
      case 'command_substitution': {
        const err = collectCommandSubstitution(child, innerCommands, varScope);
        if (err) return err;
        result += CMDSUB_PLACEHOLDER;
        sawDynamicPlaceholder = true;
        break;
      }
      case 'simple_expansion': {
        const v = resolveSimpleExpansion(child, varScope, true);
        if (typeof v !== 'string') return v;
        if (v === VAR_PLACEHOLDER) {
          // SAFE_ENV_VARS (HOME/PWD/USER/...) are shell-controlled — their values
          // are always paths/names, never arbitrary user input. Treat solo
          // "$HOME" as literal content (not dynamic placeholder) so common
          // commands like `echo "$HOME"` pass. Destructive commands like
          // `rm "$HOME"` are still caught downstream by checkDangerousPatterns
          // (VAR_PLACEHOLDER in target → safe=false).
          const varInfo = getExpansionVarName(child);
          const isSafeEnvVar = varInfo !== null && SAFE_ENV_VARS.has(varInfo.name);
          if (isSafeEnvVar) {
            sawLiteralContent = true;
          } else {
            sawDynamicPlaceholder = true;
          }
        } else {
          sawLiteralContent = true;
        }
        result += v;
        break;
      }
      case 'arithmetic_expansion': {
        const err = walkArithmetic(child);
        if (err) return err;
        result += child.text;
        sawLiteralContent = true;
        break;
      }
      default:
        return tooComplex(child);
    }
  }

  // Reject solo-placeholder strings ("$(cmd)" or "$UNTRACKED_VAR" alone).
  // SAFE_ENV_VARS are exempted (treated as literal content above) because
  // their values are shell-controlled paths/names.
  if (sawDynamicPlaceholder && !sawLiteralContent) {
    return tooComplex(node);
  }
  // tree-sitter quirk: whitespace-only string produces no content child.
  if (!sawLiteralContent && !sawDynamicPlaceholder && node.text.length > 2) {
    return tooComplex(node);
  }
  return result;
}

export function walkArithmetic(node: AstNode): ParseResult | null {
  for (const child of node.children) {
    if (!child) continue;
    if (child.children.length === 0) {
      if (!ARITH_LEAF_RE.test(child.text)) {
        return {
          kind: 'too-complex',
          reason: `Arithmetic expansion references variable or non-literal: ${child.text}`,
          nodeType: 'arithmetic_expansion',
        };
      }
      continue;
    }
    switch (child.type) {
      case 'binary_expression':
      case 'unary_expression':
      case 'ternary_expression':
      case 'parenthesized_expression': {
        const err = walkArithmetic(child);
        if (err) return err;
        break;
      }
      default:
        return tooComplex(child);
    }
  }
  return null;
}

// ============================================================================
// walkVariableAssignment / resolveSimpleExpansion
// ============================================================================

export function walkVariableAssignment(
  node: AstNode,
  innerCommands: SimpleCommand[],
  varScope: Map<string, string>,
): { name: string; value: string; isAppend: boolean } | ParseResult {
  let name: string | null = null;
  let value = '';
  let isAppend = false;

  for (const child of node.children) {
    if (!child) continue;
    if (child.type === 'variable_name') {
      name = child.text;
    } else if (child.type === '=' || child.type === '+=') {
      isAppend = child.type === '+=';
    } else if (child.type === 'command_substitution') {
      const err = collectCommandSubstitution(child, innerCommands, varScope);
      if (err) return err;
      value = CMDSUB_PLACEHOLDER;
    } else if (child.type === 'simple_expansion') {
      const v = resolveSimpleExpansion(child, varScope, true);
      if (typeof v !== 'string') return v;
      value = v;
    } else {
      const v = walkArgument(child, innerCommands, varScope);
      if (typeof v !== 'string') return v;
      value = v;
    }
  }

  if (name === null) {
    return {
      kind: 'too-complex',
      reason: 'Variable assignment without name',
      nodeType: 'variable_assignment',
    };
  }
  // Reject invalid var names (bash treats `1VAR=value` as a command).
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return {
      kind: 'too-complex',
      reason: `Invalid variable name (bash treats as command): ${name}`,
      nodeType: 'variable_assignment',
    };
  }
  // IFS assignment changes word-splitting — cannot model statically.
  if (name === 'IFS') {
    return {
      kind: 'too-complex',
      reason: 'IFS assignment changes word-splitting — cannot model statically',
      nodeType: 'variable_assignment',
    };
  }
  // PS4 is expanded at trace time — reject += and placeholders.
  if (name === 'PS4') {
    if (isAppend) {
      return {
        kind: 'too-complex',
        reason: 'PS4 += cannot be statically verified',
        nodeType: 'variable_assignment',
      };
    }
    if (containsAnyPlaceholder(value)) {
      return {
        kind: 'too-complex',
        reason: 'PS4 value derived from cmdsub/variable — runtime unknowable',
        nodeType: 'variable_assignment',
      };
    }
  }
  // Tilde in value → bash may expand at assignment time.
  if (value.includes('~')) {
    return {
      kind: 'too-complex',
      reason: 'Tilde in assignment value — bash may expand at assignment time',
      nodeType: 'variable_assignment',
    };
  }
  return { name, value, isAppend };
}

export function resolveSimpleExpansion(
  node: AstNode,
  varScope: Map<string, string>,
  insideString: boolean,
): string | ParseResult {
  let varName: string | null = null;
  let isSpecial = false;
  for (const c of node.children) {
    if (!c) continue;
    if (c.type === 'variable_name') {
      varName = c.text;
      break;
    }
    if (c.type === 'special_variable_name') {
      varName = c.text;
      isSpecial = true;
      break;
    }
  }
  if (varName === null) return tooComplex(node);

  const trackedValue = varScope.get(varName);
  if (trackedValue !== undefined) {
    if (containsAnyPlaceholder(trackedValue)) {
      if (!insideString) return tooComplex(node);
      return VAR_PLACEHOLDER;
    }
    // Pure literal — return directly. But bare args undergo word-splitting
    // and globbing, so reject values with IFS/glob chars.
    if (!insideString) {
      if (trackedValue === '') return tooComplex(node);
      if (BARE_VAR_UNSAFE_RE.test(trackedValue)) return tooComplex(node);
    }
    return trackedValue;
  }
  // SAFE_ENV_VARS + special vars: only inside strings.
  if (insideString) {
    if (SAFE_ENV_VARS.has(varName)) return VAR_PLACEHOLDER;
    if (isSpecial && (SPECIAL_VAR_NAMES.has(varName) || /^[0-9]+$/.test(varName))) {
      return VAR_PLACEHOLDER;
    }
  }
  return tooComplex(node);
}

// ============================================================================
// Redirects — walkRedirectedStatement / walkFileRedirect / walkHeredocRedirect
// ============================================================================

export function walkRedirectedStatement(
  node: AstNode,
  commands: SimpleCommand[],
  varScope: Map<string, string>,
): ParseResult | null {
  const redirects: Redirect[] = [];
  let innerCommand: AstNode | null = null;

  for (const child of node.children) {
    if (!child) continue;
    if (child.type === 'file_redirect') {
      const r = walkFileRedirect(child, commands, varScope);
      if (typeof r !== 'object' || !('op' in r)) return r as ParseResult;
      redirects.push(r as Redirect);
    } else if (child.type === 'heredoc_redirect') {
      const r = walkHeredocRedirect(child);
      if (r) return r;
    } else if (
      child.type === 'command' ||
      child.type === 'pipeline' ||
      child.type === 'list' ||
      child.type === 'negated_command' ||
      child.type === 'declaration_command'
    ) {
      innerCommand = child;
    } else {
      return tooComplex(child);
    }
  }

  if (!innerCommand) {
    // `> file` alone is valid bash (truncates file).
    commands.push({ argv: [], envVars: [], redirects, text: node.text });
    return null;
  }

  const before = commands.length;
  const err = collectCommands(innerCommand, commands, varScope);
  if (err) return err;
  if (commands.length > before && redirects.length > 0) {
    const last = commands[commands.length - 1];
    if (last) (last as { redirects: Redirect[] }).redirects.push(...redirects);
  }
  return null;
}

export function walkFileRedirect(
  node: AstNode,
  innerCommands: SimpleCommand[],
  varScope: Map<string, string>,
): Redirect | ParseResult {
  let op: string | null = null;
  let target: string | null = null;
  let fd: number | undefined;

  for (const child of node.children) {
    if (!child) continue;
    if (child.type === 'file_descriptor') {
      fd = Number(child.text);
    } else if (child.type in REDIRECT_OPS) {
      op = REDIRECT_OPS[child.type] ?? null;
    } else if (child.type === 'word' || child.type === 'number') {
      if (child.children.length > 0) return tooComplex(child);
      if (BRACE_EXPANSION_RE.test(child.text)) return tooComplex(child);
      target = child.text.replace(/\\(.)/g, '$1');
    } else if (child.type === 'raw_string') {
      target = stripRawString(child.text);
    } else if (child.type === 'string') {
      const s = walkString(child, innerCommands, varScope);
      if (typeof s !== 'string') return s;
      target = s;
    } else if (child.type === 'concatenation') {
      const s = walkArgument(child, innerCommands, varScope);
      if (typeof s !== 'string') return s;
      target = s;
    } else {
      return tooComplex(child);
    }
  }

  if (!op || target === null) {
    return { kind: 'too-complex', reason: 'Unrecognized redirect shape', nodeType: node.type };
  }
  return { op, target, fd };
}

/**
 * Heredoc redirect. Only quoted-delimiter heredocs (<<'EOF') are safe —
 * their bodies are literal text. Unquoted-delimiter heredocs (<<EOF)
 * undergo full parameter/command/arithmetic expansion in the body.
 */
export function walkHeredocRedirect(node: AstNode): ParseResult | null {
  let startText: string | null = null;
  let body: AstNode | null = null;

  for (const child of node.children) {
    if (!child) continue;
    if (child.type === 'heredoc_start') startText = child.text;
    else if (child.type === 'heredoc_body') body = child;
    else if (
      child.type === '<<' ||
      child.type === '<<-' ||
      child.type === 'heredoc_end' ||
      child.type === 'file_descriptor'
    ) {
      // expected structural tokens — safe to skip
    } else {
      // tree-sitter places pipeline / command / file_redirect / && as
      // children of heredoc_redirect when they follow the delimiter on the
      // same line (e.g. `ls <<'EOF' | rm x`). Fail closed.
      return tooComplex(child);
    }
  }

  const isQuoted =
    startText !== null &&
    ((startText.startsWith("'") && startText.endsWith("'")) ||
      (startText.startsWith('"') && startText.endsWith('"')) ||
      startText.startsWith('\\'));

  if (!isQuoted) {
    return {
      kind: 'too-complex',
      reason: 'Heredoc with unquoted delimiter undergoes shell expansion',
      nodeType: 'heredoc_redirect',
    };
  }

  if (body) {
    for (const child of body.children) {
      if (!child) continue;
      if (child.type !== 'heredoc_content') {
        return tooComplex(child);
      }
    }
  }
  return null;
}

export function walkHerestringRedirect(
  node: AstNode,
  innerCommands: SimpleCommand[],
  varScope: Map<string, string>,
): ParseResult | null {
  for (const child of node.children) {
    if (!child) continue;
    if (child.type === '<<<') continue;
    const content = walkArgument(child, innerCommands, varScope);
    if (typeof content !== 'string') return content;
    if (NEWLINE_HASH_RE.test(content)) return tooComplex(child);
  }
  return null;
}

export function collectCommandSubstitution(
  csNode: AstNode,
  innerCommands: SimpleCommand[],
  varScope: Map<string, string>,
): ParseResult | null {
  const innerScope = new Map(varScope);
  for (const child of csNode.children) {
    if (!child) continue;
    if (child.type === '$(' || child.type === '`' || child.type === ')') continue;
    const err = collectCommands(child, innerCommands, innerScope);
    if (err) return err;
  }
  return null;
}

// ============================================================================
// Semantics — checkSemantics (post-argv semantic checks)
// ============================================================================

/**
 * Post-argv semantic checks. Run after parseForSecurity returns 'simple' to
 * catch commands that tokenize fine but are dangerous by name or argument
 * content. Ported from langcli ast.ts (simplified).
 */
export function checkSemantics(commands: SimpleCommand[]): SemanticCheckResult {
  for (const cmd of commands) {
    // Strip safe wrapper commands (nohup, time, timeout N, nice, env, stdbuf).
    let a = cmd.argv;
    for (;;) {
      if (a[0] === 'time' || a[0] === 'nohup') {
        a = a.slice(1);
      } else if (a[0] === 'timeout') {
        let i = 1;
        while (i < a.length) {
          const arg = a[i]!;
          if (arg === '--foreground' || arg === '--preserve-status' || arg === '--verbose') {
            i++;
          } else if (/^--(?:kill-after|signal)=[A-Za-z0-9_.+-]+$/.test(arg)) {
            i++;
          } else if (
            (arg === '--kill-after' || arg === '--signal') &&
            a[i + 1] &&
            /^[A-Za-z0-9_.+-]+$/.test(a[i + 1]!)
          ) {
            i += 2;
          } else if (arg.startsWith('--')) {
            return { ok: false, reason: `timeout with ${arg} flag cannot be statically analyzed` };
          } else if (arg === '-v') {
            i++;
          } else if (
            (arg === '-k' || arg === '-s') &&
            a[i + 1] &&
            /^[A-Za-z0-9_.+-]+$/.test(a[i + 1]!)
          ) {
            i += 2;
          } else if (/^-[ks][A-Za-z0-9_.+-]+$/.test(arg)) {
            i++;
          } else if (arg.startsWith('-')) {
            return { ok: false, reason: `timeout with ${arg} flag cannot be statically analyzed` };
          } else {
            break;
          }
        }
        if (a[i] && /^\d+(?:\.\d+)?[smhd]?$/.test(a[i]!)) {
          a = a.slice(i + 1);
        } else if (a[i]) {
          return { ok: false, reason: `timeout duration '${a[i]}' cannot be statically analyzed` };
        } else {
          break;
        }
      } else if (a[0] === 'nice') {
        if (a[1] === '-n' && a[2] && /^-?\d+$/.test(a[2])) {
          a = a.slice(3);
        } else if (a[1] && /^-\d+$/.test(a[1])) {
          a = a.slice(2);
        } else if (a[1] && /[$(`]/.test(a[1])) {
          return { ok: false, reason: `nice argument '${a[1]}' contains expansion` };
        } else {
          a = a.slice(1);
        }
      } else if (a[0] === 'env') {
        let i = 1;
        while (i < a.length) {
          const arg = a[i]!;
          if (arg.includes('=') && !arg.startsWith('-')) {
            i++;
          } else if (arg === '-i' || arg === '-0' || arg === '-v') {
            i++;
          } else if (arg === '-u' && a[i + 1]) {
            i += 2;
          } else if (arg.startsWith('-')) {
            return { ok: false, reason: `env with ${arg} flag cannot be statically analyzed` };
          } else {
            break;
          }
        }
        if (i < a.length) a = a.slice(i);
        else break;
      } else if (a[0] === 'stdbuf') {
        let i = 1;
        while (i < a.length) {
          const arg = a[i]!;
          if (STDBUF_SHORT_SEP_RE.test(arg) && a[i + 1]) {
            i += 2;
          } else if (STDBUF_SHORT_FUSED_RE.test(arg)) {
            i++;
          } else if (STDBUF_LONG_RE.test(arg)) {
            i++;
          } else if (arg.startsWith('-')) {
            return { ok: false, reason: `stdbuf with ${arg} flag cannot be statically analyzed` };
          } else {
            break;
          }
        }
        if (i > 1 && i < a.length) a = a.slice(i);
        else break;
      } else {
        break;
      }
    }

    const name = a[0];
    if (name === undefined) continue;

    // Empty command name — bypass risk.
    if (name === '') {
      return { ok: false, reason: 'Empty command name — argv[0] may not reflect what bash runs' };
    }

    // Placeholder as command name — runtime-determined command.
    if (name.includes(CMDSUB_PLACEHOLDER) || name.includes(VAR_PLACEHOLDER)) {
      return { ok: false, reason: 'Command name is runtime-determined (placeholder argv[0])' };
    }

    // Fragment, not a command.
    if (name.startsWith('-') || name.startsWith('|') || name.startsWith('&')) {
      return { ok: false, reason: 'Command appears to be an incomplete fragment' };
    }

    // Shell keyword as argv[0] — tree-sitter mis-parse.
    if (SHELL_KEYWORDS.has(name)) {
      return {
        ok: false,
        reason: `Shell keyword '${name}' as command name — tree-sitter mis-parse`,
      };
    }

    // Newline+# in argv/env/redirects can hide arguments from path validation.
    for (const arg of cmd.argv) {
      if (arg.includes('\n') && NEWLINE_HASH_RE.test(arg)) {
        return {
          ok: false,
          reason: 'Newline followed by # inside a quoted argument can hide arguments',
        };
      }
    }
    for (const ev of cmd.envVars) {
      if (ev.value.includes('\n') && NEWLINE_HASH_RE.test(ev.value)) {
        return {
          ok: false,
          reason: 'Newline followed by # inside an env var value can hide arguments',
        };
      }
    }
    for (const r of cmd.redirects) {
      if (r.target.includes('\n') && NEWLINE_HASH_RE.test(r.target)) {
        return {
          ok: false,
          reason: 'Newline followed by # inside a redirect target can hide arguments',
        };
      }
    }

    // jq system() and dangerous flags.
    if (name === 'jq') {
      for (const arg of a) {
        if (/\bsystem\s*\(/.test(arg)) {
          return {
            ok: false,
            reason: 'jq command contains system() function which executes arbitrary commands',
          };
        }
      }
      if (
        a.some((arg) =>
          /^(?:-[fL](?:$|[^A-Za-z])|--(?:from-file|rawfile|slurpfile|library-path)(?:$|=))/.test(
            arg,
          ),
        )
      ) {
        return {
          ok: false,
          reason:
            'jq command contains dangerous flags that could execute code or read arbitrary files',
        };
      }
    }

    // Zsh dangerous builtins.
    if (ZSH_DANGEROUS_BUILTINS.has(name)) {
      return { ok: false, reason: `Zsh builtin '${name}' can bypass security checks` };
    }

    // Eval-like builtins.
    if (EVAL_LIKE_BUILTINS.has(name)) {
      // Carve-outs: command -v/-V (existence check), fc -l (list), compgen -c/-f/-v (list).
      if (name === 'command' && (a[1] === '-v' || a[1] === '-V')) {
        // fall through
      } else if (name === 'fc' && !a.slice(1).some((arg) => /^-[^-]*[es]/.test(arg))) {
        // fall through (fc -l is safe)
      } else if (name === 'compgen' && !a.slice(1).some((arg) => /^-[^-]*[CFW]/.test(arg))) {
        // fall through (compgen -c/-f/-v is safe)
      } else {
        return { ok: false, reason: `'${name}' evaluates arguments as shell code` };
      }
    }

    // /proc/*/environ exposes secrets.
    for (const arg of cmd.argv) {
      if (arg.includes('/proc/') && PROC_ENVIRON_RE.test(arg)) {
        return { ok: false, reason: 'Accesses /proc/*/environ which may expose secrets' };
      }
    }
    for (const r of cmd.redirects) {
      if (r.target.includes('/proc/') && PROC_ENVIRON_RE.test(r.target)) {
        return { ok: false, reason: 'Accesses /proc/*/environ which may expose secrets' };
      }
    }
  }
  return { ok: true };
}

// ============================================================================
// Argv-based Dangerous Pattern Checks (replaces regex blacklists)
// ============================================================================

/**
 * Check extracted argv against dangerous command patterns. This replaces the
 * original isDangerousCommand regex blacklists with argv-based checks that
 * work correctly on obfuscated forms (e.g., r""m → rm via AST resolution).
 */
export function checkDangerousPatterns(commands: SimpleCommand[]): {
  safe: boolean;
  reason?: string;
} {
  const cmdNames = commands.map((c) => c.argv[0] ?? '');

  // pipe-to-shell: curl/wget | sh/bash/zsh/fish
  const hasFetch = cmdNames.some((n) => n === 'curl' || n === 'wget');
  const hasShell = cmdNames.some((n) => n === 'sh' || n === 'bash' || n === 'zsh' || n === 'fish');
  if (hasFetch && hasShell && commands.length > 1) {
    return { safe: false, reason: 'pipe-to-shell from remote URL' };
  }

  for (const cmd of commands) {
    const name = cmd.argv[0] ?? '';
    const args = cmd.argv.slice(1);

    // rm -rf with dangerous targets
    if (name === 'rm') {
      const hasRecursive = args.some(
        (a) => /^-[a-zA-Z]*r[a-zA-Z]*$/.test(a) || a === '--recursive',
      );
      const target = args.find((a) => !a.startsWith('-'));
      if (hasRecursive && target) {
        // Root, home, wildcard, or dynamic target
        if (/^[/~*]/.test(target)) {
          return { safe: false, reason: 'destructive rm -rf targeting root/home/wildcard' };
        }
        if (target.includes(CMDSUB_PLACEHOLDER) || target.includes(VAR_PLACEHOLDER)) {
          return { safe: false, reason: 'destructive rm -rf with dynamic target' };
        }
      }
    }

    // chmod 777
    if (name === 'chmod' && args.includes('777')) {
      return { safe: false, reason: 'chmod 777 grants overly permissive access' };
    }

    // dd write to block device
    if (name === 'dd') {
      const ofArg = args.find((a) => a.startsWith('of=/dev/'));
      if (ofArg) {
        return { safe: false, reason: 'dd write to block device' };
      }
    }

    // direct write to block device via redirect
    for (const r of cmd.redirects) {
      if (/^\/dev\/(sd|nvme|hd|vd)/.test(r.target)) {
        return { safe: false, reason: 'direct write to block device' };
      }
    }

    // privilege escalation
    if (name === 'sudo') {
      return { safe: false, reason: 'privilege escalation command' };
    }
    if (name === 'su' && args[0] === '-') {
      return { safe: false, reason: 'privilege escalation command' };
    }

    // fork bomb (check text since argv tokenization breaks the pattern)
    if (/:?\(\)\s*\{.*:.*\|.*&.*\}\s*;?\s*:/.test(cmd.text)) {
      return { safe: false, reason: 'fork bomb pattern detected' };
    }
  }
  return { safe: true };
}
