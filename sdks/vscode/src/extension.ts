// src/extension.ts
// VSCode 扩展入口：activate() / deactivate()。
//
// activate() 职责：
// 1. 读取配置 `codepilot.binaryPath` 或 PATH 查找 `codepilot`
// 2. 注册 ChatParticipant（ChatContext / ChatRequest / ChatResponseStream）
// 3. 注册 commands（start / stop / sendToTerminal / openWebview）
// 4. 创建状态栏
// 5. 若 `autoStart=true` 自动启动 sidecar
// 6. 启动 IDE bridge 客户端（Task P1-8：连接 CLI 的 WebSocket 服务器，
//    支持选区推送 / diff 回填 / 打开文件等双向通信）
//
// deactivate() 职责：
// - 杀死 sidecar 子进程，停止 IDE bridge，释放资源

import * as vscode from 'vscode';
import { CodePilotClient, createClientFromConfig } from './client';
import { CommandDeps, registerCommands } from './commands';
import { registerChatParticipant } from './chat-provider';
import { StatusBarManager } from './statusBar';
import { WebviewPanelManager } from './webview';
import { createIdeBridge, IdeBridgeClient } from './ide-bridge';
import {
  CONFIG_SECTION,
  ensureBinaryInstalled,
  findCodepilotBinary,
  resolveWorkspaceCwd,
} from './utils';

/**
 * CodePilot 扩展控制器。
 *
 * 持有 sidecar 客户端、状态栏、Webview 等可变状态，实现 CommandDeps
 * 供命令调用。生命周期由 activate() 创建、deactivate() 销毁。
 */
class CodePilotController implements CommandDeps {
  private client: CodePilotClient | null = null;
  private readonly statusBar: StatusBarManager;
  private readonly webview: WebviewPanelManager;
  private readonly config: vscode.WorkspaceConfiguration;
  private readonly cwd: string;
  private chatParticipant: vscode.ChatParticipant | null = null;
  ideBridge: IdeBridgeClient | null = null;

  constructor() {
    this.config = vscode.workspace.getConfiguration(CONFIG_SECTION);
    this.cwd = resolveWorkspaceCwd(vscode.workspace.workspaceFolders);
    this.statusBar = new StatusBarManager();
    this.webview = new WebviewPanelManager();
  }

  /** 启动 sidecar：定位二进制 → 创建 client → start → 注册 chat 参与者。 */
  async start(): Promise<void> {
    // 已在运行：幂等返回
    if (this.client && this.client.getStatus() === 'running') {
      void vscode.window.showInformationMessage('CodePilot is already running.');
      return;
    }

    const binaryPath = findCodepilotBinary(this.config);
    const ok = await ensureBinaryInstalled(binaryPath, vscode.window.showErrorMessage);
    if (!ok || !binaryPath) {
      return;
    }

    // 创建新 client（若已有则先停止）
    if (this.client) {
      await this.client.stop();
    }
    this.client = createClientFromConfig(binaryPath, this.config, this.cwd);

    // 状态变更 → 同步状态栏与 webview
    this.client.onStatusChange((status) => {
      this.statusBar.setStatus(status);
      this.webview.updateStatus(status);
    });

    this.statusBar.setStatus('starting');
    try {
      await this.client.start();
      // 注册 chat 参与者（仅运行后注册，避免未就绪时收到请求）
      if (!this.chatParticipant) {
        this.chatParticipant = registerChatParticipant(this.client);
      }
      void vscode.window.showInformationMessage('CodePilot sidecar started.');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(`CodePilot failed to start: ${message}`);
    }
  }

  /** 停止 sidecar。 */
  async stop(): Promise<void> {
    if (!this.client) {
      void vscode.window.showInformationMessage('CodePilot is not running.');
      return;
    }
    await this.client.stop();
    this.client = null;
    void vscode.window.showInformationMessage('CodePilot sidecar stopped.');
  }

  /** 弹出输入框，将用户输入发送到集成终端。 */
  async sendToTerminal(): Promise<void> {
    const text = await vscode.window.showInputBox({
      prompt: 'Enter a command to send to the terminal',
      placeHolder: 'e.g. codepilot --version',
    });
    if (!text) return;

    const terminal = vscode.window.activeTerminal ?? vscode.window.createTerminal('CodePilot');
    terminal.show();
    terminal.sendText(text);
  }

  /** 打开 Webview 面板。 */
  openWebview(): void {
    const status = this.client?.getStatus() ?? 'pending';
    this.webview.show(status);
  }

  /** 获取当前 client（供 chat 参与者等模块访问）。 */
  getClient(): CodePilotClient | null {
    return this.client;
  }

  /** 释放全部资源。 */
  async dispose(): Promise<void> {
    if (this.chatParticipant) {
      this.chatParticipant.dispose();
      this.chatParticipant = null;
    }
    if (this.ideBridge) {
      try {
        this.ideBridge.stop();
      } catch {
        // ignore bridge stop errors
      }
      this.ideBridge = null;
    }
    if (this.client) {
      await this.client.stop();
      this.client = null;
    }
    this.webview.dispose();
    this.statusBar.dispose();
  }
}

// 模块级控制器引用，供 deactivate() 访问。
let controller: CodePilotController | null = null;

/**
 * 扩展激活入口。
 * @param context VSCode 扩展上下文
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  controller = new CodePilotController();

  // 注册命令
  const commandDisposables = registerCommands(controller);
  context.subscriptions.push(...commandDisposables);

  // 启动 IDE bridge 客户端（Task P1-8）
  // 与 sidecar 独立：即使 sidecar 未启动，bridge 也尝试连接 CLI（CLI 重启时自动重连）
  // bridge 失败不影响扩展其他功能，仅记录日志
  try {
    controller.ideBridge = createIdeBridge();
  } catch (err) {
    // bridge 启动失败不阻塞扩展激活
    const message = err instanceof Error ? err.message : String(err);
    void vscode.window.showWarningMessage(`CodePilot IDE bridge failed to start: ${message}`);
  }

  // 自动启动
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const autoStart = config.get<boolean>('autoStart', false);
  if (autoStart) {
    // 不阻塞 activate；后台启动
    void controller.start();
  }
}

/**
 * 扩展停用入口：杀死 sidecar 子进程并释放资源。
 */
export async function deactivate(): Promise<void> {
  if (controller) {
    await controller.dispose();
    controller = null;
  }
}
