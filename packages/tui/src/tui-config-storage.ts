// tui-config-storage.ts — TuiConfig 持久化 (Task P3-10)
//
// 设计:
// - 持久化路径: ~/.codepilot/tui-config.json (跨平台 os.homedir())
// - 仅持久化数据字段 (mouse / leader_timeout); keybinds.gather 为函数, 不序列化
// - 加载策略: 文件不存在 → 默认配置; JSON 损坏 / 形状无效 → 默认配置 + logWarning
// - 写入策略: mkdir recursive + writeFile (失败降级为 logWarning, 不阻断 update)
// - 错误通道: never (所有失败均降级, 不阻断 TUI 启动/运行)
//
// 参考: packages/tui/src/keybindings/loadUserBindings.ts (同类 JSON 配置加载模式)

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Effect } from 'effect';
import { DEFAULT_TUI_CONFIG, type TuiConfig } from './components/context';

// ============================================================================
// 可持久化形状 (排除函数字段)
// ============================================================================

/**
 * TuiConfig 中可序列化的数据字段子集.
 *
 * 注: `keybinds.gather` 是函数, 无法 JSON 序列化, 故不纳入持久化范围;
 * 加载时始终使用 `DEFAULT_TUI_CONFIG.keybinds`.
 */
export interface PersistedTuiConfig {
  readonly mouse: boolean;
  readonly leader_timeout: number;
}

/** 从完整 TuiConfig 提取可持久化字段 (排除 keybinds 函数). */
function toPersisted(config: TuiConfig): PersistedTuiConfig {
  return { mouse: config.mouse, leader_timeout: config.leader_timeout };
}

/** 运行时类型守卫: 验证未知值是否符合 PersistedTuiConfig 形状. */
function isPersistedTuiConfig(v: unknown): v is PersistedTuiConfig {
  if (v === null || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.mouse === 'boolean' && typeof o.leader_timeout === 'number';
}

// ============================================================================
// 路径
// ============================================================================

/**
 * 默认配置文件路径: `~/.codepilot/tui-config.json`
 *
 * 跨平台兼容: 使用 `os.homedir()` (Windows 下 `process.env.HOME` 不存在).
 */
export function getDefaultTuiConfigPath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, '.codepilot', 'tui-config.json');
}

// ============================================================================
// 加载
// ============================================================================

/**
 * 从磁盘加载 TuiConfig.
 *
 * 行为:
 * - 文件不存在 (ENOENT) → 静默返回默认配置
 * - 读取失败 (其他 IO) → logWarning + 默认配置
 * - JSON 解析失败 → logWarning + 默认配置
 * - 形状验证失败 → logWarning + 默认配置
 * - 成功 → 合并默认 keybinds 函数 + 持久化数据字段
 *
 * @param filePath 可选自定义路径 (测试用), 默认 `~/.codepilot/tui-config.json`
 * @returns `Effect<TuiConfig, never>` — 错误通道为 never (全部降级为默认配置)
 */
export function loadTuiConfig(filePath?: string): Effect.Effect<TuiConfig, never> {
  const resolvedPath = filePath ?? getDefaultTuiConfigPath();

  return Effect.gen(function* () {
    // 1. 读取文件 (ENOENT 静默降级为默认配置)
    const text = yield* Effect.tryPromise({
      try: () => fs.readFile(resolvedPath, 'utf8'),
      catch: (err: unknown) => err,
    }).pipe(
      Effect.catchIf(isFileNotFound, () => Effect.succeed(null)),
      Effect.catchAll((err) =>
        Effect.gen(function* () {
          yield* Effect.logWarning(
            `[tui-config] 读取配置失败 (${resolvedPath}): ${errorMessage(err)}, 使用默认配置`,
          );
          return null;
        }),
      ),
    );

    if (text === null) return { ...DEFAULT_TUI_CONFIG };

    // 2. JSON 解析 (失败 logWarning + 默认配置)
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      yield* Effect.logWarning(
        `[tui-config] JSON 解析失败 (${resolvedPath}): ${errorMessage(err)}, 使用默认配置`,
      );
      return { ...DEFAULT_TUI_CONFIG };
    }

    // 3. 形状验证 (失败 logWarning + 默认配置)
    if (!isPersistedTuiConfig(parsed)) {
      yield* Effect.logWarning(`[tui-config] 配置形状无效 (${resolvedPath}), 使用默认配置`);
      return { ...DEFAULT_TUI_CONFIG };
    }

    // 4. 合并: 保留默认 keybinds 函数, 覆盖数据字段
    return {
      ...DEFAULT_TUI_CONFIG,
      mouse: parsed.mouse,
      leader_timeout: parsed.leader_timeout,
    };
  });
}

// ============================================================================
// 保存
// ============================================================================

/**
 * 将 TuiConfig 持久化到磁盘.
 *
 * 行为:
 * - 仅写入数据字段 (mouse / leader_timeout), 排除 keybinds 函数
 * - 自动创建父目录 (`~/.codepilot/`, recursive mkdir)
 * - 写入失败 → logWarning (不抛错, 不阻断 update 调用)
 *
 * @param config 完整 TuiConfig (函数字段会被过滤)
 * @param filePath 可选自定义路径 (测试用), 默认 `~/.codepilot/tui-config.json`
 * @returns `Effect<void, never>` — 错误通道为 never (写入失败仅 logWarning)
 */
export function saveTuiConfig(config: TuiConfig, filePath?: string): Effect.Effect<void, never> {
  const resolvedPath = filePath ?? getDefaultTuiConfigPath();
  const text = JSON.stringify(toPersisted(config), null, 2);

  return Effect.tryPromise({
    try: async () => {
      await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
      await fs.writeFile(resolvedPath, text, 'utf8');
    },
    catch: (err: unknown) => err,
  }).pipe(
    Effect.catchAll((err) =>
      Effect.gen(function* () {
        yield* Effect.logWarning(
          `[tui-config] 写入配置失败 (${resolvedPath}): ${errorMessage(err)}`,
        );
      }),
    ),
  );
}

// ============================================================================
// 辅助函数
// ============================================================================

/** 判断错误是否为 Node.js ENOENT (文件不存在). */
function isFileNotFound(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const e = err as { code?: unknown };
  return e.code === 'ENOENT';
}

/** 从未知错误对象提取消息字符串 (用于日志). */
function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
