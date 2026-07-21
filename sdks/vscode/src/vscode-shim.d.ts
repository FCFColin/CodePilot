// src/vscode-shim.d.ts
// Ambient 类型声明：为 VSCode 扩展骨架提供 `vscode` 模块的类型，无需安装
// `@types/vscode` 或 `vscode` 包（网络受限约束）。
//
// 仅声明本扩展源码实际使用的 API 表面；运行时由 VSCode 扩展宿主注入真实
// `vscode` 模块。生产化时可安装 `@types/vscode` 并删除本文件。
//
// 参考：https://code.visualstudio.com/api/references/vscode-api

declare module 'vscode' {
  // ------------------------------------------------------------------------
  // 基础类型
  // ------------------------------------------------------------------------

  /** 一次性资源句柄。 */
  export interface Disposable {
    dispose(): void;
  }

  /** URI（文件系统或自定义协议）。 */
  export interface Uri {
    readonly fsPath: string;
    readonly scheme: string;
    toString(): string;
  }

  export namespace Uri {
    export function file(path: string): Uri;
    export function parse(value: string): Uri;
  }

  /** 取消令牌。 */
  export interface CancellationToken {
    readonly isCancellationRequested: boolean;
    onCancellationRequested(listener: () => void): Disposable;
  }

  // ------------------------------------------------------------------------
  // 扩展上下文
  // ------------------------------------------------------------------------

  /** 扩展激活上下文。 */
  export interface ExtensionContext {
    /** 订阅列表，扩展卸载时自动 dispose。 */
    readonly subscriptions: { dispose(): void }[];
    /** 扩展安装目录绝对路径。 */
    readonly extensionPath: string;
    readonly extensionUri: Uri;
    /** 扩展全局存储目录。 */
    readonly globalStorageUri: Uri;
    /** 持久化键值存储。 */
    readonly workspaceState: {
      get<T>(key: string): T | undefined;
      get<T>(key: string, defaultValue: T): T;
      update(key: string, value: unknown): Thenable<void>;
    };
    readonly globalState: {
      get<T>(key: string): T | undefined;
      get<T>(key: string, defaultValue: T): T;
      update(key: string, value: unknown): Thenable<void>;
    };
  }

  // ------------------------------------------------------------------------
  // 命令
  // ------------------------------------------------------------------------

  export namespace commands {
    /** 注册命令并返回 Disposable。 */
    export function registerCommand(
      command: string,
      callback: (...args: unknown[]) => unknown,
      thisArg?: unknown,
    ): Disposable;
    /** 执行命令。 */
    export function executeCommand<T = unknown>(command: string, ...rest: unknown[]): Thenable<T>;
  }

  // ------------------------------------------------------------------------
  // 窗口 / 状态栏 / 终端 / 消息
  // ------------------------------------------------------------------------

  /** 状态栏对齐方式。 */
  export enum StatusBarAlignment {
    Left = 1,
    Right = 2,
  }

  /** 状态栏项。 */
  export interface StatusBarItem {
    text: string;
    tooltip: string | undefined;
    command: string | undefined;
    color: string | undefined;
    backgroundColor: string | undefined;
    show(): void;
    hide(): void;
    dispose(): void;
  }

  /** 集成终端。 */
  export interface Terminal {
    readonly name: string;
    show(preserveFocus?: boolean): void;
    sendText(text: string, addNewLine?: boolean): void;
    dispose(): void;
  }

  /** 视图列位置。 */
  export enum ViewColumn {
    Active = -1,
    Beside = -2,
    One = 1,
    Two = 2,
    Three = 3,
  }

  /** Webview。 */
  export interface Webview {
    html: string;
    readonly cspSource: string;
    asWebviewUri(localResource: Uri): Uri;
    onDidReceiveMessage(listener: (e: unknown) => void): Disposable;
    postMessage(message: unknown): Thenable<boolean>;
  }

  /** Webview 面板。 */
  export interface WebviewPanel {
    readonly viewType: string;
    title: string;
    readonly webview: Webview;
    readonly active: boolean;
    readonly visible: boolean;
    reveal(viewColumn?: ViewColumn, preserveFocus?: boolean): void;
    dispose(): void;
    onDidChangeViewState(listener: (e: { webviewPanel: WebviewPanel }) => void): Disposable;
    onDidDispose(listener: () => void): Disposable;
  }

  /** Webview 面板创建选项。 */
  export interface WebviewPanelOptions {
    readonly enableScripts?: boolean;
    readonly retainContextWhenHidden?: boolean;
    readonly localResourceRoots?: ReadonlyArray<Uri>;
  }

  /** 进度报告句柄。 */
  export interface Progress<T> {
    report(value: T): void;
  }

  /** 进度选项。 */
  export interface ProgressOptions {
    readonly location: number | { viewId: string };
    readonly title?: string;
    readonly cancellable?: boolean;
  }

  // ------------------------------------------------------------------------
  // 文本编辑器 / 文档 / 选区（Task P1-8 ide-bridge.ts 使用）
  // ------------------------------------------------------------------------

