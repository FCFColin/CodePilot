# ADR-006: Effect v4 Beta 迁移评估

## 状态

Proposed（评估完成，决策为「延后迁移」—— 待 v4 GA 后催生独立实施 spec）

## 上下文

### 当前状态

CodePilot CLI 全栈基于 Effect-TS 实现（详见 ADR-004），核心域所有 Service / Schema / Layer / Stream 都构建在 Effect 之上：

- `effect@^3.21.4`
- `@effect/platform@^0.96.2`
- `@effect/platform-node@^0.107.0`
- `@effect/schema@^0.75.5`

10 个 `@codepilot/*` 包共约 88k 行 TypeScript 代码，Effect API 调用密度极高（详见下文「项目影响面统计」）。

### 评估动机

Effect 官方已在 npm 发布 `4.0.0-beta` tag（截至本文档撰写时最新为 `4.0.0-beta.97`，距最新发布约 11 小时；下载量最大的 beta 版本为 `beta.83` 与 `beta.74`，单版本周下载量达 180–240 万次），且官方仓库已公开 `MIGRATION.md` 与 `migration/` 目录下的 11 份专题迁移指南。社区出现「v4 是否可上生产」的讨论。

`bridge-benchmark-gaps-v1` 规格的 P1-11 要求：**仅评估，不实施**——产出本 ADR，决策是否迁移；若决策迁移，催生独立 spec，不在本 ADR 中规划具体迁移步骤。

### 评估范围

本 ADR 覆盖以下四项：

1. Effect v4 与 v3.21 的 API 差异（SubTask 39.1）
2. 迁移成本估算（SubTask 39.2 之一）
3. 收益分析（SubTask 39.2 之二）
4. 决策：是否迁移、何时迁移（SubTask 39.3）

## 决策

**延后迁移**（Defer）。

- 当前不启动任何 v4 迁移工作
- 等待 Effect v4 正式 GA（脱离 `beta` tag、`latest` tag 切换到 `4.x`）后再重新评估
- 一旦 v4 GA 且生态包（`@effect/platform` / `@effect/ai` / `@effect/sql`）同步发布 v4 稳定版，立即催生独立实施 spec（例如 `effect-v4-migration-v1`），其中详细规划 codemod、分阶段迁移、回归测试策略
- 在 v4 GA 前，新增代码继续遵循 ADR-004 的 v3.21 模式（`Context.Tag("Name")<Self, Interface>()` / `Schema.TaggedError` / `Layer.effect` / `Layer.mergeAll`）

## 理由

决策基于以下五点事实，逐条展开：

### 理由 1：v4 仍处于活跃 beta，API 尚未冻结

- npm `latest` tag 仍指向 `3.21.4`（2025-06-18 发布），`beta` tag 指向 `4.0.0-beta.97`
- 官方 `MIGRATION.md` 开篇明确写道：*"Effect v4 is currently in beta. APIs may change between beta releases. This guide will evolve as the beta progresses and community feedback is incorporated."*
- beta 发布密度极高：近 30 天内从 `beta.83` 一路迭代到 `beta.97`，共 14 个 beta 版本，平均每 2 天一个；其中 `beta.89` → `beta.90` 之间还出现下载量从 93 跃升到 32,062 的现象，说明生态在试探性跟进但尚未稳定
- 在 API 仍在变动时启动迁移，等于追逐移动靶——今日的 codemod 明日即失效

### 理由 2：迁移成本巨大，与「仅评估」预算严重不匹配

详细统计见下文「项目影响面统计」。简而言之：

- **100+ 文件**需要修改（项目总计约 10 个包，几乎所有 `*.ts` 文件都触及 Effect API）
- **~1,500+ 处 API 调用**需要重写或重命名
- 项目大量使用的 `Context.Tag("Name")<Self, Interface>()` 模式在 v4 中被 `Context.Service<Self, Shape>()(id)` 取代——**参数顺序反转**，无法靠正则替换安全完成，必须逐处人工核对类型参数
- `Schema.TaggedError`（项目 71 个文件、151 处使用）在 v4 中改名为 `TaggedErrorClass`
- `Schema.Struct/Union/Tuple/Literal/Record` 从变参改为数组语法（41 个文件、337 处）
- `Effect.catchAll/catchSome/catchAllCause`（74 个文件、237 处）大量重命名
- `Effect.fork` → `Effect.forkChild`、`Effect.forkDaemon` → `Effect.forkDetach`
- `Runtime<R>` 类型整体移除，需改为 `Context<R>` + `Effect.runForkWith`

