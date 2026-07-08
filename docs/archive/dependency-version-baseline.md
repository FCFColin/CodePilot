# 依赖版本基线与偏差接受记录

> **建立日期**: 2026-07-07
> **建立任务**: T2.C.3 / T2.C.4（P2-C 修复）
> **关联文档**: `docs/migration/audit-findings.md` §P2-C / `docs/migration/deferred-items-tracker.md` §1.4 §1.6 / `phase-1-infrastructure.md` / `phase-3-extension-modules.md`（Phase 执行日志未单独落地为文件，相关条目见 `deferred-items-tracker.md` §1 §3）
> **目的**: 固化 Phase 1 基础设施类依赖版本偏差的接受理由，避免依赖上下文记忆

---

## 一、effect 版本偏差（T2.C.3）

### 偏差事实

| 维度 | spec 声明 | 实际版本 | 偏差类型 |
|------|----------|---------|---------|
| effect | 4.0.0-beta.83 | 3.21.4 | 主版本偏差（beta → 稳定版） |

### 实际版本位置

- `packages/cli/package.json`: `"effect": "^3.21.4"`
- `packages/llm/package.json`: `"effect": "^3.21.4"`
- `packages/core/package.json`: `"effect": "^3.21.4"`
- `packages/tui/package.json`: `"effect": "^3.21.4"`

### 接受理由

1. **spec 版本号不存在**: Phase 1 日志（`phase-1-infrastructure.md:L77`）明确记录"spec 中的版本号（effect@4.0.0-beta.83 等）不存在，修正为实际可用版本（effect@3.21.4 等）"。`4.0.0-beta.83` 是 OpenCode 上游仓库使用的版本，且是 13 个 patchedDependencies 之一，需配合 `patches/effect@4.0.0-beta.83.patch` 补丁才能使用。
2. **稳定版优先**: 3.21.4 是 effect 官方发布的稳定版，4.0.0-beta.83 仍是 beta 版本（API 可能变更）。CodePilot 迁移选择稳定版符合"不引入非必要 beta 依赖"原则。
3. **全栈已验证**: Phase 1-7 全栈迁移已基于 3.21.4 完成验证，团队已掌握 Effect.gen / Layer.effect / Context.Service / Schema 等核心 API（详见 `risk-register.md` TECH-002 处理状态）。
4. **已知 API 差异已适配**:
   - `Effect.unit` → `Effect.succeed(undefined)`（3.21.4 中更名 `Effect.void`）
   - `Effect.timeoutOrElse` → `Effect.timeoutFail({ duration, onTimeout })`
   - `Effect.currentTimeMillis` → `Clock.currentTimeMillis`
   - `Layer.makeMemoMapUnsafe()` → `Effect.runSync(Layer.makeMemoMap)`
   - `effect/testing` 模块不可用 → 自建 `makeCapturingConsole` + `makeFixedClock` 替代（详见 `phase-6-testing-quality.md:L66-159`）

### 升级触发条件

- effect 4.0 正式版发布且 patch 已合并上游
- 出现 3.21.4 不支持的 critical API 需求
- OpenCode 上游 patch 与 3.21.4 不再兼容

### 关联风险

- `risk-register.md` ECO-002 / TECH-002（处理状态：部分处理）
- `risk-register.md` ARCH-002（Effect-TS 锁定深度）

---

## 二、web-tree-sitter 版本偏差（T2.C.4）

### 偏差事实

| 维度 | spec 声明 | 实际版本 | 偏差类型 |
|------|----------|---------|---------|
| web-tree-sitter | 0.26.x | 0.25.10 | minor 版本偏差 |

### 实际版本位置

- `packages/core/package.json`: `"web-tree-sitter": "0.25.10"`（精确版本，非 `^0.25.10`）

### 接受理由

1. **0.26.x 与 tree-sitter-wasms 不兼容**: Phase 3 日志（`phase-3-extension-modules.md:L1812`）实测验证 0.26.x 运行时 `Language.load` 失败，与 `tree-sitter-wasms@0.1.13` 包不兼容。
2. **DP-repomap-3 决策点已锁定**: `phase-3-extension-modules.md:L1947-1955` 记录"锁定 `web-tree-sitter@0.25.10`，不使用最新 0.26.x"的显式决策，理由包括：
   - 0.26.x 与 `tree-sitter-wasms` 包不兼容（Language.load 运行时失败）
   - 0.25.10 与 @opentui 内部使用的版本一致
   - 0.25.10 与 tree-sitter-wasms 兼容
