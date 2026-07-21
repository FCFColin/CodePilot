// 通配符匹配工具 — 集中管理 glob 模式匹配
//
// 合并 ruleset.ts / permission-engine.ts / sandbox.ts 的三份重复实现。
// 支持: * (任意字符序列), ? (单字符), [abc] (字符类), [!abc] (否定字符类)
//
// matchGlob — 区分大小写（默认，适用于 Linux 权限匹配）
// matchGlobCaseInsensitive — 不区分大小写（适用于 Windows 命令黑名单）

function globToRegex(pattern: string, caseInsensitive: boolean): RegExp {
  let re = '^';
  let i = 0;
  const n = pattern.length;
  while (i < n) {
    const ch = pattern[i];
    if (ch === '*') {
      re += '.*';
      i++;
    } else if (ch === '?') {
      re += '.';
      i++;
    } else if (ch === '[') {
      let cls = '[';
      i++;
      if (i < n && pattern[i] === '!') {
        cls += '^';
        i++;
      }
      while (i < n && pattern[i] !== ']') {
        cls += pattern[i];
        i++;
      }
      if (i < n && pattern[i] === ']') {
        cls += ']';
        i++;
        re += cls;
      } else {
        re += '\\[';
      }
    } else {
      re += ch.replace(/[.+^${}()|\\]/g, '\\$&');
      i++;
    }
  }
  re += '$';
  return new RegExp(re, caseInsensitive ? 'i' : undefined);
}

export function matchGlob(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  return globToRegex(pattern, false).test(value);
}

export function matchGlobCaseInsensitive(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  return globToRegex(pattern, true).test(value);
}
