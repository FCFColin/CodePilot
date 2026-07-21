// ConfigManagerLive Layer 实现
// 全盘 Effect-TS（ADR-024）：Layer.succeed + Effect.tryPromise 包裹 Node fs
import { Effect, Layer, Ref, Schema } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import {
  ConfigManager,
  ConfigOverrideStore,
  ConfigValidationError,
  ConfigWriteError,
  type ConfigOverride,
} from './service';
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

/** 环境变量替换 ${ENV_VAR}（对应 _yaml_loader.py substitute_env_vars） */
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
// 环境变量覆盖（对应 Pydantic BaseSettings env_prefix=CODEPILOT_ + 嵌套 __）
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

/** 应用 CODEPILOT_API_KEY 便捷变量（对应 _overrides.py apply_codepilot_api_key） */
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

const validateConfig = (config: Config): Effect.Effect<void, ConfigValidationError> =>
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
// ============================================================================

/** 将点路径（如 "providers.openai.model"）应用到配置对象，返回新对象 */
const applyOverrideToConfig = (
  config: Record<string, unknown>,
  key: string,
  value: unknown,
): Record<string, unknown> => {
  const parts = key.split('.');
  const result: Record<string, unknown> = { ...config };
  let cur: Record<string, unknown> = result;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    const next = cur[k];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
  return result;
};

/** 扁平化配置对象为点路径键列表（T1.D.9: listKeys） */
const flattenKeys = (obj: unknown, prefix = ''): string[] => {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return [];
  const result: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    result.push(path);
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      result.push(...flattenKeys(v, path));
    }
  }
  return result;
};

// ============================================================================
// 加载主流程（对应 _loader.py load_config）
// ============================================================================

