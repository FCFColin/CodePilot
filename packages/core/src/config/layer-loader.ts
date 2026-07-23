// 配置加载管线 — 从 layer.ts 拆出（codebase-slim-v3 Phase 6 Task 6.1）。
//
// 职责：将原始输入（文件 / 环境变量 / CLI 参数）变换为已校验的 Config 对象。
// 流程：.env → 配置文件 → 环境变量覆盖 → CLI 参数覆盖 → Schema 解码 → 业务校验。
//
// 导出：loadConfig（主入口）、validateConfig（被 ConfigManagerLive.validate 复用）。
// 其余 helper 为模块内部实现细节。
import { Effect, Schema } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import { ConfigValidationError } from './service';
import { Config, getSecretValue } from './schema';
import {
  ENV_PREFIX,
  ENV_NESTED_DELIMITER,
  DEFAULT_ENV_FILE,
  LOCAL_CONFIG_FILE,
  type CliArgs,
} from './schema';

// ============================================================================
// 内部辅助：文件读取
// ============================================================================

const isENOENT = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code: string }).code === 'ENOENT';

const readFileIfExists = (filePath: string) =>
  Effect.tryPromise({
    try: async () => {
      try {
        return await nodeFs.readFile(filePath, 'utf-8');
      } catch (e) {
        if (isENOENT(e)) return '';
        throw e;
      }
    },
    catch: (e) => new ConfigValidationError({ message: `读取文件失败: ${filePath}`, cause: e }),
  });

// ============================================================================
// .env 文件解析（对应 _env_loader.py load_env_file_into_os_environ）
// ============================================================================

const parseEnvFile = (content: string): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key && value) result[key] = value;
  }
  return result;
};

// ============================================================================
// 配置文件解析（JSON 原生；YAML 动态 import，缺失则跳过）
// ============================================================================

const parseConfigFile = (
  content: string,
  filename: string,
): Effect.Effect<Record<string, unknown>, ConfigValidationError> =>
  Effect.tryPromise({
    try: async () => {
      if (filename.endsWith('.json')) return JSON.parse(content) as Record<string, unknown>;
      if (filename.endsWith('.yml') || filename.endsWith('.yaml')) {
        // 动态 import (T2.J.1): yaml 为可选依赖, 缺失则跳过 (返回空对象)
        // eslint-disable-next-line @typescript-eslint/no-dynamic-import
        let yamlMod: { parse: (s: string) => unknown } | null;
        try {
          yamlMod = await (Function('return import("yaml")')() as Promise<{
            parse: (s: string) => unknown;
          }>);
        } catch {
          yamlMod = null;
        }
        if (yamlMod === null) return {} as Record<string, unknown>;
        const parsed = (yamlMod as { parse: (s: string) => unknown }).parse(content);
        return (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
      }
      return {} as Record<string, unknown>;
    },
    catch: (e) => new ConfigValidationError({ message: `解析配置文件失败: ${filename}`, cause: e }),
  });

/** 环境变量替换 ${ENV_VAR} */
const ENV_VAR_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const substituteEnvVars = (
  value: unknown,
  env: Record<string, string | undefined> = process.env,
): unknown => {
  if (typeof value === 'string') return value.replace(ENV_VAR_RE, (_, n: string) => env[n] ?? '');
  if (Array.isArray(value)) return value.map((v) => substituteEnvVars(v, env));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = substituteEnvVars(v, env);
    return out;
  }
  return value;
};

