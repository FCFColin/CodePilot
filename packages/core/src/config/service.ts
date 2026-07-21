// ConfigManager Service（对应 Python config/_loader.py load_config/validate_config）
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + Layer
import { Context, Effect, Schema, Ref } from 'effect';
import type { Config } from './schema';
import type { CliArgs } from './schema';

/** 配置加载/校验错误（对应 codepilot_foundation.exceptions.ConfigError） */
export class ConfigValidationError extends Schema.TaggedError<ConfigValidationError>()(
  'ConfigValidationError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/** 配置写回文件失败错误（save() / deleteProvider() 写入失败时使用） */
export class ConfigWriteError extends Schema.TaggedError<ConfigWriteError>()(
  'ConfigWriteError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/** 加载选项 */
export interface LoadOptions {
  /** 命令行参数覆盖（最高优先级） */
  readonly cliArgs?: CliArgs;
  /** 显式指定配置文件路径；未指定则按默认路径搜索 */
  readonly configPath?: string;
  /** 是否跳过 .env 文件加载（测试用） */
  readonly skipEnvFile?: boolean;
}

/** 运行时覆盖条目（T1.D.9: set/update 记录） */
export interface ConfigOverride {
  /** 配置键路径（点分隔，如 "provider" / "providers.openai.api_key"） */
  readonly key: string;
  /** 覆盖值 */
  readonly value: unknown;
  /** 覆盖来源（cli / env / runtime / test） */
  readonly source: 'cli' | 'env' | 'runtime' | 'test';
  /** 设置时间戳 */
  readonly setAt: number;
}

/**
 * ConfigOverrideStore — 运行时配置覆盖存储（T1.D.9）。
 *
 * 管理 set/update 写入的运行时覆盖，独立于文件/ENV 配置。
 * ConfigManager.set/update 通过此 Store 记录覆盖，getCurrent 应用覆盖后返回。
 */
export class ConfigOverrideStore extends Context.Tag('ConfigOverrideStore')<
  ConfigOverrideStore,
  {
    /** 记录一条覆盖（同 key 覆盖旧值） */
    readonly set: (
      key: string,
      value: unknown,
      source?: ConfigOverride['source'],
    ) => Effect.Effect<void>;
    /** 批量记录覆盖 */
    readonly setMany: (
      entries: ReadonlyArray<{
        readonly key: string;
        readonly value: unknown;
        readonly source?: ConfigOverride['source'];
      }>,
    ) => Effect.Effect<void>;
    /** 获取所有覆盖（按 setAt 升序） */
    readonly list: () => Effect.Effect<ReadonlyArray<ConfigOverride>>;
    /** 清除所有覆盖 */
    readonly clear: () => Effect.Effect<void>;
    /** 按前缀清除覆盖（如 "providers." 清除所有 provider 覆盖） */
    readonly clearByPrefix: (prefix: string) => Effect.Effect<void>;
  }
>() {}

export class ConfigManager extends Context.Tag('ConfigManager')<
  ConfigManager,
  {
    /**
     * 加载并合并配置。
     * 优先级从高到低：CLI 参数 > 环境变量 > 配置文件(JSON/YAML) > 内置默认值
     * 对应 Python: load_config(args, config_path)
     */
    readonly load: (opts?: LoadOptions) => Effect.Effect<Config, ConfigValidationError>;
    /**
     * fail-fast 校验：provider 必须存在于 providers，且对应 API Key 非空。
     * 对应 Python: validate_config(config)
     */
    readonly validate: (config: Config) => Effect.Effect<void, ConfigValidationError>;
    /** 获取当前已加载配置（load 后可用，未加载则失败） */
    readonly getCurrent: () => Effect.Effect<Config, ConfigValidationError>;
    /**
     * 设置单个配置项（运行时覆盖，T1.D.9）。
     * 覆盖会记录到 ConfigOverrideStore，getCurrent 时应用。
     * key 支持点路径（如 "provider" / "providers.openai.model"）。
     */
    readonly set: (key: string, value: unknown) => Effect.Effect<void, ConfigValidationError>;
    /**
     * 批量更新配置（运行时覆盖，T1.D.9）。
     * 传入部分配置对象，深度合并到当前配置。
     */
    readonly update: (
      partial: Record<string, unknown>,
    ) => Effect.Effect<void, ConfigValidationError>;
    /**
     * 获取所有运行时覆盖列表（T1.D.9）。
     */
    readonly getOverrides: () => Effect.Effect<ReadonlyArray<ConfigOverride>>;
    /**
     * 列出所有配置键（T1.D.9）。
     * 返回顶层键 + 嵌套键（点路径），便于 UI 展示与调试。
     */
    readonly listKeys: () => Effect.Effect<ReadonlyArray<string>>;
    /**
     * 把当前配置（含运行时 override 合并后的最终值）写回 ~/.config/codepilot/config.json，权限 0o600。
     * 仅持久化 user-level 配置文件，不影响 .env / 环境变量 / CLI 参数。
     * 写入内容为 getCurrent() 返回的合并后最终配置（api_key 会以明文写入文件）。
     */
    readonly save: () => Effect.Effect<void, ConfigValidationError | ConfigWriteError>;
    /**
     * 删除指定 provider；若该 provider 是 active 则清空 active；最后调用 save() 写回文件。
     * 仅修改 in-memory override + 写文件，不影响 .env / 环境变量 / CLI 参数来源。
     */
    readonly deleteProvider: (
      id: string,
    ) => Effect.Effect<void, ConfigValidationError | ConfigWriteError>;
  }
>() {}