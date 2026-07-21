import { describe, it, expect } from 'bun:test';
import { Schema } from 'effect';
import {
  PluginCapabilitiesSchema,
  PluginManifestSchema,
  decodeManifest,
  decodeManifestEither,
  encodeManifest,
} from '../manifest';
import { DEFAULT_PLUGIN_CAPABILITIES, DEFAULT_PLUGIN_MANIFEST } from '../types';

const decode = <A, I>(schema: Schema.Schema<A, I, never>, input: unknown): A =>
  Schema.decodeUnknownSync(schema)(input);

const expectFail = <A, I>(schema: Schema.Schema<A, I, never>, input: unknown): void => {
  expect(() => Schema.decodeUnknownSync(schema)(input)).toThrow();
};

// ============================================================================
// PluginCapabilitiesSchema
// ============================================================================

describe('PluginCapabilitiesSchema', () => {
  it('should decode all-false defaults when empty', () => {
    const result = decode(PluginCapabilitiesSchema, {});
    expect(result.pre_tool_use).toBe(false);
    expect(result.post_tool_use).toBe(false);
    expect(result.pre_compact).toBe(false);
    expect(result.post_compact).toBe(false);
    expect(result.session_start).toBe(false);
    expect(result.session_end).toBe(false);
    expect(result.transform_messages).toBe(false);
    expect(result.transform_tools).toBe(false);
    expect(result.transform_system_prompt).toBe(false);
  });

  it('should decode explicit booleans', () => {
    const result = decode(PluginCapabilitiesSchema, {
      pre_tool_use: true,
      transform_messages: true,
    });
    expect(result.pre_tool_use).toBe(true);
    expect(result.transform_messages).toBe(true);
    expect(result.post_tool_use).toBe(false);
  });

  it('should fail on non-boolean values', () => {
    expectFail(PluginCapabilitiesSchema, { pre_tool_use: 'yes' });
  });

  it('should support all 9 capability fields', () => {
    const result = decode(PluginCapabilitiesSchema, {
      pre_tool_use: true,
      post_tool_use: true,
      pre_compact: true,
      post_compact: true,
      session_start: true,
      session_end: true,
      transform_messages: true,
      transform_tools: true,
      transform_system_prompt: true,
    });
    // 全部 9 个字段
    expect(
      Object.keys(result).filter((k) => !k.startsWith('$') && !k.startsWith('_')),
    ).toHaveLength(9);
    expect(result.pre_tool_use).toBe(true);
    expect(result.transform_system_prompt).toBe(true);
  });
});

// ============================================================================
// PluginManifestSchema
// ============================================================================

describe('PluginManifestSchema', () => {
  it('should decode a minimal manifest with defaults', () => {
    const result = decode(PluginManifestSchema, { name: 'minimal' });
    expect(result.name).toBe('minimal');
    expect(result.version).toBe('0.1.0');
    expect(result.description).toBe('');
    expect(result.entry_point).toBe('');
    expect(result.import_timeout_ms).toBe(5000);
    expect(result.hook_timeout_ms).toBe(3000);
    expect(result.provider_ids).toEqual([]);
    expect(result.model_ids).toEqual([]);
  });

  it('should decode a full manifest', () => {
    const result = decode(PluginManifestSchema, {
      name: 'full-plugin',
      version: '2.0.0',
      description: 'A full plugin',
      capabilities: {
        pre_tool_use: true,
        transform_messages: true,
      },
      provider_ids: ['anthropic', 'openai'],
      model_ids: ['claude-sonnet-4'],
      entry_point: './plugins/full.ts',
      import_timeout_ms: 10000,
      hook_timeout_ms: 5000,
    });
    expect(result.name).toBe('full-plugin');
    expect(result.version).toBe('2.0.0');
    expect(result.description).toBe('A full plugin');
    expect(result.capabilities.pre_tool_use).toBe(true);
    expect(result.capabilities.transform_messages).toBe(true);
    expect(result.capabilities.post_tool_use).toBe(false);
    expect(result.provider_ids).toEqual(['anthropic', 'openai']);
    expect(result.model_ids).toEqual(['claude-sonnet-4']);
    expect(result.entry_point).toBe('./plugins/full.ts');
    expect(result.import_timeout_ms).toBe(10000);
    expect(result.hook_timeout_ms).toBe(5000);
  });

  it('should fail when name is missing', () => {
    expectFail(PluginManifestSchema, { version: '1.0.0' });
  });

  it('should fail when name is not a string', () => {
    expectFail(PluginManifestSchema, { name: 123 });
  });

  it('should fail on negative timeout', () => {
    expectFail(PluginManifestSchema, {
      name: 'bad',
      import_timeout_ms: -1,
    });
  });

  it('should fail on non-array provider_ids', () => {
    expectFail(PluginManifestSchema, {
      name: 'bad',
      provider_ids: 'anthropic',
    });
  });

  it('should apply capabilities defaults when capabilities field is missing', () => {
    const result = decode(PluginManifestSchema, { name: 'no-caps' });
    expect(result.capabilities.pre_tool_use).toBe(false);
    expect(result.capabilities.transform_messages).toBe(false);
  });
});

// ============================================================================
// decodeManifestEither / encodeManifest
// ============================================================================

describe('decodeManifestEither', () => {
  it('should return Right for valid manifest', () => {
    const either = decodeManifestEither({ name: 'valid' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.name).toBe('valid');
    }
  });

  it('should return Left for invalid manifest', () => {
    const either = decodeManifestEither({ name: 123 });
    expect(either._tag).toBe('Left');
  });
});

describe('encodeManifest', () => {
  it('should round-trip decode -> encode', () => {
    const original = { name: 'round-trip', version: '1.5.0' };
    const decoded = decodeManifest(original);
    const encoded = encodeManifest(decoded);
    expect(encoded.name).toBe('round-trip');
    expect(encoded.version).toBe('1.5.0');
  });
});

// ============================================================================
// DEFAULT_* 常量一致性
// ============================================================================

describe('DEFAULT constants', () => {
  it('DEFAULT_PLUGIN_CAPABILITIES should have all 9 fields as false', () => {
    const caps = DEFAULT_PLUGIN_CAPABILITIES;
    expect(Object.keys(caps)).toHaveLength(9);
    expect(Object.values(caps).every((v) => v === false)).toBe(true);
  });

  it('DEFAULT_PLUGIN_MANIFEST should have correct defaults', () => {
    expect(DEFAULT_PLUGIN_MANIFEST.version).toBe('0.1.0');
    expect(DEFAULT_PLUGIN_MANIFEST.import_timeout_ms).toBe(5000);
    expect(DEFAULT_PLUGIN_MANIFEST.hook_timeout_ms).toBe(3000);
    expect(DEFAULT_PLUGIN_MANIFEST.provider_ids).toEqual([]);
    expect(DEFAULT_PLUGIN_MANIFEST.model_ids).toEqual([]);
  });
});
