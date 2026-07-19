/**
 * 应用国际化字典聚合（P3-6：合并 18 个语言文件为单文件）。
 *
 * 此文件由原 18 个独立语言文件（en.ts/zh.ts/zh-tw.ts/ja.ts/ko.ts/de.ts/
 * fr.ts/es.ts/ru.ts/pt-br.ts/it.ts/ar.ts/bs.ts/da.ts/no.ts/pl.ts/th.ts/tr.ts）
 * 合并而来，减少文件数量、便于维护。
 *
 * 导出:
 * - dictionaries: 所有 18 语言的字典聚合，供 I18nProvider 的 dictionaries prop 使用
 * - 各语言字典命名导出（en / zh / zhTw / ja / ...）
 */

import type { Locale } from "../../ui/context"
import type { AppDictionary } from "./types"

// ─── en（英语，默认 fallback） ──────────────────────────────────────────
const en: AppDictionary = {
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

// ─── zh（简体中文） ─────────────────────────────────────────────────────
const zh: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "欢迎使用 CodePilot",
  "session.new": "新建会话",
  "session.send": "发送",
  "settings.title": "设置",
  "theme.switch": "切换主题",
  "command.palette": "命令面板",
  "common.cancel": "取消",
  "common.confirm": "确认",
  "common.save": "保存",
}

// ─── zhTw（繁體中文，台灣用語） ─────────────────────────────────────────
const zhTw: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "歡迎使用 CodePilot",
  "session.new": "新建工作階段",
  "session.send": "傳送",
  "settings.title": "設定",
  "theme.switch": "切換佈景主題",
  "command.palette": "命令面板",
  "common.cancel": "取消",
  "common.confirm": "確認",
  "common.save": "儲存",
}

// ─── ja（日本語） ───────────────────────────────────────────────────────
const ja: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "CodePilotへようこそ",
  "session.new": "新しいセッション",
  "session.send": "送信",
  "settings.title": "設定",
  "theme.switch": "テーマ切り替え",
  "command.palette": "コマンドパレット",
  "common.cancel": "キャンセル",
  "common.confirm": "確認",
  "common.save": "保存",
}

// ─── ko（한국어） ───────────────────────────────────────────────────────
const ko: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "CodePilot에 오신 것을 환영합니다",
  "session.new": "새 세션",
  "session.send": "전송",
  "settings.title": "설정",
  "theme.switch": "테마 전환",
  "command.palette": "명령 팔레트",
  "common.cancel": "취소",
  "common.confirm": "확인",
  "common.save": "저장",
}

// ─── de（Deutsch） ──────────────────────────────────────────────────────
const de: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Willkommen bei CodePilot",
  "session.new": "Neue Sitzung",
  "session.send": "Senden",
  "settings.title": "Einstellungen",
  "theme.switch": "Thema wechseln",
  "command.palette": "Befehlspalette",
  "common.cancel": "Abbrechen",
  "common.confirm": "Bestätigen",
  "common.save": "Speichern",
}

// ─── fr（Français） ─────────────────────────────────────────────────────
const fr: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Bienvenue sur CodePilot",
  "session.new": "Nouvelle session",
  "session.send": "Envoyer",
  "settings.title": "Paramètres",
  "theme.switch": "Changer de thème",
  "command.palette": "Palette de commandes",
  "common.cancel": "Annuler",
  "common.confirm": "Confirmer",
  "common.save": "Enregistrer",
}

// ─── es（Español） ──────────────────────────────────────────────────────
const es: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Bienvenido a CodePilot",
  "session.new": "Nueva sesión",
  "session.send": "Enviar",
  "settings.title": "Configuración",
  "theme.switch": "Cambiar tema",
  "command.palette": "Paleta de comandos",
  "common.cancel": "Cancelar",
  "common.confirm": "Confirmar",
  "common.save": "Guardar",
}

// ─── ru（Русский） ──────────────────────────────────────────────────────
const ru: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Добро пожаловать в CodePilot",
  "session.new": "Новый сеанс",
  "session.send": "Отправить",
  "settings.title": "Настройки",
  "theme.switch": "Сменить тему",
  "command.palette": "Палитра команд",
  "common.cancel": "Отмена",
  "common.confirm": "Подтвердить",
  "common.save": "Сохранить",
}

// ─── ptBr（Português Brasileiro） ───────────────────────────────────────
const ptBr: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Bem-vindo ao CodePilot",
  "session.new": "Nova sessão",
  "session.send": "Enviar",
  "settings.title": "Configurações",
  "theme.switch": "Alternar tema",
  "command.palette": "Paleta de comandos",
  "common.cancel": "Cancelar",
  "common.confirm": "Confirmar",
  "common.save": "Salvar",
}

