// settings-merger.ts — P7-6: Settings 5 层合并
//
// 职责:
//   - 加载 5 层配置源并按优先级深度合并
//   - 5 层（低 → 高）: userSettings → projectSettings → localSettings → flagSettings → policySettings
//   - 合并策略: deep merge with customizer
//     · 数组: concat + 去重
//     · 对象: 递归合并
//     · 基本类型: 高优先级覆盖低优先级
//     · null/undefined: 忽略（不覆盖已有值）
//
// 参考实现见本地 docs/reference/langcli（未入库，见 .gitignore）：
//   src/utils/settings/settings.ts (lodash mergeWith + settingsMergeCustomizer)
//   本实现用纯 TypeScript 重写，避免引入 lodash 依赖（AGENTS.md: 不擅自添加依赖）。
import { Effect, Schema } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';

// ============================================================================
// 错误定义（AGENTS.md: 使用 Schema.TaggedError）
// ============================================================================

/** Settings 加载/合并错误 */
export class SettingsMergeError extends Schema.TaggedError<SettingsMergeError>()(
  'SettingsMergeError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

// ============================================================================
// 类型定义
// ============================================================================

/** 设置来源标识（5 层） */
export type SettingSource =
  'userSettings' | 'projectSettings' | 'localSettings' | 'flagSettings' | 'policySettings';

/**
 * 设置层：单一来源 + 优先级 + 数据。
 * priority 数字越大优先级越高（高优先级覆盖低优先级）。
 */
export interface SettingsLayer {
  readonly source: SettingSource;
  readonly priority: number;
  readonly data: Readonly<Record<string, unknown>>;
}

/**
 * 默认 5 层优先级（低 → 高）。
 * 与 langcli SETTING_SOURCES 顺序一致：user < project < local < flag < policy。
 */
export const SETTINGS_PRIORITY: Readonly<Record<SettingSource, number>> = {
  userSettings: 1,
  projectSettings: 2,
  localSettings: 3,
  flagSettings: 4,
  policySettings: 5,
} as const;

/** 5 层默认文件路径配置 */
export interface SettingsPaths {
  /** ~/.codepilot/settings.json */
  readonly userSettings: string;
  /** .codepilot/settings.json (项目根) */
  readonly projectSettings: string;
  /** .codepilot/settings.local.json (gitignored) */
  readonly localSettings: string;
  /** managed-settings.json (策略层) */
  readonly policySettings: string;
}

/** 构造默认路径（cwd 可注入，便于测试） */
export const DEFAULT_SETTINGS_PATHS = (cwd: string = process.cwd()): SettingsPaths => ({
  userSettings: nodePath.join(nodeOs.homedir(), '.codepilot', 'settings.json'),
  projectSettings: nodePath.join(cwd, '.codepilot', 'settings.json'),
  localSettings: nodePath.join(cwd, '.codepilot', 'settings.local.json'),
  policySettings: nodePath.join(cwd, 'managed-settings.json'),
});

// ============================================================================
// 内部辅助：文件读取
// ============================================================================

const isENOENT = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code: string }).code === 'ENOENT';

// ============================================================================
// 加载单层设置
// ============================================================================

/**
 * 加载单个 JSON 设置文件为 SettingsLayer。
 * - 文件不存在或为空 → 返回 null（调用方决定是否跳过）
 * - JSON 解析失败 / IO 错误 → SettingsMergeError
 */
export const loadSettingsLayer = (
  filePath: string,
  source: SettingSource,
  priority: number,
): Effect.Effect<SettingsLayer | null, SettingsMergeError> =>
  Effect.tryPromise({
    try: async () => {
      try {
        const content = await nodeFs.readFile(filePath, 'utf-8');
        if (content.trim() === '') return null;
        const data = JSON.parse(content) as Record<string, unknown>;
        return { source, priority, data } as SettingsLayer;
      } catch (e) {
        // ENOENT 视为该层缺失，不报错
        if (isENOENT(e)) return null;
        throw e;
      }
    },
    catch: (e) => new SettingsMergeError({ message: `加载设置文件失败: ${filePath}`, cause: e }),
  });

// ============================================================================
// 深度合并（deep merge with customizer）
// ============================================================================

/**
 * 数组去重合并：concat 后去重。
 * - 基本类型按值去重
 * - 对象按 JSON 序列化去重（顺序敏感，但足够覆盖配置场景）
 */
const mergeArrays = <T>(target: readonly T[], source: readonly T[]): T[] => {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of [...target, ...source]) {
    const key = typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(item);
    }
  }
  return result;
};

/**
 * 自定义合并器（对应 langcli settingsMergeCustomizer）。
 * 返回 undefined 表示交由默认深度合并处理。
 *
 * - 两方均为数组 → concat + 去重
 * - source 值为 null/undefined → 返回 target 值（不覆盖）
 */
const customizer = (targetValue: unknown, sourceValue: unknown): unknown | undefined => {
  // null/undefined 不覆盖（保留 target 值）
  if (sourceValue === null || sourceValue === undefined) {
    return targetValue;
  }
  // 数组：concat + 去重
  if (Array.isArray(targetValue) && Array.isArray(sourceValue)) {
    return mergeArrays(targetValue, sourceValue);
  }
  // 其他情况：返回 undefined 交由默认深度合并
  return undefined;
};

