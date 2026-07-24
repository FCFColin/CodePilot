import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { WebSearchToolV2, execute } from '../web_search';
import { Tool, ToolContext } from '../../tool-framework';

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const run = (input: unknown) => Effect.runPromise(Effect.either(execute(input, ctx)));

describe('WebSearchTool definition', () => {
  it('should be a valid ToolV2', () => {
    expect(WebSearchToolV2.name).toBe('web_search');
    const info = Tool.info(WebSearchToolV2);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it('should mention DuckDuckGo and key behaviors in description', () => {
    const { description } = Tool.info(WebSearchToolV2);
    expect(description).toMatch(/DuckDuckGo/i);
    expect(description).toMatch(/no API key/i);
  });
});

describe('WebSearchTool.execute — input validation', () => {
  it('should fail with ToolValidationError when query is missing', async () => {
    const either = await run({});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.toolName).toBe('web_search');
    }
  });

  it('should fail when query is not a string', async () => {
    const either = await run({ query: 123 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when maxResults is out of range', async () => {
    const either = await run({ query: 'test', maxResults: 100 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when timeoutSeconds is out of range', async () => {
    const either = await run({ query: 'test', timeoutSeconds: 120 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});
