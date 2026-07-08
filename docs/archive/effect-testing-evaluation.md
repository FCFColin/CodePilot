# effect/testing 替代方案评估（T2.H.3）

> 评估 `effect/testing` 在 effect@3.21.4 中的可用性，以及当前自建替代方案（`makeCapturingConsole` + `makeFixedClock`）的等价性。
>
> 关联：P2-H、T2.H.3、CL.136、ADR-028
>
> 最后更新：2026-07-07

---

## 1. 背景与问题

迁移自 Python `pytest` + `pytest-asyncio` 的测试基础设施后，TS 端基于 `bun:test` + `effect` 重写测试运行时（ADR-028）。原 CodePilot `packages/core/test/lib/effect.ts` 期望使用 `effect/testing` 提供的 `TestConsole` 与 `TestClock`；但本项目实际依赖 effect@3.21.4（详见 `dependency-version-baseline.md` T2.C.3），该版本下 `effect/testing` 模块不可用，必须自建替代。

`audit-findings.md` 在 Phase 6 测试质量类（H 维度）登记为「effect/testing 不可用（自建替代）」。

---

## 2. 当前替代方案

### 2.1 实现位置

| 模块 | 文件 | 行数 | 角色 |
|------|------|------|------|
| 捕获式 Console + 固定 Clock | `packages/core/src/testing/test-effect.ts` | 238 | 提供 `makeCapturingConsole` / `makeFixedClock` / `runTest` / `runTestExpectFailure` / `TestLayer` |
| bun:test 集成工厂 | `packages/core/src/testing/test-effect-factory.ts` | 250 | 提供 `it.effect` / `it.live` / `testEffect(layer)` / `testEffectShared(layer)` |

### 2.2 关键 API

```ts
// 1. 捕获式 Console：捕获 log/info/warn/error/debug/trace 到内部 Ref
const cc = yield* makeCapturingConsole
yield* Console.log("hello")
const logs: ReadonlyArray<CapturedLog> = yield* cc.getLines

// 2. 固定 Clock：currentTimeMillis/currentTimeNanos 返回固定值，sleep 立即返回
const clock = makeFixedClock(0)

// 3. 一站式运行器：返回 { value, logs, textLines }
const { value, logs } = await runTest(program)

// 4. bun:test 工厂
const it = testEffect(Layer.mergeAll(MyService.defaultLayer))
it.effect("does the thing", () => Effect.gen(...))
it.live ("real clock path",  () => Effect.gen(...))
```

### 2.3 设计要点

- **Console 是 default service**：通过 `Console.withConsole(program, cc.console)` 在运行时覆盖默认 Console（不能通过 `Effect.provideService` 覆盖 default services）。
- **Clock 是 default service**：同理通过 `Effect.withClock(program, clock)` 覆盖。
- **TypeScript 类型保留**：`withConsole`/`withClock` 不会从 `R` 中移除 Console/Clock，因此内部将 effect cast 为 `R=never`。
- **共享 memoMap**：`testEffectShared` 使用 `Layer.makeMemoMap`（3.21.4 API，原 CodePilot 用 `Layer.makeMemoMapUnsafe()`）构建共享 Layer，使 Bus/Session 等有状态服务跨测试保持实例一致。

---

## 3. effect/testing 在 effect@3.21.4 中的可用性验证

### 3.1 直接验证

```bash
$ bun -e "require('effect/testing')"
ERR Cannot find module 'effect/testing' from 'D:\Project\编码智能体CLI\[eval]'
```

### 3.2 包导出清单（`packages/cli/node_modules/effect/package.json`）

effect@3.21.4 的 `exports` 字段共 187 个子路径，**不包含 `./testing`**。与 Test 相关的子路径仅有：

| 子路径 | 说明 |
|--------|------|
| `./TestAnnotation` | 测试注解单值 |
| `./TestAnnotationMap` | 测试注解映射 |
| `./TestAnnotations` | 测试注解服务（聚合） |
| `./TestClock` | **虚拟时钟（可调度时间）** |
| `./TestConfig` | 测试配置（repeats, samples, shrinks） |
| `./TestContext` | 测试上下文聚合 |
| `./TestLive` | live 服务访问器（在 TestClock 下调用真实时钟） |
| `./TestServices` | 测试服务聚合 |
| `./TestSized` | 生成器尺寸服务 |

**关键缺失**：

- ❌ `./TestConsole`：**完全不存在**（既不在 `effect/testing`，也不作为单独子路径导出）
- ❌ `effect/testing`：**整个子模块不存在**（effect 4.x 才引入 `effect/testing` 聚合导出）

### 3.3 结论

- `effect/testing` 模块在 effect@3.21.4 中**不可用**（包未导出该子路径，运行时验证 `Cannot find module`）。
- `TestConsole` 在 effect@3.21.4 中**不存在**（无单独导出，也无聚合导出）。这是自建 `makeCapturingConsole` 的根本原因。
- `TestClock` 在 effect@3.21.4 中**可用**（单独导出于 `./TestClock`）。

---

## 4. 功能等价性对比

### 4.1 Console 维度

