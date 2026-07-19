/**
 * 应用国际化语言包入口（P8-1 / P3-6）。
 *
 * P3-6：合并 18 个独立语言文件为单文件 dictionaries.ts。
 *
 * 导出:
 * - dictionaries: 所有 18 语言的字典聚合，供 I18nProvider 的 dictionaries prop 使用
 * - AppDictionary: 字典类型（各 key 的类型声明）
 * - 各语言字典命名导出（en / zh / zhTw / ja / ...）
 *
 * 使用方式:
 * ```tsx
 * import { dictionaries } from "@codepilot/app/i18n"
 * import { I18nProvider } from "@codepilot/ui/context"
 *
 * <I18nProvider dictionaries={dictionaries} initialLocale="zh" storageKey="locale">
 *   <App />
 * </I18nProvider>
 * ```
 *
 * 添加新语言:
 * 1. 在 @codepilot/ui/context 的 LOCALES 常量中追加 locale 标识
 * 2. 在 dictionaries.ts 中追加该语言的 AppDictionary 实现，并加入 dictionaries 对象
 * 3. 在 dictionaries.ts 底部命名导出列表追加导出
 */

export type { AppDictionary } from "./types"
export { dictionaries } from "./dictionaries"
export {
  en,
  zh,
  zhTw,
  ja,
  ko,
  de,
  fr,
  es,
  ru,
  ptBr,
  it,
  ar,
  bs,
  da,
  no,
  pl,
  th,
  tr,
} from "./dictionaries"