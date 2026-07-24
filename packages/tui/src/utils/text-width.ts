// utils/text-width.ts — 终端字符显示宽度计算 (P0-4/P0-5/P0-7 修复)
//
// 设计:
// - 使用 Intl.Segmenter 进行 grapheme 聚类 (正确处理 emoji ZWJ 序列、组合字符等)
// - 对每个 grapheme 聚类, 根据首个码位的 Unicode 属性判断显示宽度
// - emoji=2, CJK=2, 全角=2, 组合字符=0, ASCII=1
// - 禁止使用 string.length 或字节长度计算显示宽度

/**
 * 创建一次性的 grapheme segmenter (避免每次调用都创建实例)。
 */
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * 判断码位是否为零宽字符 (组合标记、ZWJ、ZWNJ 等)。
 */
function isZeroWidth(code: number): boolean {
  return (
    // Combining Diacritical Marks: U+0300–U+036F
    (code >= 0x0300 && code <= 0x036f) ||
    // Combining Diacritical Marks Extended: U+1AB0–U+1AFF
    (code >= 0x1ab0 && code <= 0x1aff) ||
    // Combining Diacritical Marks Supplement: U+1DC0–U+1DFF
    (code >= 0x1dc0 && code <= 0x1dff) ||
    // Variation Selectors: U+FE00–U+FE0F
    (code >= 0xfe00 && code <= 0xfe0f) ||
    // Combining Half Marks: U+FE20–U+FE2F
    (code >= 0xfe20 && code <= 0xfe2f) ||
    // Zero Width Joiner: U+200D
    code === 0x200d ||
    // Zero Width Non-Joiner: U+200C
    code === 0x200c ||
    // Zero Width Space: U+200B
    code === 0x200b ||
    // Soft hyphen (rendered as zero-width by most terminals)
    code === 0x00ad
  );
}

/**
 * 判断码位是否为宽字符 (显示宽度 2)。
 * 覆盖: CJK 统一表意文字、假名、谚文、全角 ASCII、Emoji、常见符号。
 */
function isWide(code: number): boolean {
  return (
    // Hangul Jamo: U+1100–U+115F
    (code >= 0x1100 && code <= 0x115f) ||
    // CJK Radicals Supplement / Kangxi Radicals: U+2E80–U+303E
    (code >= 0x2e80 && code <= 0x303e) ||
    // CJK Symbols and Punctuation / Hiragana / Katakana / Bopomofo / etc.
    (code >= 0x3000 && code <= 0x33bf) ||
    // CJK Unified Ideographs Extension A: U+3400–U+4DBF
    (code >= 0x3400 && code <= 0x4dbf) ||
    // CJK Unified Ideographs: U+4E00–U+9FFF
    (code >= 0x4e00 && code <= 0x9fff) ||
    // Yi Syllables / Yi Radicals: U+A000–U+A4CF
    (code >= 0xa000 && code <= 0xa4cf) ||
    // Hangul Syllables: U+AC00–U+D7AF
    (code >= 0xac00 && code <= 0xd7af) ||
    // CJK Compatibility Ideographs: U+F900–U+FAFF
    (code >= 0xf900 && code <= 0xfaff) ||
    // CJK Compatibility Forms: U+FE30–U+FE4F
    (code >= 0xfe30 && code <= 0xfe4f) ||
    // Fullwidth ASCII variants: U+FF00–U+FF60
    (code >= 0xff00 && code <= 0xff60) ||
    // Fullwidth signs: U+FFE0–U+FFE6
    (code >= 0xffe0 && code <= 0xffe6) ||
    // Emoji — Miscellaneous Symbols and Pictographs: U+1F300–U+1F5FF
    (code >= 0x1f300 && code <= 0x1f5ff) ||
    // Emoji — Emoticons: U+1F600–U+1F64F
    (code >= 0x1f600 && code <= 0x1f64f) ||
    // Emoji — Transport and Map Symbols: U+1F680–U+1F6FF
    (code >= 0x1f680 && code <= 0x1f6ff) ||
    // Emoji — Miscellaneous Symbols: U+2600–U+26FF (includes ⚠ U+26A0)
    (code >= 0x2600 && code <= 0x26ff) ||
    // Emoji — Dingbats: U+2700–U+27BF
    (code >= 0x2700 && code <= 0x27bf) ||
    // Emoji — Supplemental Symbols and Pictographs: U+1F900–U+1F9FF
    (code >= 0x1f900 && code <= 0x1f9ff) ||
    // Emoji — Extended: U+1FA00–U+1FAFF
    (code >= 0x1fa00 && code <= 0x1faff) ||
    // Regional Indicator Symbols (flag emoji): U+1F1E6–U+1F1FF
    (code >= 0x1f1e6 && code <= 0x1f1ff) ||
    // CJK Unified Ideographs Extension B-F: U+20000–U+2FFFD
    (code >= 0x20000 && code <= 0x2fffd) ||
    // CJK Unified Ideographs Extension G+: U+30000–U+3FFFD
    (code >= 0x30000 && code <= 0x3fffd) ||
    // Misc Symbols and Arrows (some wide): U+2B00–U+2BFF
    (code >= 0x2b50 && code <= 0x2b50)
  );
}

