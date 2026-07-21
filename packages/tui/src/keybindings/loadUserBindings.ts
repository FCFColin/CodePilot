// @codepilot/tui — keybindings 用户配置加载 (Task 28 / P1-1 基础版)
//
// 设计:
// - 从用户配置目录加载自定义 bindings (默认 ~/.codepilot/keybindings.json)
// - 使用 Effect.tryPromise 包装 fs.read (spec 要求)
// - 文件不存在时返回空数组 (向后兼容, 不视为错误)
// - 解析失败 (JSON / Schema) 时 logError 并返回空数组 (不阻断启动)
//
// 错误处理策略:
// - ENOENT (文件不存在): 静默返回空数组
// - 其他 IO 错误: logError + 返回空数组
// - JSON 解析失败: logError + 返回空数组
// - Schema 解码失败: logError + 返回空数组
//
// 注意: 错误通道为 never (所有失败均被 catch 并降级为空数组).
// 调用方如需区分错误, 可参考 schema.ts 的 KeyBindingsLoadError 自行实现版本.

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Effect, Schema } from 'effect';
import { KeyBindingsConfig, type KeyBinding } from './schema';

// ============================================================================
// 默认配置文件路径
// ============================================================================

/**
 * 默认用户配置文件路径: ~/.codepilot/keybindings.json
 *
 * 跨平台兼容: 使用 os.homedir() 而非 process.env.HOME (Windows 下 HOME 不存在).
 */
export function getDefaultKeybindingsPath(): string {
  return path.join(os.homedir(), '.codepilot', 'keybindings.json');
}

// ============================================================================
// loadUserBindings — 主加载函数
// ============================================================================

/**
 * 从用户配置文件加载自定义 bindings.
 *
 * 行为:
 * - 文件不存在 → 返回空数组 (向后兼容)
 * - 文件存在但解析失败 → logError + 返回空数组 (不阻断启动)
 * - 文件存在且解析成功 → 返回 bindings 数组
 *
 * @param filePath - 可选自定义路径, 默认 ~/.codepilot/keybindings.json
 * @returns Effect<ReadonlyArray<KeyBinding>, never> — 错误通道为 never (全部降级为空数组)
 */
export function loadUserBindings(
  filePath?: string,
): Effect.Effect<ReadonlyArray<KeyBinding>, never> {
  const resolvedPath = filePath ?? getDefaultKeybindingsPath();

  return Effect.gen(function* () {
    // 1. 读取文件 (ENOENT 静默降级为空数组)
    const text = yield* Effect.tryPromise({
      try: () => fs.readFile(resolvedPath, 'utf8'),
      catch: (err: unknown) => err,
    }).pipe(
      Effect.catchIf(isFileNotFound, () => Effect.succeed(null)),
      Effect.catchAll((err) =>
        Effect.gen(function* () {
          yield* Effect.logError(
            `[keybindings] 读取用户配置失败 (${resolvedPath}): ${errorMessage(err)}`,
          );
          return null;
        }),
      ),
    );

    if (text === null) return [] as ReadonlyArray<KeyBinding>;

    // 2. JSON 解析 (失败 logError + 空数组)
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      yield* Effect.logError(`[keybindings] JSON 解析失败 (${resolvedPath}): ${errorMessage(err)}`);
      return [] as ReadonlyArray<KeyBinding>;
    }

    // 3. Schema 解码 (失败 logError + 空数组)
    const decoded = yield* Schema.decodeUnknown(KeyBindingsConfig)(parsed).pipe(
      Effect.mapError((err) => err),
      Effect.catchAll((err) =>
        Effect.gen(function* () {
          yield* Effect.logError(
            `[keybindings] Schema 解码失败 (${resolvedPath}): ${errorMessage(err)}`,
          );
          return null;
        }),
      ),
    );

    if (decoded === null) return [] as ReadonlyArray<KeyBinding>;
    return decoded.bindings as ReadonlyArray<KeyBinding>;
  });
}

// ============================================================================
// 辅助函数
// ============================================================================

/**
 * 判断错误是否为 "文件不存在" (Node.js ENOENT).
 */
function isFileNotFound(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const e = err as { code?: unknown };
  return e.code === 'ENOENT';
}

/**
 * 从未知错误对象提取消息字符串 (用于 logError).
 */
function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
