/**
 * 应用国际化语言包入口（P8-1 / P3-6 / 5.6 资产削减）。
 *
 * 5.6：进一步削减为 en / zh 两种核心语言。
 * P2-D-1：各语言字典拆分至 locales/{lang}.ts，本入口经 dictionaries.ts 聚合。
 *
 * 导出:
 * - dictionaries: en + zh 字典聚合，供 I18nProvider 的 dictionaries prop 使用
 * - AppDictionary: 字典类型（各 key 的类型声明）
 * - 各语言字典命名导出（en / zh）
 *
 * 使用方式:
 *   import { dictionaries } from "@codepilot/app/i18n"
 *   import { I18nProvider } from "@codepilot/ui/context"
 *
 *   <I18nProvider dictionaries={dictionaries} initialLocale="zh" storageKey="locale">
 *     <App />
 *   </I18nProvider>
 *
 * 添加新语言:
 * 1. 在 @codepilot/ui/context 的 LOCALES 常量中追加 locale 标识
 * 2. 在 locales/ 下新建 {lang}.ts，实现 AppDictionary 全部 key
 * 3. 在 dictionaries.ts 中 import 该语言并加入 dictionaries 对象与命名导出
 * 4. 运行 bun run i18n:check 验证键名完整性
 */

export type { AppDictionary } from './types';
export { dictionaries } from './dictionaries';
export { en, zh } from './dictionaries';