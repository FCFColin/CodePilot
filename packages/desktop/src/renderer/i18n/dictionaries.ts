/**
 * 应用国际化字典聚合（5.6 资产削减：仅保留 en / zh 两种语言）。
 *
 * 历史：原 18 个独立语言文件（en.ts/zh.ts/zh-tw.ts/ja.ts/ko.ts/de.ts/
 * fr.ts/es.ts/ru.ts/pt-br.ts/it.ts/ar.ts/bs.ts/da.ts/no.ts/pl.ts/th.ts/tr.ts）
 * 曾合并为单文件 dictionaries.ts；本次进一步削减为仅 en/zh 两种核心语言。
 *
 * 导出:
 * - dictionaries: en + zh 两种语言的字典聚合，供 I18nProvider 的 dictionaries prop 使用
 * - 各语言字典命名导出（en / zh）
 */

import type { Locale } from '../../ui/context';
import type { AppDictionary } from './types';

// ─── en（英语，默认 fallback） ──────────────────────────────────────────
const en: AppDictionary = {
  'app.title': 'CodePilot',
  'app.welcome': 'Welcome to CodePilot',
  'session.new': 'New Session',
  'session.send': 'Send',
  'settings.title': 'Settings',
  'theme.switch': 'Switch Theme',
  'command.palette': 'Command Palette',
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.save': 'Save',
};

// ─── zh（简体中文） ─────────────────────────────────────────────────────
const zh: AppDictionary = {
  'app.title': 'CodePilot',
  'app.welcome': '欢迎使用 CodePilot',
  'session.new': '新建会话',
  'session.send': '发送',
  'settings.title': '设置',
  'theme.switch': '切换主题',
  'command.palette': '命令面板',
  'common.cancel': '取消',
  'common.confirm': '确认',
  'common.save': '保存',
};

/**
 * en + zh 两种语言的字典聚合。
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