  /** 文档位置（0-based 行/字符）。 */
  export class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number);
    isBefore(other: Position): boolean;
    isAfter(other: Position): boolean;
    translate(lineDelta?: number, characterDelta?: number): Position;
  }

  /** 半开区间文本范围 [start, end)。 */
  export class Range {
    readonly start: Position;
    readonly end: Position;
    readonly isEmpty: boolean;
    constructor(start: Position, end: Position);
    constructor(startLine: number, startChar: number, endLine: number, endChar: number);
    contains(position: Position): boolean;
  }

  /** 编辑器选区（与 Range 结构相同，支持 isEmpty 判断）。 */
  export interface Selection extends Range {
    readonly anchor: Position;
    readonly active: Position;
    readonly isEmpty: boolean;
  }

  /** 文本文档。 */
  export interface TextDocument {
    readonly uri: Uri;
    readonly fileName: string;
    readonly languageId: string;
    readonly lineCount: number;
    getText(range?: Range): string;
    positionAt(offset: number): Position;
    offsetAt(position: Position): number;
    save(): Thenable<boolean>;
  }

  /** 文本编辑器。 */
  export interface TextEditor {
    readonly document: TextDocument;
    readonly selection: Selection;
    readonly selections: ReadonlyArray<Selection>;
  }

  /** 文本编辑器选区变化事件。 */
  export interface TextEditorSelectionChangeEvent {
    readonly textEditor: TextEditor;
    readonly selections: ReadonlyArray<Selection>;
    readonly kind: number | undefined;
  }

  /** showTextDocument 选项。 */
  export interface TextDocumentShowOptions {
    readonly viewColumn?: ViewColumn;
    readonly preserveFocus?: boolean;
    readonly preview?: boolean;
    readonly selection?: Range;
  }

  /** 工作区编辑（批量修改）。 */
  export class WorkspaceEdit {
    replace(uri: Uri, range: Range, newText: string): void;
    insert(uri: Uri, position: Position, newText: string): void;
    delete(uri: Uri, range: Range): void;
    has(uri: Uri): boolean;
    size(): number;
  }

  /** Tab（编辑器标签页）。 */
  export interface Tab {
    readonly label: string;
    readonly isActive: boolean;
    readonly group: TabGroup;
  }

  /** Tab 组。 */
  export interface TabGroup {
    readonly tabs: ReadonlyArray<Tab>;
    readonly isActive: boolean;
    readonly viewColumn: ViewColumn;
  }

  /** Tab 组管理器。 */
  export interface TabGroups {
    readonly all: ReadonlyArray<TabGroup>;
    readonly activeTabGroup: TabGroup;
    close(tab: Tab | undefined): Thenable<boolean>;
    close(other: 'all'): Thenable<boolean>;
  }

  export namespace window {
    /** 创建状态栏项。 */
    export function createStatusBarItem(
      id: string,
      alignment: StatusBarAlignment,
      priority?: number,
    ): StatusBarItem;
    /** 创建终端。 */
    export function createTerminal(name?: string): Terminal;
    /** 创建 Webview 面板。 */
    export function createWebviewPanel(
      viewType: string,
      title: string,
      showOptions: ViewColumn | { viewColumn: ViewColumn; preserveFocus?: boolean },
      options?: WebviewPanelOptions,
    ): WebviewPanel;
    /** 显示错误消息。 */
    export function showErrorMessage(
      message: string,
      ...items: string[]
    ): Thenable<string | undefined>;
    /** 显示信息消息。 */
    export function showInformationMessage(
      message: string,
      ...items: string[]
    ): Thenable<string | undefined>;
    /** 显示警告消息。 */
    export function showWarningMessage(
      message: string,
      ...items: string[]
    ): Thenable<string | undefined>;
    /** 显示输入框。 */
    export function showInputBox(options?: {
      prompt?: string;
      value?: string;
      password?: boolean;
      placeHolder?: string;
    }): Thenable<string | undefined>;
    /** 带进度的异步任务。 */
    export function withProgress<R>(
      options: ProgressOptions,
      task: (
        progress: Progress<{ message?: string; increment?: number }>,
        token: CancellationToken,
      ) => Thenable<R>,
    ): Thenable<R>;
    /** 当前活动终端。 */
    export const activeTerminal: Terminal | undefined;
    /** 当前活动文本编辑器（Task P1-8 ide-bridge 使用）。 */
    export const activeTextEditor: TextEditor | undefined;
    /** 监听选区变化（Task P1-8 ide-bridge 使用）。 */
    export function onDidChangeTextEditorSelection(
      listener: (e: TextEditorSelectionChangeEvent) => void,
    ): Disposable;
    /** 在编辑器中显示文档（Task P1-8 ide-bridge 使用）。 */
    export function showTextDocument(
      document: TextDocument,
      options?: TextDocumentShowOptions,
    ): Thenable<TextEditor>;
    /** Tab 组管理器（Task P1-8 ide-bridge 使用）。 */
    export const tabGroups: TabGroups;
  }

  // ------------------------------------------------------------------------
  // 工作区配置
  // ------------------------------------------------------------------------

  /** 工作区配置节。 */
  export interface WorkspaceConfiguration {
    get<T>(section: string): T | undefined;
    get<T>(section: string, defaultValue: T): T;
    has(section: string): boolean;
    update(section: string, value: unknown, global?: boolean): Thenable<void>;
  }

  /** 工作区文件夹。 */
  export interface WorkspaceFolder {
    readonly uri: Uri;
    readonly name: string;
    readonly index: number;
  }

  export namespace workspace {
    /** 读取配置节。 */
    export function getConfiguration(section?: string): WorkspaceConfiguration;
    /** 工作区文件夹列表。 */
    export const workspaceFolders: WorkspaceFolder[] | undefined;
    /** 当前打开的所有文本文档（Task P1-8 ide-bridge 使用）。 */
    export const textDocuments: ReadonlyArray<TextDocument>;
    /** 打开文本文档（Task P1-8 ide-bridge 使用）。 */
    export function openTextDocument(uri: Uri): Thenable<TextDocument>;
    /** 应用工作区编辑（Task P1-8 ide-bridge 使用）。 */
    export function applyEdit(edit: WorkspaceEdit): Thenable<boolean>;
  }

  // ------------------------------------------------------------------------
  // Chat Participants API（VSCode 1.90+）
  // ------------------------------------------------------------------------

  /** Chat 请求上下文（引用、历史等）。 */
  export interface ChatContext {
    readonly history: ReadonlyArray<ChatRequestTurn>;
  }

  /** 历史轮次（简化）。 */
  export interface ChatRequestTurn {
    readonly prompt: string;
    readonly command?: string;
  }

  /** Chat 请求。 */
  export interface ChatRequest {
    /** 用户输入文本。 */
    readonly prompt: string;
    /** 子命令名（如 "explain" / "fix"），无子命令时为 undefined。 */
    readonly command?: string;
    /** 引用上下文。 */
    readonly references: ReadonlyArray<ChatPromptReference>;
  }

  /** Chat 引用（如 @file、@selection）。 */
  export interface ChatPromptReference {
    readonly id: string;
    readonly name: string;
    readonly value: unknown;
  }

  /** Chat 响应流。 */
  export interface ChatResponseStream {
    /** 追加 Markdown 文本。 */
    markdown(value: string): void;
    /** 追加普通文本（自动转义 Markdown）。 */
    text(value: string): void;
    /** 推送进度提示。 */
    progress(message: string): void;
    /** 标记本次响应使用某命令。 */
    command(command: { command: string; arguments?: unknown[] }): void;
  }

  /** Chat 请求处理器签名。 */
  export interface ChatRequestHandler {
    (
      request: ChatRequest,
      context: ChatContext,
      stream: ChatResponseStream,
      token: CancellationToken,
    ): Thenable<ChatResult>;
  }

  /** Chat 结果。 */
  export interface ChatResult {
    readonly metadata?: unknown;
    readonly errorDetails?: { message: string; details?: string };
  }

  /** Chat 参与者句柄。 */
  export interface ChatParticipant {
    readonly id: string;
    /** 设置参与者图标路径。 */
    iconPath?: Uri | { light: Uri; dark: Uri };
    /** 设置 followup 提示生成器。 */
    followupProvider?: (
      request: ChatRequest,
      context: ChatContext,
      result: ChatResult,
      token: CancellationToken,
    ) => Thenable<ReadonlyArray<{ prompt: string; command?: string }>>;
    dispose(): void;
  }

  export namespace chat {
    /** 创建 Chat 参与者。 */
    export function createChatParticipant(id: string, handler: ChatRequestHandler): ChatParticipant;
  }

  // ------------------------------------------------------------------------
  // 通用 Thenable（VSCode API 返回 Promise-like）
  // ------------------------------------------------------------------------

  export interface Thenable<T> {
    then<TResult>(
      onfulfilled?: (value: T) => TResult | Thenable<TResult>,
      onrejected?: (reason: unknown) => TResult | Thenable<TResult>,
    ): Thenable<TResult>;
    then<TResult>(
      onfulfilled?: (value: T) => TResult | Thenable<TResult>,
      onrejected?: (reason: unknown) => void,
    ): Thenable<TResult>;
  }
}

// ============================================================================
// 全局 WebSocket 类型（Task P1-8 ide-bridge.ts 使用）
// ============================================================================
//
// VSCode 扩展宿主（Electron）+ Node.js 22+ 内置 WebSocket，但
// `lib: ["ES2022"]` 不含 DOM 类型，故在此声明最小子集。
// 生产化时可切换 `lib: ["ES2022", "DOM"]` 或安装 `@types/ws` 并删除此声明。

/** WebSocket 连接状态码。 */
declare const WebSocket: {
  readonly CONNECTING: 0;
  readonly OPEN: 1;
  readonly CLOSING: 2;
  readonly CLOSED: 3;
  new (url: string, protocols?: string | string[]): WebSocket;
};

/** WebSocket 实例（最小接口，仅 ide-bridge.ts 用到的子集）。 */
interface WebSocket {
  readonly readyState: number;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  addEventListener(type: 'close', listener: () => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** MessageEvent（WebSocket message 事件负载）。 */
interface MessageEvent {
  readonly data: string | ArrayBuffer | Blob;
}
