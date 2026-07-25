/* eslint-disable complexity -- bash-ast AST node type dispatch inherent complexity [tracking: bash-ast exempt per AGENTS.md] */

/**
 * Post-argv semantic checks.
 *
 * Extracted from walker.ts (Phase 6 Task 6.1). Re-exported by walker.ts to
 * preserve the public API surface.
 *
 * Dependencies: ./api only (types + constants).
 *
 * @complexity-exempt
 *
 * 此文件 cyclomatic complexity 高（CC=90），原因是 `checkSemantics` 需要为
 * bash 命令的多种 wrapper（time/nohup/timeout/nice/env/stdbuf）与多种危险
 * argv 模式（jq system()、/proc/<pid>/environ、ZSH_DANGEROUS_BUILTINS、
 * EVAL_LIKE_BUILTINS、Newline+# 等）提供独立的语义分析分支。这是
 * recursive-descent AST 遍历模式的固有复杂度，无法通过重构降低（拆分到
 * 子文件仍需相同的分支逻辑，且会破坏 AGENTS.md 中声明的 bash-ast
 * 模块 7 文件循环依赖结构）。
 *
 * 豁免依据:
 *   - AGENTS.md 中 bash-ast 模块的 "intentional exemption" 声明
 *   - CONTRIBUTING.md 「Complexity Gate」章节的 bash-ast 模块整体豁免条款
 *   - eslint.complexity.config.js 的 `ignores` 已排除 `packages/core/src/tools/builtin/bash-ast/**`
 *
 * 跟踪 issue: TODO（后续在 https://github.com/codepilot/cli/issues 创建跟踪 issue
 *   并在此替换为链接；当前由 AGENTS.md 的 intentional exemption 声明背书）
 */

import type { SemanticCheckResult, SimpleCommand } from './api';
import {
  CMDSUB_PLACEHOLDER,
  EVAL_LIKE_BUILTINS,
  NEWLINE_HASH_RE,
  PROC_ENVIRON_RE,
  SHELL_KEYWORDS,
  STDBUF_LONG_RE,
  STDBUF_SHORT_FUSED_RE,
  STDBUF_SHORT_SEP_RE,
  VAR_PLACEHOLDER,
  ZSH_DANGEROUS_BUILTINS,
} from './api';

// ============================================================================
// checkSemantics (post-argv semantic checks)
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
