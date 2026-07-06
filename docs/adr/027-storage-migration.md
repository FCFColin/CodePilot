# ADR-027: 存储迁移策略(CodePilot 文件存储 → OpenCode Drizzle SQLite)

> **Status**: Accepted
> **Date**: 2026-07-06
> **Tags**: storage, migration, sqlite, drizzle, data-migration

## Context

本 ADR 处理 CodePilot(Python,JSON/JSONL 文件存储 + 4 表 SQLite)迁移至 OpenCode 风格(TypeScript,Drizzle SQLite 19 表 + 事件溯源)过程中的存储层选型与既有用户数据迁移策略。本 ADR 是 ADR-028(测试基础设施)的上游决策——ADR-028 的存储测试范式依赖本 ADR 对 schema 迁移路径的界定。本 ADR 关联 T5.2 风险 A3(SQLite vs JSON 语义损失)/A11(EventV2 事件溯源引入复杂度)/A12(跨进程并发与 filelock 替代缺失)与 T5.3 风险 D1(既有用户会话/记忆数据迁移)/D2(配置文件兼容性)/D3(Schema 演进中断风险)/D4(数据语义损失)/B2(数据迁移不可逆)/E5(Drizzle ORM RC 版本依赖)。

### 1. CodePilot 当前存储架构

CodePilot 采用**双层存储**模式(SQLite 主 + JSON/JSONL fallback),包含以下组件(详见 T1.5、T1.2):

- **主 SQLite 数据库**(4 表):
  - `schema_migrations`:schema 版本追踪(应用层迁移)
  - `sessions`:会话元数据(id + JSON 序列化的 messages 数组)
  - `memories`:记忆条目(id + text + scope + workspace_root + created_at + schema_version)
  - `audit_logs`:审计日志
- **应用层迁移表**:`data_migration` 表(独立于 `schema_migrations`)
- **JSON/JSONL fallback 文件**:
  - MemoryManager 双层:SQLite 优先 + JSON fallback(项目级 `<workspace>/.codepilot/memories.json` + 全局级 `~/.codepilot/memories.json`)
  - 旧版 Markdown `<workspace>/.codepilot/memories.md` 自动迁移到 JSON
  - AuditLogger 双模式:SQLite 优先 + JSONL fallback(12 种 StrEnum 事件类型,>10MB 轮转 + 5 备份保留)
  - `filelock.FileLock(is_singleton=True)` 跨进程锁(仅在 JSON 路径使用)
- **RepoMap 独立 SQLite 缓存**:`<workspace>/.codepilot/repomap_cache.db`(`symbols` 表,key TEXT PRIMARY KEY + value TEXT)
- **原子写**:`atomic_write` 保证 JSON 文件写入原子性

### 2. OpenCode 目标存储架构

OpenCode 采用**全 Drizzle ORM + SQLite**架构(详见 T2.7):

- **19 张 Drizzle 表**(含 1 张 legacy `control_account`):事件溯源五表(`event` / `event_sequence` / `session_message` / `session_input` / `session_context_epoch`)+ 业务表(`session` / `message` / `tool_call` / `permission_request` / `permission_decision` 等)
- **schema 分散**:各业务模块的 `sql.ts` 文件通过 `drizzle.config.ts` 的 glob `./src/**/*.sql.ts` 与 `./src/**/sql.ts` 收集
- **37 个 TypeScript migration 文件**:首文件 `20260127222353_familiar_lady_ursula.ts` 创建 8 张初始表,尾文件 `20260622202450_simplify_session_input.ts`
- **`schema.gen.ts`**:由 `script/migration.ts` 生成全量建表 SQL,首次启动一次性执行
- **PRAGMA 配置**:`journal_mode=WAL` / `synchronous=NORMAL` / `busy_timeout=5000` / `cache_size=-64000` / `foreign_keys=ON` / `wal_checkpoint(PASSIVE)`
- **并发控制**:WAL + `busy_timeout=5000` + `Semaphore.make(1)`
- **`DatabasePath` 自定义类型**:`absoluteColumn` / `directoryColumn` / `pathColumn` / `absoluteArrayColumn`,跨平台路径分隔符归一化为 `/`
- **`$type<...>` 编译时类型注入**:仅 TS 编译时生效,SQLite 层 `data`/`metadata` 仍是 `text({mode:"json"})` 无内部 schema 约束(静默语义损失点)

