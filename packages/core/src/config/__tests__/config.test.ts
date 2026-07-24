import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer, Schema } from 'effect';
import * as nodeUtil from 'node:util';
import * as nodeFs from 'node:fs/promises';
import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  Config,
  ProviderConfig,
  SecurityConfig,
  SafeSecret,
  SecretBranded,
  makeSecretStr,
  makeSecretBranded,
  getSecretValue,
} from '../schema';
import { ConfigManager, ConfigValidationError } from '../service';
import { ConfigManagerLive, ConfigOverrideStoreLive } from '../layer';
import type { CliArgs } from '../types';

const ConfigManagerFullLive = Layer.provide(ConfigManagerLive, ConfigOverrideStoreLive);

const writeTempConfig = async (data: Record<string, unknown>): Promise<string> => {
  const tmpPath = nodePath.join(nodeOs.tmpdir(), `cp-test-config-${randomUUID()}.json`);
  await nodeFs.writeFile(tmpPath, JSON.stringify(data));
  return tmpPath;
};

const ENV_KEYS = ['CODEPILOT_PROVIDER', 'CODEPILOT_API_KEY', 'CODEPILOT_SECURITY__WORKSPACE_ROOT'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const runLoad = (opts?: { cliArgs?: CliArgs; configPath?: string; skipEnvFile?: boolean }) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const m = yield* ConfigManager;
      return yield* m.load(opts);
    }).pipe(Effect.provide(ConfigManagerFullLive)),
  );

describe('config schema', () => {
  it('默认 Config providers 为空对象（无内置预置 provider）', () => {
    const c = new Config({} as any);
    expect(c.provider).toBe('');
    expect(Object.keys(c.providers)).toEqual([]);
  });

  it('默认值正确（对应 Python 各 Field default）', () => {
    const c = new Config({} as any);
    expect(c.security.workspace_root).toBe('.');
    expect(c.security.command_whitelist_mode).toBe(true);
    expect(c.security.auto_approve_read).toBe(true);
    expect(c.context.max_tokens).toBe(120000);
    expect(c.context.compression_threshold).toBe(0.7);
    expect(c.context.preserve_recent_turns).toBe(4);
    expect(c.ui.theme).toBe('monokai');
    expect(c.git.auto_commit).toBe(true);
    expect(c.git.commit_message_style).toBe('rules');
    expect(c.hooks.max_lint_retries).toBe(3);
    expect(c.repomap.enabled).toBe(true);
    expect(c.agent).toBe('code');
  });

  it('SecurityConfig 默认黑白名单非空', () => {
    const s = new SecurityConfig({} as any);
    expect(s.blocked_paths.length).toBeGreaterThan(0);
    expect(s.command_blacklist.length).toBeGreaterThan(0);
    expect(s.command_whitelist.length).toBeGreaterThan(0);
    expect(s.require_approval_for.length).toBeGreaterThan(0);
  });

  it('Schema 校验拒绝错误类型（temperature 越界）', () => {
    const result = Schema.decodeUnknownEither(ProviderConfig)({ temperature: 5 });
    expect(result._tag).toBe('Left');
  });

  it('Schema 校验拒绝错误类型（max_tokens 非正整数）', () => {
    const result = Schema.decodeUnknownEither(ProviderConfig)({ max_tokens: -1 });
    expect(result._tag).toBe('Left');
  });

  it('Schema 校验拒绝错误 provider type', () => {
    const result = Schema.decodeUnknownEither(ProviderConfig)({ type: 'gemini' });
    expect(result._tag).toBe('Left');
  });

  it('部分输入解码合并默认值', () => {
    const c = Schema.decodeUnknownSync(Config)({
      provider: 'deepseek',
      context: { max_tokens: 999 },
    });
    expect(c.provider).toBe('deepseek');
    expect(c.context.max_tokens).toBe(999);
    expect(c.context.preserve_recent_turns).toBe(4);
  });
});

