// commands 模板解析 (Task 2.3)
// parseFrontmatter: 解析 YAML frontmatter（轻量 key:value 解析器，不依赖 js-yaml）
// expandInlineCommands: 展开 !`cmd` 内联命令（langcli 风格）
import { Effect } from 'effect';

// ── Frontmatter 解析 ──

const FRONTMATTER_RE = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/;

/** 解析标量值（boolean / number / 去引号字符串）。 */
function parseScalar(value: string): unknown {
  const v = value.trim();
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

/** 解析 YAML frontmatter + body；无 frontmatter 时返回空对象 + 原文。 */
export function parseFrontmatter(template: string): {
  readonly frontmatter: Record<string, unknown>;
  readonly body: string;
} {
  const match = template.match(FRONTMATTER_RE);
  if (!match) return { frontmatter: {}, body: template };
  const frontmatter: Record<string, unknown> = {};
  for (const line of match[1].split('\n')) {
    const m = line.match(/^(\w[\w-]*)\s*:\s*(.*)$/);
    if (!m) continue;
    frontmatter[m[1]] = parseScalar(m[2]);
  }
  return { frontmatter, body: match[2] };
}

// ── 内联命令展开（!`cmd` → runCommand(cmd) 输出） ──

const INLINE_CMD_RE = /!`([^`]+)`/g;

/** 展开 !`cmd` 内联命令；runCommand 决定如何执行每条命令。 */
export function expandInlineCommands<E, R>(
  text: string,
  runCommand: (cmd: string) => Effect.Effect<string, E, R>,
): Effect.Effect<string, E, R> {
  return Effect.gen(function* () {
    const parts: string[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    const re = new RegExp(INLINE_CMD_RE.source, 'g');
    while ((match = re.exec(text)) !== null) {
      parts.push(text.slice(lastIndex, match.index));
      parts.push(yield* runCommand(match[1]));
      lastIndex = match.index + match[0].length;
    }
    parts.push(text.slice(lastIndex));
    return parts.join('');
  });
}