这还只是机械改动；**行为变更**（如 Layer 跨 `Effect.provide` 调用的自动 memoization）需要逐场景审查是否会破坏现有依赖图构建逻辑——`cli/src/app.ts` 的 `Layer.mergeAll` 组合根尤其需要回归测试。

### 理由 3：v4 的核心收益对 CLI 场景吸引力有限

v4 官方宣传的两大收益：

1. **Fiber 运行时重写**：内存占用降低、执行速度提升
2. **Bundle size 大幅减小**：最小 Effect 程序 `~6.3 KB`（min+gzip），加 Schema `~15 KB`

但 CodePilot 是 **本地 CLI / Electron 桌面应用**，不是浏览器应用：

- CLI 启动时间是关键指标，但当前 v3.21 的启动开销已经在可接受范围（`packages/core/bench/startup.bench.ts` 基准可证）
- Bundle size 在 Node.js / Electron 运行时几乎无意义——没有网络下载成本
- Fiber 性能改进对单用户本地 CLI 的 LLM 流式响应场景收益边际化（瓶颈在 LLM API 网络延迟，不在 fiber 调度）

收益最显著的场景（高并发服务端、浏览器 bundle）与 CodePilot 的部署形态不重合。

### 理由 4：生态包尚未全部 v4 GA

v4 的重大架构变化之一是「**包整合**」——`@effect/platform` / `@effect/rpc` / `@effect/cluster` / `@effect/sql` 等 formerly 独立包的内容被合并进核心 `effect` 包的 `effect/unstable/*` 路径下。

CodePilot 当前依赖：

- `@effect/platform@^0.96.2`（在 `cli` / `desktop` / `tui` / `mcp` / `core` 中广泛使用，例如 `@effect/platform/HttpServer` / `@effect/platform/FileSystem` / `@effect/platform/Terminal`）
- `@effect/platform-node@^0.107.0`
- `@effect/schema@^0.75.5`（虽然项目代码已主要使用 `effect/Schema`，但 `@effect/schema` 仍在依赖列表中）

迁移到 v4 意味着：

- 所有 `@effect/platform/*` 导入路径需要改写为 `effect/unstable/http/*` / `effect/FileSystem` / `effect/Terminal` 等
- `effect/unstable/*` 模块**可能在 minor 版本间发生破坏性变更**（官方明确说"unstable modules may receive breaking changes in minor releases"），等于把项目暴露在持续维护风险下
- `@effect/ai` 系列包（`@effect/ai-anthropic` / `@effect/ai-openai` 等）虽未在 CodePilot 直接依赖，但若未来考虑接入也会受 v4 生态统一版本号约束

### 理由 5：v3.21 仍被官方维护，不存在安全/EOL 倒计时

- v3.21.4 在 2025-06-18 发布，v3.21.3 在 2025-06-05 发布——**官方仍在为 v3.21 线发布 patch 修复**
- 没有 v3.x 进入 EOL 的官方声明
- CodePilot 没有迫使其必须立即迁移的外部压力（例如 v3.x 的某个严重 bug 阻塞生产）

综上五点，「成本/收益/风险」三角均指向「延后」。

## 备选方案

### 方案 A：立即迁移到 v4 beta（否决）

在当前 beta 阶段启动迁移。

**否决理由**：
- beta API 仍在变动，codemod 一次写完几周内即失效
- `effect/unstable/*` 路径的破坏性变更风险无法锁定
- 1500+ 处 API 修改 + 数百个测试用例回归，工作量超出本 spec「仅评估」预算数倍
- 一旦迁移过程中 v4 final 发布且 API 再次调整，需要二次返工

### 方案 B：完全不迁移，永久留在 v3.x（否决）

声明 CodePilot 永久使用 v3.x，不评估 v4。

