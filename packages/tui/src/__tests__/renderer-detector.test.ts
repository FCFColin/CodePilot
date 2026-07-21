import { describe, it, expect, beforeEach } from 'bun:test';
import { detectRenderer, resetRendererCache } from '../renderer-detector';

describe('RendererDetector', () => {
  beforeEach(() => {
    resetRendererCache();
  });

  it('should detect renderer mode (ffi/bun-native/fallback, never unsupported)', async () => {
    const info = await detectRenderer();
    // T0.6.1: 三态，不再返回 unsupported
    expect(info.mode).toMatch(/^(ffi|bun-native|fallback)$/);
    expect(typeof info.available).toBe('boolean');
    // fallback 模式始终可用（available=true），不再有 unsupported
    if (info.mode === 'fallback') {
      expect(info.available).toBe(true);
    }
  });

  it('should return reason for fallback mode explaining degradation', async () => {
    const info = await detectRenderer();
    if (info.mode === 'fallback') {
      expect(info.reason).toBeDefined();
      // reason 应说明降级原因（Node 版本 / Bun / 26+ 等）
      expect(info.reason).toMatch(/fallback|Node|Bun|26|ffi/i);
    }
  });

  it("should never return 'unsupported' mode (T0.6.1 core change)", async () => {
    const info = await detectRenderer();
    expect(info.mode).not.toBe('unsupported');
  });
});