/** 深度合并（override 覆盖 base，对应 _yaml_loader.py _deep_merge） */
const deepMerge = (
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const bv = result[key];
    if (
      bv &&
      typeof bv === 'object' &&
      !Array.isArray(bv) &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      result[key] = deepMerge(bv as Record<string, unknown>, value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }
  return result;
};

// ============================================================================
// 环境变量覆盖（CODEPILOT_ 前缀 + 嵌套 __ 路径）
// ============================================================================

const setNestedPath = (obj: Record<string, unknown>, path: string[], value: string): void => {
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    const next = cur[k];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[path[path.length - 1]] = value;
};

const isEnvVarSet = (
  fieldPath: string[],
  env: Record<string, string | undefined> = process.env,
): boolean => ENV_PREFIX + fieldPath.map((p) => p.toUpperCase()).join(ENV_NESTED_DELIMITER) in env;

/** 将 CODEPILOT_* 环境变量应用到配置对象（嵌套 __ 分隔符） */
const applyEnvVars = (
  config: Record<string, unknown>,
  env: Record<string, string | undefined> = process.env,
): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...config };
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(ENV_PREFIX) || value === undefined) continue;
    const rest = key.slice(ENV_PREFIX.length);
    if (!rest) continue;
    const path = rest.toLowerCase().split(ENV_NESTED_DELIMITER);
    setNestedPath(result, path, value);
  }
  return result;
};

// ============================================================================
// YAML 合并（跳过环境变量已覆盖的字段，对应 _merge_yaml_into_config）
// ============================================================================

const mergeYamlField = (
  base: Record<string, unknown>,
  yamlData: Record<string, unknown>,
  path: string[],
  env: Record<string, string | undefined> = process.env,
): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(yamlData)) {
    const currentPath = [...path, key];
    if (isEnvVarSet(currentPath, env)) continue;
    if (key === 'api_key' && `${ENV_PREFIX}API_KEY` in env) continue;
    const bv = result[key];
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      bv &&
      typeof bv === 'object' &&
      !Array.isArray(bv)
    ) {
      result[key] = mergeYamlField(
        bv as Record<string, unknown>,
        value as Record<string, unknown>,
        currentPath,
        env,
      );
    } else {
      result[key] = value;
    }
  }
  return result;
};

// ============================================================================
// CLI 参数覆盖（对应 _overrides.py apply_cli_args）
// ============================================================================

const applyCliArgs = (config: Record<string, unknown>, args: CliArgs): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...config };
  let providers = (result.providers as Record<string, Record<string, unknown>> | undefined) ?? {};

  if (args.provider) result.provider = args.provider;
  const currentProvider = (result.provider as string) ?? '';

  if (args.model && currentProvider && currentProvider in providers) {
    providers = {
      ...providers,
      [currentProvider]: { ...providers[currentProvider], model: args.model },
    };
    result.providers = providers;
  }
  if (args.api_key && currentProvider && currentProvider in providers) {
    providers = {
      ...providers,
      [currentProvider]: { ...providers[currentProvider], api_key: args.api_key },
    };
    result.providers = providers;
  }
  if (args.workspace) {
    result.security = {
      ...(result.security as Record<string, unknown>),
      workspace_root: args.workspace,
    };
  }
  if (args.no_approve) {
    result.security = { ...(result.security as Record<string, unknown>), require_approval_for: [] };
  }
  if (args.no_auto_commit) {
    result.git = { ...(result.git as Record<string, unknown>), auto_commit: false };
  }
  return result;
};

/** 应用 CODEPILOT_API_KEY 便捷变量 */
const applyCodepilotApiKey = (
  config: Record<string, unknown>,
  env: Record<string, string | undefined> = process.env,
): Record<string, unknown> => {
  const apiKey = env[`${ENV_PREFIX}API_KEY`];
  if (!apiKey) return config;
  const provider = config.provider as string | undefined;
  const providers = (config.providers as Record<string, Record<string, unknown>> | undefined) ?? {};
  if (!provider || !(provider in providers)) return config;
  return {
    ...config,
    providers: { ...providers, [provider]: { ...providers[provider], api_key: apiKey } },
  };
};

/** workspace_root 解析为绝对路径（对应 _overrides.py resolve_workspace_root） */
const resolveWorkspaceRoot = (config: Record<string, unknown>): Record<string, unknown> => {
  const security = (config.security as Record<string, unknown> | undefined) ?? {};
  const raw = (security.workspace_root as string | undefined) ?? '.';
  const resolved = nodePath.resolve(raw);
  if (resolved !== raw) {
    return { ...config, security: { ...security, workspace_root: resolved } };
  }
  return config;
};