/**
 * 深度合并两个对象（target 为基底，source 覆盖）。
 * 内部使用 customizer 控制数组/null/undefined 行为。
 */
const deepMergeTwo = (
  target: Readonly<Record<string, unknown>>,
  source: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...target };
  for (const [key, sourceValue] of Object.entries(source)) {
    // null/undefined 忽略（不覆盖）
    if (sourceValue === null || sourceValue === undefined) continue;
    const targetValue = result[key];
    // 先咨询 customizer
    const custom = customizer(targetValue, sourceValue);
    if (custom !== undefined) {
      result[key] = custom;
      continue;
    }
    // 两方均为纯对象 → 递归合并
    if (
      targetValue &&
      typeof targetValue === 'object' &&
      !Array.isArray(targetValue) &&
      sourceValue &&
      typeof sourceValue === 'object' &&
      !Array.isArray(sourceValue)
    ) {
      result[key] = deepMergeTwo(
        targetValue as Record<string, unknown>,
        sourceValue as Record<string, unknown>,
      );
    } else {
      // 基本类型：source 覆盖 target
      result[key] = sourceValue;
    }
  }
  return result;
};

/**
 * 合并多层设置。
 * 按 priority 升序合并（低优先级先入，高优先级覆盖）。
 */
export const mergeSettings = (layers: ReadonlyArray<SettingsLayer>): Record<string, unknown> => {
  // 按 priority 升序排序（低 → 高），保证高优先级最后合并、最终覆盖
  const sorted = [...layers].sort((a, b) => a.priority - b.priority);
  let merged: Record<string, unknown> = {};
  for (const layer of sorted) {
    merged = deepMergeTwo(merged, layer.data as Record<string, unknown>);
  }
  return merged;
};

// ============================================================================
// resolveSettings：加载 5 层并合并
// ============================================================================

/** resolveSettings 选项 */
export interface ResolveSettingsOptions {
  /** 覆盖默认文件路径 */
  readonly paths?: Partial<SettingsPaths>;
  /**
   * --settings CLI 参数：可为文件路径（string）或内联 JSON 对象。
   * 优先级高于 paths.flagSettings（若同时提供）。
   */
  readonly flagSettings?: string | Record<string, unknown>;
  /** 自定义工作目录（默认 process.cwd()） */
  readonly cwd?: string;
}

/** resolveSettings 返回结果 */
export interface ResolvedSettings {
  /** 合并后的最终设置 */
  readonly settings: Record<string, unknown>;
  /** 实际加载到的层（按 priority 升序，便于溯源） */
  readonly sources: ReadonlyArray<SettingsLayer>;
}

/**
 * 加载 5 层设置并按优先级合并。
 *
 * 优先级从高到低（高优先级覆盖低优先级）:
 *   1. policySettings (managed-settings.json)        — 最高
 *   2. flagSettings  (--settings CLI 参数)
 *   3. localSettings (.codepilot/settings.local.json)
 *   4. projectSettings (.codepilot/settings.json)
 *   5. userSettings  (~/.codepilot/settings.json)    — 最低
 *
 * 缺失的层（文件不存在/为空）自动跳过，不报错。
 */
export const resolveSettings = (
  opts?: ResolveSettingsOptions,
): Effect.Effect<ResolvedSettings, SettingsMergeError> =>
  Effect.gen(function* () {
    const cwd = opts?.cwd ?? process.cwd();
    const defaultPaths = DEFAULT_SETTINGS_PATHS(cwd);
    const paths: SettingsPaths = { ...defaultPaths, ...opts?.paths };

    const layers: SettingsLayer[] = [];

    // 并行加载文件层（user/project/local/policy），减少 IO 等待
    const [userLayer, projectLayer, localLayer, policyLayer] = yield* Effect.all([
      loadSettingsLayer(paths.userSettings, 'userSettings', SETTINGS_PRIORITY.userSettings),
      loadSettingsLayer(
        paths.projectSettings,
        'projectSettings',
        SETTINGS_PRIORITY.projectSettings,
      ),
      loadSettingsLayer(paths.localSettings, 'localSettings', SETTINGS_PRIORITY.localSettings),
      loadSettingsLayer(paths.policySettings, 'policySettings', SETTINGS_PRIORITY.policySettings),
    ]);

    if (userLayer) layers.push(userLayer);
    if (projectLayer) layers.push(projectLayer);
    if (localLayer) layers.push(localLayer);
    if (policyLayer) layers.push(policyLayer);

    // flagSettings: 路径或内联对象
    const flag = opts?.flagSettings;
    if (flag !== undefined) {
      if (typeof flag === 'string') {
        const flagLayer = yield* loadSettingsLayer(
          flag,
          'flagSettings',
          SETTINGS_PRIORITY.flagSettings,
        );
        if (flagLayer) layers.push(flagLayer);
      } else {
        // 内联对象直接构造层
        layers.push({
          source: 'flagSettings',
          priority: SETTINGS_PRIORITY.flagSettings,
          data: flag,
        });
      }
    }

    const settings = mergeSettings(layers);
    // 返回 sources 时按 priority 升序（便于溯源：低 → 高）
    const sortedSources = [...layers].sort((a, b) => a.priority - b.priority);
    return { settings, sources: sortedSources };
  });
