// components/project-context.ts — 首页项目上下文信息采集 (P1-3)
//
// 用途: 为 HomePage / StatusBar 提供 git 分支、未提交数、代码文件/行数统计、
//       CLAUDE.md 存在性检测。TUI 包只依赖 shared, 不能引入 core 的 git 服务,
//       故直接使用 node:child_process + node:fs, 全部包在 try/catch 内, 失败回退 null。
//
// 性能:
// - getGitInfo / hasClaudeMd 同步且极快 (~50ms), 按 cwd 缓存, 可在渲染期调用。
// - getCodeStats 同步遍历目录 (有界: 最多 MAX_FILES 个文件、跳过 node_modules/.git 等),
//   大仓库可能耗时数百毫秒, 建议 HomePage 用 onMount + setTimeout 异步触发, 首帧先占位。

import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

export interface GitInfo {
  readonly branch: string;
  readonly uncommitted: number;
}

export interface CodeStats {
  readonly files: number;
  readonly lines: number;
  readonly language: string;
}

/** 常见源码后缀 (P1-3: 只统计这些后缀的文件与行数)。 */
const SOURCE_EXTENSIONS = new Set([
  '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.go', '.rs', '.java', '.kt', '.scala',
  '.c', '.h', '.cpp', '.hpp', '.cc', '.cs',
  '.rb', '.php', '.swift', '.lua',
  '.sh', '.bash', '.zsh', '.sql',
]);

/** 遍历时跳过的目录名。 */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.reference', 'dist', 'build', 'target',
  '.next', '.nuxt', '.venv', 'venv', 'env', '__pycache__', '.cache',
  '.turbo', 'coverage', '.idea', '.vscode',
]);

/** 文件数上限, 防止超大仓库遍历卡死。 */
const MAX_FILES = 4000;
/** 单文件读取上限 (字节), 超过则只计 1 行占位, 避免读取巨型生成文件。 */
const MAX_FILE_BYTES = 512 * 1024;

// ---------------------------------------------------------------------------
// 按 cwd 缓存 (git 信息在一次会话内基本不变, 避免重复 execSync)
// ---------------------------------------------------------------------------

const gitCache = new Map<string, GitInfo | null>();
const claudeCache = new Map<string, boolean>();
const statsCache = new Map<string, CodeStats>();

/** 获取 git 分支与未提交变更数, 失败或非 git 仓库返回 null。 */
export function getGitInfo(cwd: string): GitInfo | null {
  if (!cwd) return null;
  if (gitCache.has(cwd)) return gitCache.get(cwd)!;
  let result: GitInfo | null = null;
  try {
    const branch = execSync('git rev-parse --abbrev-ref HEAD', {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    const status = execSync('git status --porcelain', {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    const uncommitted = status ? status.split('\n').filter(Boolean).length : 0;
    result = { branch, uncommitted };
  } catch {
    result = null;
  }
  gitCache.set(cwd, result);
  return result;
}

/** 检测 CLAUDE.md 是否存在 (也接受本仓库实际使用的 AGENTS.md 作为等价配置)。 */
export function hasClaudeMd(cwd: string): boolean {
  if (!cwd) return false;
  if (claudeCache.has(cwd)) return claudeCache.get(cwd)!;
  const found = existsSync(join(cwd, 'CLAUDE.md')) || existsSync(join(cwd, 'AGENTS.md'));
  claudeCache.set(cwd, found);
  return found;
}

/** 推断主导语言 (按后缀频次取最高)。 */
function inferLanguage(counts: Record<string, number>): string {
  let best = '';
  let max = 0;
  for (const [ext, n] of Object.entries(counts)) {
    if (n > max) {
      max = n;
      best = ext;
    }
  }
  const map: Record<string, string> = {
    '.py': 'Python',
    '.ts': 'TypeScript', '.tsx': 'TypeScript',
    '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
    '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin', '.scala': 'Scala',
    '.c': 'C', '.h': 'C', '.cpp': 'C++', '.hpp': 'C++', '.cc': 'C++',
    '.cs': 'C#', '.rb': 'Ruby', '.php': 'PHP', '.swift': 'Swift', '.lua': 'Lua',
    '.sh': 'Shell', '.bash': 'Shell', '.zsh': 'Shell', '.sql': 'SQL',
  };
  return best ? (map[best] ?? best) : '—';
}

/** 统计源码文件数与总行数 (有界遍历, 跳过依赖/构建目录)。 */
export function getCodeStats(cwd: string): CodeStats {
  if (!cwd) return { files: 0, lines: 0, language: '—' };
  if (statsCache.has(cwd)) return statsCache.get(cwd)!;

  let files = 0;
  let lines = 0;
  const langCount: Record<string, number> = {};

  const walk = (dir: string): void => {
    if (files >= MAX_FILES) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (files >= MAX_FILES) return;
      // 跳过隐藏目录/文件 (保留少数必要的不在此), 以及已知无关目录
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile()) {
        const ext = extname(name).toLowerCase();
        if (!SOURCE_EXTENSIONS.has(ext)) continue;
        files++;
        langCount[ext] = (langCount[ext] ?? 0) + 1;
        if (st.size > MAX_FILE_BYTES) {
          lines += 1; // 巨型文件仅占位计数
          continue;
        }
        try {
          const content = readFileSync(full, 'utf8');
          lines += content.split('\n').length;
        } catch {
          // 读取失败 (二进制/权限), 不计行
        }
      }
    }
  };

  walk(cwd);
  const result: CodeStats = { files, lines, language: inferLanguage(langCount) };
  statsCache.set(cwd, result);
  return result;
}

/** 格式化行数 (>=1000 显示 x.xk)。 */
export function formatLines(n: number): string {
  if (n >= 1000) return `${Math.round(n / 100) / 10}k`;
  return `${n}`;
}
