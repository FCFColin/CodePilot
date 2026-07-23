// ConfigManagerLive Layer 实现
// 全盘 Effect-TS（ADR-024）：Layer.succeed + Effect.tryPromise 包裹 Node fs
//
// codebase-slim-v3 Phase 6 Task 6.1: 配置加载管线（parse/merge/load 全部 helper + loadConfig
// + validateConfig）已拆至 ./layer-loader。本文件仅保留 ConfigOverrideStoreLive + ConfigManagerLive
// + 运行时 override 辅助（applyOverrideToConfig / flattenKeys）。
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
import { Config, type CliArgs } from './schema';
import { loadConfig, validateConfig } from './layer-loader';

// ============================================================================
// 运行时 override 辅助（仅 ConfigManagerLive 内部使用）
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
