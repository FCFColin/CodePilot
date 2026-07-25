// eslint.config.js
// ESLint 9 flat config (Task 4.7 + P1-D-3/P1-D-4)
// 守卫规则: no-console / no-explicit-any / no-unsafe-type-assertion / no-restricted-imports / import/no-restricted-paths

import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import importPlugin from 'eslint-plugin-import';

const CORE_SRC = './packages/core/src';

export default [
  {
    ignores: [
      '**/dist/**',
      '**/out/**',
      '**/coverage/**',
      '**/node_modules/**',
      '.reference/**',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      import: importPlugin,
    },
    rules: {
      'no-console': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unsafe-type-assertion': 'warn',
      'import/no-restricted-paths': [
        'error',
        {
          zones: [
            // ── P1-D-3: schema/ 纯类型定义层（仅允许 effect） ──
            {
              target: `${CORE_SRC}/schema/**`,
              from: `${CORE_SRC}/**`,
              except: [`${CORE_SRC}/schema/**`],
              message:
                'schema/ 是纯 Schema 类型定义层，仅允许导入 effect 包，禁止导入任何 core 内部业务模块',
            },
            // ── P1-D-3: database/ 基础设施层（仅允许 drizzle-orm / effect / node:*） ──
            {
              target: `${CORE_SRC}/database/**`,
              from: `${CORE_SRC}/**`,
              except: [`${CORE_SRC}/database/**`],
              message:
                'database/ 是基础设施层（Drizzle ORM），禁止导入业务模块。如需桥接到 server 层，请通过 server-adapter.ts',
            },
            // ── P1-D-4: http-server/ 纯适配器层（仅允许 Service Tag 定义 + effect） ──
            {
              target: `${CORE_SRC}/http-server/**`,
              from: `${CORE_SRC}/**`,
              except: [`${CORE_SRC}/http-server/**`],
              message:
                'http-server/ 是纯适配器层（Service Tag + 类型定义），禁止导入业务实现。桥接逻辑见 core/src/server-adapter.ts',
            },
            // ── P1-D-3: tool-framework/ 框架层（禁止导入具体工具实现） ──
            {
              target: `${CORE_SRC}/tool-framework/**`,
              from: `${CORE_SRC}/tools/**`,
              message:
                'tool-framework/ 是框架层（类型/注册/执行器/Schema），禁止导入 tools/ 中的具体工具实现',
            },
          ],
        },
      ],
    },
  },
  {
    // 测试/benchmark 文件豁免 no-console + 架构限制
    files: ['**/__tests__/**', '**/*.test.ts', '**/*.bench.ts', '**/testing/**'],
    rules: {
      'no-console': 'off',
      'import/no-restricted-paths': 'off',
    },
  },
  {
    // 禁止非测试文件从 @codepilot/core 解构 SessionStoreTestLive
    files: ['**/*.ts', '**/*.tsx'],
    ignores: ['**/__tests__/**', '**/*.test.ts', '**/*.bench.ts', '**/testing/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@codepilot/core',
              importNames: ['SessionStoreTestLive'],
              message: '禁止从 @codepilot/core 解构 SessionStoreTestLive（仅供测试使用）',
            },
          ],
        },
      ],
    },
  },
];
