// eslint.complexity.config.js
//
// P0-1 ESLint complexity gate 专用配置（独立于 eslint.config.js）
//
// 为何独立配置？
//   1. eslint.config.js 中 no-unsafe-type-assertion 规则需要 parserOptions.project
//      （type-aware linting），但项目未配置 project，直接运行 eslint 会报错。
//   2. eslint.config.js 还启用了 no-console / no-explicit-any 等 warn 规则，
//      会与 --max-warnings 基线豁免冲突（max-warnings 统计所有 warn 规则之和）。
//   3. 本配置只启用 complexity 规则，使 --max-warnings 计数精确对应 CC>30 违规数。
//
// 基线：当前 5 个 CC>30 违规（见 CONTRIBUTING.md「CI Gate」章节）。
// --max-warnings 设为 5：已有违规不阻断，新增第 6 个 CC>30 违规将 fail CI。
// 基线下降时（重构降低 CC），请同步下调 --max-warnings，使门持续收紧。
// 基线历史: 9 → 8 (Task 7.5 bash-ast 模块整体豁免) → 4 (Tasks 7.1-7.4 重构 4 个文件) → 5 (bedrock.ts 新增 CC=37 违规)
// bash-ast 模块整体豁免（AGENTS.md intentional exemption），见下方 ignores。
//
// 为什么 complexity 是 warn 而非 error？
//   error 级违规不受 --max-warnings 管控，无法实现「基线豁免 + 阻断新增」语义。
//   warn + --max-warnings=baseline 是 ESLint 实现 ratchet（单向收紧）门的标准模式。

import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';

export default [
  {
    ignores: [
      '**/dist/**',
      '**/out/**',
      '**/coverage/**',
      '**/node_modules/**',
      '.reference/**',
      // bash-ast 模块整体豁免：AGENTS.md 声明的 intentional exemption
      // （7 个互相递归的 AST walker 文件，complexity 是 recursive-descent
      // 遍历的固有复杂度，无法重构降低；与 madge --exclude "bash-ast" 一致）
      // 详见 CONTRIBUTING.md 「bash-ast 模块整体豁免」章节
      'packages/core/src/tools/builtin/bash-ast/**',
      // complexity gate 只审计生产代码：测试/故事/构建配置文件不参与 CC 门
      // （5 个基线违规全在 src/ 生产代码，忽略非生产文件不影响基线计数）
      '**/__tests__/**',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.bench.ts',
      '**/test-utils/**',
      // Storybook 故事文件（非生产代码，desktop UI 组件库 demo）
      '**/*.stories.tsx',
      '**/*.stories.ts',
      // 构建配置文件（tsup.config.ts 等，非生产代码）
      '**/tsup.config.ts',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    linterOptions: {
      // 不报告 unused eslint-disable directive（本配置不加载被 disable 的业务规则，
      // 否则源码中的 // eslint-disable-next-line no-console 等会被误报为 unused）
      reportUnusedDisableDirectives: false,
    },
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      complexity: ['warn', 30],
    },
  },
];
