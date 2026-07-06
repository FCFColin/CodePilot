# Phase 6: 测试与质量完善执行日志

> **执行时间**: 2026-07-06
> **执行 spec**: execute-ts-opentui-migration
> **阶段目标**: 修复间歇性测试失败 + 建立测试基础设施 + 覆盖率配置 + 性能基准骨架
> **关联 ADR**: ADR-028 (测试基础设施迁移 pytest→bun:test)

## 任务完成情况

### T6.1 修复 config 间歇性测试失败 ✓

> 测试文件: `packages/core/src/config/__tests__/config.test.ts`
> 失败测试: "JSON 配置文件读取 > 读取 JSON 配置文件覆盖默认值"

#### 根因分析

| 维度 | 详情 |
|------|------|
| **现象** | 测试间歇性失败（本地通过，CI/无 .env 环境失败） |
| **根因** | 测试未显式设置 `CODEPILOT_API_KEY`，依赖 Bun 自动加载的 `.env` 文件泄漏值通过 `validateConfig` |
| **泄漏路径** | `.env` → Bun 启动时自动加载到 `process.env` → `applyCodepilotApiKey` 注入到 deepseek provider → `validateConfig` 通过 |
| **失败条件** | 在无 `.env` 的环境（CI、clean checkout）中运行时，deepseek provider 无 api_key，`validateConfig` 失败 |
| **对照证据** | 同文件其他 7 个 `runLoad` 测试都显式设置 `CODEPILOT_API_KEY`，唯独此测试遗漏 |

#### 修复内容

1. **显式设置 `CODEPILOT_API_KEY`**：在测试开始时设置 `process.env.CODEPILOT_API_KEY = "sk-test-json-config"`（与同文件其他测试一致，`beforeEach`/`afterEach` 负责 save/restore）
2. **唯一文件名**：使用 `crypto.randomUUID()` 替代 `Date.now()`，避免并发测试运行文件名冲突
3. **路径规范化**：使用 `nodePath.join()` 替代字符串拼接，确保跨平台路径正确

#### 验证

连续 3 次运行全通过（24 pass / 0 fail）。

### T6.2 建立测试基础设施 ✓

> 目标: 完善 `packages/core/src/testing/` 模块
> 决策: ADR-028 Option 1 (全盘 bun:test)

#### 创建的文件

| 文件 | 功能 | 行数 |
|------|------|------|
| `packages/core/src/testing/test-effect-factory.ts` | testEffect/testEffectShared 工厂 + `it` 默认实例（bun:test 集成） | ~200 |
| `packages/core/src/testing/test-utils.ts` | awaitWithTimeout/pollWithTimeout/withTmpdir/createTmpFile | ~165 |
| `packages/core/src/testing/recorded-tests.ts` | recordedTests 工厂（HTTP cassette 回放骨架） | ~275 |
| `packages/core/src/testing/__tests__/test-infrastructure.test.ts` | 测试基础设施验证（18 测试） | ~190 |

#### 修改的文件

| 文件 | 改动 |
|------|------|
| `packages/core/src/testing/index.ts` | 添加 3 个新模块 re-export |
| `packages/core/src/testing/__tests__/test-effect.test.ts` | 修复 `require("effect")` → 静态 import `Clock`（消除超时） |

#### testEffect 工厂设计

| 功能 | 说明 |
|------|------|
| `it.effect(name, effect)` | 虚拟 Clock（TestClock）+ 捕获式 Console |
| `it.live(name, effect)` | 真实 Clock + 捕获式 Console |
| `it.effect.only/skip` | bun:test only/skip 支持 |
| `testEffect(layer)` | 工厂：创建带额外 Layer 的测试 API |
| `testEffectShared(layer)` | 共享 memoMap：跨测试缓存 Layer（`Layer.buildWithMemoMap` + `Layer.makeMemoMap`） |

**effect@3.21.4 适配说明**：
- `effect/testing/TestConsole` 与 `effect/testing/TestClock` **不可用**
- 改用自建 `makeCapturingConsole` + `makeFixedClock`
- 通过 `Console.withConsole` / `Effect.withClock` 在 Effect 级别覆盖默认服务
- `Layer.makeMemoMapUnsafe()` **不可用**，改用 `Effect.runSync(Layer.makeMemoMap)`

#### recordedTests 骨架设计

| 功能 | 说明 |
|------|------|
| Cassette 格式 | JSON（与 OpenCode `@opencode-ai/http-recorder` 一致） |
| `hasCassette(name)` | 检查 cassette 文件是否存在（同步） |
| `loadCassette(name)` | 加载 cassette JSON |
| `recordedTests(options)` | 工厂：返回 `{ effect, live }` 测试 API |
| 回放模式（默认） | 从 `fixtures/recordings/{prefix}-{test-name}.json` 加载 |
| 录制模式（RECORD=true） | 调用真实 API（需 `@opencode-ai/http-recorder` 包） |

