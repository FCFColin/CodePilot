import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import { WebFetchToolV2, execute } from '../builtin/fetch';
import { Tool, ToolContext } from '../../tool-framework';
import { PinnedDnsService } from '@codepilot/security';

// Mock PinnedDnsService — 公网 URL 测试用
const MockPinnedDnsLive = Layer.succeed(PinnedDnsService, {
  resolveAndPin: () => Effect.succeed(['93.184.216.34']),
  validateUrlAgainstSsrf: () => Effect.void,
  validateRedirectUrl: () => Effect.succeed(true),
  validatePeerIp: () => Effect.succeed(true),
  isPrivateIp: () => false,
  clearCache: () => Effect.void,
});

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const run = (input: unknown) =>
  Effect.runPromise(Effect.either(execute(input, ctx).pipe(Effect.provide(MockPinnedDnsLive))));

describe('WebFetchTool definition', () => {
  it('should be a valid ToolV2', () => {
    expect(WebFetchToolV2.name).toBe('web_fetch');
    const info = Tool.info(WebFetchToolV2);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it('should mention SSRF protection and port restrictions in description', () => {
    const { description } = Tool.info(WebFetchToolV2);
    expect(description).toMatch(/SSRF/i);
    expect(description).toMatch(/80\/443/);
  });
});

describe('WebFetchTool.execute — URL validation', () => {
  it('should fail when url is missing', async () => {
    const either = await run({});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail when url is not http/https', async () => {
    const either = await run({ url: 'ftp://example.com' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/http:\/\/|https:\/\//);
    }
  });

  it('should fail when url uses disallowed port', async () => {
    const either = await run({ url: 'http://example.com:8080/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/port/i);
    }
  });

  it('should fail (permission) when hostname is localhost', async () => {
    const either = await run({ url: 'http://localhost/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolPermissionError');
    }
  });

  it('should fail (permission) when hostname is 127.0.0.1', async () => {
    const either = await run({ url: 'http://127.0.0.1/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolPermissionError');
    }
  });

  it('should fail (permission) when hostname is private 10.x', async () => {
    const either = await run({ url: 'http://10.0.0.1/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolPermissionError');
    }
  });

  it('should fail (permission) when hostname is 192.168.x', async () => {
    const either = await run({ url: 'http://192.168.1.1/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolPermissionError');
    }
  });

  it('should fail (permission) when hostname is 172.16.x (private range)', async () => {
    const either = await run({ url: 'http://172.16.0.1/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolPermissionError');
    }
  });

  it('should fail when URL too long', async () => {
    const longUrl = 'http://example.com/' + 'a'.repeat(2100);
    const either = await run({ url: longUrl });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/too long/i);
    }
  });

  it('should fail when maxLength is out of range', async () => {
    const either = await run({ url: 'http://example.com/', maxLength: 5_000_000 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});
