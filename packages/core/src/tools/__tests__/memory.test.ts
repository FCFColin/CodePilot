import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  MemoryError,
  type MemoryEntry,
  type MemoryListOptions,
  type MemoryScope,
} from '../../memory/types';
import { MemoryService } from '../../memory/service';
import { makeMemoryTool } from '../memory';
import { ToolContext } from '@codepilot/tool';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const SAMPLE_ENTRY: MemoryEntry = {
  id: 1,
  key: 'test-key',
  content: 'test content',
  scope: 'project',
  workspaceRoot: '/workspace',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  schemaVersion: 1,
  tags: ['test', 'sample'],
};

type MemoryAddOpts = {
  readonly scope?: MemoryScope;
  readonly workspaceRoot?: string;
  readonly tags?: ReadonlyArray<string>;
};

const makeMockMemory = (
  overrides: {
    add?: (key: string, content: string, opts?: MemoryAddOpts) => Effect.Effect<void, MemoryError>;
    get?: (key: string) => Effect.Effect<MemoryEntry | null, MemoryError>;
    list?: (opts?: MemoryListOptions) => Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryError>;
    delete?: (key: string) => Effect.Effect<void, MemoryError>;
    clear?: (opts?: { readonly scope?: MemoryScope }) => Effect.Effect<void, MemoryError>;
    renderAllText?: () => Effect.Effect<string, MemoryError>;
    renderMarkdown?: (opts?: MemoryListOptions) => Effect.Effect<string, MemoryError>;
    exportToJson?: (opts?: MemoryListOptions) => Effect.Effect<string, MemoryError>;
    importFromJson?: (json: string) => Effect.Effect<number, MemoryError>;
  } = {},
): typeof MemoryService.Service => ({
  add:
    overrides.add ??
    (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, MemoryError>),
  get:
    overrides.get ??
    (() => Effect.succeed(null) as unknown as Effect.Effect<MemoryEntry | null, MemoryError>),
  list:
    overrides.list ??
    (() => Effect.succeed([]) as unknown as Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryError>),
  delete:
    overrides.delete ??
    (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, MemoryError>),
  clear:
    overrides.clear ??
    (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, MemoryError>),
  renderAllText:
    overrides.renderAllText ??
    (() => Effect.succeed('') as unknown as Effect.Effect<string, MemoryError>),
  renderMarkdown:
    overrides.renderMarkdown ??
    (() => Effect.succeed('') as unknown as Effect.Effect<string, MemoryError>),
  exportToJson:
    overrides.exportToJson ??
    (() => Effect.succeed('[]') as unknown as Effect.Effect<string, MemoryError>),
  importFromJson:
    overrides.importFromJson ??
    (() => Effect.succeed(0) as unknown as Effect.Effect<number, MemoryError>),
});

const run = (memory: typeof MemoryService.Service, input: unknown) =>
  Effect.runPromise(Effect.either(makeMemoryTool({ memory }).execute(input, ctx)));

describe('makeMemoryTool — definition', () => {
  it('should produce a valid ToolDefinition', () => {
    const tool = makeMemoryTool({ memory: makeMockMemory() });
    expect(tool.name).toBe('memory');
    expect(typeof tool.description).toBe('string');
    expect(tool.description.length).toBeGreaterThan(0);
    expect(typeof tool.execute).toBe('function');
  });

  it('should mention all actions in description', () => {
    const tool = makeMemoryTool({ memory: makeMockMemory() });
    expect(tool.description).toMatch(/add/);
    expect(tool.description).toMatch(/get/);
    expect(tool.description).toMatch(/list/);
    expect(tool.description).toMatch(/delete/);
    expect(tool.description).toMatch(/clear/);
    expect(tool.description).toMatch(/render/);
  });
});