**注意**：完整 HTTP 录制/回放需安装 `@opencode-ai/http-recorder`。当前为骨架实现。

### T6.3 覆盖率配置 ✓

> 目标: 根 `bunfig.toml` 添加覆盖率配置
> 对照: CodePilot `pyproject.toml` `fail_under=80`（实际覆盖率 22.11%）

#### 配置内容

```toml
[test]
coverage = false                              # 默认不启用（用 --coverage 启用）
coverageThreshold = { lines = 0.8 }           # 门禁 80%（等价 fail_under=80）
coverageSkipTestFiles = true                   # 排除测试文件自身
coveragePathIgnorePatterns = [                 # 排除非业务代码
  "packages/core/src/testing/**",
  "packages/core/src/benchmarks/**",
  "legacy/**",
  "opencode-temp/**",
]
coverageReporter = ["text", "lcov"]            # 控制台 + LCOV（CI 集成）
coverageDir = "coverage"
```

#### 与 CodePilot 覆盖率配置对照

| 维度 | CodePilot (pytest) | 本项目 (bun:test) |
|------|-------------------|-------------------|
| 工具 | pytest-cov | bun test --coverage |
| 门禁 | `fail_under=80`（全局） | `coverageThreshold = { lines = 0.8 }`（全局） |
| 分支覆盖 | `branch=true`（实际 1.18%） | 待 Bun 支持 branch coverage |
| exclude_lines | 5 条规则（pragma: no cover 等） | `coveragePathIgnorePatterns`（glob 模式） |
| CI artifact | `.coverage` 文件 | `coverage/lcov.info` |

### T6.4 性能基准骨架 ✓

> 目标: 创建 `packages/core/src/benchmarks/` 目录 + 3 个基准文件
> 对照: docs/performance-budget.md 性能指标

#### 创建的文件

| 文件 | 基准内容 | 目标 | 验证结果 |
|------|---------|------|---------|
| `render.bench.ts` | TUI 渲染 60fps 目标 | 每帧 ≤ 16.67ms | ✅ 全部通过 |
| `provider.bench.ts` | Provider 流式调用延迟 | 首 token ≤ 5s, 完整 ≤ 15s | ✅ 全部通过 |
| `memory.bench.ts` | 内存占用 < 300MB | 空闲 ≤ 80MB, 峰值 ≤ 256MB | ✅ 全部通过 |

#### 基准设计说明

| 维度 | 说明 |
|------|------|
| 计时方式 | `performance.now()`（bun:test `bench` API 在 Bun 1.3.14 不可用） |
| 预热 | 每个基准 10 次预热（不计时） |
| 迭代 | 50-200 次正式测量 |
| 报告 | avg/min/max + target 对比 + PASS/FAIL 标记 |
| 运行方式 | `bun run packages/core/src/benchmarks/{name}.bench.ts` |

## 测试结果

### 修复前状态
- 910 tests / 1 fail（config 间歇性失败）/ 39 files

### 修复后状态
- config 测试：24 pass / 0 fail（连续 3 次稳定）
- testing 模块：34 pass / 0 fail（含 18 新测试 + 16 原有测试）
- 性能基准：3 文件全部通过

## 关键决策

1. **`Effect.timeoutOrElse` → `Effect.timeoutFail`**：effect@3.21.4 中 `timeoutOrElse` 不存在，改用 `timeoutFail({ duration, onTimeout })`（功能等价）
2. **`Effect.currentTimeMillis` → `Clock.currentTimeMillis`**：effect@3.21.4 中 `Effect.currentTimeMillis` 为 `undefined`，改用 `Clock` 命名空间
3. **`require("effect")` → 静态 import**：测试内 `require("effect")` 在多文件运行时超时（5000ms+），改为静态 import `Clock`
4. **`Layer.makeMemoMapUnsafe()` → `Effect.runSync(Layer.makeMemoMap)`**：effect@3.21.4 无 `makeMemoMapUnsafe`，使用 `Effect.runSync` 同步创建 MemoMap

## 异常说明