### 3. 关键语义差异

迁移过程中存在以下不可忽视的语义损失点(详见 T4.6 数据模型映射表、T5.2 风险 A3):

| 维度 | CodePilot(JSON/SQLite) | OpenCode(Drizzle SQLite) | 语义损失 |
| --- | --- | --- | --- |
| JSON 字段自由度 | 任意结构,无 schema 约束 | drizzle schema 强约束 | JSON 自由字段丢失,需显式建模 |
| messages 存储 | 数组下标索引 | `session_message` 表行 + `seq` 单调递增 | 下标 → seq 映射,顺序语义变化 |
| tool_calls | messages 内嵌 | `tool_call` 表独立行 | 内嵌 → 关联表 |
| token_usage | 单字段聚合 | 5 列拆分(input/output/cache_read/cache_write/reasoning) | 聚合 → 拆分,历史数据缺细节列 |
| audit_logs | 12 种 StrEnum 事件类型 | `event` 事件溯源表 | 事件类型 → event kind 映射 |
| 时间戳 | ISO 字符串(微秒精度) | 毫秒精度整数 | 精度从微秒降到毫秒 |
| 路径表示 | OS 原生分隔符 | `DatabasePath` 归一化为 `/` | Windows 路径反斜杠归一化 |
| `$type<...>` | 不适用 | TS 编译时注入,SQLite 层仍是 `text({mode:"json"})` | 编译时类型检查在运行时不生效 |

### 4. 既有用户数据迁移问题

CodePilot 已有生产用户,其会话历史与记忆数据需要迁移(详见 T5.3 风险 D1/D2/B2):

- **会话数据**:用户积累的 `sessions` 表 + JSONL 会话日志需迁移至 `session` / `session_message` / `session_input` 等表
- **记忆数据**:MemoryManager 双层存储(SQLite + JSON + legacy Markdown)需迁移至 `memory` 表
- **审计数据**:`audit_logs` 12 种事件类型需映射至 `event` 事件溯源表
- **配置文件**:`~/.codepilot/` 配置目录结构与 OpenCode 的 `~/.opencode/` 不一致(详见 T5.3 风险 D2)
- **不可逆性**:数据迁移一旦执行无法回滚(详见 T5.3 风险 B2),需备份原数据

### 5. 决策约束

- **Drizzle ORM 为 RC 版本**(`drizzle-orm@1.0.0-rc.2`,详见 T5.3 风险 E5):RC 版本 API 可能变更,生产依赖存在风险
- **Schema 演进中断风险**:迁移执行器 `migration.ts:apply()` 逻辑为"库非空但无 session 表 → `Effect.die("Database is not empty and has no session table")`",中断后无法继续(详见 T5.3 风险 D3)
- **跨进程并发**:TS 环境 `filelock` 需用 `proper-lockfile` 替代,跨进程锁机制缺失(详见 T5.2 风险 A12)
- **事件溯源复杂度**:EventV2 引入 `(aggregate_id, seq)` uniqueIndex 约束与五表关联,学习成本与维护成本上升(详见 T5.2 风险 A11)
- **数据迁移不可逆**:备份原数据是必要前置条件(详见 T5.3 风险 B2)


## Options

### Option 1: 全盘 Drizzle(直接采用 OpenCode 19 表 + 事件溯源)

- **存储层**:完全采用 OpenCode 的 19 张 Drizzle 表 schema,通过 `schema.gen.ts` 生成全量建表 SQL 首次启动一次性执行
- **既有数据**:通过一次性迁移脚本将 CodePilot 4 表 + JSON 文件转换写入 Drizzle 表
- **schema 演进**:沿用 OpenCode 的 37 个 migration 文件 + `drizzle-kit` 迁移工作流

**优势**:
- 与 OpenCode 主仓库存储架构完全一致(T2.7 schema 收集机制),后续同步上游 schema 变更成本最低
- 事件溯源五表提供完整审计能力(`event` / `event_sequence` / `session_message` / `session_input` / `session_context_epoch`)
- `$type<...>` 编译时类型检查在开发期捕获类型错误(T2.7,尽管运行时仍为 `text({mode:"json"})`)
- `DatabasePath` 自定义类型自动处理跨平台路径归一化(T2.7)
- WAL + `busy_timeout=5000` + `Semaphore.make(1)` 提供成熟的并发控制(T2.7)
- 无需维护 JSON shim 兼容层,代码路径单一

