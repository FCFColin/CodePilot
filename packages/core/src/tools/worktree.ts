/** worktree tools — enter/exit git worktree（接通 GitService）。 */
import { Effect, Ref } from 'effect';
import { EnterWorktreeInput, ExitWorktreeInput, toInputSchema } from '../schema';
import {
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
  type ToolV2,
} from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import { GitService } from '../git/service';
import type { WorktreeInfo } from '../git/types';
import { toolDefinitionToV2 } from './registry/v2-bridge';

interface WorktreeEntry {
  readonly branch: string;
  readonly path: string;
  readonly createdAt: number;
}

let entriesRef: Ref.Ref<Map<string, WorktreeEntry>> | undefined;
const getRef = () => (entriesRef ??= Ref.unsafeMake(new Map<string, WorktreeEntry>()));

export const clearWorktrees = () => Ref.set(getRef(), new Map());
export const listWorktrees = () => Effect.map(Ref.get(getRef()), (m) => Array.from(m.values()));

export const enterName = 'enter_worktree';
export const enterDescription = `Create and enter a git worktree on the given branch. This isolates feature work from the main working tree. Pass 'branch' (required) and an optional 'path' (defaults to ../<branch>-worktree). The tool creates a real git worktree via 'git worktree add' and switches the agent's working directory to the new worktree.`;

function executeEnter(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, GitService> {
  return Effect.gen(function* () {
    const input = yield* makeDecoder(enterName, EnterWorktreeInput)(rawInput);
    const git = yield* GitService;
    const wtInfo: WorktreeInfo | null = yield* git.createWorktree({
      name: input.branch,
      branch: input.branch,
    });
    if (!wtInfo) {
      return textResult(
        `Failed to create worktree for branch '${input.branch}'. Check if the branch already exists or if the repository is in a valid state.`,
        { isError: true, metadata: { action: 'enter_worktree', branch: input.branch } },
      );
    }
    const switched = yield* git.switchWorktree(wtInfo.path);
    yield* Ref.update(getRef(), (m) =>
      new Map(m).set(input.branch, {
        branch: wtInfo.branch,
        path: wtInfo.path,
        createdAt: Date.now(),
      }),
    );
    return textResult(
      `Worktree created and entered.\n  Branch: ${wtInfo.branch}\n  Path: ${wtInfo.path}\n  Head: ${wtInfo.head}\n  Switched: ${switched}\n\nThe agent's working directory is now the worktree. Use exit_worktree to return to the main working tree.`,
      {
        metadata: {
          action: 'enter_worktree',
          branch: wtInfo.branch,
          path: wtInfo.path,
          head: wtInfo.head,
          switched,
        },
      },
    );
  });
}

export const EnterWorktreeTool: ToolDefinition = {
  name: enterName,
  description: enterDescription,
  inputSchema: toInputSchema(EnterWorktreeInput),
  execute: executeEnter,
  maxResultSizeChars: 2000,
  isReadOnly: () => false,
};

export const exitName = 'exit_worktree';
export const exitDescription = `Exit a git worktree and optionally remove it. Pass 'branch' to exit a specific worktree (defaults to the most recently entered) and 'remove' (default true) to delete the worktree directory. The agent's working directory is switched back to the main working tree.`;

function executeExit(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, GitService> {
  return Effect.gen(function* () {
    const input = yield* makeDecoder(exitName, ExitWorktreeInput)(rawInput);
    const git = yield* GitService;
    const ref = getRef();
    const map = yield* Ref.get(ref);
    const branch =
      input.branch ?? (map.size > 0 ? Array.from(map.values()).pop()!.branch : undefined);
    if (!branch) {
      return textResult('No active worktree to exit.', {
        metadata: { action: 'exit_worktree', hadWorktree: false },
      });
    }
    const entry = map.get(branch);
    if (!entry) {
      return yield* Effect.fail(
        ToolError.execution(exitName, `Worktree not found for branch: ${branch}`),
      );
    }
    const repoRoot = yield* git.repoRoot();
    const mainPath = repoRoot ?? process.cwd();
    const removed = (input.remove ?? true) ? yield* git.deleteWorktree(entry.path) : false;
    yield* git.switchWorktree(mainPath);
    yield* Ref.update(ref, (m) => {
      const n = new Map(m);
      n.delete(branch);
      return n;
    });
    return textResult(
      `Exited worktree: branch='${branch}' path='${entry.path}' (removed=${removed})\nThe agent's working directory is now '${mainPath}'.`,
      {
        metadata: {
          action: 'exit_worktree',
          branch,
          path: entry.path,
          removed,
          returnedTo: mainPath,
        },
      },
    );
  });
}

export const ExitWorktreeTool: ToolDefinition = {
  name: exitName,
  description: exitDescription,
  inputSchema: toInputSchema(ExitWorktreeInput),
  execute: executeExit,
  maxResultSizeChars: 2000,
  isReadOnly: () => false,
};

export const EnterWorktreeToolV2: ToolV2<typeof EnterWorktreeInput.Type, unknown> =
  toolDefinitionToV2(EnterWorktreeTool, EnterWorktreeInput);
export const ExitWorktreeToolV2: ToolV2<typeof ExitWorktreeInput.Type, unknown> =
  toolDefinitionToV2(ExitWorktreeTool, ExitWorktreeInput);