| 能力 | `makeCapturingConsole`（自建） | `TestConsole`（官方） |
|------|-------------------------------|----------------------|
| 捕获 log/info/warn/error/debug/trace | ✅ 全部捕获到 Ref | ✅（4.x 才提供） |
| 读取已捕获行（按 level 过滤） | ✅ `getLines` | ✅ `lines`/`output` |
| 清空已捕获行 | ✅ `clear` | ✅ `clear` |
| 与 `Console.withConsole` 集成 | ✅（生成 `Console.Console` 实现） | ✅ |
| 其他方法（assert/count/group/table/time*） | no-op（不影响测试） | 部分支持 |

**等价性结论**：在「Console 输出捕获 + 断言」这一核心测试场景下，`makeCapturingConsole` 与 `TestConsole` 功能等价；自建版本仅将少用方法简化为 no-op，不影响业务测试断言。

### 4.2 Clock 维度

| 能力 | `makeFixedClock`（自建） | `TestClock`（官方） |
|------|------------------------|-------------------|
| 固定 `currentTimeMillis`/`currentTimeNanos` | ✅ | ✅ `setTime` |
| `sleep` 立即返回 | ✅（no-op） | ⚠️ 需 `adjust`/`setTime` 推进时间才会触发回调 |
| 按时间调度 Effect（如 `Effect.timeout`） | ❌ 不支持调度 | ✅ 完整调度能力 |
| 与 `Effect.withClock` 集成 | ✅ | ✅ |

**等价性结论**：
- 对于「不需要时间调度的测试」（绝大多数业务测试），`makeFixedClock` 与 `TestClock` 等价。
- 对于「需要测试 `Effect.timeout` / `Effect.sleep` 调度行为」的场景，`makeFixedClock` **不等价**——目前项目内此类测试稀少，且这些场景已通过 `it.live`（真实 Clock）路径覆盖。
- 若未来需要更精细的虚拟时间调度，可考虑切到 `TestClock`（详见 §5）。

### 4.3 bun:test 集成维度

| 能力 | `test-effect-factory.ts`（自建） | `effect/testing` 提供 |
|------|-------------------------------|---------------------|
| `it.effect(name, effect)` | ✅ 虚拟 Clock + 捕获 Console | ✅ |
| `it.live(name, effect)` | ✅ 真实 Clock + 捕获 Console | ✅ |
| `it.effect.only` / `it.effect.skip` | ✅ | ✅ |
| `testEffect(layer)` 工厂 | ✅ | ✅ |
| `testEffectShared(layer)` 共享 memoMap | ✅ | ⚠️ 需自行包装 |
| bun:test `test`/`test.only`/`test.skip` 集成 | ✅ | ✅ |

**等价性结论**：bun:test 集成层功能完全等价，且自建版本显式支持 `testEffectShared` 跨测试共享 memoMap（4.x `effect/testing` 需自行包装）。

---

## 5. 是否切换的建议

### 5.1 短期（保持现状）

**建议：不切换**。理由：

1. **`TestConsole` 不可用**：自建 `makeCapturingConsole` 是无替代方案，必须保留。
2. **当前方案已通过验证**：1912 个测试用例（详见 T2.H.1）全部基于自建方案运行通过，证明其稳定性。
3. **迁移成本高于收益**：将 `makeFixedClock` 切换为 `TestClock` 仅能多支持少量时间调度测试，但需引入新的时间推进 API 学习成本与适配代码。
4. **effect 版本未升级**：当前 effect@3.21.4，4.0 正式版尚未发布（详见 `dependency-version-baseline.md` T2.C.3 升级触发条件）。

### 5.2 中期（评估点）

**触发条件**：当以下任一条件成立时，应重新评估切换：

1. effect 4.0 正式版发布且 `effect/testing` 聚合导出稳定可用。
2. 出现需要测试 `Effect.timeout` 调度行为的用例（当前 `it.live` 已能覆盖真实时钟场景）。
3. 上游 OpenCode 切换到 effect 4.x 并使用 `effect/testing`（参考价值）。

### 5.3 长期（升级时切换路径）

当 effect 升级到 4.x 后：

1. 评估 `effect/testing` 是否同时导出 `TestConsole` 与 `TestClock`。
2. 若 `TestConsole` 可用：将 `makeCapturingConsole` 替换为 `TestConsole.make`，并保留 `CapturedLog` 类型适配层（避免大面积改测试断言）。
3. 若 `TestClock` 满足调度需求：将 `makeFixedClock` 替换为 `TestClock`，并改造依赖时间调度的测试。
4. 保留 `testEffect`/`testEffectShared` 工厂 API 不变（仅内部实现切换）。

---

## 6. 风险与已知限制

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| `makeFixedClock` 不支持时间调度 | 无法测试 `Effect.timeout` 行为 | 当前用 `it.live` + 真实 sleep 覆盖；稀少场景可接受 |
| `makeCapturingConsole` 简化部分方法（count/group/table） | 极少数依赖 count/group 的测试无法验证这些方法本身 | 业务测试不依赖，可接受 |
| 自建方案需在 effect 升级时回归测试 | 升级成本 | 升级触发条件已记录于 `dependency-version-baseline.md` |

---

## 7. 相关文档

- ADR-028：测试基础设施迁移（pytest → bun:test）
- `docs/migration/dependency-version-baseline.md` T2.C.3：effect 版本偏差说明
- `phase-6-testing-quality.md`：Phase 6 测试质量日志（含异常说明）—— 文件未单独落地，相关条目见 `docs/migration/deferred-items-tracker.md` §6
- `packages/core/src/testing/test-effect.ts`：自建替代实现
- `packages/core/src/testing/test-effect-factory.ts`：bun:test 集成工厂
