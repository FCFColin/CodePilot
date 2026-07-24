// web-browser.test.ts — Task 3.2.5: web_browser 工具测试
//
// 测试范围:
// - navigate: 成功 + SSRF 校验（非 http(s) / 禁用端口）
// - click / fill / get_text: selector-based 动作
// - screenshot: base64 数据返回
// - close: 清理 session，下次调用重新 launch
//
// Mock 策略:
// - playwright-core: mock.module 注入伪 chromium.launch → mock Browser + mock Page
// - PinnedDnsService: Layer.succeed 提供 stub（SSRF 校验由工具内部 validateUrl 完成）

import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import { WebBrowserTool, execute } from '../web-browser';
import type { ToolContext } from '../../tool-framework';
import { PinnedDnsService } from '@codepilot/security';

// ─── Mock: playwright-core 模块 ──────────────────────────────────────

const mockPage = {
  goto: mock(() => Promise.resolve(null)),
  title: mock(() => Promise.resolve('Test Title')),
  click: mock(() => Promise.resolve()),
  fill: mock(() => Promise.resolve()),
  textContent: mock(() => Promise.resolve('hello world')),
  screenshot: mock(() => Promise.resolve(Buffer.from('fake-png-data'))),
  evaluate: mock(() => Promise.resolve('eval-result')),
  close: mock(() => Promise.resolve()),
};

const mockBrowser = {
  newPage: mock(() => Promise.resolve(mockPage)),
  close: mock(() => Promise.resolve()),
};

const mockChromium = {
  launch: mock(() => Promise.resolve(mockBrowser)),
};

mock.module('playwright-core', () => ({
  chromium: mockChromium,
  default: { chromium: mockChromium },
}));

// ─── Mock PinnedDnsService ───────────────────────────────────────────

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

const resetMocks = () => {
  mockPage.goto.mockClear();
  mockPage.title.mockClear();
  mockPage.click.mockClear();
  mockPage.fill.mockClear();
  mockPage.textContent.mockClear();
  mockPage.screenshot.mockClear();
  mockPage.evaluate.mockClear();
  mockBrowser.newPage.mockClear();
  mockBrowser.close.mockClear();
  mockChromium.launch.mockClear();
};

// 每个测试前：先关闭 session（清理上一测试残留），再清 mock 调用记录
beforeEach(async () => {
  await run({ action: 'close' });
  resetMocks();
});

describe('WebBrowserTool definition', () => {
  it('should be a valid ToolDefinition', () => {
    expect(WebBrowserTool.name).toBe('web_browser');
    expect(typeof WebBrowserTool.description).toBe('string');
    expect(WebBrowserTool.description.length).toBeGreaterThan(0);
    expect(typeof WebBrowserTool.execute).toBe('function');
    expect(WebBrowserTool.isReadOnly?.({ action: 'screenshot' })).toBe(true);
    expect(WebBrowserTool.isReadOnly?.({ action: 'click' })).toBe(false);
    expect(WebBrowserTool.isConcurrencySafe?.({})).toBe(false);
  });
});

describe('WebBrowserTool.execute — navigate', () => {
  it('should navigate successfully when SSRF validation passes', async () => {
    const either = await run({ action: 'navigate', url: 'http://example.com/' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/Navigated to http:\/\/example\.com\//);
      expect(either.right.output).toMatch(/Title: Test Title/);
      expect(either.right.metadata).toMatchObject({
        action: 'navigate',
        url: 'http://example.com/',
        title: 'Test Title',
      });
    }
    expect(mockChromium.launch).toHaveBeenCalledTimes(1);
    expect(mockPage.goto).toHaveBeenCalledWith(
      'http://example.com/',
      expect.objectContaining({ timeout: 10_000, waitUntil: 'domcontentloaded' }),
    );
  });

  it('should reject non-http(s) URL', async () => {
    const either = await run({ action: 'navigate', url: 'ftp://example.com/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/http:\/\/|https:\/\//);
    }
  });

  it('should reject disallowed port (e.g. 22)', async () => {
    const either = await run({ action: 'navigate', url: 'http://example.com:22/' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.message).toMatch(/port/i);
    }
  });
});

describe('WebBrowserTool.execute — actions', () => {
  // 共享前置：打开 session（避免每个 action 测试都重复 launch 调用断言）
  beforeEach(async () => {
    await run({ action: 'navigate', url: 'http://example.com/' });
    resetMocks();
  });

  it('should click selector successfully', async () => {
    const either = await run({ action: 'click', selector: '#btn' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toBe('Clicked: #btn');
      expect(either.right.metadata).toMatchObject({ action: 'click', selector: '#btn' });
    }
    expect(mockPage.click).toHaveBeenCalledWith(
      '#btn',
      expect.objectContaining({ timeout: 10_000 }),
    );
  });

  it('should fill selector with value successfully', async () => {
    const either = await run({ action: 'fill', selector: '#input', value: 'hello' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toBe("Filled '#input' with 'hello'");
      expect(either.right.metadata).toMatchObject({
        action: 'fill',
        selector: '#input',
        valueLength: 5,
      });
    }
    expect(mockPage.fill).toHaveBeenCalledWith(
      '#input',
      'hello',
      expect.objectContaining({ timeout: 10_000 }),
    );
  });

  it('should get_text from selector successfully', async () => {
    const either = await run({ action: 'get_text', selector: '#content' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toBe('hello world');
      expect(either.right.metadata).toMatchObject({
        action: 'get_text',
        selector: '#content',
        textLength: 11,
      });
    }
    expect(mockPage.textContent).toHaveBeenCalledWith(
      '#content',
      expect.objectContaining({ timeout: 10_000 }),
    );
  });

  it('should return base64 screenshot data with file content block', async () => {
    const either = await run({ action: 'screenshot' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const expectedBase64 = Buffer.from('fake-png-data').toString('base64');
      expect(either.right.output).toMatch(/Screenshot captured/);
      expect(either.right.metadata).toMatchObject({
        action: 'screenshot',
        bytes: expectedBase64.length,
      });
      expect(either.right.content).toBeDefined();
      const content = either.right.content as ReadonlyArray<{
        type: string;
        data: string;
        mime: string;
        name: string;
      }>;
      expect(content[0].type).toBe('file');
      expect(content[0].data).toBe(expectedBase64);
      expect(content[0].mime).toBe('image/png');
      expect(content[0].name).toBe('screenshot.png');
    }
    expect(mockPage.screenshot).toHaveBeenCalledWith({ type: 'png', fullPage: false });
  });
});

describe('WebBrowserTool.execute — close', () => {
  it('should close browser, clear session, and re-launch on next call', async () => {
    // 1) 打开 session
    await run({ action: 'navigate', url: 'http://example.com/' });
    expect(mockChromium.launch).toHaveBeenCalledTimes(1);
    expect(mockBrowser.close).not.toHaveBeenCalled();
    resetMocks();

    // 2) close 应清理 session
    const either = await run({ action: 'close' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toBe('Browser closed.');
      expect(either.right.metadata).toMatchObject({ action: 'close' });
    }
    expect(mockBrowser.close).toHaveBeenCalledTimes(1);

    // 3) 下次 navigate 应重新 launch（证明 session 已被清理）
    await run({ action: 'navigate', url: 'http://example.com/' });
    expect(mockChromium.launch).toHaveBeenCalledTimes(1);
  });
});
