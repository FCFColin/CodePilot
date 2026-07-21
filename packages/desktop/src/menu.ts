// @codepilot/desktop - 应用菜单 (跨平台) (ADR-026 Option 1)
//
// 参考: OpenCode packages/desktop/src/main/menu.ts (Electron 42.3.3)
// 设计: 跨平台支持 — macOS 使用系统菜单栏 + macOS 专属 role; Windows/Linux 使用窗口内菜单栏。
// 加速键统一使用 CmdOrCtrl+ (macOS Cmd / Windows & Linux Ctrl)。
//
// 注意: 实际打包需 CI 环境 (electron 安装), 本文件仅为代码骨架。

import { BrowserWindow, Menu, shell } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';

export type MenuDeps = {
  trigger: (id: string) => void;
  relaunch: () => void;
};

export function createMenu(deps: MenuDeps): void {
  // ADR-026 Task 4: macOS-only 早退 — Electron 在 frame:false + titleBarStyle:'hidden' 下
  // 不会渲染原生菜单栏容器, Windows/Linux 由 renderer 的 WindowsAppMenu 组件 (Task 5) 自绘。
  if (process.platform !== 'darwin') return;

  const isMac = process.platform === 'darwin';

  // CodePilot 菜单: macOS 保留 about/services/hide/hideOthers/unhide role; Windows/Linux 替换为通用 About
  const codepilotSubmenu: MenuItemConstructorOptions[] = [];
  if (isMac) {
    codepilotSubmenu.push({ role: 'about' });
  } else {
    codepilotSubmenu.push({ label: 'About CodePilot', click: () => deps.trigger('help.about') });
  }
  codepilotSubmenu.push(
    { type: 'separator' },
    { label: 'Settings...', accelerator: 'CmdOrCtrl+,', click: () => deps.trigger('settings') },
    { type: 'separator' },
  );
  if (isMac) {
    codepilotSubmenu.push(
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
    );
  }
  codepilotSubmenu.push(
    { label: 'Relaunch', accelerator: 'CmdOrCtrl+R', click: () => deps.relaunch() },
    { role: 'quit' },
  );

  // Window 菜单: minimize/zoom 跨平台; front 仅 macOS
  const windowSubmenu: MenuItemConstructorOptions[] = [{ role: 'minimize' }, { role: 'zoom' }];
  if (isMac) {
    windowSubmenu.push({ type: 'separator' }, { role: 'front' });
  }

  const template: MenuItemConstructorOptions[] = [
    {
      label: 'CodePilot',
      submenu: codepilotSubmenu,
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'New Window',
          accelerator: 'CmdOrCtrl+N',
          click: () => deps.trigger('file.new-window'),
        },
        { type: 'separator' },
        {
          label: 'Open Folder…',
          accelerator: 'CmdOrCtrl+O',
          click: () => deps.trigger('file.open-folder'),
        },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Reset Zoom',
          accelerator: 'CmdOrCtrl+0',
          click: () => deps.trigger('view.reset-zoom'),
        },
        {
          label: 'Zoom In',
          accelerator: 'CmdOrCtrl+=',
          click: () => deps.trigger('view.zoom-in'),
        },
        {
          label: 'Zoom Out',
          accelerator: 'CmdOrCtrl+-',
          click: () => deps.trigger('view.zoom-out'),
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Window',
      submenu: windowSubmenu,
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'Documentation',
          click: () => shell.openExternal('https://codepilot.dev/docs'),
        },
        {
          label: 'Report Issue',
          click: () => shell.openExternal('https://github.com/codepilot/codepilot/issues'),
        },
        {
          label: 'Check for Updates…',
          click: () => deps.trigger('help.check-updates'),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Helper: 发送菜单命令到当前焦点窗口
export function sendMenuCommand(win: BrowserWindow, id: string): void {
  win.webContents.send('menu-command', id);
}
