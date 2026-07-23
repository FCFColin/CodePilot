/**
 * Leaf-node walker primitives — functions with NO dependencies on other walker
 * functions (structural or leaf). These are the "true leaves" of the walker
 * dependency graph and can be safely split into a separate module without
 * introducing circular imports.
 *
 * Extracted from walker.ts (Phase 6 Task 6.1). All symbols are re-exported by
 * walker.ts to preserve the public API surface.
 *
 * Dependencies: ./api only (types + constants + helpers).
 */

import type { AstNode, ParseResult } from './api';
import {
  ARITH_LEAF_RE,
  BARE_VAR_UNSAFE_RE,
  SAFE_ENV_VARS,
  SPECIAL_VAR_NAMES,
  VAR_PLACEHOLDER,
  containsAnyPlaceholder,
  tooComplex,
} from './api';

// ============================================================================
// getExpansionVarName
// ============================================================================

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

// ============================================================================
// walkArithmetic
// ============================================================================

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
// resolveSimpleExpansion
// ============================================================================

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
// walkHeredocRedirect
// ============================================================================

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
