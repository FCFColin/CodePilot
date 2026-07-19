// src/ide-bridge.ts
// VSCode ↔ CodePilot CLI IDE 双向通信桥（Task P1-8 SubTask 8.1）。
//
// 职责：
// 1. 作为 WebSocket 客户端连接到 CLI 的 IDE bridge 服务器（ws://127.0.0.1:7777/ide）
// 2. 监听 VSCode 选区变化（onDidChangeTextEditorSelection）→ 推送 selectionChanged 事件
// 3. 处理 CLI 请求（getSelection / applyDiff / openFile / closeDiffTabs）
// 4. 自动重连（CLI 重启时）
//
// 协议：与 packages/core/src/ide/types.ts 的 IdeBridgeRequest/Response/Event 对齐
//
// 不破坏现有扩展接口：ide-bridge 独立模块，由 extension.ts 在 activate() 中可选启动

import * as vscode from "vscode";
import { log, uuid } from "./utils";

// ============================================================================
// 协议类型（与 @codepilot/core/ide/types.ts 对齐，此处独立定义避免依赖 core 包）
// ============================================================================

interface Position {
  line: number;
  character: number;
}

interface Range {
  start: Position;
  end: Position;
}

interface IdeSelection {
  filePath: string;
  range: Range;
  text: string;
  languageId?: string;
}

type IdeBridgeRequest =
  | { method: "getSelection"; id: string }
  | { method: "applyDiff"; id: string; params: { filePath: string; diff: string } }
  | { method: "openFile"; id: string; params: { filePath: string; line?: number } }
  | { method: "closeDiffTabs"; id: string };

interface IdeBridgeResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

type IdeBridgeEvent =
  | { event: "selectionChanged"; payload: IdeSelection | null }
  | { event: "ideConnected"; payload: { ideType: string } }
  | { event: "ideDisconnected" };

// ============================================================================
// 配置
// ============================================================================

/** 默认 IDE bridge 端口（与 @codepilot/core/ide/vscode-bridge.ts DEFAULT_VSCODE_BRIDGE_PORT 一致）。 */
const DEFAULT_BRIDGE_PORT = 7777;

/** 重连间隔（毫秒）。 */
const RECONNECT_INTERVAL_MS = 3000;

/** 最大重连次数（0 = 无限）。 */
const MAX_RECONNECT_ATTEMPTS = 0;

// ============================================================================
// IdeBridgeClient — WebSocket 客户端
// ============================================================================

/**
 * VSCode IDE bridge 客户端。
 *
 * 生命周期：
 * 1. `start()` → 连接 ws://127.0.0.1:{port}/ide?ideType=vscode
 * 2. 监听 VSCode 选区变化 → 推送 selectionChanged 事件
 * 3. 接收 CLI 请求 → 执行 VSCode 操作 → 返回响应
 * 4. 连接断开 → 自动重连
 * 5. `stop()` → 关闭连接，取消所有监听
 */
export class IdeBridgeClient {
  private socket: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private started = false;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly port: number;

  constructor(port?: number) {
    this.port = port ?? resolveBridgePort();
  }