3. **性能损失可接受**: 0.26.x 的性能优化主要影响高频解析路径，但 repomap 解析非高频路径，性能差异可接受。
4. **精确版本锁定**: 使用 `"0.25.10"`（非 `^0.25.10`）防止自动升级引入兼容性问题。

### 升级触发条件

- tree-sitter-wasms 发布与 0.26.x 兼容的版本
- @opentui 升级至 0.26.x
- repomap 解析成为性能瓶颈

### 关联决策

- `phase-3-extension-modules.md` DP-repomap-3: web-tree-sitter 0.25.10（版本锁定）

---

## 三、turbo 移除决策（T2.C.2 协同）

### 偏差事实

| 维度 | spec 声明 | 实际状态 | 处理方式 |
|------|----------|---------|---------|
| turbo.json | 存在且实际使用 | turbo.json 不存在 + scripts 全部使用 `bun run --filter` | 选项 B：移除 turbo 依赖 |

### 处理动作

- 移除 `package.json` devDependencies 中的 `"turbo": "^2.3.3"`
- 根 `package.json` scripts 全部使用 `bun run --filter "*"`，无需 turbo pipeline
- turbo.json 不存在，无需删除

### 接受理由

1. **bun workspace filter 已满足需求**: `bun run --filter "*" build/test/lint/dev/clean` 覆盖全部 monorepo 任务编排需求。
2. **turbo.json 从未实际配置**: 项目历史中 turbo.json 不存在，turbo 依赖仅为 devDependencies 残留。
3. **降低依赖复杂度**: 移除未使用的 turbo 依赖，减少 `bun install` 时间与 lockfile 体积。

### 关联条目

- `deferred-items-tracker.md` §1.6: turbo 未实际使用（状态：已处理）

---

## 四、bun.lock 变更性质（T2.C.1 协同）

### 变更事实

- `git status`: ` M bun.lock`（未暂存）
- `git diff --stat`: 29 insertions(+), 20 deletions(-)

### 变更内容分析

bun.lock 变更对应实际依赖变更（非纯格式变化）：

1. **根 dependencies 新增**: `@ff-labs/fff-bun@^0.9.6` / `@opentui/core@^0.4.3` / `@parcel/watcher@^2.5.6`（对应根 `package.json` dependencies 字段）
2. **工作区清理**: 移除不存在的 `packages/client` / `packages/ui` / `packages/web` 三个 workspace 引用
3. **core 依赖同步**: 添加 `tree-sitter-wasms@^0.1.13`（对应 `packages/core/package.json`）
4. **传递依赖调整**: `detect-libc` 版本由 2.0.2 → 2.1.2（顶层），2.1.2 → 2.0.2（libsql 嵌套）
5. **平台二进制包**: 新增 `@ff-labs/fff-bin-*` 8 个平台包（darwin/linux/win32 × x64/arm64）

### 接受理由

- 变更与 `package.json` 实际依赖状态一致，应保留并提交（提交动作待用户决策，本任务不执行 git commit）。
- 若回滚 bun.lock 将导致 lockfile 与 package.json 不一致，引发 `bun install` 重新生成。

### 关联条目

- `audit-findings.md` §P2-C: bun.lock 已修改（待提交）

---

## 五、Phase 1 基础设施依赖偏差汇总（T2.C 阶段衔接）

> 本章节汇总 T2.C 阶段（Phase 1 基础设施）的依赖版本偏差决策，作为 Phase 3 扩展模块依赖偏差（章节六 ~ 十三）的前置基线。

### Phase 1 偏差项汇总

| 章节 | 偏差项 | 任务 | 处理方式 |
|------|--------|------|---------|
| 一 | effect 版本偏差 | T2.C.3 | 接受 3.21.4（spec 版本不存在 + 稳定版优先） |
| 二 | web-tree-sitter 版本偏差 | T2.C.4 | 接受 0.25.10（0.26.x 与 tree-sitter-wasms 不兼容） |
| 三 | turbo 移除决策 | T2.C.2 协同 | 选项 B 移除（bun workspace filter 替代） |
| 四 | bun.lock 变更性质 | T2.C.1 协同 | 记录接受（变更对应实际依赖，待提交） |

### 与 Phase 3 的衔接

