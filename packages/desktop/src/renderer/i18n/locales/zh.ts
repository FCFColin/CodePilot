/**
 * 简体中文（zh）语言字典。
 *
 * 键名集合必须与基准语言 `en.ts` 完全一致，由 `scripts/check-i18n.mjs`
 * 校验（`bun run i18n:check`）。
 */

import type { AppDictionary } from '../types';

export const zh: AppDictionary = {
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
