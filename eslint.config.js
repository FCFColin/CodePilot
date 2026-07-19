// eslint.config.js
// ESLint 9 flat config (Task 4.7)
// 守卫规则: no-console / no-explicit-any / no-unsafe-type-assertion / no-restricted-imports
// 如 bun install 因 pre-existing 链接问题失败，此配置文件已就绪，安装成功后即可使用。

import tsParser from "@typescript-eslint/parser"
import tsPlugin from "@typescript-eslint/eslint-plugin"

export default [
  {
    ignores: [
      "**/dist/**",
      "**/out/**",
      "**/coverage/**",
      "**/node_modules/**",
      "docs/reference/**",
    ],
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
    },
    rules: {
      "no-console": "warn",
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unsafe-type-assertion": "warn",
    },
  },
  {
    // 测试/benchmark 文件豁免 no-console
    files: ["**/__tests__/**", "**/*.test.ts", "**/*.bench.ts", "**/testing/**"],
    rules: {
      "no-console": "off",
    },
  },
  {
    // 禁止非测试文件从 @codepilot/core 解构 SessionStoreTestLive
    files: ["**/*.ts", "**/*.tsx"],
    ignores: ["**/__tests__/**", "**/*.test.ts", "**/*.bench.ts", "**/testing/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@codepilot/core",
              importNames: ["SessionStoreTestLive"],
              message:
                "禁止从 @codepilot/core 解构 SessionStoreTestLive（仅供测试使用）",
            },
          ],
        },
      ],
    },
  },
]
