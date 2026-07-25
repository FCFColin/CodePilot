/**
 * 应用国际化字典聚合。
 *
 * 各语言字典拆分至 locales/{lang}.ts（P2-D-1）；本文件作为聚合器，
 * 从 locale 文件导入并组装为 Record<Locale, AppDictionary>，
 * 供 I18nProvider 的 dictionaries prop 使用。
 *
 * 添加新语言:
 * 1. 在 @codepilot/ui/context 的 LOCALES 常量中追加 locale 标识
 * 2. 在 locales/ 下新建 {lang}.ts，实现 AppDictionary 全部 key
 * 3. 在下方 import 并加入 dictionaries 对象，同时在底部命名导出列表追加
 * 4. 运行 bun run i18n:check 验证键名完整性
 */

import type { Locale } from '../../ui/context';
import type { AppDictionary } from './types';
import { en } from './locales/en';
import { zh } from './locales/zh';

/**
 * 所有语言的字典聚合。
 *
 * key 为 Locale 标识（与 LOCALES 常量对齐），value 为该语言的 AppDictionary。
 * 缺失 key 的 fallback 逻辑由 translate() 函数处理（fallback 到 en）。
 */
export const dictionaries: Record<Locale, AppDictionary> = {
  en,
  zh,
};

// 命名导出各语言字典（供按需导入）
export { en, zh };