**劣势**:
- Drizzle ORM 为 RC 版本(`drizzle-orm@1.0.0-rc.2`,详见 T5.3 风险 E5),API 可能变更,生产依赖风险
- schema 分散在各业务模块 `sql.ts` 中(T2.7),定位与维护成本高于集中式 schema
- 37 个 migration 文件管理成本高,且迁移执行器 `Effect.die` 中断后无法继续(详见 T5.3 风险 D3)
- 既有用户数据需一次性转换,不可逆(详见 T5.3 风险 B2),转换失败则数据丢失
- JSON 自由字段语义损失:CodePilot messages 数组下标 → `session_message` 表 seq 单调递增,顺序语义变化(详见 T5.2 风险 A3)
- token_usage 聚合字段拆分为 5 列,历史数据缺细节列,需填默认值(详见 T4.6)
- 时间戳精度从微秒降到毫秒(T5.2 风险 A3)
- EventV2 事件溯源五表引入复杂度,学习成本与维护成本上升(详见 T5.2 风险 A11)
- 跨进程并发依赖 `proper-lockfile` 替代 Python `filelock`,需重新验证(详见 T5.2 风险 A12)

### Option 2: 保留 JSON 兼容层(JSON shim,Drizzle 仅用于新数据)

- **存储层**:Drizzle SQLite 作为新数据存储,保留 JSON/JSONL 文件作为读兼容层
- **既有数据**:不迁移,通过 JSON shim 适配器读取旧 JSON 文件
- **schema 演进**:Drizzle schema 管理新数据,JSON 文件保持原结构

**优势**:
- 既有用户数据零迁移成本,无不可逆风险(规避 T5.3 风险 B2/D1)
- 过渡期可保持双格式,降低迁移风险
- JSON shim 适配器可独立开发与测试
- 旧数据读取失败不影响新数据写入

**劣势**:
- 双存储路径长期共存,代码复杂度倍增(需维护 Drizzle 读写 + JSON 读 shim 两套路径)
- JSON shim 无法享受 Drizzle schema 约束与 `$type<...>` 类型检查
- 事件溯源能力对新旧数据不一致:新数据有完整 `event` 审计,旧数据仅 JSONL
- 双存储数据一致性维护成本高(查询需合并两源)
- 长期技术债务:JSON shim 最终仍需下线,迁移推迟而非消除
- 跨进程并发仍需 `proper-lockfile` 保护 JSON 文件(详见 T5.2 风险 A12)

### Option 3: 双写过渡(CodePilot 写 JSON + Drizzle,逐步切换读路径)

- **过渡期**:写入时同时写 JSON 文件与 Drizzle SQLite,读路径逐步从 JSON 切换到 Drizzle
- **既有数据**:通过后台迁移脚本异步转换,转换完成即切换读路径
- **终止条件**:所有读路径切换至 Drizzle 后,停止 JSON 写入,下线 JSON shim

**优势**:
- 渐进式迁移,降低一次性转换的不可逆风险(部分缓解 T5.3 风险 B2/D1)
- 过渡期可灰度切换读路径,出现问题可回退至 JSON 读
- 既有用户数据异步迁移,不阻塞功能上线
- 双写期间可对比验证数据一致性

**劣势**:
- 双写性能开销:每次写入需维护两套存储,写延迟增加
- 双写一致性风险:若 JSON 写成功但 Drizzle 写失败,数据不一致(需补偿机制)
- 过渡期代码复杂度最高(写双路径 + 读切换逻辑 + 一致性校验)
- 过渡期可能持续数月,技术债务累积
- 跨进程并发需同时锁 JSON 与 SQLite(详见 T5.2 风险 A12)
- 双写期间 schema 演进需同步两套 schema(JSON shim + Drizzle migration)

### Option 4: 一次性迁移工具(离线脚本转换,迁移后纯 Drizzle)

- **存储层**:迁移完成后纯 Drizzle SQLite(同 Option 1)
- **既有数据**:提供独立的离线迁移 CLI 工具(`codepilot-migrate`),用户主动执行
- **迁移流程**:备份原数据 → 离线脚本转换 → 完整性校验 → 切换至 Drizzle

