/**
 * 英语翻译（默认 fallback 字典）。
 *
 * 所有 key 必须在此文件中定义完整；其他语言缺失的 key 会 fallback 到此字典。
 */

import type { AppDictionary } from "./types"

export const en: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Welcome to CodePilot",
  "session.new": "New Session",
  "session.send": "Send",
  "settings.title": "Settings",
  "theme.switch": "Switch Theme",
  "command.palette": "Command Palette",
  "common.cancel": "Cancel",
  "common.confirm": "Confirm",
  "common.save": "Save",
}