describe('SecretStr', () => {
  it('makeSecretStr + getSecretValue 往返一致', () => {
    const s = makeSecretStr('sk-test-12345');
    expect(getSecretValue(s)).toBe('sk-test-12345');
  });

  it('getSecretValue(undefined) 返回空字符串', () => {
    expect(getSecretValue(undefined)).toBe('');
  });

  it('ProviderConfig api_key 可为 undefined', () => {
    const p = new ProviderConfig({ base_url: 'http://x', model: 'm' } as any);
    expect(p.api_key).toBeUndefined();
    expect(getSecretValue(p.api_key)).toBe('');
  });

  it('ProviderConfig api_key 可从明文构造', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-secret',
      base_url: 'http://x',
      model: 'm',
    });
    expect(getSecretValue(p.api_key)).toBe('sk-secret');
  });

  it('Schema 解码后 api_key 为 SafeSecret 实例（非裸字符串）', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-secret',
      base_url: 'http://x',
      model: 'm',
    });
    expect(p.api_key).toBeInstanceOf(SafeSecret);
    expect(typeof p.api_key).toBe('object');
  });

  it('getSecret() 方法可合法访问明文', () => {
    const s = makeSecretStr('sk-test-12345');
    expect(s.getSecret()).toBe('sk-test-12345');
  });

  it('toString() 返回 [REDACTED]（防止字符串拼接泄露）', () => {
    const s = makeSecretStr('sk-test-12345');
    expect(s.toString()).toBe('[REDACTED]');
    expect('key=' + s).toBe('key=[REDACTED]');
    expect(`key=${s}`).toBe('key=[REDACTED]');
    expect(String(s)).toBe('[REDACTED]');
  });

  it('toJSON() 返回 [REDACTED]（防止 JSON.stringify 泄露）', () => {
    const s = makeSecretStr('sk-test-12345');
    expect(s.toJSON()).toBe('[REDACTED]');
    expect(JSON.stringify(s)).toBe('"[REDACTED]"');
  });

  it('util.inspect 返回 [REDACTED]（防止 console.log 泄露）', () => {
    const s = makeSecretStr('sk-test-12345');
    expect(nodeUtil.inspect(s)).toBe('[REDACTED]');
  });

  it('JSON.stringify(ProviderConfig) 不泄露 api_key 明文', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-secret-XYZ',
      base_url: 'http://x',
      model: 'm',
    });
    const json = JSON.stringify(p);
    expect(json).toContain('[REDACTED]');
    expect(json).not.toContain('sk-secret-XYZ');
  });

  it('SafeSecret 实例的字符串属性不可访问明文', () => {
    const s = makeSecretStr('sk-test-12345');
    expect(Object.keys(s)).toEqual([]);
    expect(Object.entries(s)).toEqual([]);
    expect(JSON.stringify(s)).not.toContain('sk-test-12345');
  });

  it('错误信息中拼接 api_key 不泄露明文', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-secret-XYZ',
      base_url: 'http://x',
      model: 'm',
    });
    const err = new Error(`Provider config invalid: ${p.api_key}`);
    expect(err.message).toContain('[REDACTED]');
    expect(err.message).not.toContain('sk-secret-XYZ');
  });

  it('多层嵌套对象的 JSON.stringify 不泄露 api_key 明文', () => {
    const c = Schema.decodeUnknownSync(Config)({
      provider: 'deepseek',
      providers: { deepseek: { api_key: 'sk-nested-secret' } },
    });
    const json = JSON.stringify(c);
    expect(json).toContain('[REDACTED]');
    expect(json).not.toContain('sk-nested-secret');
  });
});