**否决理由**：
- v3.x 终将进入 EOL，届时被动迁移压力更大
- v4 的 fiber 重写与 Schema API 现代化在长期具有不可忽视的维护性收益
- 失去跟进 Effect 生态演进的窗口，未来若需使用 v4 独有的 `@effect/ai` 新特性（例如 `Tool.EmptyParams`、`catchReason` 等新组合子）将被锁死
- 应保持「定期重新评估」的开放姿态，而不是一刀切拒绝

### 方案 C：延后迁移，待 v4 GA 后重新评估（采纳）

当前不启动迁移工作；监控 v4 进展，待以下**全部**触发条件满足时催生独立实施 spec：

1. npm `latest` tag 切换到 `4.x`（脱离 beta）
2. `@effect/platform` / `@effect/platform-node` / `@effect/schema` 发布与 v4 stable 对齐的版本
3. `effect/unstable/*` 中 CodePilot 依赖的模块（`http` / `httpapi` / `cli` / `persistence` / `process` / `terminal` 等）至少有一个稳定化为 `effect/*` 顶层模块
4. 官方 `MIGRATION.md` 顶部声明 *"Effect v4 is currently in beta"* 的提示被移除

**采纳理由**：
- 锁定 v3.21 当前稳定性，避免 beta 期返工
- 保留长期迁移路径，不与生态脱节
- 触发条件客观可验证，不依赖主观判断
- 与本 spec 「仅评估，不实施」的预算一致

## 影响

### 正面影响（决策带来的好处）

- **零迁移成本**：当前迭代周期内不投入任何迁移工时
- **稳定性延续**：v3.21.4 仍是 npm `latest`，社区文档 / StackOverflow 答案 / AI 训练语料密度最高
- **测试套件不受冲击**：项目已有的数百个测试用例继续在 v3.21 上运行，无需大规模回归
- **关注点聚焦**：工程资源集中在本 spec 其他 P0/P1 任务（例如 P0-3 opaque Tool 重构、P1-10 schema 独立化），而不是框架迁移

### 负面影响（决策带来的代价）

- **错过 v4 早期红利**：fiber 性能改进、Schema API 现代化在 v4 GA 前无法享受
- **技术债务累积**：随着 v3.x 进入维护模式（仅 patch，无 minor 新功能），项目对 Effect 新特性的需求可能被迫推迟或自行实现
- **最终迁移成本上升**：v4 GA 后项目代码量可能进一步增长，待那时迁移的绝对工作量更大（但相对比例不变）
- **`@effect/platform` 等 formerly 独立包的版本漂移**：v3 线的 `@effect/platform@0.96.x` 与 v4 整合后的 `effect/unstable/http` 在功能上会逐渐分叉，长期可能存在 bug fix 不同步

### 中性影响

- ADR-004 的所有架构原则（`Context.Tag` / `Layer.effect` / `Layer.mergeAll` / `Schema.TaggedError` / `Effect.scoped` + `Effect.addFinalizer` / `Queue.dropping` + `Stream.takeUntilEffect`）在 v3.21 上继续有效
- 本 ADR 不修改任何代码，不影响任何运行时行为
- 本 ADR 不创建任何兼容 shim 或抽象层——直接保持 v3.21 原生用法

## 评估详情

### SubTask 39.1：v4 与 v3.21 的 API 差异

#### 1. 核心 Service 定义模式（**重大破坏性变更**）

| v3.21 | v4 | 差异性质 |
|---|---|---|
| `Context.Tag("Name")<Self, Shape>()` | `Context.Service<Self, Shape>()("Name")` | **参数顺序反转**：v3 标识符在前，v4 类型参数在前、标识符作为构造调用参数 |
| `Context.GenericTag<T>(id)` | `Context.Service<T>(id)` | 重命名 |
| `Effect.Tag("Name")<Self, Shape>()` | `Context.Service<Self, Shape>()("Name")` | 合并到 `Context.Service`；accessor proxy 移除，改用 `Service.use` / `Service.useSync` |
| `Effect.Service<Self>()("Name", { effect, dependencies })` | `Context.Service<Self>()("Name", { make })` | 不再自动生成 `.Default` Layer；`dependencies` 选项移除，改用 `Layer.provide` 显式串联 |
| `Context.Reference<Self>()("Name", { defaultValue })` | `Context.Reference<T>("Name", { defaultValue })` | 类型参数简化 |
| `.Default` / `.Live` 命名约定 | `.layer` / `.layerTest` / `.layerConfig` 命名约定 | 命名约定变更（非强制，但官方推荐） |