const loadConfig = (opts?: {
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

// ============================================================================
// ConfigOverrideStoreLive — 运行时覆盖存储实现（T1.D.9）
// ============================================================================

export const ConfigOverrideStoreLive = Layer.effect(
  ConfigOverrideStore,
  Effect.gen(function* () {
    const ref = yield* Ref.make<ConfigOverride[]>([]);
    return ConfigOverrideStore.of({
      set: (key, value, source = 'runtime') =>
        Ref.update(ref, (list) => {
          const filtered = list.filter((o) => o.key !== key);
          return [...filtered, { key, value, source, setAt: Date.now() }];
        }),
      setMany: (entries) =>
        Ref.update(ref, (list) => {
          let next = list;
          for (const e of entries) {
            next = next.filter((o) => o.key !== e.key);
            next = [
              ...next,
              { key: e.key, value: e.value, source: e.source ?? 'runtime', setAt: Date.now() },
            ];
          }
          return next;
        }),
      list: () =>
        Ref.get(ref).pipe(Effect.map((list) => [...list].sort((a, b) => a.setAt - b.setAt))),
      clear: () => Ref.set(ref, []),
      clearByPrefix: (prefix) =>
        Ref.update(ref, (list) => list.filter((o) => !o.key.startsWith(prefix))),
    });
  }),
);

// ============================================================================
// ConfigManagerLive Layer（T1.D.9: 增加 set/update/getOverrides/listKeys）
// Task 6: 增加 save() / deleteProvider(id) 持久化能力
// ============================================================================

export const ConfigManagerLive = Layer.effect(
  ConfigManager,
  Effect.gen(function* () {
    const overrideStore = yield* ConfigOverrideStore;
    const currentConfigRef = yield* Ref.make<Config | null>(null);

    // 内部辅助：获取当前合并后的最终配置（应用 override 后）
    // getCurrent / save / deleteProvider 共享此逻辑
    const getCurrentConfig = (): Effect.Effect<Config, ConfigValidationError> =>
      Ref.get(currentConfigRef).pipe(
        Effect.flatMap((config) => {
          if (config === null) {
            return Effect.fail(
              new ConfigValidationError({ message: '配置尚未加载，请先调用 load()' }),
            );
          }
          return overrideStore.list().pipe(
            Effect.map((overrides) => {
              if (overrides.length === 0) return config;
              // 先encode为plain objects，应用overrides，再decode回来
              const encoded = Schema.encodeSync(Config)(config) as Record<string, unknown>;
              let merged = encoded;
              for (const o of overrides) {
                merged = applyOverrideToConfig(merged, o.key, o.value);
              }
              return Schema.decodeUnknownSync(Config)(merged);
            }),
          );
        }),
      );

    // 内部辅助：写回 user-level 配置文件（权限 0o600，对应 ~/.config/codepilot/config.json）
    // save() / deleteProvider() 共享此逻辑
    const writeUserConfig = (config: Config): Effect.Effect<void, ConfigWriteError> =>
      Effect.tryPromise({
        try: async () => {
          const configPath = nodePath.join(
            nodeOs.homedir(),
            '.config',
            'codepilot',
            'config.json',
          );
          // encode 为 plain objects（SafeSecret → 字符串），再 stringify 写回
          const encoded = Schema.encodeSync(Config)(config) as Record<string, unknown>;
          const json = JSON.stringify(encoded, null, 2);
          await nodeFs.mkdir(nodePath.dirname(configPath), { recursive: true });
          await nodeFs.writeFile(configPath, json, { mode: 0o600 });
        },
        catch: (e) =>
          new ConfigWriteError({
            message: `写入配置文件失败: ${String(e).slice(0, 500)}`,
            cause: e,
          }),
      });

    return ConfigManager.of({
      load: (opts?: {
        readonly cliArgs?: CliArgs;
        readonly configPath?: string;
        readonly skipEnvFile?: boolean;
      }) =>
        Effect.gen(function* () {
          const config = yield* loadConfig(opts);
          yield* Ref.set(currentConfigRef, config);
          return config;
        }),
      validate: (config: Config) => validateConfig(config),
      getCurrent: () => getCurrentConfig(),
      set: (key, value) =>
        Effect.gen(function* () {
          const config = yield* Ref.get(currentConfigRef);
          if (config === null) {
            return yield* Effect.fail(
              new ConfigValidationError({ message: '配置尚未加载，请先调用 load()' }),
            );
          }
          yield* overrideStore.set(key, value, 'runtime');
        }),
      update: (partial) =>
        Effect.gen(function* () {
          const config = yield* Ref.get(currentConfigRef);
          if (config === null) {
            return yield* Effect.fail(
              new ConfigValidationError({ message: '配置尚未加载，请先调用 load()' }),
            );
          }
          // 将 partial 扁平化为点路径键，批量写入 overrideStore
          const entries = flattenKeys(partial).map((key) => {
            const parts = key.split('.');
            let v: unknown = partial;
            for (const p of parts) v = (v as Record<string, unknown>)?.[p];
            return { key, value: v, source: 'runtime' as const };
          });
          yield* overrideStore.setMany(entries);
        }),
      getOverrides: () => overrideStore.list().pipe(Effect.map((list) => [...list])),
      listKeys: () =>
        Ref.get(currentConfigRef).pipe(
          Effect.flatMap((config) => {
            if (config === null) {
              return Effect.fail(
                new ConfigValidationError({ message: '配置尚未加载，请先调用 load()' }),
              );
            }
            return Effect.succeed(
              flattenKeys(config as unknown as Record<string, unknown>) as ReadonlyArray<string>,
            );
          }),
        ) as Effect.Effect<ReadonlyArray<string>, never, never>,
      // Task 6: 把当前配置（含 override 合并后的最终值）写回 user-level 配置文件
      save: () =>
        Effect.gen(function* () {
          const config = yield* getCurrentConfig();
          yield* writeUserConfig(config);
        }),
      // Task 6: 删除指定 provider；若 active 则清空；最后调用 save() 写回文件
      deleteProvider: (id: string) =>
        Effect.gen(function* () {
          const config = yield* getCurrentConfig();
          const providers = (config.providers ?? {}) as Record<string, unknown>;
          if (!(id in providers)) {
            // provider 不存在；幂等无操作（不写文件，避免无意义 IO）
            return;
          }
          const newProviders = Object.fromEntries(
            Object.entries(providers).filter(([k]) => k !== id),
          );
          yield* overrideStore.setMany([
            { key: 'providers', value: newProviders, source: 'runtime' },
          ]);
          // 若 active provider 被删除，清空 active
          if (config.provider === id) {
            yield* overrideStore.set('provider', '', 'runtime');
          }
          // 重新读取合并后的 config 并写回文件
          const finalConfig = yield* getCurrentConfig();
          yield* writeUserConfig(finalConfig);
        }),
    });
  }),
);