**优势**:
- 迁移过程显式可控,用户决定迁移时机(规避自动迁移的不可逆风险,详见 T5.3 风险 B2)
- 离线脚本可完整校验数据完整性后再切换,失败可回退(备份原数据)
- 迁移完成后纯 Drizzle,无 JSON shim 长期债务(同 Option 1 优势)
- 迁移工具可独立测试与版本化,与主代码解耦
- 可针对不同 CodePilot 版本提供迁移适配器

**劣势**:
- 用户需手动执行迁移工具,体验不及自动迁移(需文档与引导)
- 迁移工具开发与维护成本(需覆盖 CodePilot 所有版本的存储格式)
- 迁移期间服务不可用(离线迁移需停机)
- Drizzle RC 版本风险同 Option 1(详见 T5.3 风险 E5)
- schema 分散与 `Effect.die` 中断风险同 Option 1(详见 T5.3 风险 D3)
- 语义损失点同 Option 1(messages 下标 → seq、token_usage 拆分、时间戳精度、路径归一化)

### Option 5: 混合策略(分模块迁移 + 一次性工具兜底)

- **存储层**:分模块采用不同策略
  - **会话/记忆数据**:一次性迁移工具(同 Option 4)转换至 Drizzle
  - **审计数据**:双写过渡(同 Option 3),旧 audit_logs JSONL 保留读,新事件写 `event` 表
  - **RepoMap 缓存**:不迁移,首次启动重新生成(`symbols` 表为缓存,可重建)
- **既有数据**:按模块分阶段迁移,高风险模块优先工具化

**优势**:
- 按风险等级分模块迁移,平衡迁移成本与风险
- RepoMap 缓存可重建,零迁移成本
- 审计数据双写过渡,保留历史 JSONL 可追溯
- 会话/记忆数据一次性工具迁移,可控可校验
- 灵活度高,可根据实际迁移效果调整各模块策略

**劣势**:
- 策略复杂度最高,需明确各模块迁移边界与时机
- 混合存储路径并存期间,跨模块查询需适配多源
- 审计数据双写的一致性风险(同 Option 3)
- 会话/记忆数据迁移工具的不可逆风险(同 Option 4,详见 T5.3 风险 B2)
- 各模块迁移策略不同,文档与测试覆盖成本高
- 最终仍需统一至纯 Drizzle,混合策略仅推迟而非消除 JSON 下线


## Consequences

### 短期(0-3 个月)

- 无论选择哪个 Option,均需先完成**数据备份机制**(原数据完整备份是迁移前置条件,详见 T5.3 风险 B2)
- Option 1/4/5 涉及一次性迁移,需开发与测试迁移脚本,工期集中
- Option 2/3 涉及双路径共存,代码复杂度立即上升
- Drizzle RC 版本依赖风险在迁移初期即暴露(`drizzle-orm@1.0.0-rc.2`,详见 T5.3 风险 E5)
- 跨进程并发需引入 `proper-lockfile` 替代 Python `filelock`(详见 T5.2 风险 A12)
- `Effect.die` 中断风险需在迁移执行器中处理(详见 T5.3 风险 D3)

### 长期(6-12 个月)

- Option 1/4 最终态为纯 Drizzle,与 OpenCode 主仓库 schema 同步成本最低
- Option 2/3 的 JSON shim 若未及时下线,将成为长期技术债务
- Option 5 的混合策略最终需收敛至纯 Drizzle,过渡期管理成本高
- 事件溯源五表若采用,长期审计能力强,但维护成本与学习成本持续(详见 T5.2 风险 A11)
- Drizzle ORM 若从 RC 进入稳定版,RC 版本风险消除(详见 T5.3 风险 E5)
- Schema 分散在各业务模块 `sql.ts` 的维护成本长期存在(T2.7)

## Decision

Option 1: 全盘 Drizzle(直接采用 OpenCode 19 表 + 事件溯源)

