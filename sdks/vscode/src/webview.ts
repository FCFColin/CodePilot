// src/webview.ts
// Webview 面板（可选：富 UI）。
//
// 提供一个独立的 CodePilot 面板，用于展示 sidecar 状态、最近回复摘要。
// 本骨架仅提供基础 HTML 骨架与消息桥接；后续可扩展为完整交互 UI。

import * as vscode from 'vscode';
import type { ClientStatus } from './client';

/** Webview 视图类型。 */
export const WEBVIEW_VIEW_TYPE = 'codepilot.panel';

/**
 * Webview 面板管理器。
 *
 * 单例：重复调用 `show()` 复用已有面板。
 */
export class WebviewPanelManager {
  private panel: vscode.WebviewPanel | null = null;

  /** 显示 Webview 面板（不存在则创建）。 */
  show(status: ClientStatus): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside);
      this.updateStatus(status);
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      WEBVIEW_VIEW_TYPE,
      'CodePilot',
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      },
    );

    this.panel.webview.html = this.getHtml(status);

    this.panel.onDidDispose(() => {
      this.panel = null;
    });
  }

  /** 更新面板状态展示。 */
  updateStatus(status: ClientStatus): void {
    if (!this.panel) return;
    this.panel.webview.postMessage({ type: 'status', status });
  }

  /** 关闭面板。 */
  dispose(): void {
    this.panel?.dispose();
    this.panel = null;
  }

  /** 生成 Webview HTML 骨架。 */
  private getHtml(status: ClientStatus): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
  <title>CodePilot</title>
  <style>
    body { font-family: var(--vscode-font-family, sans-serif); padding: 16px; color: var(--vscode-foreground); }
    h1 { font-size: 1.2rem; margin: 0 0 8px; }
    .status { padding: 6px 10px; border-radius: 4px; display: inline-block; font-size: 0.85rem; }
    .status.running { background: var(--vscode-testing-iconPassed, #2ea043); color: #fff; }
    .status.stopped, .status.pending { background: var(--vscode-editorWidget-background, #444); color: var(--vscode-foreground); }
    .status.crashed { background: var(--vscode-testing-iconFailed, #da3633); color: #fff; }
    .status.starting { background: var(--vscode-editorWarning-foreground, #d29922); color: #fff; }
  </style>
</head>
<body>
  <h1>CodePilot</h1>
  <div id="status" class="status ${escapeHtml(status)}">Status: ${escapeHtml(status)}</div>
  <p>Chat with CodePilot via the Chat view (<code>@codepilot</code>).</p>
  <script>
    const vscode = acquireVsCodeApi();
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'status') {
        const el = document.getElementById('status');
        el.textContent = 'Status: ' + msg.status;
        el.className = 'status ' + msg.status;
      }
    });
  </script>
</body>
</html>`;
  }
}

/** 最小 HTML 转义。 */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return c;
    }
  });
}
