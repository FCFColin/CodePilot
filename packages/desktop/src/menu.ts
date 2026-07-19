// @codepilot/desktop - 应用菜单 (macOS) (ADR-026 Option 1)
//
// 参考: OpenCode packages/desktop/src/main/menu.ts (Electron 42.3.3)
// 设计: macOS only (process.platform === "darwin"); 其他平台由 OS chrome 提供菜单。
//
// 注意: 实际打包需 CI 环境 (electron 安装), 本文件仅为代码骨架。

import { BrowserWindow, Menu, shell } from "electron"
import type { MenuItemConstructorOptions } from "electron"

export type MenuDeps = {
  trigger: (id: string) => void
  relaunch: () => void
}

export function createMenu(deps: MenuDeps): void {
  if (process.platform !== "darwin") return

  const template: MenuItemConstructorOptions[] = [
    {
      label: "CodePilot",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings...", accelerator: "Cmd+,", click: () => deps.trigger("settings") },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        {
          label: "Relaunch",
          accelerator: "Cmd+R",
          click: () => deps.relaunch(),
        },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "New Window",
          accelerator: "Cmd+N",
          click: () => deps.trigger("file.new-window"),
        },
        { type: "separator" },
        {
          label: "Open Folder…",
          accelerator: "Cmd+O",
          click: () => deps.trigger("file.open-folder"),
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Reset Zoom",
          accelerator: "Cmd+0",
          click: () => deps.trigger("view.reset-zoom"),
        },
        {
          label: "Zoom In",
          accelerator: "Cmd+=",
          click: () => deps.trigger("view.zoom-in"),
        },
        {
          label: "Zoom Out",
          accelerator: "Cmd+-",
          click: () => deps.trigger("view.zoom-out"),
        },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "front" },
      ],
    },
    {
      role: "help",
      submenu: [
        {
          label: "Documentation",
          click: () => shell.openExternal("https://codepilot.dev/docs"),
        },
        {
          label: "Report Issue",
          click: () => shell.openExternal("https://github.com/codepilot/codepilot/issues"),
        },
        {
          label: "Check for Updates…",
          click: () => deps.trigger("help.check-updates"),
        },
      ],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// Helper: 发送菜单命令到当前焦点窗口
export function sendMenuCommand(win: BrowserWindow, id: string): void {
  win.webContents.send("menu-command", id)
}
