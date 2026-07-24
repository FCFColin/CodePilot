import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { RepoMap, RepoMapError, Symbol } from '../../repomap/types';
import { RepoMapService } from '../../repomap/service';
import { executeRepoMapTool, makeRepoMapToolV2 } from '../repomap';
import { Tool, ToolContext } from '../../tool-framework';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const SAMPLE_REPOMAP: RepoMap = {
  text: 'src/index.ts\n  - function main\nsrc/utils.ts\n  - function helper',
  entries: [
    { path: 'src/index.ts', symbols: [{ name: 'main', kind: 'def', line: 1, signature: '()' }] },
    { path: 'src/utils.ts', symbols: [{ name: 'helper', kind: 'def', line: 1, signature: '()' }] },
  ],
  scores: new Map([
    ['src/index.ts', 0.8],
    ['src/utils.ts', 0.2],
  ]),
  hash: 'abc123def456',
};

const makeMockRepomap = (
  overrides: {
    build?: (rootPath: string) => Effect.Effect<RepoMap, RepoMapError>;
    buildForQuery?: (rootPath: string, query: string) => Effect.Effect<RepoMap, RepoMapError>;
    getCached?: (hash: string) => Effect.Effect<RepoMap | null, RepoMapError>;
    rankFiles?: (
      fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>,
      fileContents: ReadonlyMap<string, string>,
    ) => Map<string, number>;
    uniformScores?: (files: ReadonlyArray<string>) => Map<string, number>;
  } = {},
): typeof RepoMapService.Service => ({
  build: overrides.build ?? (() => Effect.succeed(SAMPLE_REPOMAP)),
  buildForQuery: overrides.buildForQuery ?? (() => Effect.succeed(SAMPLE_REPOMAP)),
  getCached: overrides.getCached ?? (() => Effect.succeed(null as unknown as RepoMap | null)),
  rankFiles: overrides.rankFiles ?? (() => new Map<string, number>()),
  uniformScores: overrides.uniformScores ?? (() => new Map<string, number>()),
});

const run = (repomap: typeof RepoMapService.Service, input: unknown) =>
  Effect.runPromise(Effect.either(executeRepoMapTool({ repomap }, input, ctx)));

describe('makeRepoMapTool — definition', () => {
  it('should produce a valid ToolV2', () => {
    const tool = makeRepoMapToolV2({ repomap: makeMockRepomap() });
    expect(tool.name).toBe('repomap');
    const info = Tool.info(tool);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it('should mention PageRank and workspace root in description', () => {
    const { description } = Tool.info(makeRepoMapToolV2({ repomap: makeMockRepomap() }));
    expect(description).toMatch(/PageRank/i);
    expect(description).toMatch(/workspace/i);
  });
});

describe('makeRepoMapTool.execute — input validation', () => {
  it('should fail when rootPath is missing', async () => {
    const either = await run(makeMockRepomap(), {});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/rootPath/i);
    }
  });

  it('should fail when rootPath is empty', async () => {
    const either = await run(makeMockRepomap(), { rootPath: '  ' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('makeRepoMapTool.execute — build', () => {
  it('should call build() when no query provided', async () => {
    let calledBuild = false;
    let calledBuildForQuery = false;
    const mockRepomap = makeMockRepomap({
      build: () => {
        calledBuild = true;
        return Effect.succeed(SAMPLE_REPOMAP);
      },
      buildForQuery: () => {
        calledBuildForQuery = true;
        return Effect.succeed(SAMPLE_REPOMAP);
      },
    });
    const either = await run(mockRepomap, { rootPath: '/workspace' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('/workspace');
      expect(either.right.output).toContain('src/index.ts');
      expect(either.right.metadata?.rootPath).toBe('/workspace');
      expect(either.right.metadata?.fileCount).toBe(2);
      expect(either.right.metadata?.signatureHash).toBe('abc123def456');
    }
    expect(calledBuild).toBe(true);
    expect(calledBuildForQuery).toBe(false);
  });

  it('should call buildForQuery() when query is provided', async () => {
    let calledBuild = false;
    let calledBuildForQuery = false;
    let receivedQuery: string | null = null;
    const mockRepomap = makeMockRepomap({
      build: () => {
        calledBuild = true;
        return Effect.succeed(SAMPLE_REPOMAP);
      },
      buildForQuery: (_root: string, query: string) => {
        calledBuildForQuery = true;
        receivedQuery = query;
        return Effect.succeed(SAMPLE_REPOMAP);
      },
    });
    const either = await run(mockRepomap, { rootPath: '/workspace', query: 'main function' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('Query: main function');
    }
    expect(calledBuild).toBe(false);
    expect(calledBuildForQuery).toBe(true);
    expect(receivedQuery!).toBe('main function');
  });

  it('should map RepoMapError to ToolExecutionError', async () => {
    const mockRepomap = makeMockRepomap({
      build: () => Effect.fail(new (RepoMapError as any)({ message: 'tree-sitter parse failed' })),
    });
    const either = await run(mockRepomap, { rootPath: '/workspace' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/RepoMap build failed/);
      expect(either.left.message).toMatch(/tree-sitter parse failed/);
    }
  });

  it('should map RepoMapError to ToolExecutionError for buildForQuery path', async () => {
    const mockRepomap = makeMockRepomap({
      buildForQuery: () => Effect.fail(new (RepoMapError as any)({ message: 'query failed' })),
    });
    const either = await run(mockRepomap, { rootPath: '/workspace', query: 'test' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
    }
  });
});
