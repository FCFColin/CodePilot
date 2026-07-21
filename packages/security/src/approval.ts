// ApprovalService (Layer 2) - 用户审批管理器 Y/N/A/! 四态 + YOLO
// 迁移自 codepilot_security/approval.py
import { createInterface } from 'node:readline';
import { Context, Effect, Layer } from 'effect';
import {
  ApprovalError,
  ApprovalChoice,
  OperationType,
  OperationDetails,
  DEFAULT_YOLO_TIMEOUT_MINUTES,
  YOLO_CONFIRMATION_TEXT,
} from './types';

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

/** 提示函数: 向用户展示提示并返回输入 */
export type PromptFn = (message: string) => Effect.Effect<string, ApprovalError>;

export interface ApprovalConfig {
  /** 需要审批的操作类型 */
  readonly requireApprovalFor?: ReadonlyArray<OperationType | string>;
  /** 读操作自动批准 (默认 true) */
  readonly autoApproveRead?: boolean;
  /** YOLO 模式超时 (分钟, 默认 30) */
  readonly yoloTimeoutMinutes?: number;
  /** 提示函数 (从用户读取输入) */
  readonly prompt: PromptFn;
}

// ---------------------------------------------------------------------------
// ApprovalService Effect Service (Layer 2)
// ---------------------------------------------------------------------------

export class ApprovalService extends Context.Tag('ApprovalService')<
  ApprovalService,
  {
    /** 请求用户审批操作, 返回 true=批准/false=拒绝 */
    readonly request: (
      operation: string,
      details?: OperationDetails,
    ) => Effect.Effect<boolean, ApprovalError>;
    /** 开启 YOLO 模式 */
    readonly enableYoloMode: () => Effect.Effect<void, ApprovalError>;
    /** 是否处于 YOLO 模式 (检查超时) */
    readonly isYoloMode: () => Effect.Effect<boolean, ApprovalError>;
    /** 通过确认文本开启 YOLO 模式 */
    readonly confirmYoloMode: (text: string) => Effect.Effect<boolean, ApprovalError>;
    /** 关闭 YOLO 模式 */
    readonly disableYoloMode: () => Effect.Effect<void, ApprovalError>;
  }
>() {}

// 操作类型中文映射
const OPERATION_LABELS: Record<string, string> = {
  file_write: '文件写入',
  file_edit: '文件编辑',
  shell_exec: 'Shell 执行',
  mcp_tool: 'MCP 工具调用',
};