describe('makeMemoryTool.execute — input validation', () => {
  it('should fail when action is missing', async () => {
    const either = await run(makeMockMemory(), {});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when action is invalid', async () => {
    const either = await run(makeMockMemory(), { action: 'search' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('makeMemoryTool.execute — add action', () => {
  it('should call mem.add and return success', async () => {
    let receivedArgs: {
      key: string;
      content: string;
      opts?: { scope?: string; tags?: ReadonlyArray<string> };
    } | null = null;
    const mockMemory = makeMockMemory({
      add: (
        key: string,
        content: string,
        opts?: { scope?: string; tags?: ReadonlyArray<string> },
      ) => {
        receivedArgs = { key, content, opts };
        return Effect.succeed(undefined);
      },
    });
    const either = await run(mockMemory, {
      action: 'add',
      key: 'new-key',
      content: 'new content',
      scope: 'project',
      tags: ['a'],
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/Memory saved:/);
      expect(either.right.metadata?.action).toBe('add');
      expect(either.right.metadata?.key).toBe('new-key');
    }
    expect((receivedArgs as any).key).toBe('new-key');
    expect((receivedArgs as any).content).toBe('new content');
  });

  it('should fail when key is missing', async () => {
    const either = await run(makeMockMemory(), { action: 'add', content: 'x' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/key/i);
    }
  });

  it('should fail when content is missing', async () => {
    const either = await run(makeMockMemory(), { action: 'add', key: 'k' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/content/i);
    }
  });

  it('should map MemoryError to ToolExecutionError', async () => {
    const mockMemory = makeMockMemory({
      add: () => Effect.fail(new (MemoryError as any)({ message: 'DB locked' })),
    });
    const either = await run(mockMemory, { action: 'add', key: 'k', content: 'v' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/Memory add failed/);
    }
  });
});

describe('makeMemoryTool.execute — get action', () => {
  it('should return formatted entry when found', async () => {
    const mockMemory = makeMockMemory({
      get: () => Effect.succeed(SAMPLE_ENTRY),
    });
    const either = await run(mockMemory, { action: 'get', key: 'test-key' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('test-key');
      expect(either.right.output).toContain('test content');
      expect(either.right.output).toContain('project');
      expect(either.right.metadata?.action).toBe('get');
    }
  });

  it('should return error result when not found', async () => {
    const mockMemory = makeMockMemory({
      get: () => Effect.succeed(null),
    });
    const either = await run(mockMemory, { action: 'get', key: 'missing' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.output).toMatch(/not found/i);
    }
  });
});

describe('makeMemoryTool.execute — list action', () => {
  it('should return empty message when no entries', async () => {
    const mockMemory = makeMockMemory({
      list: () => Effect.succeed([]),
    });
    const either = await run(mockMemory, { action: 'list' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/empty/i);
      expect(either.right.metadata?.count).toBe(0);
    }
  });

  it('should list entries with preview', async () => {
    const mockMemory = makeMockMemory({
      list: () => Effect.succeed([SAMPLE_ENTRY]),
    });
    const either = await run(mockMemory, { action: 'list' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('test-key');
      expect(either.right.output).toContain('test content');
      expect(either.right.metadata?.count).toBe(1);
    }
  });
});

describe('makeMemoryTool.execute — delete action', () => {
  it('should call mem.delete and return success', async () => {
    let deletedKey: string | null = null;
    const mockMemory = makeMockMemory({
      delete: (k: string) => {
        deletedKey = k;
        return Effect.succeed(undefined);
      },
    });
    const either = await run(mockMemory, { action: 'delete', key: 'to-delete' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/deleted/i);
    }
    expect(deletedKey!).toBe('to-delete');
  });
});

describe('makeMemoryTool.execute — clear action', () => {
  it('should clear all when no scope given', async () => {
    let clearedOpts: { scope?: string } | undefined | null = null;
    const mockMemory = makeMockMemory({
      clear: (opts?: { scope?: string }) => {
        clearedOpts = opts;
        return Effect.succeed(undefined);
      },
    });
    const either = await run(mockMemory, { action: 'clear' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/all scopes/);
    }
  });

  it('should clear by scope when provided', async () => {
    let clearedOpts: { scope?: string } | undefined | null = null;
    const mockMemory = makeMockMemory({
      clear: (opts?: { scope?: string }) => {
        clearedOpts = opts;
        return Effect.succeed(undefined);
      },
    });
    const either = await run(mockMemory, { action: 'clear', scope: 'general' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/general/);
    }
    expect((clearedOpts as any).scope).toBe('general');
  });
});

describe('makeMemoryTool.execute — render action', () => {
  it('should return rendered text', async () => {
    const mockMemory = makeMockMemory({
      renderAllText: () => Effect.succeed('[Project Memory]\n- hello'),
    });
    const either = await run(mockMemory, { action: 'render' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('[Project Memory]');
      expect(either.right.metadata?.action).toBe('render');
    }
  });

  it('should return placeholder when render returns empty', async () => {
    const mockMemory = makeMockMemory({
      renderAllText: () => Effect.succeed(''),
    });
    const either = await run(mockMemory, { action: 'render' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/no memory entries/i);
    }
  });
});