// ─── it（Italiano） ─────────────────────────────────────────────────────
const it: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Benvenuto in CodePilot",
  "session.new": "Nuova sessione",
  "session.send": "Invia",
  "settings.title": "Impostazioni",
  "theme.switch": "Cambia tema",
  "command.palette": "Palette dei comandi",
  "common.cancel": "Annulla",
  "common.confirm": "Conferma",
  "common.save": "Salva",
}

// ─── ar（العربية，RTL） ─────────────────────────────────────────────────
// 注意: 阿拉伯语为 RTL（从右到左）语言，渲染时需设置 dir="rtl"。
const ar: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "مرحبًا بك في CodePilot",
  "session.new": "جلسة جديدة",
  "session.send": "إرسال",
  "settings.title": "الإعدادات",
  "theme.switch": "تبديل السمة",
  "command.palette": "لوحة الأوامر",
  "common.cancel": "إلغاء",
  "common.confirm": "تأكيد",
  "common.save": "حفظ",
}

// ─── bs（Bosanski） ─────────────────────────────────────────────────────
const bs: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Dobrodošli u CodePilot",
  "session.new": "Nova sesija",
  "session.send": "Pošalji",
  "settings.title": "Postavke",
  "theme.switch": "Promijeni temu",
  "command.palette": "Paleta naredbi",
  "common.cancel": "Otkaži",
  "common.confirm": "Potvrdi",
  "common.save": "Spremi",
}

// ─── da（Dansk） ────────────────────────────────────────────────────────
const da: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Velkommen til CodePilot",
  "session.new": "Ny session",
  "session.send": "Send",
  "settings.title": "Indstillinger",
  "theme.switch": "Skift tema",
  "command.palette": "Kommandopalet",
  "common.cancel": "Annuller",
  "common.confirm": "Bekræft",
  "common.save": "Gem",
}

// ─── no（Norsk） ────────────────────────────────────────────────────────
const no: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Velkommen til CodePilot",
  "session.new": "Ny økt",
  "session.send": "Send",
  "settings.title": "Innstillinger",
  "theme.switch": "Bytt tema",
  "command.palette": "Kommandopalett",
  "common.cancel": "Avbryt",
  "common.confirm": "Bekreft",
  "common.save": "Lagre",
}

// ─── pl（Polski） ───────────────────────────────────────────────────────
const pl: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "Witaj w CodePilot",
  "session.new": "Nowa sesja",
  "session.send": "Wyślij",
  "settings.title": "Ustawienia",
  "theme.switch": "Przełącz motyw",
  "command.palette": "Paleta poleceń",
  "common.cancel": "Anuluj",
  "common.confirm": "Potwierdź",
  "common.save": "Zapisz",
}

// ─── th（ไทย） ──────────────────────────────────────────────────────────
const th: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "ยินดีต้อนรับสู่ CodePilot",
  "session.new": "เซสชันใหม่",
  "session.send": "ส่ง",
  "settings.title": "การตั้งค่า",
  "theme.switch": "สลับธีม",
  "command.palette": "แผงคำสั่ง",
  "common.cancel": "ยกเลิก",
  "common.confirm": "ยืนยัน",
  "common.save": "บันทึก",
}

// ─── tr（Türkçe） ───────────────────────────────────────────────────────
const tr: AppDictionary = {
  "app.title": "CodePilot",
  "app.welcome": "CodePilot'a hoş geldiniz",
  "session.new": "Yeni oturum",
  "session.send": "Gönder",
  "settings.title": "Ayarlar",
  "theme.switch": "Tema değiştir",
  "command.palette": "Komut paleti",
  "common.cancel": "İptal",
  "common.confirm": "Onayla",
  "common.save": "Kaydet",
}

/**
 * 所有 18 语言的字典聚合。
 *
 * key 为 Locale 标识（与 LOCALES 常量对齐），value 为该语言的 AppDictionary。
 * 缺失 key 的 fallback 逻辑由 translate() 函数处理（fallback 到 en）。
 */
export const dictionaries: Record<Locale, AppDictionary> = {
  en,
  zh,
  "zh-tw": zhTw,
  ja,
  ko,
  de,
  fr,
  es,
  ru,
  "pt-br": ptBr,
  it,
  ar,
  bs,
  da,
  no,
  pl,
  th,
  tr,
}

// 命名导出各语言字典（供按需导入）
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
}