import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { SkillToolError, executeSkillTool, makeSkillToolV2 } from '../skill';
import {
  SkillService,
  SkillError as CanonicalSkillError,
  type SkillInfo as CanonicalSkillInfo,
} from '../../skill';
import { Tool, ToolContext } from '../../tool-framework';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

// Task 2.4: mock canonical SkillService (替代原 SkillToolService mock)
const makeMockCanonical = (
  overrides: {
    get?: (name: string) => Effect.Effect<CanonicalSkillInfo | null, CanonicalSkillError>;
    list?: () => Effect.Effect<ReadonlyArray<CanonicalSkillInfo>, CanonicalSkillError>;
    loadInstructions?: (
      name: string,
      readFile: (path: string) => Effect.Effect<string, CanonicalSkillError>,
      yamlParse: (text: string) => unknown,
    ) => Effect.Effect<string | null, CanonicalSkillError>;
  } = {},
): typeof SkillService.Service =>
  ({
    register: () => Effect.succeed(undefined),
    registerBundledSkills: () => Effect.succeed(0),
    scanDirectory: () => Effect.succeed(0),
    list: overrides.list ?? (() => Effect.succeed([])),
    get: overrides.get ?? (() => Effect.succeed(null)),
    loadInstructions: overrides.loadInstructions ?? (() => Effect.succeed(null)),
    findByTrigger: () => Effect.succeed([]),
    formatList: () => Effect.succeed(''),
    asPluginTransform: () => ({
      name: 'mock',
      version: '0.0.0',
      capabilities: { transform_system_prompt: true },
    }),
  }) as unknown as typeof SkillService.Service;

const mockReadFile = (_path: string) => Effect.succeed('instructions body');
const mockYamlParse = (_text: string) => ({});

const run = (
  canonical: typeof SkillService.Service,
  input: unknown,
  readFile: (path: string) => Effect.Effect<string, CanonicalSkillError> = mockReadFile,
  yamlParse: (text: string) => unknown = mockYamlParse,
) =>
  Effect.runPromise(
    Effect.either(executeSkillTool({ canonical, readFile, yamlParse }, input, ctx)),
  );

describe('makeSkillTool — definition', () => {
  it('should produce a valid ToolV2', () => {
    const tool = makeSkillToolV2({
      canonical: makeMockCanonical(),
      readFile: mockReadFile,
      yamlParse: mockYamlParse,
    });
    expect(tool.name).toBe('skill');
    const info = Tool.info(tool);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it("should mention 'activate' and 'instructions' in description", () => {
    const { description } = Tool.info(
      makeSkillToolV2({
        canonical: makeMockCanonical(),
        readFile: mockReadFile,
        yamlParse: mockYamlParse,
      }),
    );
    expect(description).toMatch(/activate/i);
    expect(description).toMatch(/instructions/i);
  });
});

describe('makeSkillTool.execute — input validation', () => {
  it('should fail when skillName is missing', async () => {
    const either = await run(makeMockCanonical(), {});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/skillName/i);
    }
  });

  it('should fail when skillName is empty', async () => {
    const either = await run(makeMockCanonical(), { skillName: '  ' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('makeSkillTool.execute — activation', () => {
  it('should activate skill and return instructions', async () => {
    const mockCanonical = makeMockCanonical({
      get: () =>
        Effect.succeed({
          name: 'writing-tests',
          description: 'Test writing skill',
          source: 'global',
          file_path: '~/.codepilot/skills/writing-tests.md',
          triggers: [],
        }),
      loadInstructions: () => Effect.succeed('Always write tests for new features.'),
    });
    const either = await run(mockCanonical, { skillName: 'writing-tests' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/Skill 'writing-tests' activated/);
      expect(either.right.output).toContain('Always write tests for new features.');
      expect(either.right.metadata?.skillName).toBe('writing-tests');
      expect(either.right.metadata?.source).toBe('global');
      expect(either.right.metadata?.instructionsLength).toBeGreaterThan(0);
    }
  });

  it('should return error result with available skills when not found', async () => {
    const mockCanonical = makeMockCanonical({
      get: () => Effect.succeed(null),
      list: () =>
        Effect.succeed([
          { name: 'skill-a', description: 'A', source: 'global', file_path: 'a', triggers: [] },
          { name: 'skill-b', description: 'B', source: 'global', file_path: 'b', triggers: [] },
        ]),
    });
    const either = await run(mockCanonical, { skillName: 'nonexistent' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.output).toMatch(/not found/i);
      expect(either.right.output).toContain('skill-a');
      expect(either.right.output).toContain('skill-b');
    }
  });

  it("should return error result with 'no skills' when none available", async () => {
    const mockCanonical = makeMockCanonical({
      get: () => Effect.succeed(null),
      list: () => Effect.succeed([]),
    });
    const either = await run(mockCanonical, { skillName: 'nonexistent' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.output).toMatch(/no skills/i);
    }
  });

  it('should map canonical SkillError to ToolExecutionError on get failure', async () => {
    const mockCanonical = makeMockCanonical({
      get: () => Effect.fail(new CanonicalSkillError('SkillLoadError', 'get failed')),
    });
    const either = await run(mockCanonical, { skillName: 'broken-skill' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/Skill activation failed/);
    }
  });

  it('should map canonical SkillError to ToolExecutionError on loadInstructions failure', async () => {
    const mockCanonical = makeMockCanonical({
      get: () =>
        Effect.succeed({
          name: 'broken',
          description: 'd',
          source: 'global',
          file_path: 'p',
          triggers: [],
        }),
      loadInstructions: () => Effect.fail(new CanonicalSkillError('SkillLoadError', 'load failed')),
    });
    const either = await run(mockCanonical, { skillName: 'broken' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/Skill loadInstructions failed/);
    }
  });
});

describe('makeSkillTool.execute — search action', () => {
  it('should fail when query is missing', async () => {
    const either = await run(makeMockCanonical(), { action: 'search' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/query/i);
    }
  });

  it('should return matching skills', async () => {
    const mockCanonical = makeMockCanonical({
      list: () =>
        Effect.succeed([
          {
            name: 'writing-tests',
            description: 'Test writing',
            source: 'global',
            file_path: 'a',
            triggers: [],
          },
          {
            name: 'code-review',
            description: 'Review code',
            source: 'global',
            file_path: 'b',
            triggers: [],
          },
        ]),
    });
    const either = await run(mockCanonical, { action: 'search', query: 'test' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('writing-tests');
      expect(either.right.output).not.toContain('code-review');
    }
  });
});

describe('makeSkillTool.execute — list action', () => {
  it('should list all skills', async () => {
    const mockCanonical = makeMockCanonical({
      list: () =>
        Effect.succeed([
          { name: 'skill-a', description: 'A', source: 'global', file_path: 'a', triggers: [] },
        ]),
    });
    const either = await run(mockCanonical, { action: 'list' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('skill-a');
      expect(either.right.metadata?.count).toBe(1);
    }
  });
});

describe('makeSkillTool.execute — info action', () => {
  it('should fail when skillName is missing for info', async () => {
    const either = await run(makeMockCanonical(), { action: 'info' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should return skill info when found', async () => {
    const mockCanonical = makeMockCanonical({
      get: () =>
        Effect.succeed({
          name: 'writing-tests',
          description: 'Test writing skill',
          source: 'global',
          file_path: 'p',
          triggers: [],
        }),
    });
    const either = await run(mockCanonical, { action: 'info', skillName: 'writing-tests' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('writing-tests');
      expect(either.right.output).toContain('Test writing skill');
    }
  });
});