**关键风险**：`Context.Tag("Name")<Self, Shape>()` → `Context.Service<Self, Shape>()("Name")` 不是简单的字符串替换——参数顺序反转意味着 codemod 必须解析 TypeScript AST 才能安全迁移，正则替换会破坏泛型推断。

#### 2. Schema API（**大量重命名 + 结构变更**）

| v3.21 | v4 | 差异性质 |
|---|---|---|
| `Schema.TaggedError` | `TaggedErrorClass` | 重命名 |
| `Schema.Struct({ ... })` | `Schema.Struct({ ... })` | 不变 |
| `Schema.Literal("a", "b")` | `Schema.Literals(["a", "b"])` | 变参 → 数组 + 重命名 |
| `Schema.Union(A, B)` | `Schema.Union([A, B])` | 变参 → 数组 |
| `Schema.Tuple(A, B)` | `Schema.Tuple([A, B])` | 变参 → 数组 |
| `Schema.Record({ key, value })` | `Schema.Record(key, value)` | 参数结构变更 |
| `Schema.decodeUnknown` | `Schema.decodeUnknownEffect` | 重命名 |
| `Schema.decode` | `Schema.decodeEffect` | 重命名 |
| `Schema.decodeEither` | `Schema.decodeExit` | 重命名 |
| `Schema.encode` / `encodeUnknown` / `encodeEither` | `encodeEffect` / `encodeUnknownEffect` / `encodeExit` | 重命名 |
| `Schema.validate*` | 移除（改用 `decode*` + `toType`） | **移除** |
| `Schema.asSchema` | `revealCodec` | 重命名 |
| `Schema.encodedSchema` | `toEncoded` | 重命名 |
| `Schema.typeSchema` | `toType` | 重命名 |
| `Schema.annotations(ann)` | `annotate(ann)` | 重命名 |
| `Schema.parseJson()` / `parseJson(schema)` | `UnknownFromJsonString` / `fromJsonString(schema)` | 重命名 |
| `Schema.pattern(regex)` | `String.check(isPattern(regex))` | 重构 |
| `Schema.UUID` / `ULID` | `String.check(isUUID())` / `String.check(isULID())` | 重构 |
| `Schema.nonEmptyString` | `isNonEmpty` | 重命名 |
| `Schema.BigIntFromSelf` / `SymbolFromSelf` / `URLFromSelf` / `RedactedFromSelf` / `DateFromSelf` / `DurationFromSelf` / `ChunkFromSelf` / `OptionFromSelf` / `EitherFromSelf` 等 | 去掉 `FromSelf` 后缀（`BigInt` / `Symbol` / `URL` / `Redacted` / `Date` / `Duration` / `Chunk` / `Option` / `Result`） | 批量重命名 |
| `Schema.greaterThan` / `lessThan` / `between` / `int` / `minLength` 等 filter | `isGreaterThan` / `isLessThan` / `isBetween` / `isInt` / `isMinLength` + `check(...)` | 批量重命名 + 调用方式变更 |
| `Schema.Data` | 移除（`Equal.equals` 在 v4 默认做深比较） | **移除** |
| `Schema.keyof` | 移除 | **移除** |
| `Schema.pick("a")` / `omit("a")` | `mapFields(Struct.pick(["a"]))` / `mapFields(Struct.omit(["a"]))` | 重构 |
| `Schema.partial` / `partialWith` / `required` | `mapFields(Struct.map(Schema.optional))` / `mapFields(Struct.map(Schema.optionalKey))` / `mapFields(Struct.map(Schema.requiredKey))` | 重构 |
| `Schema.extend(structB)` | `mapFields(Struct.assign(fieldsB))` 或 `fieldsAssign(fieldsB)` | 重构 |
| `Schema.transform(from, to, { decode, encode })` | `from.pipe(decodeTo(to, SchemaTransformation.transform({ decode, encode })))` | 重构 |
| `Schema.attachPropertySignature("k", "v")` | `mapFields(f => ({...f, k: tagDefaultOmit("v")}))` | 重构 |
| `Schema.format(schema)` | `SchemaRepresentation.fromAST(schema.ast)` + `toMultiDocument` + `toCodeDocument` | **重大重构**（输出代码文档对象而非字符串） |
| `ParseResult.ArrayFormatter.formatError(error)` | `SchemaIssue.makeFormatterStandardSchemaV1()(error.issue).issues` | **重大重构**（v4 schema 解析失败抛 `Schema.SchemaError`，含 `issue` 字段） |
| `Schema.asserts(schema)(input)` | `Schema.asserts(schema, input)` | 签名变更（半自动） |
| `Schema.optionalWith(schema, opts)` | 视 opts 而定，需逐处 manual 审查 | **手动迁移** |

