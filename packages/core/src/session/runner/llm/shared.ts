/**
 * SessionRunner LLM 共享辅助（由 internals.ts 提取）。
 *
 * 目的：打破 `session/runner/llm/` 内部 `internals ↔ compact ↔ session-loop ↔ turn-attempt` 循环依赖。
 *
 * 此前 `compact.ts` / `session-loop.ts` / `turn-attempt.ts` 均从 `internals.ts` 导入下列纯辅助函数，
 * 而 `internals.ts` 又反向导入 `compact.ts` / `session-loop.ts` 的工厂函数，形成循环。
 * 将这些无 Service 依赖、被多方消费的辅助函数提取到本中立模块后：
 * - `compact.ts` / `session-loop.ts` / `turn-attempt.ts` → `shared.ts`（单向，无环）
 * - `internals.ts` → `compact.ts` / `session-loop.ts`（单向，无环）
 *
 * 职责：
 * - `getPendingInputs` / `markPromoted`: Session Input DB helpers 的 Effect 封装。
 * - `renderSystemPrompt`: 将 SystemContext Snapshot 渲染为 system prompt。
 * - `buildAmbientContextSection`: 构造环境上下文 provider（directory/git/diff）并渲染。
 *
 * 这些函数无 Service 依赖，接受 db / snapshot / workdir 等参数后返回 Effect 或值。
 */
import { Effect } from 'effect';
import {
  getSessionInputPending,
  markSessionInputPromoted,
  type Database,
  type SessionInputRow,
} from '../../../database';
import { PinnedDnsNoResolveLive } from '@codepilot/security';
import { makeKey, type Snapshot } from '../../../memory/system-context';
import type { EnvironmentData, GitStatusData } from '../../../memory/system-context/builtins';
import type { SystemContextProvider } from '../../../context/types';
import {
  makeDirectoryProvider,
  makeGitProvider,
  makeDiffProvider,
} from '../../../context/providers';

// ============================================================================
// 辅助：Session Input（DB helpers → Effect 封装）
// ============================================================================

export const getPendingInputs = (
  db: Database,
  sessionID: string,
): Effect.Effect<SessionInputRow[], never, never> =>
  Effect.promise(() => getSessionInputPending(db, sessionID));

export const markPromoted = (db: Database, id: string): Effect.Effect<void, never, never> =>
  Effect.promise(() => markSessionInputPromoted(db, id));

// ============================================================================
// 辅助：System Prompt 渲染
// ============================================================================
//
// 将 SystemContext Snapshot 的结构化数据
// （core/environment · core/date · core/git）渲染为人类可读 Markdown；
// buildAmbientContextSection 注入 ContextProvider（directory/git/diff）的文本
// 输出 —— 这些 provider 此前被误删为 "unused"，现接入 system prompt 装配。

const ENV_KEY = makeKey('core/environment');
const DATE_KEY = makeKey('core/date');
const GIT_KEY = makeKey('core/git');

/** 将 SystemContext Snapshot 渲染为 system prompt（结构化数据 → Markdown）。 */
export const renderSystemPrompt = (snapshot: Snapshot): string => {
  const parts: string[] = ['You are CodePilot, an AI coding assistant.'];

  const env = snapshot.values.get(ENV_KEY) as EnvironmentData | undefined;
  const date = snapshot.values.get(DATE_KEY) as string | undefined;
  const git = snapshot.values.get(GIT_KEY) as GitStatusData | undefined;

  if (env || date || git) {
    parts.push('\n## System Context');
    if (date) parts.push(`- Today: ${date}`);
    if (env) {
      const gitRoot = env.gitRoot ? ` (git root: ${env.gitRoot})` : '';
      parts.push(`- Working directory: ${env.cwd}${gitRoot}`);
      parts.push(`- Platform: ${env.platform}`);
    }
    if (git && git.branch) {
      const clean = git.clean ? ' (clean)' : '';
      const counts: string[] = [];
      if (git.ahead > 0) counts.push(`ahead ${git.ahead}`);
      if (git.behind > 0) counts.push(`behind ${git.behind}`);
      if (git.modified > 0) counts.push(`${git.modified} modified`);
      if (git.staged > 0) counts.push(`${git.staged} staged`);
      if (git.untracked > 0) counts.push(`${git.untracked} untracked`);
      const detail = counts.length > 0 ? ` [${counts.join(', ')}]` : '';
      parts.push(`- Git branch: ${git.branch}${clean}${detail}`);
    }
  }
  return parts.join('\n');
};

/**
 * buildAmbientContextSection — 构造环境上下文 provider（directory/git/diff），
 * 渲染其 getContent() 输出，注入 system prompt。
 *
 * 这 3 个 provider 仅需 workdir（由 SessionRunnerConfig.workdir 或 snapshot.cwd
 * 提供），是 "always-on" 的项目概览（目录树 / git 状态 / git diff）。
 * file/search/web 需显式参数（filePaths/queries/urls），由调用方按需注册到
 * ContextService.registerProvider。
 *
 * PinnedDnsNoResolveLive 用于满足 getContent() 的 R 通道（PinnedDnsService）；
 * directory/git/diff 不实际使用 DNS，故 no-resolve 实现足够。
 * 单个 provider 失败不阻塞其余（catchAll 降级为空串）。
 */
export const buildAmbientContextSection = (
  workdir: string,
): Effect.Effect<string, never, never> => {
  if (!workdir) return Effect.succeed('');
  const providers: ReadonlyArray<SystemContextProvider> = [
    makeDirectoryProvider({ workspaceRoot: workdir, maxDepth: 3, maxLines: 100 }),
    makeGitProvider({ workspaceRoot: workdir, recentCommits: 5, maxLines: 30 }),
    makeDiffProvider({ workspaceRoot: workdir, maxLines: 40 }),
  ];
  return Effect.forEach(
    providers,
    (p) => p.getContent().pipe(Effect.catchAll(() => Effect.succeed(''))),
    { concurrency: 'unbounded' },
  ).pipe(
    Effect.map((sections) => sections.filter((s) => s.length > 0).join('\n\n')),
    Effect.provide(PinnedDnsNoResolveLive),
  ) as Effect.Effect<string, never, never>;
};