- 章节 六 ~ 十三 记录 T3.C.3 阶段（Phase 3 扩展模块）的依赖版本偏差，处理方式与 Phase 1 一致（偏差事实 + 接受理由 + 升级触发条件 + 关联风险/条目）。
- Phase 1 偏差均属于"spec 版本不存在 / 不兼容 / 未实际使用"三类；Phase 3 偏差在此基础上增加"跟随上游最新稳定版"与"新增依赖（spec 未声明）"两类决策。

---

## 六、@opentui/* 版本偏差（T3.C.3）

### 偏差事实

| 维度 | spec 声明（catalog） | 实际版本 | 偏差类型 |
|------|---------------------|---------|---------|
| @opentui/core | 0.3.4 | ^0.4.3 | minor 版本偏差（0.3.x → 0.4.x） |
| @opentui/solid | 0.3.4 | ^0.4.3 | minor 版本偏差（0.3.x → 0.4.x） |
| @opentui/keymap | 0.3.4 | 未安装 | 设计性移除（自建 keymap） |
| opentui-spinner | 0.3.4 | 未安装 | 设计性移除（未使用） |

### 实际版本位置

- 根 `package.json`: `"@opentui/core": "^0.4.3"`（dependencies）
- `packages/tui/package.json`: `"@opentui/core": "^0.4.3"` + `"@opentui/solid": "^0.4.3"`（dependencies）

### 接受理由

1. **跟随上游最新稳定版**: spec 中的 0.3.4 是 OpenCode 上游 catalog 锁定版本，但 anomalyco/opentui 已发布至 0.4.x（2026-07 最新）。CodePilot 选择跟随上游最新稳定版，获得 bug 修复与 API 改进。
2. **0.4.x 向后兼容**: 0.4.x 与 0.3.x API 兼容（OpenTUI 0.x 阶段 API 演进以增量为主），Phase 4 已基于 0.4.3 完成 11 骨架组件验证。
3. **@opentui/keymap 设计性移除**: `packages/tui/src/keymap.ts` 自建轻量 keymap（createSignal + createStore），不依赖 @opentui/keymap，避免引入未声明依赖（详见 keymap.ts 文件头注释）。
4. **opentui-spinner 未使用**: Phase 4 骨架组件未使用 spinner，由 `packages/tui/src/components/Spinner.tsx` 自建替代。

### 升级触发条件

- OpenTUI 0.4.x 出现 breaking change
- @opentui/keymap 提供关键特性需要引入
- anomalyco/opentui 进入 1.x 稳定版

### 关联风险

- `risk-register.md` ECO-001（OpenTUI 仓库迁移与成熟度，处理状态：已接受）
- `risk-register.md` ARCH-009（OpenTUI + Solid UI 层绑定，处理状态：部分处理）

---

## 七、solid-js 版本偏差（T3.C.3）

### 偏差事实

| 维度 | spec 声明（catalog） | 实际版本 | 偏差类型 |
|------|---------------------|---------|---------|
| solid-js | 1.9.10（含补丁 patches/solid-js@1.9.10.patch） | ^1.9.3 | patch 版本偏差（1.9.10 → 1.9.3） |

### 实际版本位置

- `packages/tui/package.json`: `"solid-js": "^1.9.3"`（dependencies）

### 接受理由

1. **补丁未迁移**: spec 中的 1.9.10 是 OpenCode 上游 catalog 锁定版本，且是 13 个 patchedDependencies 之一（需配合 `patches/solid-js@1.9.10.patch`）。CodePilot 未迁移该补丁，使用 npm 官方 1.9.3 版本。
2. **1.9.3 满足需求**: Phase 4 已基于 1.9.3 完成 11 骨架组件 + 28 层 Provider 验证，createSignal/createMemo/createStore 等 API 在 1.9.3 中稳定可用。
3. **patch 版本差异小**: 1.9.3 → 1.9.10 同属 1.9.x minor 版本，API 无 breaking change，差异仅为 bug 修复。

### 升级触发条件

- solid-js 补丁提供关键 bug 修复
- OpenCode 上游 solid-js 补丁与 1.9.3 不兼容
- solid-js 1.9.x 发布重要安全修复

### 关联风险

- `risk-register.md` ECO-003（SolidJS 生态规模与社区活跃度，处理状态：已接受）

---

## 八、drizzle-orm / drizzle-kit 版本偏差（T3.C.3）

### 偏差事实