/**
 * 计算字符串在终端中的显示宽度。
 *
 * 使用 Intl.Segmenter 进行 grapheme 聚类, 确保正确处理:
 * - emoji ZWJ 序列 (如 👨‍👩‍👧‍👦)
 * - 组合字符 (如 é = e + ´)
 * - 变体选择器 (如 ⚠️ = ⚠ + U+FE0F)
 *
 * 每个 grapheme 聚类的宽度:
 * - 零宽字符 (组合标记, ZWJ 等): 0
 * - 宽字符 (CJK, emoji, 全角): 2
 * - 普通字符 (ASCII, Latin): 1
 */
export function displayWidth(str: string): number {
  if (!str) return 0;
  let width = 0;
  for (const { segment } of segmenter.segment(str)) {
    // 获取 grapheme 聚类中的第一个码位
    const code = segment.codePointAt(0) ?? 0;
    if (isZeroWidth(code)) {
      // 组合标记、ZWJ 等不占宽度
      // 但如果整个 segment 只包含零宽字符, 按 0 处理
      // (实际中 grapheme 聚类通常以一个 base 字符开头)
      continue;
    }
    if (isWide(code)) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

/**
 * 按显示宽度右侧填充空格, 使总显示宽度等于 targetWidth。
 */
export function padRight(str: string, targetWidth: number): string {
  const w = displayWidth(str);
  if (w >= targetWidth) return str;
  return str + ' '.repeat(targetWidth - w);
}

/**
 * 按显示宽度截断字符串, 超出部分用 '…' 替代。
 * '…' 本身占 1 个显示宽度。
 */
export function truncateByWidth(text: string, maxWidth: number): string {
  if (displayWidth(text) <= maxWidth) return text;
  // 为 '…' 预留 1 个宽度
  const limit = maxWidth - 1;
  let w = 0;
  let result = '';
  for (const { segment } of segmenter.segment(text)) {
    const code = segment.codePointAt(0) ?? 0;
    let cw: number;
    if (isZeroWidth(code)) {
      cw = 0;
    } else if (isWide(code)) {
      cw = 2;
    } else {
      cw = 1;
    }
    if (w + cw > limit) break;
    result += segment;
    w += cw;
  }
  return result + '…';
}

/**
 * 统一的相对时间格式化函数 (P0-3 修复)。
 *
 * 输出格式:
 * - < 1min: "just now"
 * - 1-59min: "5m ago"
 * - 1-23h: "2h ago"
 * - 1-6d: "3d ago"
 * - > 7d: ISO 日期 (如 "2024-01-15")
 */
export function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diffSec = Math.floor((now - timestamp) / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay < 7) return `${diffDay}d ago`;
  // 超过 7 天显示 ISO 日期
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