全盘采用 Drizzle SQLite,直接复用 OpenCode 19 表结构(schema.gen.ts)并引入事件溯源(event sourcing)模式。所有数据(包括 session/config/auth/vcr/watch/telemetry)全部迁移至 Drizzle,不保留 JSON 兼容层。与 OpenCode 上游完全一致,可直接复用其 37 个迁移文件与 schema 设计。事件溯源用于 session_message 等需要历史追溯的场景。

---

## 数据迁移路径分析

### 1. CodePilot 表/文件 → OpenCode 表核心映射(11 项)

| # | CodePilot 源 | OpenCode 目标表 | 映射类型 | 备注 |
| --- | --- | --- | --- | --- |
| 1 | `sessions` 表(messages JSON 数组) | `session` + `session_message` + `session_input` | 拆分映射 | messages 数组下标 → `session_message.seq` 单调递增(详见 T5.2 风险 A3) |
| 2 | `memories` 表 | `memory`(若存在) | 直接映射 | 字段对齐:id + text + scope + workspace_root + created_at |
| 3 | `audit_logs` 表(12 种 StrEnum 事件类型) | `event` + `event_sequence` | 事件映射 | 12 种事件类型 → event kind 映射,需建立映射表(详见 T5.2 风险 A3) |
| 4 | `schema_migrations` 表 | `__drizzle_migrations` | 替换映射 | 应用层迁移表替换为 Drizzle 内置迁移表 |
| 5 | `data_migration` 表 | 无直接对应表 | 弃用/重建 | 应用层迁移逻辑由 Drizzle migration 接管 |
| 6 | MemoryManager JSON fallback(`<workspace>/.codepilot/memories.json`) | `memory` 表 | 文件→表映射 | 项目级 JSON → memory 表行,scope=project |
| 7 | MemoryManager JSON fallback(`~/.codepilot/memories.json`) | `memory` 表 | 文件→表映射 | 全局级 JSON → memory 表行,scope=global |
| 8 | MemoryManager legacy Markdown(`memories.md`) | `memory` 表 | 间接映射 | 先 md → JSON(CodePilot 已有逻辑),再 JSON → 表 |
| 9 | AuditLogger JSONL fallback | `event` 表 | 文件→表映射 | JSONL 行 → event 行,需映射 12 种事件类型 |
| 10 | RepoMap 缓存(`repomap_cache.db` `symbols` 表) | 无对应表 / 重建 | 重建映射 | 缓存可重建,不迁移 |
| 11 | 会话 JSONL 日志(若存在) | `session_message` 表 | 文件→表映射 | JSONL → session_message 行,seq 单调递增 |

**直接对应表(6 项)**:#1、#2、#3、#6、#7、#9
**无对应表/需重建(5 项)**:#4(替换)、#5(弃用)、#8(间接)、#10(重建)、#11(视情况)

### 2. MemoryManager 双层存储 → memory 表字段映射

| CodePilot 字段 | OpenCode memory 表字段 | 转换说明 |
| --- | --- | --- |
| `id` | `id` | 直接映射 |
| `text` | `content` / `text` | 字段名待确认(需查 OpenCode memory schema) |
| `scope` | `scope` | 直接映射(project / global) |
| `workspace_root` | `workspace_path`(`DatabasePath` 归一化) | 路径分隔符归一化(详见 T2.7 `DatabasePath`) |
| `created_at`(ISO 字符串) | `created_at`(毫秒整数) | ISO → 毫秒时间戳,精度从微秒降到毫秒(详见 T5.2 风险 A3) |
| `schema_version` | 无直接对应 | CodePilot 内部版本,迁移后由 Drizzle migration 接管 |
| JSON fallback 文件路径 | 无对应 | 文件路径信息丢失,需写入 `metadata` JSON 字段(若有) |
| legacy Markdown 来源标记 | 无对应 | 来源信息丢失 |

### 3. session JSONL → session_message 表映射