#### 3. Effect 错误处理（**批量重命名**）

| v3.21 | v4 | 差异性质 |
|---|---|---|
| `Effect.catchAll` | `Effect.catch` | 重命名 |
| `Effect.catchAllCause` | `Effect.catchCause` | 重命名 |
| `Effect.catchAllDefect` | `Effect.catchDefect` | 重命名 |
| `Effect.catchTag` / `catchTags` / `catchIf` | 不变 | — |
| `Effect.catchSome` | `Effect.catchFilter` + `Filter.fromPredicate` | 重命名 + API 重构（不再返回 `Option<Effect>`） |
| `Effect.catchSomeCause` | `Effect.catchCauseFilter` | 重命名 |
| `Effect.catchSomeDefect` | **移除** | 移除 |
| — | `Effect.catchReason(errorTag, reasonTag, handler)` | v4 新增 |
| — | `Effect.catchReasons(errorTag, cases)` | v4 新增 |
| — | `Effect.catchEager(handler)` | v4 新增（同步路径优化） |

#### 4. Effect Fiber / Fork（**重命名 + 选项对象**）

| v3.21 | v4 | 差异性质 |
|---|---|---|
| `Effect.fork` | `Effect.forkChild` | 重命名 |
| `Effect.forkDaemon` | `Effect.forkDetach` | 重命名 |
| `Effect.forkScoped` / `forkIn` | 不变 | — |
| `Effect.forkAll` | **移除**（改用 `forkChild` 逐个 fork 或高级并发组合子） | 移除 |
| `Effect.forkWithErrorHandler` | **移除**（改用 `Fiber.join` / `Fiber.await`） | 移除 |
| — | `forkChild` / `forkDetach` / `forkScoped` / `forkIn` 全部接受 `{ startImmediately?, uninterruptible? }` 选项 | v4 新增 |

#### 5. Cause 结构（**数据结构扁平化**）

v3 的 `Cause<E>` 是六变体递归树：`Empty | Fail | Die | Interrupt | Sequential | Parallel`。

v4 扁平化为 `reasons: ReadonlyArray<Reason<E>>`，`Reason` 只有三种：`Fail | Die | Interrupt`。`Empty` / `Sequential` / `Parallel` 变体移除——空 cause 用空数组表示，多错误用扁平数组收集。

**影响**：
- 任何对 `cause._tag` 做 switch 的代码需要改为遍历 `cause.reasons`
- `Cause.isFailType` / `isDieType` / `isInterruptType` 等 type guard 改为 reason 级别（`Cause.isFailReason(reason)`）
- `Cause.failureOption` → `Cause.findErrorOption`、`Cause.failureOrCause` → `Cause.findError` 等
- `Cause.sequential` / `Cause.parallel` 构造器统一为 `Cause.combine`
- `NoSuchElementException` / `TimeoutException` 等 `*Exception` 类全部改名为 `*Error`

#### 6. Runtime（**`Runtime<R>` 类型移除**）

v3 的 `Runtime<R>` 接口（封装 `Context<R>` + `RuntimeFlags` + `FiberRefs`）在 v4 中移除。改用 `Context<R>` 直接执行。

