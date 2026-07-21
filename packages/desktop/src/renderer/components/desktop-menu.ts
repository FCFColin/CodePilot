// packages/desktop/src/renderer/components/desktop-menu.ts
// Windows 自绘菜单的配置数据源（Task 4）
// macOS 不使用此文件（由 menu.ts 的 Menu.setApplicationMenu 渲染原生菜单栏）

export type DeskMenuItemType = 'command' | 'separator' | 'role';

export interface DeskMenuItem {
  /** 稳定 id，用于 i18n key 和调试 */
  id: string;
  /** 显示文本 */
  label: string;
  /** 类型 */
  type: DeskMenuItemType;
  /** 加速键，统一用 CmdOrCtrl+ 前缀 */
  accelerator?: string;
  /** 平台过滤：'macos' / 'windows' */
  platforms: Array<'macos' | 'windows'>;
  /** action 标识符，传给 IPC `run-desktop-menu-action` handler */
  action?: string;
  /** Electron 原生 role（仅 macOS 用，Windows 自绘组件忽略） */
  role?: string;
  /** 外链 URL（如 Documentation / Report Issue） */
  href?: string;
  /** 是否禁用 */
  disabled?: boolean;
  /** 子菜单 */
  submenu?: DeskMenuItem[];
}

export const DESKTOP_MENU: DeskMenuItem[] = [
  {
    id: 'app',
    label: 'CodePilot',
    type: 'command',
    platforms: ['macos', 'windows'],
    submenu: [
      { id: 'app.about', label: 'About CodePilot', type: 'command', platforms: ['macos', 'windows'], action: 'app.about' },
      { id: 'app.separator1', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'app.settings', label: 'Settings...', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+,', action: 'app.settings' },
      { id: 'app.separator2', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'app.relaunch', label: 'Relaunch', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+R', action: 'app.relaunch' },
      { id: 'app.quit', label: 'Quit', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+Q', action: 'app.quit' },
    ],
  },
  {
    id: 'file',
    label: 'File',
    type: 'command',
    platforms: ['macos', 'windows'],
    submenu: [
      { id: 'file.new-window', label: 'New Window', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+N', action: 'file.new-window', disabled: true },
      { id: 'file.open-folder', label: 'Open Folder...', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+O', action: 'file.open-folder' },
      { id: 'file.separator1', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'file.close', label: 'Close Window', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+W', action: 'file.close' },
    ],
  },
  {
    id: 'edit',
    label: 'Edit',
    type: 'command',
    platforms: ['macos', 'windows'],
    submenu: [
      { id: 'edit.undo', label: 'Undo', type: 'role', platforms: ['macos', 'windows'], role: 'undo', accelerator: 'CmdOrCtrl+Z' },
      { id: 'edit.redo', label: 'Redo', type: 'role', platforms: ['macos', 'windows'], role: 'redo', accelerator: 'CmdOrCtrl+Shift+Z' },
      { id: 'edit.separator1', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'edit.cut', label: 'Cut', type: 'role', platforms: ['macos', 'windows'], role: 'cut', accelerator: 'CmdOrCtrl+X' },
      { id: 'edit.copy', label: 'Copy', type: 'role', platforms: ['macos', 'windows'], role: 'copy', accelerator: 'CmdOrCtrl+C' },
      { id: 'edit.paste', label: 'Paste', type: 'role', platforms: ['macos', 'windows'], role: 'paste', accelerator: 'CmdOrCtrl+V' },
      { id: 'edit.separator2', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'edit.select-all', label: 'Select All', type: 'role', platforms: ['macos', 'windows'], role: 'selectAll', accelerator: 'CmdOrCtrl+A' },
    ],
  },
  {
    id: 'view',
    label: 'View',
    type: 'command',
    platforms: ['macos', 'windows'],
    submenu: [
      { id: 'view.reload', label: 'Reload', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+R', action: 'view.reload' },
      { id: 'view.force-reload', label: 'Force Reload', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+Shift+R', action: 'view.force-reload' },
      { id: 'view.separator1', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'view.reset-zoom', label: 'Reset Zoom', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+0', action: 'view.reset-zoom' },
      { id: 'view.zoom-in', label: 'Zoom In', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+=', action: 'view.zoom-in' },
      { id: 'view.zoom-out', label: 'Zoom Out', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+-', action: 'view.zoom-out' },
      { id: 'view.separator2', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'view.toggle-fullscreen', label: 'Toggle Full Screen', type: 'command', platforms: ['macos', 'windows'], accelerator: 'F11', action: 'view.fullscreen' },
      { id: 'view.toggle-devtools', label: 'Toggle Developer Tools', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+Shift+I', action: 'view.devtools' },
    ],
  },
  {
    id: 'window',
    label: 'Window',
    type: 'command',
    platforms: ['macos', 'windows'],
    submenu: [
      { id: 'window.minimize', label: 'Minimize', type: 'command', platforms: ['macos', 'windows'], accelerator: 'CmdOrCtrl+M', action: 'window.minimize' },
      { id: 'window.zoom', label: 'Zoom', type: 'command', platforms: ['macos', 'windows'], action: 'window.zoom' },
    ],
  },
  {
    id: 'help',
    label: 'Help',
    type: 'command',
    platforms: ['macos', 'windows'],
    submenu: [
      { id: 'help.docs', label: 'Documentation', type: 'command', platforms: ['macos', 'windows'], href: 'https://codepilot.dev/docs' },
      { id: 'help.report-issue', label: 'Report Issue', type: 'command', platforms: ['macos', 'windows'], href: 'https://github.com/codepilot/codepilot/issues' },
      { id: 'help.separator1', label: '', type: 'separator', platforms: ['macos', 'windows'] },
      { id: 'help.check-updates', label: 'Check for Updates', type: 'command', platforms: ['macos', 'windows'], action: 'help.check-updates', disabled: true },
    ],
  },
];
