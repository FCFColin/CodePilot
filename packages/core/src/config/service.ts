// ConfigManager Service（对应 Python config/_loader.py load_config/validate_config）
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + Layer
import { Context, Effect, Data } from "effect"
import type { Config } from "./schema"
import type { CliArgs } from "./types"

/** 配置加载/校验错误（对应 codepilot_foundation.exceptions.ConfigError） */
export class ConfigValidationError extends Data.TaggedError("ConfigValidationError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

/** 加载选项 */
export interface LoadOptions {
  /** 命令行参数覆盖（最高优先级） */
  readonly cliArgs?: CliArgs
  /** 显式指定配置文件路径；未指定则按默认路径搜索 */
  readonly configPath?: string
  /** 是否跳过 .env 文件加载（测试用） */
  readonly skipEnvFile?: boolean
}

export class ConfigManager extends Context.Tag("ConfigManager")<
  ConfigManager,
  {
    /**
     * 加载并合并配置。
     * 优先级从高到低：CLI 参数 > 环境变量 > 配置文件(JSON/YAML) > 内置默认值
     * 对应 Python: load_config(args, config_path)
     */
    readonly load: (opts?: LoadOptions) => Effect.Effect<Config, ConfigValidationError>
    /**
     * fail-fast 校验：provider 必须存在于 providers，且对应 API Key 非空。
     * 对应 Python: validate_config(config)
     */
    readonly validate: (config: Config) => Effect.Effect<void, ConfigValidationError>
    /** 获取当前已加载配置（load 后可用，未加载则失败） */
    readonly getCurrent: () => Effect.Effect<Config, ConfigValidationError>
  }
>() {}