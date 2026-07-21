// src/commands.ts
// 命令注册：codepilot.start / codepilot.stop / codepilot.sendToTerminal /
// codepilot.openWebview。
//
// 设计：本模块仅负责命令注册与 VSCode 命令 ID 绑定；实际 sidecar 生命周期
// 管理由 extension.ts 中的控制器实现（通过 CommandDeps 注入），避免与
// extension.ts 形成循环依赖。

import * as vscode from 'vscode';

/** 命令 ID 常量（与 package.json contributes.commands 对齐）。 */
export const CMD_START = 'codepilot.start';
export const CMD_STOP = 'codepilot.stop';
export const CMD_SEND_TO_TERMINAL = 'codepilot.sendToTerminal';
export const CMD_OPEN_WEBVIEW = 'codepilot.openWebview';

/**
 * 命令依赖：由 extension.ts 控制器实现并注入。
 *
 * 各方法对应一个用户命令，返回值用于命令执行结果。
 */
export interface CommandDeps {
  /** 启动 sidecar 子进程。 */
  start(): Promise<void>;
  /** 停止 sidecar 子进程。 */
  stop(): Promise<void>;
  /** 弹出输入框，将用户输入发送到集成终端。 */
  sendToTerminal(): Promise<void>;
  /** 打开 CodePilot Webview 面板。 */
  openWebview(): void;
}

/**
 * 注册全部 CodePilot 命令。
 *
 * @param deps 命令依赖（控制器实现）
 * @returns Disposable 数组，调用方负责加入 context.subscriptions
 */
export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  const startCmd = vscode.commands.registerCommand(CMD_START, () => {
    return deps.start().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(`CodePilot start failed: ${message}`);
    });
  });

  const stopCmd = vscode.commands.registerCommand(CMD_STOP, () => {
    return deps.stop().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(`CodePilot stop failed: ${message}`);
    });
  });

  const sendToTerminalCmd = vscode.commands.registerCommand(CMD_SEND_TO_TERMINAL, () => {
    return deps.sendToTerminal().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(`CodePilot send-to-terminal failed: ${message}`);
    });
  });

  const openWebviewCmd = vscode.commands.registerCommand(CMD_OPEN_WEBVIEW, () => {
    deps.openWebview();
  });

  return [startCmd, stopCmd, sendToTerminalCmd, openWebviewCmd];
}