- `Runtime.runFork(runtime)(effect)` → `Effect.runForkWith(services)(effect)`
- `Effect.runtime<R>()` → `Effect.context<R>()`
- `Runtime` 模块仅保留 `Teardown` / `defaultTeardown` / `makeRunMain` 三个进程生命周期工具

#### 7. Layer（**API 不变，但 memoization 行为变更**）

`Layer.effect` / `Layer.scoped` / `Layer.provide` / `Layer.mergeAll` / `Layer.fresh` 等 API 签名**保持不变**——这是为数不多的大面积兼容点。

但 **行为变更**：v3 中每次 `Effect.provide` 调用创建独立的 memoization scope，同一 Layer 在两次 `provide` 调用中会被构建两次；v4 中 `MemoMap` 默认跨 `Effect.provide` 调用共享（除非显式 `{ local: true }`）。

**风险**：项目 `cli/src/app.ts` 通过 `Layer.mergeAll` 组合根一次性 provide 所有 Layer，目前不受影响；但任何散落在子代理 / 工具执行路径上的局部 `Effect.provide` 调用需要审查是否依赖了 v3 的"重复构建"副作用。

#### 8. FiberRef → Context.Reference

`FiberRef` 在 v4 中合并到 `Context.Reference`。任何 `FiberRef.make` / `FiberRef.get` / `FiberRef.set` / `FiberRef.locally` 调用需要迁移到 `Context.Reference` API。

#### 9. 包结构（**重大重组**）

v4 引入「**单一版本号**」策略——所有 Effect 生态包共享版本号同步发布。同时大量 formerly 独立包被合并进核心 `effect` 包：

| v3 独立包 | v4 位置 |
|---|---|
| `@effect/platform`（HTTP / FileSystem / Terminal 等） | `effect/unstable/http/*` / `effect/FileSystem` / `effect/Terminal` 等 |
| `@effect/rpc` | `effect/unstable/rpc/*` |
| `@effect/cluster` | `effect/unstable/cluster/*` |
| `@effect/cli` | `effect/unstable/cli/*` |
| `@effect/sql/Model` | `effect/unstable/schema/Model` |
| `@effect/opentelemetry` | `effect/unstable/observability/*` |
| `@effect/experimental/*` | `effect/unstable/{eventlog,persistence,reactivity,devtools}/*` |
| `@effect/ai` | `effect/unstable/ai/*` |
| `effect/Either` | `effect/Result` |
| `effect/JSONSchema` | `effect/JsonSchema` |
| `effect/TRef` / `TMap` / `TSet` / `TQueue` 等 STM 模块 | `effect/TxRef` / `TxHashMap` / `TxHashSet` / `TxQueue` 等 |
| `effect/TestClock` / `FastCheck` | `effect/testing/TestClock` / `effect/testing/FastCheck` |

**关键风险**：`effect/unstable/*` 模块**可能在 minor 版本间发生破坏性变更**，与 v3 严格 semver 不同。CodePilot 若迁移，需要明确哪些功能必须使用 unstable 模块、哪些可以用 stable 顶层模块替代。

官方迁移映射表涵盖 **290 个模块映射、43 个无对应模块、53 个 API 重命名**——这是迁移工作的主要参考。

#### 10. 性能 / Bundle（**v4 核心卖点**）

- Fiber 运行时重写，内存占用降低、执行速度提升（官方未给出具体数字，但 beta 社区反馈积极）
- 核心 `effect` 包支持激进 tree-shaking：最小 Effect 程序 `~6.3 KB`（min+gzip），加 Schema `~15 KB`
- 引入 `unstable` 模块分级机制，让稳定模块与实验性模块在同一包内共存

### SubTask 39.2 之一：项目影响面统计

基于对 `packages/**` 的 Grep 统计（截至本 ADR 撰写时）：

