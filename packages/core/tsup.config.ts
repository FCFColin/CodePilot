import { defineConfig } from 'tsup';
import { createBaseConfig } from '../../tsup.base.config';

// playwright-core 是运行时动态调用的依赖（web_browser 工具），
// 不需要 bundle 进产物；其 peer dep chromium-bidi 也无需安装。
// 标记为 external 让 esbuild 跳过解析。
export default defineConfig(
  createBaseConfig({
    external: ['bun:test', 'playwright-core', 'chromium-bidi'],
  }),
);