/** 创建 ApprovalLive (factory: 接受 ApprovalConfig) */
export const ApprovalLive = (config: ApprovalConfig): Layer.Layer<ApprovalService> =>
  Layer.sync(ApprovalService, () => {
    const requireSet = new Set<string>(config.requireApprovalFor ?? []);
    const autoApproveRead = config.autoApproveRead ?? true;
    const timeoutMin = config.yoloTimeoutMinutes ?? DEFAULT_YOLO_TIMEOUT_MINUTES;
    const prompt = config.prompt;

    // 可变状态
    let yoloMode = false;
    let yoloEnabledAt: number | null = null;
    const MAX_AUTO_DECISIONS = 100;
    const autoApproved = new Map<string, number>();
    const autoRejected = new Map<string, number>();

    const checkYoloTimeout = (): boolean => {
      if (!yoloMode) return false;
      if (yoloEnabledAt !== null && Date.now() - yoloEnabledAt > timeoutMin * 60 * 1000) {
        yoloMode = false;
        yoloEnabledAt = null;
        autoApproved.clear();
        autoRejected.clear();
        return false;
      }
      return true;
    };

    const addAutoDecision = (map: Map<string, number>, operation: string): void => {
      if (map.size >= MAX_AUTO_DECISIONS) {
        const oldest = [...map.entries()].sort(([, a], [, b]) => a - b)[0];
        if (oldest) map.delete(oldest[0]);
      }
      map.set(operation, Date.now());
    };

    const isAutoApproved = (operation: string): boolean => {
      const ts = autoApproved.get(operation);
      if (ts === undefined) return false;
      return true;
    };

    const isAutoRejected = (operation: string): boolean => {
      const ts = autoRejected.get(operation);
      if (ts === undefined) return false;
      return true;
    };

    const truncate = (s: string, max = 2000) =>
      s.length > max ? s.slice(0, max) + '...[truncated]' : s;

    const renderPrompt = (operation: string, details: OperationDetails | undefined): string => {
      const label = OPERATION_LABELS[operation] ?? operation;
      const lines: string[] = [`操作: ${label} (${operation})`];
      if (details?.path) lines.push(`路径: ${details.path}`);
      if (details?.command) lines.push(`命令: ${details.command}`);
      if (details?.toolName) lines.push(`MCP 工具: ${details.toolName}`);
      if (details?.content) lines.push(`内容: ${truncate(details.content)}`);
      if (details?.diff) lines.push(`Diff: ${truncate(details.diff)}`);
      return lines.join('\n') + '\n批准? [Y]es / [N]o / [A]lways / [N]ever / [!]YOLO > ';
    };

    const parseChoice = (raw: string): ApprovalChoice | null => {
      const c = raw.trim().toLowerCase();
      if (c === 'y' || c === 'yes') return 'yes';
      if (c === 'n' || c === 'no') return 'no';
      if (c === 'a' || c === 'always') return 'always';
      if (c === 'never') return 'never';
      if (c === '!') return 'yolo';
      return null;
    };

    const request = (
      operation: string,
      details?: OperationDetails,
    ): Effect.Effect<boolean, ApprovalError> =>
      Effect.gen(function* () {
        // 1. YOLO 模式: 全部放行
        if (checkYoloTimeout()) {
          return true;
        }
        // 2. 不在需审批列表: 放行
        if (!requireSet.has(operation)) {
          return true;
        }
        // 3. 本会话已自动批准: 放行
        if (isAutoApproved(operation)) {
          return true;
        }
        // 4. 本会话已自动拒绝: 拒绝
        if (isAutoRejected(operation)) {
          return false;
        }
        // 5. 读操作自动批准
        if (operation === 'read' && autoApproveRead) {
          return true;
        }
        // 6. 提示用户
        const message = renderPrompt(operation, details);
        const MAX_PROMPT_RETRIES = 10;
        let promptAttempts = 0;
        while (promptAttempts < MAX_PROMPT_RETRIES) {
          promptAttempts++;
          const raw = yield* prompt(message);
          const choice = parseChoice(raw);
          if (choice === null) {
            continue;
          }
          switch (choice) {
            case 'yes':
              return true;
            case 'no':
              return false;
            case 'always':
              addAutoDecision(autoApproved, operation);
              return true;
            case 'never':
              addAutoDecision(autoRejected, operation);
              return false;
            case 'yolo': {
              const confirmRaw = yield* prompt(
                "请输入 'I UNDERSTAND THE RISKS' 以确认开启 YOLO 模式:\n> ",
              );
              if (confirmRaw.trim() === YOLO_CONFIRMATION_TEXT) {
                yoloMode = true;
                yoloEnabledAt = Date.now();
                return true;
              }
              continue;
            }
          }
        }
        return false;
      });

    return {
      request,
      enableYoloMode: () =>
        Effect.sync(() => {
          yoloMode = true;
          yoloEnabledAt = Date.now();
        }),
      isYoloMode: () => Effect.sync(() => checkYoloTimeout()),
      confirmYoloMode: (text: string) =>
        Effect.sync(() => {
          if (text.trim() === YOLO_CONFIRMATION_TEXT) {
            yoloMode = true;
            yoloEnabledAt = Date.now();
            return true;
          }
          return false;
        }),
      disableYoloMode: () =>
        Effect.sync(() => {
          yoloMode = false;
          yoloEnabledAt = null;
          autoApproved.clear();
          autoRejected.clear();
        }),
    };
  });

// ---------------------------------------------------------------------------
// 默认 Console 提示函数 (使用 readline)
// ---------------------------------------------------------------------------

export const consolePrompt: PromptFn = (message: string) =>
  Effect.async<string, ApprovalError>((resume) => {
    // readline 是 node: 内置模块, 开销极小, 使用静态 import (T2.J.1 清理过度防御)
    try {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      rl.question(message, (answer) => {
        rl.close();
        resume(Effect.succeed(answer));
      });
    } catch (e) {
      resume(Effect.fail(new ApprovalError(`console prompt failed: ${String(e)}`)));
    }
  });

// ---------------------------------------------------------------------------
// 测试用: 内存队列提示函数
// ---------------------------------------------------------------------------

/** 创建一个从预定义答案队列读取的 prompt 函数 (用于测试) */
export const queuePrompt = (
  answers: ReadonlyArray<string>,
): { prompt: PromptFn; remaining: () => number } => {
  const queue = [...answers];
  return {
    prompt: (_msg: string) =>
      Effect.sync(() => {
        if (queue.length === 0) {
          return ''; // 空队列时返回空字符串，由调用方 parseChoice 处理
        }
        return queue.shift()!;
      }),
    remaining: () => queue.length,
  };
};