| API 模式 | 出现次数 | 受影响文件数 | 迁移类型 |
|---|---|---|---|
| `Context.Tag("Name")<Self, Interface>()` 模式 | 116 | 82 | **重大**：参数顺序反转，需 AST 级 codemod |
| `Schema.TaggedError` 派生类 | 151 | 71 | 重命名为 `TaggedErrorClass` |
| `Schema.Struct` / `Union` / `Tuple` / `Literal` / `Record` / `optionalWith` | 337 | 41 | 变参 → 数组、重构 |
| `Schema.decodeUnknown` / `decode` / `decodeEither` / `encode` / `validate*` | 76 | 17 | 重命名 + `validate*` 移除 |
| `Effect.gen` / `tryPromise` / `promise` / `fork` | 103 | 35 | `fork` → `forkChild` |
| `Layer.effect` / `scoped` / `mergeAll` / `provide` | 219 | 100 | API 不变；memoization 行为需审查 |
| `Effect.catchAll` / `catchSome` / `catchAllCause` / `catchAllDefect` / `catchSomeCause` / `catchSomeDefect` | 237 | 74 | 批量重命名 + `catchSomeDefect` 移除 |
| `Queue.dropping` / `unbounded` / `bounded` / `Ref.make` / `Stream.*` | 797 | 100 | 主要不变；STM 模块若使用需重命名 |
| `Runtime` / `Effect.runtime` | 90 | 22 | `Runtime<R>` 移除，改 `Context<R>` + `runForkWith` |
| `@effect/platform/*` 导入路径 | 未单独统计，但 `cli` / `desktop` / `tui` / `mcp` / `core` 均有 | — | 全部改写为 `effect/unstable/*` 或 `effect/*` |

**汇总估算**：

- **受影响文件数**：100+（项目几乎全部 `*.ts` 文件）
- **API 调用修改点**：~1,500+ 处机械改动 + ~50–100 处需人工审查（Layer memoization 行为、`optionalWith` 选项、`Schema.format` 重构、Cause 树遍历等）
- **测试影响**：项目已有数百个测试用例（`*.test.ts` / `*.bench.ts` / integration-test / e2e-test），全部需要回归
- **整体规模**：10 个 `@codepilot/*` 包共约 88k 行 TypeScript

### SubTask 39.2 之二：收益分析

#### 收益 1：性能改进（中等收益，CLI 场景弱化）

- Fiber 运行时重写：内存与 CPU 改进
- 对 CodePilot（单用户本地 CLI / Electron 桌面应用）：LLM API 网络延迟是主瓶颈，fiber 调度优化收益边际化
- 启动时间基准（`packages/core/bench/startup.bench.ts`）可量化验证，但预计改进幅度 < 10%

#### 收益 2：Bundle size（对 CLI 几乎无意义）

- v4 最小程序 `~6.3 KB`（min+gzip）
- CodePilot 不发布到浏览器，Node.js / Bun / Electron 运行时无 bundle size 压力
- 唯一相关场景：Electron 渲染进程的 SolidJS bundle——但渲染进程不直接使用 Effect

#### 收益 3：API 现代化（长期维护性收益）

- `Context.Service` 统一了 `Context.Tag` / `Effect.Tag` / `Effect.Service` 三套并行的 service 定义机制——降低认知负担
- `Schema` API 命名更一致（`isGreaterThan` 等 `is` 前缀 filter、`*Effect` / `*Exit` 后缀明确返回类型）
- Cause 扁平化简化了错误处理逻辑
- `catchReason` / `catchReasons` / `catchEager` 等新组合子提供更精细的错误恢复能力

#### 收益 4：生态统一版本号（双刃剑）

- 不再需要追踪 `effect@3.x` + `@effect/platform@0.x` + `@effect/sql@0.x` 等独立版本组合的兼容性
- 但代价是必须整体升级，无法局部选择

#### 收益 5：长期维护（战略收益）

- v3.x 终将进入 EOL，提前规划迁移路径避免被动
- 跟进 `@effect/ai` 生态的新特性（v4 的 `Tool.EmptyParams`、`catchReason` 等）
- 与社区主流 Effect 项目保持同步（OpenCode 等同类 CLI 工具已在评估 v4）

### SubTask 39.3：决策矩阵

