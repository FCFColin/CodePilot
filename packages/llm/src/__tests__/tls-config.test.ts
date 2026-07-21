// packages/llm/src/__tests__/tls-config.test.ts
//
// 测试覆盖：
// - isBunRuntime / applyTlsToFetchInit / makeNodeDispatcher
// - TlsConfigServiceLive:
//   - 无环境变量时返回 null
//   - CODEPILOT_CLIENT_CERT + CODEPILOT_CLIENT_KEY 加载
//   - 仅 CA 时 hasCustomCa=true, isMtlsEnabled=false
//   - 缓存机制
// - makeTlsConfigServiceTest stub

import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'bun:test';
import { Effect } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import {
  TlsConfigService,
  TlsConfigServiceLive,
  TlsConfigError,
  makeTlsConfigServiceTest,
  applyTlsToFetchInit,
  isBunRuntime,
  type TlsFetchOptions,
} from '../tls-config';

// ============================================================================
// 测试夹具
// ============================================================================

let tmpRoot: string;
let savedEnv: NodeJS.ProcessEnv;

const PEM_CERT = `-----BEGIN CERTIFICATE-----
MIIDazCCAlOgAwIBAgIUTest
-----END CERTIFICATE-----`;

const PEM_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDTest
-----END PRIVATE KEY-----`;

const PEM_CA = `-----BEGIN CERTIFICATE-----
CA_TEST_CERT
-----END CERTIFICATE-----`;

beforeAll(async () => {
  tmpRoot = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'codepilot-llm-tls-test-'));
});

afterAll(async () => {
  try {
    await nodeFs.rm(tmpRoot, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

beforeEach(() => {
  savedEnv = { ...process.env };
  delete process.env.CODEPILOT_CLIENT_CERT;
  delete process.env.CODEPILOT_CLIENT_KEY;
  delete process.env.CODEPILOT_CA_CERT;
  delete process.env.CODEPILOT_CLIENT_KEY_PASSPHRASE;
  delete process.env.NODE_EXTRA_CA_CERTS;
});

afterEach(() => {
  for (const k of Object.keys(process.env)) {
    if (!(k in savedEnv)) delete process.env[k];
  }
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v !== undefined) process.env[k] = v;
  }
});

// ============================================================================
// 纯函数
// ============================================================================

describe('isBunRuntime', () => {
  it('返回布尔值', () => {
    expect(typeof isBunRuntime()).toBe('boolean');
  });
});

describe('applyTlsToFetchInit', () => {
  it('无 TLS 选项时返回原 init（同一引用）', () => {
    const init = { method: 'POST' };
    const result = applyTlsToFetchInit(init as RequestInit, null);
    expect(result).toBe(init as ReturnType<typeof applyTlsToFetchInit>);
  });

  it('有 TLS 选项时附加 tls 字段', () => {
    const init = { method: 'POST' };
    const opts: TlsFetchOptions = { cert: PEM_CERT, key: PEM_KEY };
    const result = applyTlsToFetchInit(init as RequestInit, opts);
    expect(result.tls).toEqual(opts);
    expect(result.method).toBe('POST');
  });

  it('不修改原 init 对象', () => {
    const init = { method: 'POST' };
    const opts: TlsFetchOptions = { cert: PEM_CERT };
    applyTlsToFetchInit(init as RequestInit, opts);
    expect((init as { tls?: unknown }).tls).toBeUndefined();
  });
});

// ============================================================================
// TlsConfigServiceLive
// ============================================================================

describe('TlsConfigServiceLive', () => {
  it('无环境变量时 getTlsOptions 返回 null', async () => {
    const opts = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(opts).toBeNull();
  });

  it('CODEPILOT_CLIENT_CERT + KEY 加载 mTLS 配置', async () => {
    const certFile = nodePath.join(tmpRoot, 'client.crt');
    const keyFile = nodePath.join(tmpRoot, 'client.key');
    await nodeFs.writeFile(certFile, PEM_CERT, 'utf8');
    await nodeFs.writeFile(keyFile, PEM_KEY, 'utf8');
    process.env.CODEPILOT_CLIENT_CERT = certFile;
    process.env.CODEPILOT_CLIENT_KEY = keyFile;

    const opts = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(opts).not.toBeNull();
    expect(opts?.cert).toBe(PEM_CERT);
    expect(opts?.key).toBe(PEM_KEY);
  });

  it('isMtlsEnabled 在 cert+key 同时存在时 true', async () => {
    const certFile = nodePath.join(tmpRoot, 'client-mtls.crt');
    const keyFile = nodePath.join(tmpRoot, 'client-mtls.key');
    await nodeFs.writeFile(certFile, PEM_CERT, 'utf8');
    await nodeFs.writeFile(keyFile, PEM_KEY, 'utf8');
    process.env.CODEPILOT_CLIENT_CERT = certFile;
    process.env.CODEPILOT_CLIENT_KEY = keyFile;

    const enabled = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.isMtlsEnabled();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(enabled).toBe(true);
  });

  it('仅 CA 时 isMtlsEnabled=false, hasCustomCa=true', async () => {
    const caFile = nodePath.join(tmpRoot, 'ca-only.pem');
    await nodeFs.writeFile(caFile, PEM_CA, 'utf8');
    process.env.CODEPILOT_CA_CERT = caFile;

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        const enabled = yield* svc.isMtlsEnabled();
        const hasCa = yield* svc.hasCustomCa();
        const opts = yield* svc.getTlsOptions();
        return { enabled, hasCa, opts };
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(result.enabled).toBe(false);
    expect(result.hasCa).toBe(true);
    expect(result.opts?.ca).toBe(PEM_CA);
    expect(result.opts?.cert).toBeUndefined();
    expect(result.opts?.key).toBeUndefined();
  });

  it('passphrase 注入到 TLS 选项', async () => {
    const certFile = nodePath.join(tmpRoot, 'client-pass.crt');
    const keyFile = nodePath.join(tmpRoot, 'client-pass.key');
    await nodeFs.writeFile(certFile, PEM_CERT, 'utf8');
    await nodeFs.writeFile(keyFile, PEM_KEY, 'utf8');
    process.env.CODEPILOT_CLIENT_CERT = certFile;
    process.env.CODEPILOT_CLIENT_KEY = keyFile;
    process.env.CODEPILOT_CLIENT_KEY_PASSPHRASE = 'super-secret';

    const opts = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(opts?.passphrase).toBe('super-secret');
  });

  it('非 PEM 文件被静默忽略（不报错）', async () => {
    const badFile = nodePath.join(tmpRoot, 'bad-cert.txt');
    await nodeFs.writeFile(badFile, 'not a cert', 'utf8');
    process.env.CODEPILOT_CLIENT_CERT = badFile;

    const opts = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(opts).toBeNull(); // 非 PEM 文件忽略，无 mTLS 配置
  });

  it('NODE_EXTRA_CA_CERTS 作为 CA 兼容来源', async () => {
    const caFile = nodePath.join(tmpRoot, 'node-extra-ca.pem');
    await nodeFs.writeFile(caFile, PEM_CA, 'utf8');
    process.env.NODE_EXTRA_CA_CERTS = caFile;

    const opts = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(opts?.ca).toBe(PEM_CA);
  });

  it('缓存：clearCache 后重新加载', async () => {
    const certFile = nodePath.join(tmpRoot, 'client-cache.crt');
    const keyFile = nodePath.join(tmpRoot, 'client-cache.key');
    await nodeFs.writeFile(certFile, PEM_CERT, 'utf8');
    await nodeFs.writeFile(keyFile, PEM_KEY, 'utf8');
    process.env.CODEPILOT_CLIENT_CERT = certFile;
    process.env.CODEPILOT_CLIENT_KEY = keyFile;

    // 第一次加载
    const opts1 = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(opts1).not.toBeNull();

    // 修改文件内容后清缓存重新加载
    const newCert = `-----BEGIN CERTIFICATE-----