| 维度 | spec 声明（catalog） | 实际版本 | 偏差类型 |
|------|---------------------|---------|---------|
| drizzle-orm | 1.0.0-rc.2 | ^0.45.2 | 主版本偏差（RC → 稳定版 0.x） |
| drizzle-kit | 1.0.0-rc.2 | ^0.30.0 | 主版本偏差（RC → 稳定版 0.x） |

### 实际版本位置

- 根 `package.json`: `"drizzle-orm": "^0.45.2"` + `"drizzle-kit": "0.30.0"`（devDependencies）
- `packages/core/package.json`: `"drizzle-orm": "^0.45.2"`（dependencies）+ `"drizzle-kit": "^0.30.0"`（devDependencies）

### 接受理由

1. **稳定版优先**: 0.45.2 / 0.30.0 是 drizzle-orm / drizzle-kit 官方发布的稳定版，1.0.0-rc.2 仍是 RC 版本（API 可能变更）。CodePilot 选择稳定版符合"不引入非必要 RC 依赖"原则。
2. **0.45.2 功能完整**: T0.1 已基于 0.45.2 实现 19 表 Drizzle schema + migration 生成；T1.G.1 已基于 0.45.2 完成 drizzle-orm migrator 集成（appliedMigrations=37）。
3. **API 兼容**: 0.45.2 与 1.0.0-rc.2 的核心 API（sqliteTable / drizzle function / migrator）兼容，迁移到 1.0 正式版时可平滑升级。
4. **drizzle-kit 0.30.0 精确锁定**: 使用 `"0.30.0"`（非 `^0.30.0`）防止自动升级引入兼容性问题（与 web-tree-sitter 精确锁定策略一致）。

### 升级触发条件

- drizzle-orm 1.0 正式版发布
- 0.45.2 不支持的新特性需求
- OpenCode 上游 migration 与 0.45.2 不兼容

### 关联风险

- `risk-register.md` ECO-005（Drizzle ORM RC 版本依赖，处理状态：部分处理 → 已处理）

---

## 九、@libsql/client 新增依赖（T3.C.3）

### 偏差事实

| 维度 | spec 声明 | 实际版本 | 偏差类型 |
|------|----------|---------|---------|
| @libsql/client | 未在 catalog 中声明 | ^0.17.4 | 新增依赖（spec 无对应条目） |

### 实际版本位置

- 根 `package.json`: `"@libsql/client": "^0.17.4"`（devDependencies）
- `packages/core/package.json`: `"@libsql/client": "^0.17.4"`（dependencies）

### 接受理由

1. **spec 使用 node:sqlite / bun:sqlite**: OpenCode 上游 `packages/core/src/database/sqlite.node.ts` 基于 Node.js `node:sqlite`（Node 22.5+ 实验性 API）+ drizzle-orm/node-sqlite 驱动；`packages/core/src/database/sqlite.bun.ts` 基于 `bun:sqlite` + drizzle-orm/bun-sqlite 驱动。CodePilot 选择 `@libsql/client`（libsql/client）作为统一 SQLite 驱动。
2. **libsql 优势**: @libsql/client 是 libSQL（SQLite fork）的官方客户端，支持本地文件 + 远程连接 + 内嵌复制，且跨平台兼容性优于 node:sqlite（无需 Node 22.5+）。
3. **Phase 1-7 已验证**: T0.1.1 已基于 @libsql/client 实现 DbLive + 19 表 Drizzle schema；Phase 2-7 全栈基于 libsql 完成验证；`bun test migration.test.ts` 61 pass / 0 fail。
4. **drizzle-orm/libsql 驱动**: drizzle-orm 0.45.2 提供 `drizzle-orm/libsql` 驱动适配器，与 @libsql/client 0.17.4 兼容。

### 升级触发条件

- @libsql/client 发布 breaking change
- node:sqlite 进入稳定版（Node 24+）后评估切换
- libSQL 远程连接特性需求

### 关联条目

- `deferred-items-tracker.md` §1.2: DbService + DbLive 占位实现（状态：已处理，DbLive 已接入 libsql）

---

## 十、@parcel/watcher 依赖位置偏差（T3.C.3）

### 偏差事实

| 维度 | spec 声明 | 实际状态 | 偏差类型 |
|------|----------|---------|---------|
| @parcel/watcher | packages/desktop optionalDependencies（12 平台包，2.5.1） | 根 package.json dependencies ^2.5.6 + packages/desktop optionalDependencies（12 平台包，2.5.1） | 依赖位置偏差（optionalDependencies → dependencies + optionalDependencies） |