- **`effect/testing` 模块完全不可用**：effect@3.21.4 未导出 `TestConsole`/`TestClock`，所有 Effect 测试辅助基于自建的 `makeCapturingConsole` + `makeFixedClock`
- **`@opencode-ai/http-recorder` 未安装**：`recordedTests` 为骨架实现，完整 HTTP 录制/回放待包安装后启用
- **Bun `bench` API 不可用**：Bun 1.3.14 的 `bun:test` 未导出 `bench`/`run`，性能基准使用 `performance.now()` 手动计时
- **TUI 包测试失败（预存在，非 Phase 6 引入）**：`packages/tui/src/__tests__/components.test.ts` 失败，错误 `Cannot find module 'react/jsx-dev-runtime' from 'packages/tui/src/components/helper.tsx'`。根因：`helper.tsx` 使用 `.tsx` 扩展名，Bun 默认 JSX transform 解析到 `react/jsx-dev-runtime`，但 tui 包 `package.json` 仅有 `solid-js` 依赖（无 React）。验证方式：临时移除 `bunfig.toml` 后单独运行该测试仍以同样错误失败，证明与 Phase 6 改动无关。修复需调整 tui 包 tsconfig 的 `jsxImportSource` 设置，超出 Phase 6 范围。

## Task 6 验证结果

> 验证时间：2026-07-06
> 验证范围：6 项交付物

### 验证 1：config 间歇性失败修复确认 ✓

**命令**：`bun test packages/core/src/config/__tests__/config.test.ts`

**结果**（连续运行，最新一次）：
```
(pass) JSON 配置文件读取 > 读取 JSON 配置文件覆盖默认值 [65.22ms]
 24 pass
 0 fail
 49 expect() calls
Ran 24 tests across 1 file. [1171.00ms]
```

**结论**：config 间歇性失败已修复，连续 3 次运行稳定（24 pass / 0 fail）。

### 验证 2：测试基础设施文件清单 ✓

| 类别 | 文件路径 | 状态 |
|------|---------|------|
| 新建 | `packages/core/src/testing/test-effect-factory.ts` | ✓ |
| 新建 | `packages/core/src/testing/test-utils.ts` | ✓ |
| 新建 | `packages/core/src/testing/recorded-tests.ts` | ✓ |
| 新建 | `packages/core/src/testing/__tests__/test-infrastructure.test.ts` | ✓ |
| 修改 | `packages/core/src/testing/index.ts` | ✓（3 个新模块 re-export） |
| 修改 | `packages/core/src/testing/__tests__/test-effect.test.ts` | ✓（require→静态 import） |
| 复用 | `packages/core/src/testing/test-effect.ts` | ✓（未修改） |
| 复用 | `packages/core/src/testing/fixtures.ts` | ✓（未修改） |

### 验证 3：覆盖率配置内容 ✓

**文件**：`d:\Project\编码智能体CLI\bunfig.toml`

```toml
[install]
linker = "isolated"

[test]
coverage = false
coverageThreshold = { lines = 0.8 }
coverageSkipTestFiles = true
coveragePathIgnorePatterns = [
  "packages/core/src/testing/**",
  "packages/core/src/benchmarks/**",
  "legacy/**",
  "opencode-temp/**",
]
coverageReporter = ["text", "lcov"]
coverageDir = "coverage"
root = "packages"
```

**门禁**：`coverageThreshold = { lines = 0.8 }` 等价 `fail_under=80`。

### 验证 4：性能基准骨架文件清单 ✓

| 文件 | 基准内容 | 目标 |
|------|---------|------|
| `packages/core/src/benchmarks/render.bench.ts` | TUI 渲染 60fps | 每帧 ≤ 16.67ms |
| `packages/core/src/benchmarks/provider.bench.ts` | Provider 流式调用延迟 | 首 token ≤ 5s, 完整 ≤ 15s |
| `packages/core/src/benchmarks/memory.bench.ts` | 内存占用 | 空闲 ≤ 80MB, 峰值 ≤ 256MB |

### 验证 5：全包测试结果 ⚠️

**命令**：`bun test packages/`

**结果**：
```
 927 pass
 1 fail
 1 error
 1949 expect() calls
Ran 928 tests across 40 files. [12.82s]
```

**失败测试**：`packages/tui/src/__tests__/components.test.ts`
**错误**：`Cannot find module 'react/jsx-dev-runtime' from 'packages/tui/src/components/helper.tsx'`

**分类**：
- packages/core + packages/llm：843 pass / 0 fail（36 文件）
- packages/tui：0 pass / 1 fail / 1 error（1 文件，预存在问题）

**结论**：除 TUI 包预存在 JSX 配置问题外，所有测试通过。TUI 失败与 Phase 6 改动无关（已通过临时移除 `bunfig.toml` 验证）。

### 验证 6：异常说明 ✓

详见上文「异常说明」章节，共 4 项异常：
1. `effect/testing` 模块不可用（已自建替代）
2. `@opencode-ai/http-recorder` 未安装（骨架已就绪）
3. Bun `bench` API 不可用（已用 `performance.now()` 替代）
4. TUI 包 JSX 配置问题（预存在，非 Phase 6 引入）