describe('SecretBranded (T2.5 #66)', () => {
  it('makeSecretBranded 构造的值仍为 SafeSecret 实例（运行时保护不丢失）', () => {
    const s = makeSecretBranded('sk-branded-12345');
    expect(s).toBeInstanceOf(SafeSecret);
    expect(s.getSecret()).toBe('sk-branded-12345');
  });

  it('makeSecretBranded 与 makeSecretStr 运行时行为一致', () => {
    const a = makeSecretBranded('sk-x');
    const b = makeSecretStr('sk-x');
    expect(a.getSecret()).toBe(b.getSecret());
    expect(a.toString()).toBe('[REDACTED]');
    expect(b.toString()).toBe('[REDACTED]');
  });

  it('SecretBranded 解码后仍为 SafeSecret 实例（brand 不破坏运行时保护）', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-branded-test',
      base_url: 'http://x',
      model: 'm',
    });
    expect(p.api_key).toBeInstanceOf(SafeSecret);
    expect(getSecretValue(p.api_key)).toBe('sk-branded-test');
  });

  it('SecretBranded 的 toString/toJSON/inspect 均返回 [REDACTED]（T2.3 保护延续）', () => {
    const s = makeSecretBranded('sk-redacted-test');
    expect(s.toString()).toBe('[REDACTED]');
    expect(s.toJSON()).toBe('[REDACTED]');
    expect(nodeUtil.inspect(s)).toBe('[REDACTED]');
    expect(JSON.stringify(s)).toBe('"[REDACTED]"');
  });

  it('ProviderConfig.api_key 解码后携带 Secret brand（Schema.brand 落地验证）', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-brand-verify',
      base_url: 'http://x',
      model: 'm',
    });
    expect(getSecretValue(p.api_key)).toBe('sk-brand-verify');
    expect(JSON.stringify(p)).not.toContain('sk-brand-verify');
  });

  it('SecretBranded 编码（encode）往返一致：decode → encode 还原明文', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-roundtrip',
      base_url: 'http://x',
      model: 'm',
    });
    const encoded = Schema.encodeSync(ProviderConfig)(p);
    expect(encoded.api_key).toBe('sk-roundtrip');
  });

  it('getSecretValue 接受 SecretBranded 类型（兼容性验证）', () => {
    const s: SecretBranded = makeSecretBranded('sk-compat');
    expect(getSecretValue(s)).toBe('sk-compat');
    expect(getSecretValue(undefined)).toBe('');
  });

  it('JSON.stringify(ProviderConfig) 不泄露 api_key 明文（brand 不破坏 T2.3 保护）', () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({
      api_key: 'sk-no-leak-brand',
      base_url: 'http://x',
      model: 'm',
    });
    const json = JSON.stringify(p);
    expect(json).toContain('[REDACTED]');
    expect(json).not.toContain('sk-no-leak-brand');
  });
});