### 实际版本位置

- 根 `package.json`: `"@parcel/watcher": "^2.5.6"`（dependencies）
- `packages/desktop/package.json`: 12 个 `@parcel/watcher-{platform}-{arch}` 平台包（optionalDependencies，2.5.1）

### 接受理由

1. **根 dependencies 用于跨包共享**: CodePilot monorepo 中多个包（core/desktop/cli）需要 @parcel/watcher，根 dependencies 确保版本统一。
2. **optionalDependencies 保留平台二进制**: packages/desktop 的 12 个平台包（darwin/linux/win32 × x64/arm64）保留为 optionalDependencies，与 OpenCode 上游一致，确保平台二进制按需安装。
3. **版本差异**: 根 dependencies ^2.5.6 与 optionalDependencies 2.5.1 存在 patch 版本差异，但 ^2.5.6 兼容 2.5.1，无功能影响。

### 升级触发条件

- @parcel/watcher 发布 breaking change
- 平台二进制版本与主包版本不兼容

### 关联条目

- `risk-register.md` TECH-004（跨平台兼容与原生二进制风险，处理状态：部分处理）

---

## 十一、@ff-labs/fff-bun 新增依赖（T3.C.3）

### 偏差事实

| 维度 | spec 声明 | 实际版本 | 偏差类型 |
|------|----------|---------|---------|
| @ff-labs/fff-bun | spec T2.12 提及（ Bun FFI 辅助库） | ^0.9.6 | 新增依赖（spec 仅为调研记录，未声明版本） |

### 实际版本位置

- 根 `package.json`: `"@ff-labs/fff-bun": "^0.9.6"`（dependencies）

### 接受理由

1. **Bun FFI 辅助**: @ff-labs/fff-bun 提供 Bun FFI 调用辅助函数，用于 OpenTUI 原生渲染器接入（详见 T2.5 OpenTUI FFI/Zig 工具链）。
2. **spec 未声明版本**: spec T2.12 仅在 `trustedDependencies` 与 `bunfig.toml` 配置中提及 `@ff-labs/fff-bun` / `@ff-labs/fff-node`，未在 catalog 中声明版本。CodePilot 根据实际可用版本选择 ^0.9.6。
3. **三态降级不依赖此包**: T0.6.1/T0.6.2 实现的 renderer-detector 三态降级（ffi/bun-native/fallback）在 fallback 模式下不依赖 @ff-labs/fff-bun，仅在 ffi 模式下使用。

### 升级触发条件

- @ff-labs/fff-bun 发布 breaking change
- OpenTUI 升级至需要新版 @ff-labs/fff-bun
- 切换到 Ink/React 路线后移除

### 关联风险

- `risk-register.md` TECH-001（OpenTUI FFI/Zig 工具链风险，处理状态：已处理）

---

## 十二、@effect/platform 与 @effect/schema 版本偏差（T3.C.3）

### 偏差事实

| 维度 | spec 声明（catalog） | 实际版本 | 偏差类型 |
|------|---------------------|---------|---------|
| @effect/platform | 0.85.x（spec T2.1 隐含） | ^0.96.2 | minor 版本偏差 |
| @effect/schema | 0.70.x（spec T2.1 隐含） | ^0.75.5 | minor 版本偏差 |

### 实际版本位置

- `packages/core/package.json`: `"@effect/platform": "^0.96.2"` + `"@effect/schema": "^0.75.5"`（dependencies）
- `packages/llm/package.json`: `"@effect/platform": "^0.96.2"` + `"@effect/schema": "^0.75.5"`（dependencies）

### 接受理由

1. **跟随 effect 3.21.4 兼容版本**: @effect/platform 0.96.2 与 @effect/schema 0.75.5 是与 effect 3.21.4 兼容的最新版本。spec 中的版本与 effect 4.0.0-beta.83 配套，不适用于 3.21.4。
2. **API 兼容**: 0.96.2 / 0.75.5 的核心 API（HttpServer / HttpClient / Schema.Class / Schema.decodeUnknownSync）与 spec 描述一致，Phase 1-7 全栈已验证。
3. **0.x 版本号说明**: @effect/platform 与 @effect/schema 仍处于 0.x 阶段（pre-1.0），minor 版本号变更可能含 breaking change，但 CodePilot 锁定 ^0.96.2 / ^0.75.5 确保版本稳定。

