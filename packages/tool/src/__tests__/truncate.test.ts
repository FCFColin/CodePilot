// P4-6 验证测试：工具输出截断（仅 truncateText 单元行为）
// 注：原 builtin/extended 工具分类阈值测试已迁移至 core 包；tool 包不持有工具实例。
import { describe, it, expect } from 'bun:test';
import { truncateText } from '../truncate';

describe('P4-6: truncateText \u2014 \u5b57\u7b26\u7ea7\u622a\u65ad', () => {
  it('\u9650\u5236\u5185\u4e0d\u622a\u65ad', () => {
    const text = 'short output';
    expect(truncateText(text, 100)).toBe(text);
  });

  it('\u8d85\u51fa\u9650\u5236\u65f6\u5c3e\u90e8\u622a\u65ad\u5e76\u8ffd\u52a0\u63d0\u793a', () => {
    const text = 'a'.repeat(150);
    const result = truncateText(text, 100);
    expect(result.length).toBeLessThan(text.length);
    expect(result).toContain('[truncated 50 chars]');
    expect(result.startsWith('a'.repeat(100))).toBe(true);
  });

  it('\u6070\u597d\u7b49\u4e8e maxChars \u65f6\u4e0d\u622a\u65ad', () => {
    const text = 'a'.repeat(100);
    expect(truncateText(text, 100)).toBe(text);
  });

  it('maxChars <= 0 \u4e0d\u622a\u65ad', () => {
    const text = 'a'.repeat(200);
    expect(truncateText(text, 0)).toBe(text);
    expect(truncateText(text, -1)).toBe(text);
  });

  it('\u622a\u65ad\u63d0\u793a\u5305\u542b\u6b63\u786e\u7684\u88ab\u622a\u65ad\u5b57\u7b26\u6570', () => {
    const text = 'x'.repeat(250);
    const result = truncateText(text, 100);
    expect(result).toContain('[truncated 150 chars]');
  });
});
