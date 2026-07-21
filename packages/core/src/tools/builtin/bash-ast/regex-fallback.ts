/**
 * Sync regex-based safety check.
 *
 * Used as:
 * 1. Fallback when AST is unavailable (backward-compatible with original
 *    isDangerousCommand regex blacklists from bash.ts).
 * 2. Sync check for ToolDefinition.isDestructive (which cannot be async).
 */

export function regexBasedSafetyCheck(command: string): {
  safe: boolean;
  reason: string;
} {
  const cmd = command.trim();
  if (!cmd) return { safe: true, reason: '' };

  if (/\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f?|--recursive)\s+[/~*]/i.test(cmd)) {
    return { safe: false, reason: 'destructive rm -rf targeting root/home/wildcard' };
  }
  if (/\b(curl|wget)\b.*\|\s*(sh|bash|zsh|fish)\b/i.test(cmd)) {
    return { safe: false, reason: 'pipe-to-shell from remote URL' };
  }
  if (/\bchmod\s+777\b/i.test(cmd)) {
    return { safe: false, reason: 'chmod 777 grants overly permissive access' };
  }
  if (/:?\(\)\s*\{.*:.*\|.*&.*\}\s*;?\s*:/.test(cmd)) {
    return { safe: false, reason: 'fork bomb pattern detected' };
  }
  if (/>\s*\/dev\/(sd|nvme|hd|vd)/i.test(cmd)) {
    return { safe: false, reason: 'direct write to block device' };
  }
  if (/\bdd\b.*\bof=\/dev\//i.test(cmd)) {
    return { safe: false, reason: 'dd write to block device' };
  }
  if (/^\s*(sudo|su\s+-)\b/i.test(cmd)) {
    return { safe: false, reason: 'privilege escalation command' };
  }
  return { safe: true, reason: '' };
}
