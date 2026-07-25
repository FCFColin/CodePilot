/**
 * 英语（en）语言字典 — 默认 fallback 语言。
 *
 * 作为 i18n 基准语言，所有键名由本文件定义；
 * 其他语言文件必须与本文件键名集合完全一致，
 * 由 `scripts/check-i18n.mjs` 校验（`bun run i18n:check`）。
 */

import type { AppDictionary } from '../types';

export const en: AppDictionary = {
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