// src/statusBar.ts
// 状态栏：展示 CodePilot sidecar 当前状态。
//
// 状态映射：
// - pending  / stopped → "CodePilot: Stopped"
// - starting            → "CodePilot: Starting…"
// - running             → "CodePilot: Ready"
// - crashed             → "CodePilot: Error"
//
// 点击状态栏触发 `codepilot.start` 命令。

import * as vscode from 'vscode';
import type { ClientStatus } from './client';

/** 状态栏项 ID。 */
const STATUS_BAR_ID = 'codepilot.status';

/** 状态 → 显示文本与颜色映射。 */
const STATUS_DISPLAY: Record<
  ClientStatus,
  { text: string; tooltip: string; color?: string; backgroundColor?: string }
> = {
  pending: {
    text: '$(circle-slash) CodePilot: Stopped',
    tooltip: 'CodePilot sidecar is stopped',
    color: undefined,
  },
  starting: {
    text: '$(loading~spin) CodePilot: Starting…',
    tooltip: 'CodePilot sidecar is starting',
    color: undefined,
  },
  running: {
    text: '$(check) CodePilot: Ready',
    tooltip: 'CodePilot sidecar is running',
    color: undefined,
  },
  stopped: {
    text: '$(circle-slash) CodePilot: Stopped',
    tooltip: 'CodePilot sidecar is stopped',
    color: undefined,
  },
  crashed: {
    text: '$(error) CodePilot: Error',
    tooltip: 'CodePilot sidecar crashed. Click to restart.',
    color: undefined,
    backgroundColor: 'statusBarItem.errorBackground',
  },
};

/**
 * 状态栏管理器。
 *
 * 负责创建、更新、销毁状态栏项。状态变更时调用 `setStatus()` 刷新显示。
 */
export class StatusBarManager {
  private readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(
      STATUS_BAR_ID,
      vscode.StatusBarAlignment.Right,
      50,
    );
    this.item.command = 'codepilot.start';
    this.setStatus('pending');
    this.item.show();
  }

  /**
   * 更新状态栏显示。
   * @param status sidecar 客户端状态
   */
  setStatus(status: ClientStatus): void {
    const display = STATUS_DISPLAY[status];
    this.item.text = display.text;
    this.item.tooltip = display.tooltip;
    this.item.color = display.color;
    this.item.backgroundColor = display.backgroundColor;
  }

  /** 释放状态栏资源。 */
  dispose(): void {
    this.item.dispose();
  }
}
