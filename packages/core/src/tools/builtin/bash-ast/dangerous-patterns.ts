/**
 * Argv-based dangerous pattern checks (replaces regex blacklists).
 *
 * Extracted from walker.ts (Phase 6 Task 6.1). Re-exported by walker.ts to
 * preserve the public API surface.
 *
 * Dependencies: ./api only (types + constants).
 */

import type { SimpleCommand } from './api';
import { CMDSUB_PLACEHOLDER, VAR_PLACEHOLDER } from './api';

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
