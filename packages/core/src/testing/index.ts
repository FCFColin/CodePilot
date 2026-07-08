/**
 * Testing 模块入口（迁移自 Python src/codepilot/testing/）。
 *
 * 架构：
 * - `test-effect.ts`         — runTest 工厂（捕获式 Console + 固定 Clock）
 * - `test-effect-factory.ts` — testEffect/testEffectShared 工厂（bun:test 集成）
 * - `test-utils.ts`          — awaitWithTimeout/pollWithTimeout/withTmpdir 工具
 * - `recorded-tests.ts`      — recordedTests 工厂（HTTP cassette 回放骨架）
 * - `fixtures.ts`            — 通用 fixture + EvalCase/EvalResult/EvalRunner
 *
 * ADR-028 (测试基础设施迁移 pytest→bun:test)：本模块为 bun:test 提供
 * Effect 测试辅助。Python 中 VCRManager 基于 vcrpy 录制 HTTP 请求，TS 中
 * 改为对 Console 输出的捕获（不依赖 vcrpy 的等价物）；EvalCase/EvalResult/
 * EvalRunner 评估框架保持等价语义。
 *
 * 注：Python testing/__init__.py 仅导出 VCRManager；TS 中 VCR 录制功能
 * 由 recordedTests 骨架提供（完整实现需安装 @codepilot/http-recorder）。
 */

export * from "./test-effect"
// Not exported from main bundle — uses bun:test which breaks Node.js ESM.
// Import directly from source when testing: import { ... } from "src/testing/test-effect-factory"
export * from "./test-utils"
// Not exported from main bundle — uses bun:test which breaks Node.js ESM.
// Import directly from source when testing: import { recordedTests } from "src/testing/recorded-tests"
export * from "./fixtures"
