import type { Options } from 'tsup';

/**
 * tsup 配置工厂: 提供公共默认值 (entry/dts/clean/format/.md loader)
 * 各包通过 createBaseConfig(overrides) 覆盖特定字段
 *
 * 注意: .md loader 通过 esbuildOptions 注入, 若 overrides 中也提供
 * esbuildOptions 则会完全替换本函数的 esbuildOptions (不会自动合并),
 * 调用方需自行在 esbuildOptions 中保留 .md loader (如有需要).
 */
export function createBaseConfig(overrides: Partial<Options> = {}): Options {
  return {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    clean: true,
    esbuildOptions(options) {
      options.loader = {
        ...options.loader,
        '.md': 'text',
      };
    },
    ...overrides,
  };
}