| CodePilot session JSONL 字段 | OpenCode session_message 表字段 | 转换说明 |
| --- | --- | --- |
| `session_id` | `session_id` | 直接映射 |
| `messages[].role` | `role` | 直接映射(user / assistant / system / tool) |
| `messages[].content` | `content`(`text({mode:"json"})`) | 直接映射,但 `$type<...>` 仅编译时检查,运行时无约束(详见 T2.7) |
| `messages[].tool_calls` | `tool_call` 表(独立行) | 内嵌 → 关联表,需建立 `message_id` 关联 |
| `messages` 数组下标 | `seq`(单调递增) | 下标 → seq,顺序语义变化(详见 T5.2 风险 A3) |
| `messages[].token_usage`(聚合) | `input_tokens` / `output_tokens` / `cache_read_input_tokens` / `cache_write_input_tokens` / `reasoning_tokens`(5 列) | 聚合 → 拆分,历史数据缺细节列,需填默认值 0(详见 T4.6) |
| `created_at`(ISO) | `created_at`(毫秒) | 精度损失(详见 T5.2 风险 A3) |
| `metadata`(自由 JSON) | `metadata`(`text({mode:"json"})`) | 自由 JSON 保留,但无内部 schema 约束(详见 T2.7 `$type<...>`) |
| `path`(OS 原生) | `path`(`DatabasePath` 归一化为 `/`) | Windows 路径归一化(详见 T2.7) |

**session_input / session_context_epoch 补充映射**:

| CodePilot 字段 | OpenCode 表字段 | 转换说明 |
| --- | --- | --- |
| 用户输入文本 | `session_input.content` | 需从 messages 中提取 role=user 内容 |
| 上下文窗口切片 | `session_context_epoch` | CodePilot 无对应概念,迁移时留空,新会话开始填充 |

### 4. 数据完整性校验方案

迁移完成后需从以下维度校验数据完整性:

| 维度 | 校验方法 | 风险关联 |
| --- | --- | --- |
| 行数对账 | CodePilot 源记录数 == OpenCode 目标表行数 | T5.3 风险 D1 |
| 字段非空率 | 关键字段(id / session_id / created_at)非空率 100% | T5.3 风险 D4 |
| 顺序完整性 | `session_message.seq` 连续无间断,`(aggregate_id, seq)` uniqueIndex 不冲突 | T5.2 风险 A11 |
| 时间戳单调性 | `created_at` 随 `seq` 单调递增 | T5.2 风险 A3 |
| 路径归一化 | Windows 路径全部归一化为 `/`,无反斜杠残留 | T2.7 `DatabasePath` |


## References

- `d:\Project\编码智能体CLI\docs\migration\sections\T2.7-sqlite-drizzle.md` - OpenCode SQLite+Drizzle 存储分析(关键参考,提供 19 表 schema、37 migration、`$type<...>` 静默语义损失点、schema 分散、`DatabasePath`、PRAGMA 配置、`Effect.die` 中断风险)
- `d:\Project\编码智能体CLI\docs\migration\sections\T1.2-dependency-versions.md` - CodePilot 依赖版本(存储相关)
- `d:\Project\编码智能体CLI\docs\migration\sections\T1.5-extensions-repomap.md` - CodePilot 扩展模块(MemoryManager 双层 SQLite+JSON、RepoMap 缓存、AuditLogger 双模式)
- `d:\Project\编码智能体CLI\docs\migration\sections\T3.2-extensions-mapping.md` - 扩展模块映射(db 模块迁移难度中,4 表 → 19 表)
- `d:\Project\编码智能体CLI\docs\migration\sections\T4.6-storage-testing-paradigm.md` - 存储与测试范式转换(21 行数据模型映射表、6 类字段映射)
- `d:\Project\编码智能体CLI\docs\migration\sections\T5.2-architecture-risks.md` - 架构风险(A3 SQLite vs JSON 语义损失 / A11 EventV2 事件溯源复杂度 / A12 跨进程并发与 filelock 替代)
- `d:\Project\编码智能体CLI\docs\migration\sections\T5.3-ops-resource-data-eco-rollback-risks.md` - 数据类风险(D1 既有用户数据迁移 / D2 配置兼容性 / D3 Schema 演进中断 / D4 数据语义损失 / B2 数据迁移不可逆 / E5 Drizzle RC 版本)
- `d:\Project\编码智能体CLI\docs\adr\022-runtime-selection.md` - ADR 格式参考
- `d:\Project\编码智能体CLI\docs\adr\024-server-architecture.md` - ADR 格式参考
- `d:\Project\编码智能体CLI\docs\adr\025-client-protocol.md` - ADR 格式参考
- Drizzle ORM 文档:https://orm.drizzle.team
- Drizzle SQLite JSON 列:https://orm.drizzle.team/docs/column-types/sqlite
