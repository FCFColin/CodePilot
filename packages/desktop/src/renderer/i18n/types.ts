/**
 * 应用字典类型定义（P8-1）。
 *
 * AppDictionary 继承 LocaleDictionary（Record<string, string>），
 * 声明应用所需的翻译 key，供各语言文件实现时获得类型安全。
 *
 * 各语言文件（en.ts / zh.ts / ...）需实现此接口的全部 key。
 */

import type { LocaleDictionary } from '../../ui/context';

/**
 * 应用翻译字典接口。
 *
 * 翻译 key 规范: <domain>.<action>，例如 "app.title"、"session.new"。
 * 支持 {param} 占位符插值，例如 "Welcome, {name}!"。
 */
export interface AppDictionary extends LocaleDictionary {
  // ─── app 域 ──────────────────────────────────────────────
  /** 应用标题（品牌名，通常不翻译）。 */
  'app.title': string;
  /** 欢迎语。 */
  'app.welcome': string;

  // ─── session 域 ──────────────────────────────────────────
  /** 新建会话。 */
  'session.new': string;
  /** 发送消息。 */
  'session.send': string;

  // ─── settings 域 ─────────────────────────────────────────
  /** 设置页标题。 */
  'settings.title': string;

  // ─── theme 域 ────────────────────────────────────────────
  /** 切换主题。 */
  'theme.switch': string;

  // ─── command 域 ──────────────────────────────────────────
  /** 命令面板。 */
  'command.palette': string;

  // ─── common 域 ───────────────────────────────────────────
  /** 取消。 */
  'common.cancel': string;
  /** 确认。 */
  'common.confirm': string;
  /** 保存。 */
  'common.save': string;
}