// ============================================================================
// 校验（对应 _loader.py validate_config）
// ============================================================================

export const validateConfig = (config: Config): Effect.Effect<void, ConfigValidationError> =>
  Effect.gen(function* () {
    if (!config.provider) {
      return;
    }
    if (!(config.provider! in config.providers!)) {
      yield* Effect.fail(
        new ConfigValidationError({
          message: `无效的 provider: ${config.provider!}，可选值: ${Object.keys(config.providers!).join(', ')}`,
        }),
      );
    }
    const apiKey = getSecretValue(config.providers![config.provider!]?.api_key);
    if (!apiKey) {
      yield* Effect.fail(
        new ConfigValidationError({
          message: `Provider '${config.provider}' 缺少 API Key，请设置 CODEPILOT_API_KEY 环境变量或在配置文件中配置`,
        }),
      );
    }
  });

// ============================================================================
// 加载主流程
// ============================================================================

export const loadConfig = (opts?: {
  readonly cliArgs?: CliArgs;
  readonly configPath?: string;
  readonly skipEnvFile?: boolean;
}): Effect.Effect<Config, ConfigValidationError> =>
  Effect.gen(function* () {
    // 1. 加载 .env 文件变量（不修改 process.env）
    let fileEnv: Record<string, string> = {};
    if (!opts?.skipEnvFile) {
      const envContent = yield* readFileIfExists(DEFAULT_ENV_FILE);
      if (envContent) fileEnv = parseEnvFile(envContent);
    }
    // 合并环境：fileEnv 为默认值，process.env 优先覆盖
    const mergedEnv: Record<string, string | undefined> = { ...fileEnv, ...process.env };

    // 2. 加载配置文件（用户级 + 本地级，深度合并）
    const localPath = opts?.configPath ?? LOCAL_CONFIG_FILE.replace('.yml', '.json');
    const [userContent, localContent] = yield* Effect.all([
      opts?.skipEnvFile ? Effect.succeed(null) : readFileIfExists(nodePath.join(nodeOs.homedir(), '.config', 'codepilot', 'config.json')),
      readFileIfExists(localPath),
    ]);
    let fileData: Record<string, unknown> = {};
    if (userContent) fileData = deepMerge(fileData, yield* parseConfigFile(userContent, '(user config)'));
    if (localContent)
      fileData = deepMerge(fileData, yield* parseConfigFile(localContent, localPath));
    fileData = substituteEnvVars(fileData, mergedEnv) as Record<string, unknown>;

    // 3. 构造 encoded 形式的默认配置对象（plain objects，无类实例）
    const decodedDefaults = Schema.decodeUnknownSync(Config)({});
    const defaults = Schema.encodeSync(Config)(decodedDefaults) as Record<string, unknown>;

    // 4. 合并配置文件（跳过环境变量已覆盖字段）
    let merged: Record<string, unknown> = mergeYamlField(defaults, fileData, [], mergedEnv);

    // 5. 应用环境变量（CODEPILOT_* 前缀，嵌套 __ 分隔）
    merged = applyEnvVars(merged, mergedEnv);

    // 6. 应用 CODEPILOT_API_KEY 便捷变量
    merged = applyCodepilotApiKey(merged, mergedEnv);

    // 7. 应用 CLI 参数（最高优先级）
    if (opts?.cliArgs) merged = applyCliArgs(merged, opts.cliArgs);

    // 8. 解析 workspace_root 为绝对路径
    merged = resolveWorkspaceRoot(merged);

    // 9. Schema 解码校验（一次性decode）
    const config = yield* Effect.tryPromise({
      try: async () => Schema.decodeUnknownSync(Config)(merged),
      catch: (e) =>
        new ConfigValidationError({
          message: `配置校验失败: ${String(e)}`.slice(0, 500),
          cause: e,
        }),
    });

    // 10. fail-fast 业务校验
    yield* validateConfig(config);

    return config;
  });
