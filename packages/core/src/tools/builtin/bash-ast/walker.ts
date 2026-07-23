/**
 * bash-ast walker — structural + leaf walkers with mutual recursion.
 *
 * This module contains the mutually-recursive walker functions that traverse
 * the bash AST. The structural walker (collectCommands) and leaf walkers
 * (walkArgument / walkString / etc.) call each other recursively:
 *   command_substitution / redirected_statement call back into collectCommands.
 * This is safe because function declarations are hoisted.
 *
 * Extracted to separate modules (Phase 6 Task 6.1 / 6.2):
 *   - walker-primitives.ts  → Leaf functions with NO walker deps
 *                             (resolveSimpleExpansion / walkArithmetic /
 *                              getExpansionVarName / walkHeredocRedirect)
 *   - walker-redirects.ts   → Declaration / assignment / redirect handlers
 *                             (walkDeclarationCommand / walkVariableAssignment /
 *                              walkRedirectedStatement / walkFileRedirect /
 *                              walkHerestringRedirect) — these call back into
 *                              the recursion ring, so they form a circular
 *                              import with this file (safe: all references are
 *                              function declarations accessed at runtime).
 *   - semantics.ts          → Post-argv semantic checks (checkSemantics)
 *   - dangerous-patterns.ts → Argv-based dangerous pattern checks
 *                             (checkDangerousPatterns)
 *
 * All extracted symbols are re-exported below to preserve the public API.
 *
 * Types / constants / helpers are imported from ./api via an ESM live-binding
 * circular import (api.ts imports walkProgram / checkSemantics /
 * checkDangerousPatterns from this file). This is safe because all
 * cross-module references are top-level consts / function declarations
 * accessed only at runtime, never at module load time.
 */

import type { AstNode, ParseResult, Redirect, SimpleCommand } from './api';
import {
  BRACE_EXPANSION_RE,
  CMDSUB_PLACEHOLDER,
  DOLLAR,
  SAFE_ENV_VARS,
  SEPARATOR_TYPES,
  STRUCTURAL_TYPES,
  VAR_PLACEHOLDER,
  applyVarToScope,
  stripRawString,
  tooComplex,
} from './api';
import {
  getExpansionVarName,
  resolveSimpleExpansion,
  walkArithmetic,
} from './walker-primitives';
import {
  walkDeclarationCommand,
  walkVariableAssignment,
  walkRedirectedStatement,
  walkFileRedirect,
  walkHerestringRedirect,
} from './walker-redirects';

// Re-export extracted symbols to preserve public API surface.
export { checkSemantics } from './semantics';
export { checkDangerousPatterns } from './dangerous-patterns';
export { getExpansionVarName, resolveSimpleExpansion, walkArithmetic, walkHeredocRedirect } from './walker-primitives';
export { walkVariableAssignment, walkRedirectedStatement, walkFileRedirect, walkHerestringRedirect } from './walker-redirects';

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
// Leaf Walkers — walkArgument / walkString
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
