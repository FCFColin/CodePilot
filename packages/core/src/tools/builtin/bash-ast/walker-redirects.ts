/**
 * bash-ast walker — declaration / assignment / redirect handlers.
 *
 * Extracted from walker.ts (Phase 6 Task 6.2). These five functions form a
 * satellite of the mutual-recursion ring: they are called by collectCommands /
 * walkCommand and call back into walkArgument / walkString /
 * collectCommandSubstitution / collectCommands.
 *
 * Types / constants / helpers are imported from ./api via an ESM live-binding
 * circular import (api.ts imports walkProgram / checkSemantics /
 * checkDangerousPatterns from walker.ts, which re-exports the symbols below).
 * walker-redirects.ts and walker.ts also form a circular import: walker.ts
 * imports the 5 functions defined here, and this file imports walkArgument /
 * walkString / collectCommandSubstitution / collectCommands from walker.ts.
 * This is safe because all cross-module references are function declarations
 * (hoisted) accessed only at runtime, never at module load time.
 *
 * All extracted symbols are re-exported by walker.ts to preserve the public
 * API surface.
 *
 * Dependencies: ./api (types + constants + helpers),
 *               ./walker-primitives (resolveSimpleExpansion / walkHeredocRedirect),
 *               ./walker (circular: walkArgument / walkString /
 *                         collectCommandSubstitution / collectCommands).
 */

import type { AstNode, ParseResult, Redirect, SimpleCommand } from './api';
import {
  BRACE_EXPANSION_RE,
  CMDSUB_PLACEHOLDER,
  NEWLINE_HASH_RE,
  REDIRECT_OPS,
  applyVarToScope,
  containsAnyPlaceholder,
  stripRawString,
  tooComplex,
} from './api';
import { resolveSimpleExpansion, walkHeredocRedirect } from './walker-primitives';
import {
  collectCommandSubstitution,
  collectCommands,
  walkArgument,
  walkString,
} from './walker';

// ============================================================================
// walkDeclarationCommand (export/declare/local/readonly/typeset)
// ============================================================================

export function walkDeclarationCommand(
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
// walkVariableAssignment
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

// ============================================================================
// Redirects — walkRedirectedStatement / walkFileRedirect / walkHerestringRedirect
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