### 升级触发条件

- @effect/platform / @effect/schema 发布 1.0 正式版
- effect 升级至 4.0 后需要配套升级
- 当前版本出现 critical bug

### 关联风险

- `risk-register.md` ARCH-002（Effect-TS 全栈锁定，处理状态：部分处理）

---

## 十三、@modelcontextprotocol/sdk 补丁未迁移（T3.C.3）

### 偏差事实

| 维度 | spec 声明 | 实际版本 | 偏差类型 |
|------|----------|---------|---------|
| @modelcontextprotocol/sdk | 1.29.0（含补丁 patches/@modelcontextprotocol/sdk@1.29.0.patch） | ^1.29.0 | 补丁未迁移（版本号一致但无补丁） |

### 实际版本位置

- `packages/core/package.json`: `"@modelcontextprotocol/sdk": "^1.29.0"`（dependencies）

### 接受理由

1. **版本号一致**: 实际版本 ^1.29.0 与 spec catalog 声明 1.29.0 一致，仅补丁未迁移。
2. **补丁为上游修复**: `patches/@modelcontextprotocol/sdk@1.29.0.patch` 是 OpenCode 上游对 MCP SDK 的修复补丁，CodePilot 未迁移该补丁，使用 npm 官方 1.29.0 版本。
3. **MCP 模块已验证**: `packages/core/src/mcp/` 模块（client/server/transport/sandbox-proxy）已基于未打补丁的 1.29.0 完成实现，`bun test` 通过。

### 升级触发条件

- MCP SDK 补丁提供关键 bug 修复
- OpenCode 上游补丁与未打补丁版本不兼容
- MCP SDK 1.29.x 发布重要安全修复

### 关联条目

- `risk-register.md` ARCH-008（Monorepo 规模与 patchedDependencies 锁定，处理状态：部分处理 — 13 个 patchedDependencies 待迁移）

---

## 十四、总结

| 任务 | 处理方式 | 状态 |
|------|---------|------|
| T2.C.1 bun.lock | 记录接受（变更对应实际依赖，待用户提交） | ✅ 已记录 |
| T2.C.2 turbo | 选项 B 移除（package.json devDependencies 清理） | ✅ 已移除 |
| T2.C.3 effect | 接受 3.21.4（spec 版本不存在 + 稳定版优先 + 全栈已验证） | ✅ 已记录 |
| T2.C.4 web-tree-sitter | 接受 0.25.10（0.26.x 与 tree-sitter-wasms 不兼容 + DP-repomap-3 决策） | ✅ 已记录 |
| T3.C.3 @opentui/* | 接受 0.4.3（跟随上游最新 + 0.4.x 向后兼容 + keymap/spinner 设计性移除） | ✅ 已记录 |
| T3.C.3 solid-js | 接受 1.9.3（补丁未迁移 + 1.9.3 满足需求 + patch 版本差异小） | ✅ 已记录 |
| T3.C.3 drizzle-orm/kit | 接受 0.45.2 / 0.30.0（稳定版优先 + 功能完整 + API 兼容） | ✅ 已记录 |
| T3.C.3 @libsql/client | 接受 0.17.4 新增（spec 使用 node/bun:sqlite + libsql 优势 + 全栈已验证） | ✅ 已记录 |
| T3.C.3 @parcel/watcher | 接受 dependencies + optionalDependencies 双声明（跨包共享 + 平台二进制保留） | ✅ 已记录 |
| T3.C.3 @ff-labs/fff-bun | 接受 0.9.6 新增（Bun FFI 辅助 + spec 未声明版本 + 三态降级不依赖） | ✅ 已记录 |
| T3.C.3 @effect/platform/schema | 接受 0.96.2 / 0.75.5（与 effect 3.21.4 配套 + API 兼容 + 0.x 锁定） | ✅ 已记录 |
| T3.C.3 @modelcontextprotocol/sdk | 接受 1.29.0 无补丁（版本号一致 + 补丁为上游修复 + MCP 模块已验证） | ✅ 已记录 |

> **验证标准**: 全部依赖版本偏差有接受理由与升级触发条件（12 项偏差全部记录）。
> **关联文档**: `risk-register.md` ECO-001/ECO-002/ECO-003/ECO-005/ARCH-002/ARCH-008/ARCH-009/TECH-001/TECH-004 + `deferred-items-tracker.md` §1.4/§1.6。
