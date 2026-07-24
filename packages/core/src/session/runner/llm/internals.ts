/**
 * SessionRunner LLM 内部装配 + 纯函数辅助（由 llm.ts 拆分；Task 3.3 合并 internals + helpers）。
 *
 * 职责：
 * - `getPendingInputs` / `markPromoted`: Session Input DB helpers 的 Effect 封装。
 * - `renderSystemPrompt`: 将 SystemContext Snapshot 渲染为 system prompt（stub，后续 P1 完善）。
 *   这些函数无 Service 依赖，接受 db / snapshot 等参数后返回 Effect。
 * - `buildSessionRunnerInternals(config)` — 构造 SessionRunner 内部运行时。
 *
 *   从环境解析 SessionStore / SessionContextEpoch / SessionRunnerModel / DrizzleDbService /
 *   AgentEventBus / SessionSnapshots / SessionHistory（通过各子工厂各自的 Effect.gen yield），
 *   结合 config（provider / toolRegistry / executeTool）组装 run 函数。
 *
 *   装配顺序：
 *   1. PreservedSegment 内存 Ref（Task P1-16 SubTask 16.1，约束：不修改 DB schema）。
 *   2. makeCompactIfNeeded（yield SessionStore）。
 *   3. makeToolMaterialization（纯工厂，无 Service 依赖）。
 *   4. makeHandlePromotion（yield SessionStore | DrizzleDbService）。
 *   5. makeRunTurnAttempt（yield SessionStore | SessionContextEpoch | SessionRunnerModel |
 *      SessionHistory | SessionSnapshots | AgentEventBus；注入 compactIfNeeded /
 *      toolMaterialization / handlePromotion）。
 *   6. makeRunSessionLoop（yield SessionSnapshots | DrizzleDbService | AgentEventBus；
 *      注入 runTurnAttempt）。
 *   7. run 对外句柄：runSessionLoop + 兜底 catchAllCause 映射为 SessionRunnerError。
 *
 *   返回 `Effect<SessionRunnerInternals, never, SessionStore | SessionContextEpoch |
 *   SessionRunnerModel | DrizzleDbService | AgentEventBus | SessionSnapshots | SessionHistory>`。
 *
 * - 错误通道类型显式声明（AGENTS.md）
 * - Effect.uninterruptibleMask 包裹 settle（在 compact.ts），防止工具执行被中断
 * - FiberSet 管理并发工具物化 fiber
 */
import { Cause, Effect, Ref } from 'effect';
import {
  DrizzleDbService,
  getSessionInputPending,
  markSessionInputPromoted,
  type Database,
  type SessionInputRow,
} from '../../../database';
import { PinnedDnsNoResolveLive } from '@codepilot/security';
import { SessionHistory } from '../../history';
import { SessionSnapshots } from '../../snapshot';
import { SessionContextEpoch } from '../../../memory/system-context/epoch';
import { makeKey, type Snapshot } from '../../../memory/system-context';
import type { EnvironmentData, GitStatusData } from '../../../memory/system-context/builtins';
import { AgentEventBus } from '../../../agent/event-bus';
import { SessionRunnerModel } from '../model';
import { SessionStore } from '../../store';
import { type PreservedSegment } from '../../snip-compaction';
import type { ToolRequirements } from '../../../tool-framework';
import type { SystemContextProvider } from '../../../context/types';
import {
  makeDirectoryProvider,
  makeGitProvider,
  makeDiffProvider,
} from '../../../context/providers';
import type { SessionRunnerConfig, SessionRunnerInternals } from './types';
import { SessionRunnerError } from './types';
import { makeCompactIfNeeded, makeHandlePromotion, makeToolMaterialization } from './compact';
import { makeRunSessionLoop, makeRunTurnAttempt } from './session-loop';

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
// 完成原 "stub，后续 P1 完善"：将 SystemContext Snapshot 的结构化数据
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

// ============================================================================
// buildSessionRunnerInternals — 主装配入口
// ============================================================================

/**
 * 构造 SessionRunner 内部运行时。
 *
 * Layer 依赖（R）: SessionStore | SessionContextEpoch | SessionRunnerModel | DrizzleDbService |
 * AgentEventBus | SessionSnapshots | SessionHistory（由各子工厂 yield 后聚合）。
 */
export const buildSessionRunnerInternals = (
  config: SessionRunnerConfig,
): Effect.Effect<
  SessionRunnerInternals,
  never,
  | SessionStore
  | SessionContextEpoch
  | SessionRunnerModel
  | DrizzleDbService
  | AgentEventBus
  | SessionSnapshots
  | SessionHistory
> =>
  Effect.gen(function* () {
    // Task P1-16 SubTask 16.1: PreservedSegment 内存 Ref（约束：不修改 DB schema）。
    // 维护当前 session 的保留段标记数组，由 compactIfNeeded 读取。
    // 初始为空（无保留段时，snipCompactIfNeeded 退化为 P0-4 的 extractive 压缩行为）。
    const preservedSegmentsRef = yield* Ref.make<ReadonlyArray<PreservedSegment>>([]);

    // 装配各闭包（工厂内部各自 yield 依赖的 Service，R 通道聚合到 buildSessionRunnerInternals）
    const compactIfNeeded = yield* makeCompactIfNeeded(config, preservedSegmentsRef);
    const toolMaterialization = makeToolMaterialization(config);
    const handlePromotion = yield* makeHandlePromotion();
    const runTurnAttempt = yield* makeRunTurnAttempt(
      config,
      compactIfNeeded,
      toolMaterialization,
      handlePromotion,
    );
    const runSessionLoop = yield* makeRunSessionLoop(config, runTurnAttempt);

    // ── run（对外句柄）────────────────────────────────────────────────
    const run: SessionRunnerInternals['run'] = (opts) =>
      runSessionLoop(
        opts.sessionID,
        opts.force ?? false,
        // per-run goalMode/goal (overrides config defaults; merged in runSessionLoop)
        opts.goalMode,
        opts.goal,
      ).pipe(
        // 兜底：捕获任何逃逸的 defect，映射为 SessionRunnerError
        Effect.catchAllCause((cause) => {
          const failure = Cause.failureOption(cause);
          const e = failure._tag === 'Some' ? failure.value : undefined;
          const message = e instanceof Error ? e.message : 'Session run failed';
          return Effect.fail(
            new SessionRunnerError({
              message,
              sessionId: opts.sessionID,
              cause: e,
            }),
          );
        }),
      );

    return { run } as const;
  });