describe('ConfigManager.load', () => {
  it('环境变量 CODEPILOT_PROVIDER 覆盖默认 provider', async () => {
    const tmpPath = await writeTempConfig({
      providers: {
        deepseek: {
          type: 'openai',
          base_url: 'https://api.deepseek.com',
          model: 'deepseek-reasoner',
        },
      },
    });
    try {
      process.env.CODEPILOT_PROVIDER = 'deepseek';
      process.env.CODEPILOT_API_KEY = 'sk-test';
      const config = await runLoad({ skipEnvFile: true, configPath: tmpPath });
      expect(config.provider).toBe('deepseek');
      expect(getSecretValue(config.providers.deepseek.api_key)).toBe('sk-test');
    } finally {
      await nodeFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('CODEPILOT_API_KEY 便捷变量需要先设置 provider', async () => {
    const tmpPath = await writeTempConfig({
      providers: {
        sensenova: {
          type: 'openai-compat',
          base_url: 'https://token.sensenova.cn',
          model: 'sensenova-6.7-flash-lite',
        },
      },
    });
    try {
      process.env.CODEPILOT_PROVIDER = 'sensenova';
      process.env.CODEPILOT_API_KEY = 'sk-convenience';
      const config = await runLoad({ skipEnvFile: true, configPath: tmpPath });
      expect(config.provider).toBe('sensenova');
      expect(getSecretValue(config.providers.sensenova.api_key)).toBe('sk-convenience');
    } finally {
      await nodeFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('CODEPILOT_SECURITY__WORKSPACE_ROOT 嵌套环境变量', async () => {
    process.env.CODEPILOT_SECURITY__WORKSPACE_ROOT = '/tmp/ws';
    delete process.env.CODEPILOT_PROVIDER;
    delete process.env.CODEPILOT_API_KEY;
    const config = await runLoad({ skipEnvFile: true, configPath: 'nonexistent.json' });
    const expected = nodePath.resolve('/tmp/ws');
    expect(config.security.workspace_root).toBe(expected);
  });

  it('CLI 参数 provider 覆盖环境变量', async () => {
    const tmpPath = await writeTempConfig({
      providers: {
        deepseek: {
          type: 'openai',
          base_url: 'https://api.deepseek.com',
          model: 'deepseek-reasoner',
        },
        xunfei: {
          type: 'openai',
          base_url: 'https://maas-coding-api.cn-huabei-1.xf-yun.com/v2',
          model: 'astron-code-latest',
        },
      },
    });
    try {
      process.env.CODEPILOT_PROVIDER = 'deepseek';
      process.env.CODEPILOT_API_KEY = 'sk-x';
      const config = await runLoad({
        skipEnvFile: true,
        configPath: tmpPath,
        cliArgs: { provider: 'xunfei', api_key: 'sk-x' },
      });
      expect(config.provider).toBe('xunfei');
    } finally {
      await nodeFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('CLI 参数 model 覆盖当前 provider 的 model', async () => {
    const tmpPath = await writeTempConfig({
      providers: {
        sensenova: {
          type: 'openai-compat',
          base_url: 'https://token.sensenova.cn',
          model: 'sensenova-6.7-flash-lite',
        },
      },
    });
    try {
      process.env.CODEPILOT_PROVIDER = 'sensenova';
      process.env.CODEPILOT_API_KEY = 'sk-x';
      const config = await runLoad({
        skipEnvFile: true,
        configPath: tmpPath,
        cliArgs: { model: 'custom-model' },
      });
      expect(config.providers.sensenova.model).toBe('custom-model');
    } finally {
      await nodeFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('CLI 参数 no_approve 清空 require_approval_for', async () => {
    delete process.env.CODEPILOT_PROVIDER;
    delete process.env.CODEPILOT_API_KEY;
    const config = await runLoad({
      skipEnvFile: true,
      configPath: 'nonexistent.json',
      cliArgs: { no_approve: true },
    });
    expect(config.security.require_approval_for).toEqual([]);
  });

  it('CLI 参数 no_auto_commit 关闭 git.auto_commit', async () => {
    delete process.env.CODEPILOT_PROVIDER;
    delete process.env.CODEPILOT_API_KEY;
    const config = await runLoad({
      skipEnvFile: true,
      configPath: 'nonexistent.json',
      cliArgs: { no_auto_commit: true },
    });
    expect(config.git.auto_commit).toBe(false);
  });
});

describe('ConfigManager.validate', () => {
  it('未知 provider 触发 ConfigValidationError', async () => {
    process.env.CODEPILOT_PROVIDER = 'unknown_provider';
    process.env.CODEPILOT_API_KEY = 'sk-x';
    await expect(runLoad({ skipEnvFile: true, configPath: 'nonexistent.json' })).rejects.toThrow();
  });

  it('设置 provider 但缺少 API Key 触发 ConfigValidationError', async () => {
    const tmpPath = await writeTempConfig({
      providers: {
        deepseek: {
          type: 'openai',
          base_url: 'https://api.deepseek.com',
          model: 'deepseek-reasoner',
        },
      },
    });
    try {
      process.env.CODEPILOT_PROVIDER = 'deepseek';
      delete process.env.CODEPILOT_API_KEY;
      const config = await runLoad({ skipEnvFile: true, configPath: tmpPath }).catch(
        () => null,
      );
      expect(config).toBeNull();
    } finally {
      await nodeFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('空 provider 时 validate 通过', async () => {
    const c = new Config({} as any);
    const result = await Effect.runPromise(
      Effect.either(
        Effect.gen(function* () {
          const m = yield* ConfigManager;
          return yield* m.validate(c);
        }).pipe(Effect.provide(ConfigManagerFullLive)),
      ),
    );
    expect(result._tag).toBe('Right');
  });
});

describe('ConfigManager.getCurrent', () => {
  it('load 前调用 getCurrent 失败', async () => {
    const result = await Effect.runPromise(
      Effect.either(
        Effect.gen(function* () {
          const m = yield* ConfigManager;
          return yield* m.getCurrent();
        }).pipe(Effect.provide(ConfigManagerFullLive)),
      ),
    );
    expect(result._tag).toBe('Left');
  });
});

describe('JSON 配置文件读取', () => {
  it('读取 JSON 配置文件覆盖默认值', async () => {
    process.env.CODEPILOT_API_KEY = 'sk-test-json-config';
    delete process.env.CODEPILOT_PROVIDER;

    const tmpDir = await import('node:os').then((m) => m.tmpdir());
    const { randomUUID } = await import('node:crypto');
    const tmpPath = nodePath.join(tmpDir, `cp-test-config-${randomUUID()}.json`);
    const fs = await import('node:fs/promises');
    await fs.writeFile(
      tmpPath,
      JSON.stringify({
        provider: 'deepseek',
        ui: { theme: 'dracula' },
        providers: {
          deepseek: {
            type: 'openai',
            base_url: 'https://api.deepseek.com',
            model: 'deepseek-reasoner',
          },
        },
      }),
    );
    try {
      const config = await runLoad({ skipEnvFile: true, configPath: tmpPath });
      expect(config.provider).toBe('deepseek');
      expect(config.ui.theme).toBe('dracula');
    } finally {
      await fs.unlink(tmpPath).catch(() => {});
    }
  });
});