  /** 启动 bridge 客户端。 */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.connect();
  }

  /** 停止 bridge 客户端，释放资源。 */
  stop(): void {
    this.started = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close(1000, "Client stopping");
      } catch {
        // ignore
      }
      this.socket = null;
    }
    for (const d of this.disposables) {
      try {
        d.dispose();
      } catch {
        // ignore
      }
    }
    this.disposables.length = 0;
  }

  // ------------------------------------------------------------------------
  // 连接管理
  // ------------------------------------------------------------------------

  /** 连接到 CLI 的 WebSocket 服务器。 */
  private connect(): void {
    if (!this.started) return;

    const url = `ws://127.0.0.1:${this.port}/ide?ideType=vscode`;
    log("ide-bridge", `connecting to ${url}`);

    try {
      // VSCode (Electron) + Node.js 22+ 内置 WebSocket
      this.socket = new WebSocket(url);
    } catch (err) {
      log("ide-bridge", `WebSocket constructor failed: ${String(err)}`);
      this.scheduleReconnect();
      return;
    }

    this.socket.addEventListener("open", () => {
      log("ide-bridge", "connected to CodePilot CLI");
      this.reconnectAttempts = 0;
      this.registerSelectionListener();
      // 连接后立即推送一次当前选区
      void this.pushCurrentSelection();
    });

    this.socket.addEventListener("message", (event: MessageEvent) => {
      this.handleMessage(event.data as string);
    });

    this.socket.addEventListener("close", () => {
      log("ide-bridge", "disconnected from CodePilot CLI");
      this.socket = null;
      this.scheduleReconnect();
    });

    this.socket.addEventListener("error", () => {
      // error 事件后通常会跟 close 事件，此处不重复处理
      log("ide-bridge", "WebSocket error");
    });
  }

  /** 调度重连。 */
  private scheduleReconnect(): void {
    if (!this.started) return;
    if (this.reconnectTimer) return;

    this.reconnectAttempts++;
    if (MAX_RECONNECT_ATTEMPTS > 0 && this.reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
      log("ide-bridge", `max reconnect attempts (${MAX_RECONNECT_ATTEMPTS}) reached, giving up`);
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, RECONNECT_INTERVAL_MS);
  }

  // ------------------------------------------------------------------------
  // 消息处理
  // ------------------------------------------------------------------------

  /** 处理来自 CLI 的消息。 */
  private handleMessage(raw: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;

    const m = msg as { id?: string; method?: string; event?: string };
    // 请求（有 id + method）
    if (typeof m.id === "string" && typeof m.method === "string") {
      void this.handleRequest(msg as IdeBridgeRequest);
    }
    // 事件（有 event 字段）—— CLI → IDE 方向通常不发事件，此处忽略
  }

  /** 处理 CLI 请求。 */
  private async handleRequest(req: IdeBridgeRequest): Promise<void> {
    try {
      let result: unknown = null;
      switch (req.method) {
        case "getSelection":
          result = this.getCurrentSelection();
          break;
        case "applyDiff":
          await this.applyDiff(req.params.filePath, req.params.diff);
          break;
        case "openFile":
          await this.openFile(req.params.filePath, req.params.line);
          break;
        case "closeDiffTabs":
          await this.closeDiffTabs();
          break;
        default:
          throw new Error(`Unknown method: ${(req as { method: string }).method}`);
      }
      this.sendResponse(req.id, true, result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.sendResponse(req.id, false, undefined, message);
    }
  }

  /** 发送响应到 CLI。 */
  private sendResponse(id: string, ok: boolean, result?: unknown, error?: string): void {
    const response: IdeBridgeResponse = { id, ok, result, error };
    this.send(response);
  }

  /** 发送事件到 CLI。 */
  private sendEvent(event: IdeBridgeEvent): void {
    this.send(event);
  }

  /** 发送原始消息。 */
  private send(msg: IdeBridgeResponse | IdeBridgeEvent): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch (err) {
      log("ide-bridge", `send failed: ${String(err)}`);
    }
  }

  // ------------------------------------------------------------------------
  // VSCode 操作实现
  // ------------------------------------------------------------------------

  /** 获取当前编辑器选区。 */
  private getCurrentSelection(): IdeSelection | null {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return null;

    const selection = editor.selection;
    if (selection.isEmpty) return null;

    const text = editor.document.getText(selection);
    return {
      filePath: editor.document.uri.fsPath,
      range: {
        start: { line: selection.start.line, character: selection.start.character },
        end: { line: selection.end.line, character: selection.end.character },
      },
      text,
      languageId: editor.document.languageId,
    };
  }

  /** 推送当前选区（连接建立后 + 选区变化时调用）。 */
  private async pushCurrentSelection(): Promise<void> {
    const sel = this.getCurrentSelection();
    this.sendEvent({ event: "selectionChanged", payload: sel });
  }

  /** 注册 VSCode 选区变化监听器。 */
  private registerSelectionListener(): void {
    // 避免重复注册
    if (this.disposables.length > 0) return;

    const disposable = vscode.window.onDidChangeTextEditorSelection((e) => {
      const editor = e.textEditor;
      const selection = editor.selection;
      if (selection.isEmpty) {
        this.sendEvent({ event: "selectionChanged", payload: null });
        return;
      }
      const text = editor.document.getText(selection);
      const ideSelection: IdeSelection = {
        filePath: editor.document.uri.fsPath,
        range: {
          start: { line: selection.start.line, character: selection.start.character },
          end: { line: selection.end.line, character: selection.end.character },
        },
        text,
        languageId: editor.document.languageId,
      };
      this.sendEvent({ event: "selectionChanged", payload: ideSelection });
    });
    this.disposables.push(disposable);
  }

  /** 应用 diff 到文件（用 VSCode WorkspaceEdit 实现）。 */
  private async applyDiff(filePath: string, _diff: string): Promise<void> {
    // VSCode 的 applyDiff 语义：diff 参数为完整文件内容时直接写入；
    // 若为 unified diff，需要先解析。当前实现按完整文件内容处理（与 core/jetbrains.ts 一致）。
    const uri = vscode.Uri.file(filePath);
    const content = _diff;

    // 检查文件是否已在 VSCode 打开
    const docs = vscode.workspace.textDocuments;
    const doc = docs.find((d) => d.uri.fsPath === filePath);
    if (doc) {
      // 文件已打开：用 WorkspaceEdit 替换全部内容
      const edit = new vscode.WorkspaceEdit();
      const fullRange = new vscode.Range(
        doc.positionAt(0),
        doc.positionAt(doc.getText().length),
      );
      edit.replace(uri, fullRange, content);
      const ok = await vscode.workspace.applyEdit(edit);
      if (!ok) throw new Error(`Failed to apply edit to ${filePath}`);
      await doc.save();
    } else {
      // 文件未打开：直接写磁盘
      const fs = await import("node:fs/promises");
      await fs.writeFile(filePath, content, "utf8");
    }
  }

  /** 在 VSCode 中打开文件并跳转到行。 */
  private async openFile(filePath: string, line?: number): Promise<void> {
    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);
    const options: vscode.TextDocumentShowOptions = line !== undefined
      ? { selection: new vscode.Range(line, 0, line, 0) }
      : {};
    await vscode.window.showTextDocument(doc, options);
  }

  /** 关闭所有 diff 标签页（VSCode 无直接 API，best-effort 关闭已打开的 diff 编辑器）。 */
  private async closeDiffTabs(): Promise<void> {
    // VSCode 无 "关闭所有 diff 标签页" 的直接 API
    // best-effort：遍历 tab groups，关闭 title 包含 " ↔ " 的 tab（diff 标题特征）
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const label = tab.label;
        // diff tab 的 label 通常是 "file1 ↔ file2" 或类似格式
        if (label.includes("↔") || label.includes("Diff")) {
          await vscode.window.tabGroups.close(tab);
        }
      }
    }
  }
}

// ============================================================================
// 端口解析
// ============================================================================

/** 从 env CODEPILOT_IDE_PORT 解析端口，默认 7777。 */
function resolveBridgePort(): number {
  const envPort = process.env.CODEPILOT_IDE_PORT;
  if (envPort) {
    const parsed = parseInt(envPort, 10);
    if (!Number.isNaN(parsed) && parsed > 0 && parsed < 65536) {
      return parsed;
    }
  }
  return DEFAULT_BRIDGE_PORT;
}

// ============================================================================
// 创建 + 注册
// ============================================================================

/**
 * 创建并启动 IdeBridgeClient。
 *
 * 由 extension.ts 在 activate() 中调用。
 *
 * @returns IdeBridgeClient 实例（调用方负责 stop()）
 */
export function createIdeBridge(): IdeBridgeClient {
  const client = new IdeBridgeClient();
  client.start();
  return client;
}