NEW_CERT_AFTER_CLEAR
-----END CERTIFICATE-----`;
    await nodeFs.writeFile(certFile, newCert, 'utf8');

    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        yield* svc.clearCache();
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );

    const opts2 = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(TlsConfigServiceLive)),
    );
    expect(opts2?.cert).toBe(newCert);
  });
});

// ============================================================================
// makeTlsConfigServiceTest stub
// ============================================================================

describe('makeTlsConfigServiceTest', () => {
  it('null options 时返回 null', async () => {
    const opts = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.getTlsOptions();
      }).pipe(Effect.provide(makeTlsConfigServiceTest(null))),
    );
    expect(opts).toBeNull();
    expect(
      await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* TlsConfigService;
          return yield* svc.isMtlsEnabled();
        }).pipe(Effect.provide(makeTlsConfigServiceTest(null))),
      ),
    ).toBe(false);
  });

  it('带 cert+key options 时 isMtlsEnabled=true', async () => {
    const stubLayer = makeTlsConfigServiceTest({
      cert: PEM_CERT,
      key: PEM_KEY,
    });
    const enabled = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.isMtlsEnabled();
      }).pipe(Effect.provide(stubLayer)),
    );
    expect(enabled).toBe(true);
  });

  it('带 CA options 时 hasCustomCa=true', async () => {
    const stubLayer = makeTlsConfigServiceTest({ ca: PEM_CA });
    const hasCa = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        return yield* svc.hasCustomCa();
      }).pipe(Effect.provide(stubLayer)),
    );
    expect(hasCa).toBe(true);
  });

  it('clearCache stub 不报错', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* TlsConfigService;
        yield* svc.clearCache();
      }).pipe(Effect.provide(makeTlsConfigServiceTest(null))),
    );
  });
});
