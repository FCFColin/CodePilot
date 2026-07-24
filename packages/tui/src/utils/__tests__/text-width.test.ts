// utils/__tests__/text-width.test.ts — displayWidth / formatRelativeTime 单元测试
//
// P0-3 验证: formatRelativeTime 各区间输出
// P0-4 验证: displayWidth 对 emoji/CJK/ASCII 的正确计算

import { describe, it, expect } from 'bun:test';
import {
  displayWidth,
  padRight,
  truncateByWidth,
  formatRelativeTime,
} from '../text-width';

describe('displayWidth', () => {
  it('ASCII 字符宽度为 1', () => {
    expect(displayWidth('hello')).toBe(5);
    expect(displayWidth('')).toBe(0);
    expect(displayWidth('a')).toBe(1);
  });

  it('中文字符宽度为 2', () => {
    expect(displayWidth('你好')).toBe(4);
    expect(displayWidth('你')).toBe(2);
    expect(displayWidth('建议先提交')).toBe(10);
  });

  it('emoji 宽度为 2', () => {
    expect(displayWidth('⚠')).toBe(2);
    expect(displayWidth('📂')).toBe(2);
    expect(displayWidth('👋')).toBe(2);
    expect(displayWidth('📊')).toBe(2);
  });

  it('混合字符串宽度正确', () => {
    // "⎇ master" = ⎇(1) + space(1) + master(6) = 8
    // 注: ⎇ (U+2387) 不在 emoji 范围, 应为 1 宽度
    expect(displayWidth('⎇ master')).toBe(8);
    // "⚠ 348 uncommitted" = ⚠(2) + space(1) + 348(3) + space(1) + uncommitted(11) = 18
    expect(displayWidth('⚠ 348 uncommitted')).toBe(18);
    // "你好 world" = 你(2) + 好(2) + space(1) + world(5) = 10
    expect(displayWidth('你好 world')).toBe(10);
  });

  it('组合字符不额外增加宽度', () => {
    // é = e + combining acute (U+0301, 零宽)
    expect(displayWidth('é')).toBe(1);
    // ⚠️ = ⚠ + variation selector (U+FE0F, 零宽)
    expect(displayWidth('⚠️')).toBe(2);
  });

  it('box drawing 字符宽度为 1', () => {
    expect(displayWidth('─')).toBe(1);
    expect(displayWidth('╭─╮')).toBe(3);
    expect(displayWidth('╰─╯')).toBe(3);
  });
});

describe('padRight', () => {
  it('ASCII 字符填充到目标宽度', () => {
    expect(padRight('abc', 5)).toBe('abc  ');
    expect(padRight('abc', 3)).toBe('abc');
    expect(padRight('abc', 2)).toBe('abc'); // 超出不截断
  });

  it('中文字符按显示宽度填充', () => {
    // "你好" 显示宽度 4, 目标 6, 需填充 2 个空格
    expect(padRight('你好', 6)).toBe('你好  ');
    // "你好" 显示宽度 4, 目标 4, 不填充
    expect(padRight('你好', 4)).toBe('你好');
  });

  it('混合字符串填充正确', () => {
    // "hi你好" = h(1) + i(1) + 你(2) + 好(2) = 6, 目标 8, 填充 2
    expect(padRight('hi你好', 8)).toBe('hi你好  ');
  });
});

describe('truncateByWidth', () => {
  it('不超出的不截断', () => {
    expect(truncateByWidth('hello', 10)).toBe('hello');
    expect(truncateByWidth('你好', 4)).toBe('你好');
  });

  it('ASCII 截断正确 (留 1 宽度给 …)', () => {
    expect(truncateByWidth('hello world', 8)).toBe('hello w…');
  });

  it('中文截断正确', () => {
    // "你好世界你好" = 12 宽度, 截断到 5 → "你好" (4) + "…" = 5
    expect(truncateByWidth('你好世界你好', 5)).toBe('你好…');
  });

  it('空字符串不截断', () => {
    expect(truncateByWidth('', 5)).toBe('');
  });
});

describe('formatRelativeTime', () => {
  const now = Date.now();

  it('< 1min → "just now"', () => {
    expect(formatRelativeTime(now)).toBe('just now');
    expect(formatRelativeTime(now - 30 * 1000)).toBe('just now');
    expect(formatRelativeTime(now - 59 * 1000)).toBe('just now');
  });

  it('1-59min → "Nm ago"', () => {
    expect(formatRelativeTime(now - 60 * 1000)).toBe('1m ago');
    expect(formatRelativeTime(now - 5 * 60 * 1000)).toBe('5m ago');
    expect(formatRelativeTime(now - 59 * 60 * 1000)).toBe('59m ago');
  });

  it('1-23h → "Nh ago"', () => {
    expect(formatRelativeTime(now - 60 * 60 * 1000)).toBe('1h ago');
    expect(formatRelativeTime(now - 2 * 60 * 60 * 1000)).toBe('2h ago');
    expect(formatRelativeTime(now - 14 * 60 * 60 * 1000)).toBe('14h ago');
    expect(formatRelativeTime(now - 23 * 60 * 60 * 1000)).toBe('23h ago');
  });

  it('1-6d → "Nd ago"', () => {
    expect(formatRelativeTime(now - 24 * 60 * 60 * 1000)).toBe('1d ago');
    expect(formatRelativeTime(now - 3 * 24 * 60 * 60 * 1000)).toBe('3d ago');
    expect(formatRelativeTime(now - 6 * 24 * 60 * 60 * 1000)).toBe('6d ago');
  });

  it('> 7d → ISO 日期', () => {
    const result = formatRelativeTime(now - 8 * 24 * 60 * 60 * 1000);
    // 应为 YYYY-MM-DD 格式
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('输出格式不含黏连 (关键验证)', () => {
    // 确保 "14h ago" 不会变成 "14haago"
    const t = now - 14 * 60 * 60 * 1000;
    const result = formatRelativeTime(t);
    expect(result).toBe('14h ago');
    expect(result).toContain(' ');
    // 不应出现 "h" 直接接字母 (黏连特征: haago)
    expect(result).not.toMatch(/h[a-z]/);
    expect(result).not.toMatch(/haago/);
  });
});
