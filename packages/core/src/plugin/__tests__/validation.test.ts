// validation.test.ts — T4.6.3: Plugin Manifest 验证逻辑单元测试
// 覆盖 capabilities / provider_ids / model_ids / timeout 字段验证
//
// 测试策略:
// - 直接测试 validatePluginManifest / validateCapabilities 纯函数
// - 通过 PluginRegistryLive 集成测试 register() 拒绝非法 manifest

import { describe, it, expect } from 'bun:test';
import { Effect, Either } from 'effect';
import {
  validateCapabilities,
  validatePluginManifest,
  DEFAULT_PLUGIN_CAPABILITIES,
} from '../validation';
import { DEFAULT_PLUGIN_MANIFEST, type PluginManifest, PluginError } from '../types';
import { PluginRegistryLive } from '../registry';
import { PluginRegistryService } from '../service';

// ============================================================================
// 辅助
// ============================================================================

const makeManifest = (name: string, overrides: Partial<PluginManifest> = {}): PluginManifest => ({
  ...DEFAULT_PLUGIN_MANIFEST,
  name,
  ...overrides,
  capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, ...overrides.capabilities },
});

const runValidation = (manifest: PluginManifest) =>
  Effect.runPromise(Effect.either(validatePluginManifest(manifest)));

const runRegister = (manifest: PluginManifest) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const registry = yield* PluginRegistryService;
        return yield* Effect.either(registry.register(manifest));
      }),
      PluginRegistryLive,
    ),
  );

// ============================================================================
// validateCapabilities (纯函数)
// ============================================================================

describe('validateCapabilities', () => {
  it('默认 capabilities (全 false) 通过验证', () => {
    expect(validateCapabilities(DEFAULT_PLUGIN_CAPABILITIES)).toBe(true);
  });

  it('全部 true 通过验证', () => {
    const allTrue: Record<string, boolean> = {};
    for (const key of [
      'pre_tool_use',
      'post_tool_use',
      'pre_compact',
      'post_compact',
      'session_start',
      'session_end',
      'transform_messages',
      'transform_tools',
      'transform_system_prompt',
    ]) {
      allTrue[key] = true;
    }
    expect(validateCapabilities(allTrue)).toBe(true);
  });

  it('null 拒绝', () => {
    expect(validateCapabilities(null)).toBe(false);
  });

  it('缺少字段拒绝', () => {
    expect(validateCapabilities({ pre_tool_use: true })).toBe(false);
  });

  it('字段类型错误拒绝 (string 而非 boolean)', () => {
    expect(
      validateCapabilities({ ...DEFAULT_PLUGIN_CAPABILITIES, pre_tool_use: 'yes' as unknown }),
    ).toBe(false);
  });

  it('额外字段不影响验证 (只要 9 个必需字段正确)', () => {
    expect(validateCapabilities({ ...DEFAULT_PLUGIN_CAPABILITIES, extra: 'ok' })).toBe(true);
  });
});

// ============================================================================
// validatePluginManifest — name 验证
// ============================================================================

describe('validatePluginManifest - name', () => {
  it('合法 name 通过', async () => {
    const r = await runValidation(makeManifest('my-plugin'));
    expect(r._tag).toBe('Right');
  });

  it('非法 name (数字开头) 拒绝', async () => {
    const r = await runValidation(makeManifest('1invalid'));
    expect(r._tag).toBe('Left');
  });

  it('空 name 拒绝', async () => {
    const r = await runValidation(makeManifest(''));
    expect(r._tag).toBe('Left');
  });
});

// ============================================================================
// validatePluginManifest — capabilities 验证
// ============================================================================

describe('validatePluginManifest - capabilities', () => {
  it('合法 capabilities 通过', async () => {
    const r = await runValidation(
      makeManifest('p', { capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, pre_tool_use: true } }),
    );
    expect(r._tag).toBe('Right');
  });

  it('capabilities 为 null 拒绝', async () => {
    // 直接构造 manifest (绕过 makeManifest 的 spread 合并, 避免 null 被吞)
    const manifest = {
      ...DEFAULT_PLUGIN_MANIFEST,
      name: 'p',
      capabilities: null as unknown as typeof DEFAULT_PLUGIN_CAPABILITIES,
    } as PluginManifest;
    const r = await runValidation(manifest);
    expect(r._tag).toBe('Left');
  });
});

// ============================================================================
// validatePluginManifest — provider_ids / model_ids 验证
// ============================================================================

describe('validatePluginManifest - provider_ids / model_ids', () => {
  it('空数组通过', async () => {
    const r = await runValidation(makeManifest('p', { provider_ids: [], model_ids: [] }));
    expect(r._tag).toBe('Right');
  });

  it('字符串数组通过', async () => {
    const r = await runValidation(
      makeManifest('p', { provider_ids: ['anthropic', 'openai'], model_ids: ['gpt-4'] }),
    );
    expect(r._tag).toBe('Right');
  });
});

// ============================================================================
// validatePluginManifest — timeout 验证
// ============================================================================

describe('validatePluginManifest - timeout', () => {
  it('默认 timeout (5000/3000) 通过', async () => {
    const r = await runValidation(makeManifest('p'));
    expect(r._tag).toBe('Right');
  });

  it('import_timeout_ms = 0 拒绝', async () => {
    const r = await runValidation(makeManifest('p', { import_timeout_ms: 0 }));
    expect(r._tag).toBe('Left');
  });

  it('import_timeout_ms 为负数拒绝', async () => {
    const r = await runValidation(makeManifest('p', { import_timeout_ms: -1 }));
    expect(r._tag).toBe('Left');
  });

  it('hook_timeout_ms = 0 拒绝', async () => {
    const r = await runValidation(makeManifest('p', { hook_timeout_ms: 0 }));
    expect(r._tag).toBe('Left');
  });

  it('hook_timeout_ms 为负数拒绝', async () => {
    const r = await runValidation(makeManifest('p', { hook_timeout_ms: -100 }));
    expect(r._tag).toBe('Left');
  });

  it('自定义正数 timeout 通过', async () => {
    const r = await runValidation(
      makeManifest('p', { import_timeout_ms: 10000, hook_timeout_ms: 5000 }),
    );
    expect(r._tag).toBe('Right');
  });
});

// ============================================================================
// 集成测试: PluginRegistryLive.register 拒绝非法 manifest
// ============================================================================

describe('PluginRegistryLive.register 集成验证 (T4.6.2)', () => {
  it('合法 manifest 注册成功', async () => {
    const either = await runRegister(makeManifest('valid-plugin'));
    expect(either._tag).toBe('Right');
  });

  it('非法 name 被拒绝', async () => {
    const either = await runRegister(makeManifest('1invalid'));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('PluginRegistrationError');
    }
  });

  it('非法 capabilities 被拒绝', async () => {
    // 直接构造 manifest (绕过 makeManifest 的 spread 合并, 避免 null 被吞)
    const manifest = {
      ...DEFAULT_PLUGIN_MANIFEST,
      name: 'bad-caps',
      capabilities: null as unknown as typeof DEFAULT_PLUGIN_CAPABILITIES,
    } as PluginManifest;
    const either = await runRegister(manifest);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('PluginRegistrationError');
    }
  });

  it('非法 timeout 被拒绝', async () => {
    const either = await runRegister(makeManifest('bad-timeout', { hook_timeout_ms: 0 }));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('PluginRegistrationError');
    }
  });
});