| 维度 | 立即迁移 (A) | 永不迁移 (B) | 延后迁移 (C) ✓ |
|---|---|---|---|
| **API 稳定性** | 差（beta 仍变） | N/A | 等 GA 后最优 |
| **迁移成本** | 极高（1500+ 处 + 100+ 文件） | 零 | GA 后仍需付出，但一次到位 |
| **性能收益** | 立即获得 | 永不获得 | 延迟获得 |
| **Bundle 收益** | 对 CLI 几乎无意义 | 永不获得 | 延迟获得（依然几乎无意义） |
| **生态包同步** | `@effect/platform` 等需配合 beta | 永久独立 | 等 stable 整体升级 |
| **回归风险** | 高（行为变更 + unstable 模块） | 零 | GA 后风险降低 |
| **长期技术债** | 立即清偿 | 持续累积（v3 EOL 后被动） | 可控（监控触发条件） |
| **本 spec 预算** | 严重超支（「仅评估」） | 符合 | 符合 |
| **决策推荐度** | ✗ | ✗ | ✓ |

## 触发条件与后续行动

本 ADR 决策为「延后迁移」，但不代表永久搁置。下列**全部**条件满足时，由架构师发起独立实施 spec（例如 `effect-v4-migration-v1`）：

1. **npm `latest` tag 切换到 `4.x`**（脱离 `beta` tag）
2. **`@effect/platform` / `@effect/platform-node` / `@effect/schema` 发布与 v4 stable 对齐的版本**（不再是 `0.x`）
3. **`effect/unstable/*` 中 CodePilot 依赖的模块**（`http` / `httpapi` / `cli` / `persistence` / `process` / `terminal` 等）**至少有一个稳定化为 `effect/*` 顶层模块**
4. **官方 `MIGRATION.md` 顶部 *"Effect v4 is currently in beta"* 提示被移除**
5. **v4 stable 发布至少 3 个月**（让社区发现并修复 GA 初期的高 severity bug）

独立实施 spec 应包含：

- AST 级 codemod 开发（基于 `ts-morph` 或 Effect 官方提供的 migration agent 工具）
- 分包迁移顺序（建议从叶子包 `db` / `security` 开始，最后迁移组合根 `cli`）
- Layer memoization 行为变更的专项审查清单
- 全量回归测试计划（单元测试 + integration-test + e2e-test + bench）
- 回滚策略（保留 v3.21 分支，至少一个 minor 版本周期内可切换回去）

## 参考

### Effect 官方文档

- Effect v3 → v4 迁移指南总入口：`https://github.com/Effect-TS/effect/blob/main/MIGRATION.md`
- Services 迁移（`Context.Tag` → `Context.Service`）：`https://github.com/Effect-TS/effect/blob/main/migration/services.md`
- Schema v4 迁移：`https://github.com/Effect-TS/effect/blob/main/migration/schema.md`
- 错误处理 `catch*` 重命名：`https://github.com/Effect-TS/effect/blob/main/migration/error-handling.md`
- Forking 重命名：`https://github.com/Effect-TS/effect/blob/main/migration/forking.md`
- Cause 扁平化：`https://github.com/Effect-TS/effect/blob/main/migration/cause.md`
- Layer memoization：`https://github.com/Effect-TS/effect/blob/main/migration/layer-memoization.md`
- `Runtime<R>` 移除：`https://github.com/Effect-TS/effect/blob/main/migration/runtime.md`
- v3 → v4 导入与 API 重命名映射表（290 模块映射 + 53 API 重命名）：`https://github.com/Effect-TS/effect/blob/main/migration/v3-to-v4.md`
- npm `effect` 版本列表：`https://www.npmjs.com/package/effect?activeTab=versions`
- Effect 官方文档站：`https://effect.website/docs/introduction`

### CodePilot 内部参考

- `docs/adr/004-effect-ts-architecture.md` — ADR-004（Effect-TS 全栈架构原则）
- `docs/adr/008-core-package-split.md` — ADR-008（core 拆分，迁移顺序需与之协调）
- `packages/core/package.json` — 当前 `effect@^3.21.4` / `@effect/platform@^0.96.2` / `@effect/schema@^0.75.5` 依赖声明
- `AGENTS.md` — Tech Stack / Code Conventions / Key Patterns
- `.trae/specs/bridge-benchmark-gaps-v1/spec.md` — P1-11 任务定义
