/**
 * Context 入口（对齐 OpenCode ui/src/context/）。
 *
 * 当前导出：
 * - theme: ThemeContextProvider + useThemeContext
 * - i18n: I18nProvider + useI18n（P8-1，18 语言）
 *
 * 后续扩展：
 * - dialog / toast 等共享上下文
 */
export * from './theme';
export * from './i18n';
