# ADR-028: 测试基础设施迁移策略(pytest → bun:test, VCR 迁移)

> **Status**: Accepted
> **Date**: 2026-07-06
> **Tags**: migration, testing, pytest, bun-test, vcr, coverage

## Context

本 ADR 处理 CodePilot 从 Python 测试栈(pytest + VCR + pytest-cov)迁移至 OpenCode 风格 TS 测试栈(bun:test + @opencode-ai/http-recorder)过程中的测试基础设施选型决策。本 ADR 是 T7.7 任务(测试基础设施迁移)的研究型 spec,Options 与 Consequences 章节列出候选方案与优劣势,Decision 见下文。

### 1. CodePilot 现状(依据 T1.6)

**测试栈**:pytest 8.x + pytest-asyncio(`asyncio_mode = "auto"`) + pytest-cov + pytest-benchmark + respx(HTTP mock,dev 依赖) + vcrpy(可选 `[vcr]` 依赖,`vcrpy>=6.0,<7.0`)。

**测试规模**:120 测试文件 / 1749 用例(pytest 1729 + 自定义 20)。分布如下:

| 类别 | 文件数 | 用例数 | 占比 | CI 是否运行 |
|-----|-------|-------|------|-----------|
| 单元测试(`tests/unit/`) | 100 | 1557 | 89.0% | 是(`--cov-fail-under=80`) |
| 集成测试(`tests/integration/`) | 13 | 140 | 8.0% | 是(`--no-cov`) |
| e2e(`tests/e2e/`) | 2 | 25 | 1.4% | 否(仅 `make e2e`) |
| 基准(`tests/bench/`) | 3 | 7 | 0.4% | 独立 `bench` job |
| test_complex | 1 | 12 | 0.7% | 否 |
| regression | 1 | 8 | 0.5% | 否 |

**覆盖率配置与实际数值**(`pyproject.toml` + `coverage.json`):

| 指标 | 配置/数值 |
|------|----------|
| `[tool.coverage.run] source` | `["src/codepilot"]` |
| `branch` | `true` |
| `[tool.coverage.report] fail_under` | `80` |
| `show_missing` | `true` |
| `exclude_lines` | `pragma: no cover` / `def __repr__` / `raise NotImplementedError` / `if __name__ == .__main__.:` / `if TYPE_CHECKING:` |
| `coverage.json` `percent_covered` | **22.11%**(covered_lines 2182 / num_statements 7781) |
| `percent_branches_covered` | **1.18%**(26 / 2204 branches) |

> 说明:`coverage.json` 为本地某次运行快照,`percent_covered` 22.11% 远低于 `fail_under = 80` 门禁。CI `test` job 仅运行 `tests/unit/` + `tests/integration/`,实际通过状态与快照可能存在偏差。

**CI 矩阵**:3 OS(ubuntu/windows/macos) × 3 Python(3.11/3.12/3.13) = **9 组合**,`fail-fast: false`。CI 命令:

```bash
uv run pytest tests/unit/ -v --cov=src/codepilot --cov-report=term-missing --cov-fail-under=80
uv run pytest tests/integration/ -v --no-cov
```

**VCR 设施**:`src/codepilot/testing/vcr.py`(VCR 工厂) + `tests/unit/testing/test_vcr.py`(19 个测试方法，非 cassette 文件；Python 端实际 cassette 数为 0) + vcrpy YAML cassette(具体路径 T1.6 未列出,各 provider 测试中含录制 cassette,总数未统计)。

**共享测试设施**:`tests/conftest.py`(`_make_config()` / `_make_context_config()` 工厂,清除 `CODEPILOT_` env,构造 4 个 provider 桩) + `tests/unit/conftest.py`(`pytest_collection_modifyitems` hook,Windows 跳过 `symlink_escape` 测试) + `tests/unit/tools/conftest.py` + `tests/unit/providers/_helpers.py`。

**供应链安全**(完整):lint(mypy/ruff/import-linter) + bandit + pip-audit + CodeQL(python) + Semgrep + Trivy(container-scan) + cyclonedx-py SBOM + Sigstore 签名 + Cosign 镜像签名。

### 2. OpenCode 目标(依据 T2.11)

**测试栈**:bun:test + Effect TestClock/TestConsole(由 `testEffect` 工厂封装) + `@opencode-ai/http-recorder`(cassette 录制/回放)。

**测试规模**:≥494 测试文件(tui 45 + core 140 + llm 28 + opencode ≥200 + app 81),≥1639 个 `test(`/`describe(`/`it(` 调用(tui 219 + core 312 + llm 70 + opencode ≥1038,app 81 文件未精确统计)。

**覆盖率工具完全缺失**(T2.11 §四):
- 全部 `bunfig.toml` 文件均无 `[coverage]` 段
- 所有 `package.json` 的 `test` 脚本均无 `--coverage` 标志
- `bun test --coverage` 命令存在但仓库未启用
- 无 `coverage.json` 对应产物
- OpenCode 中 "coverage" 字样 4 处均为非代码覆盖率场景(路由覆盖 route coverage、glob 忽略规则、注释)

**VCR 对应物**:`@opencode-ai/http-recorder`,cassette 为 **JSON 格式**(非 YAML),存于 `packages/llm/test/fixtures/recordings/`。现有 8 子目录 39 cassette(anthropic-messages 6 + anthropic-messages-cache 1 + bedrock-converse 3 + cloudflare-ai-gateway 2 + cloudflare-workers-ai 2 + gemini 3 + gemini-cache 1 + openai-chat 4 + openai-compatible-chat 11 + openai-responses 5 + openai-responses-cache 1)。由 `recordedTests` runner + `HttpRecorderInternal.recordingLayer(cassette, {mode: "record" | "replay"})` Effect Layer 驱动。

**Mock 分层策略**(T2.11 §三):
- **TUI 场景**:`createFetch`(路由 pathname 派发,覆盖全部 SDK 路由) + `createEventSource`(SSE 三元组 `{source, emit, response}`) + `TestTuiContexts`(组合 TuiPathsProvider + TuiTerminalEnvironmentProvider + TuiStartupProvider)
- **LLM 场景**:Effect `HttpClient` Layer + `fixedResponse` / `dynamicResponse` / `truncatedStream` / `scriptedResponses` 四种 Layer + `TestLLMServer`(in-process HTTP 服务器,queue/match 模式推送 SSE chunk,支持 `reply()` / `httpError()` / `hang()` / `reset()`)
- **MCP 场景**:`mock.module`(共 20 处,替换 `@modelcontextprotocol/sdk/client/*` 与 `open`)
- **时间场景**:`setSystemTime`(bun:test 内建,仅 `console/core/test/subscription.test.ts` 使用) + Effect `TestClock.layer`(虚拟时间,由 `testEffect` 工厂默认注入)

**共享测试设施**:
- `packages/core/test/preload.ts`(设置 `OPENCODE_DB=:memory:`、`OPENCODE_MODELS_PATH`、`OPENCODE_DISABLE_MODELS_FETCH=true`)
- `packages/opencode/test/preload.ts`(XDG→tmpdir、清除全部 provider/auth env、`initProjectors()`、`afterAll` 中 `AppRuntime.dispose()` + 强制 GC + 重试 rm Windows EBUSY 处理)
- `packages/core/test/lib/effect.ts`(`testEffect` 工厂,封装 `TestClock.layer` + `TestConsole.layer`,导出 `it.effect` / `it.live`)
- `packages/opencode/test/lib/effect.ts`(`testEffectShared` 共享 memoMap + `it.instance`(withTmpdirInstance) + `awaitWithTimeout` / `pollWithTimeout`)
- `packages/opencode/test/lib/llm-server.ts`(`TestLLMServer`)
- `packages/opencode/test/lib/cli-process.ts`(`Bun.spawn` 真实 CLI 入口)
- `packages/tui/test/fixture/tui-sdk.ts`(`createFetch` + `createEventSource`)
- `packages/llm/test/lib/http.ts`(4 种 Effect Layer) + `packages/llm/test/lib/sse.ts`(序列化 helper)
- `packages/llm/test/recorded-test.ts`(`recordedTests` runner)

**测试运行命令**:`bun test --timeout 30000 --only-failures`(`packages/tui` / `packages/opencode`)。`packages/app` 设置 `root = "./src"` 仅在 src 内查找;`packages/tui` 与 `packages/opencode` 的 `bunfig.toml` 通过 `preload` 加载 `@opentui/solid/preload` 与 `./test/preload.ts`。

**CI 矩阵**:2 OS(linux/windows),无版本矩阵(单一 bun 版本)。CI 命令:`GITHUB_ACTIONS=false bun turbo test` + `bun run test:httpapi`(Linux)。

**性能测试**:`perf/test-suite.md` + `script/bench-test-suite.ts`(全量计时) + `script/profile-test-files.ts`(按文件 profiler) + `packages/app/e2e/performance/`(Playwright 浏览器性能基准,含 timeline / timeline-stability / unit 三类)。

### 3. 关键差异(依据 T2.11 §六、T4.6 §三)

| 维度 | CodePilot | OpenCode | 差异性质 |
|-----|-----------|----------|---------|
| 覆盖率门禁 | `fail_under=80` + CI `--cov-fail-under=80` | 无门禁(`bunfig.toml` 无 `[coverage]` 段) | 门禁缺失 |
| 实际覆盖率 | 22.11%(statements)/ 1.18%(branches) | 未测量(工具未启用) | 已测量 → 未测量 |
| VCR cassette 格式 | YAML | JSON | 格式不同 |
| VCR 录制触发 | `@pytest.mark.vcr()` / `with vcr.use_cassette()` | `recordedTests` runner + Effect Layer | 装饰器 → 显式 Layer |
| fixture 机制 | `@pytest.fixture` + `conftest.py` + scope | 无原生 fixture + closure + `beforeEach`/`afterAll` | 装饰器 → closure |
| mock 框架 | `unittest.mock` / `respx` / `freezegun` | `mock.module` / `createFetch` / `setSystemTime` / Effect `TestClock` | 多工具 → 多策略 |
| marker | `markers = [e2e, benchmark, integration]` | 无原生等价,文件路径隔离 | 配置 → 目录 |
| CI 矩阵 | 9 组合(3 OS × 3 Python) | 2 OS(单一 bun 版本) | 9 → 2 |
| 测试规模 | 1749 用例 | ≥494 文件 / ≥1639 调用 | 量级相当,统计口径不同 |
| `exclude_lines` | 5 条规则(`pragma: no cover` 等) | 无对应配置入口 | 配置缺失 |

### 4. 决策约束

本 spec 的 Options 与 Consequences 章节均衡列出各方案优劣势,不夹带倾向性表述,最终决策见 Decision 章节。

## Options

### Option 1: 全盘采用 bun:test(与 OpenCode 一致)

采用 bun:test + Effect TestClock/TestConsole(`testEffect` 工厂) + `@opencode-ai/http-recorder` + `createFetch`/`createEventSource`/`TestLLMServer`/`mock.module` 全套 OpenCode 测试模式。

**优势**:
- 与 OpenCode 主仓库测试基础设施完全一致(T2.11 §一/§二/§三),可直接复用 `testEffect` / `TestLLMServer` / `createFetch` / `recordedTests` 等自建设施。
- Bun 原生性能优势:bun:test 启动快,`--only-failures` 默认筛选失败用例,OpenCode `perf/test-suite.md` 记录的优化假设(如 `httpapi-listen` PTY 路由测试从 10.554s 降至 7.818s)可直接借鉴。
- Mock 策略已有现成模式:TUI 用 `createFetch`/`createEventSource`、LLM 用 Effect `HttpClient` Layer + `TestLLMServer`、MCP 用 `mock.module`、时间用 `setSystemTime` + Effect `TestClock.layer`,分层清晰(T2.11 §三)。
- Effect 测试能力(`it.effect` 虚拟时间 / `it.live` 真实时钟 / `it.instance` 临时目录)由 `testEffect` 工厂统一封装,与 ADR-024 服务端 Effect-TS 选型天然契合。
- 与 ADR-022 运行时选型(若选择 Bun 路径)一致,无双 runtime 测试栈问题。

**劣势**:
- 覆盖率工具缺失:`bunfig.toml` 无 `[coverage]` 段,`fail_under=80` 门禁失效(详见本 ADR "覆盖率门禁策略"小节)。CodePilot 现有 22.11% 覆盖率基线与 80% 门禁的张力在 OpenCode 无对应配置入口。
- VCR 需重写:vcrpy YAML cassette → `@opencode-ai/http-recorder` JSON cassette,19 个 VCR 测试方法（`tests/unit/testing/test_vcr.py`，非 cassette 文件）+ 各 provider 录制 cassette 需逐个迁移或重新录制(详见本 ADR "VCR 迁移专项分析"小节)。
- 1749 用例需逐个迁移:`@pytest.fixture` → closure + `beforeEach`、`@pytest.mark.parametrize` → `test.each()`、`unittest.mock` → `mock.module`、`respx` → `createFetch`/Effect Layer、`freezegun` → `setSystemTime`/`TestClock`、`pytest_collection_modifyitems`(Windows skip)→ `test.skipIf`,工作量与 T5.3 R4 风险描述一致。
- Effect 测试学习曲线:`testEffect` 工厂封装 `TestClock.layer` + `TestConsole.layer`,需理解 Effect `Layer` / `Context.Service` / `Stream` 等概念(与 ADR-024 T2 风险同源)。
- `testRender` 来自 `@opentui/solid` 而非 bun:test 原生,需 OpenTUI 原生 dylib 才能运行(T5.1 T7 风险),CI 需安装 OpenTUI 预编译包。

### Option 2: 保留 pytest + TS 兼容层(双测试栈)

Python 部分测试保留 pytest 运行,TS 新代码用 bun:test,通过子进程或共享 cassette 文件实现跨语言测试协作。

**优势**:
- 渐进迁移:可分模块迁移,Python 测试在迁移期间继续运行,降低初期风险(T5.3 B3 "测试用例不兼容导致回归不可发现"风险缓解)。
- Python 部分测试可保留:1749 用例无需一次性全部迁移,核心模块测试可保留 pytest 直到 TS 实现稳定。
- 降低初期风险:迁移期间始终有可运行的测试基线,回归 bug 可被发现。

**劣势**:
- 维护两套测试栈:pytest(bun 不可运行) + bun:test,团队需同时掌握两套测试范式与工具链。
- CI 矩阵复杂:需同时运行 Python 矩阵(3 OS × 3 Python = 9)与 Bun 矩阵(2 OS),CI 任务数上涨,与 T5.3 O2 "跨平台构建矩阵膨胀"风险叠加。
- 跨语言 mock 困难:pytest 的 `respx`/`vcrpy` 与 bun:test 的 `createFetch`/`http-recorder` 无法共享 cassette,同一 HTTP 交互需在两套测试中各录制一次。
- 与 OpenCode 偏离:OpenCode 主仓库测试基础设施无法直接复用,失去 `testEffect`/`TestLLMServer` 等自建设施的复用机会。
- 双测试栈长期维护成本高:Python 测试需随 Python 实现退役而废弃,废弃前需持续维护,与 T5.3 B4 "知识断层与团队承接能力"风险叠加。
- `fail_under=80` 门禁仅在 pytest 栈生效,bun:test 栈无门禁,迁移期间覆盖率统计分裂。

### Option 3: 混合策略(bun:test 主 + 关键 Python 测试保留)

核心逻辑(如 LayeredCompressor 四层算法、三层安全 CommandFilter、AgentLoop)用 pytest 验证迁移等价性(同一算法在 Python 与 TS 实现下输出一致),UI/集成测试用 bun:test。

**优势**:
- 核心逻辑用 pytest 验证迁移等价性:关键算法(如 LayeredCompressor 21 轮分批、CommandFilter 6 步检查链,详见 T3.4 §四/§五)在 Python 与 TS 实现下行为一致性可通过同一组测试数据验证。
- UI/集成用 bun:test:TUI 渲染(`testRender`)、HTTP API 路由(`test:httpapi`)、CLI 子进程(`cli-process.ts`)用 bun:test,与 OpenCode 一致。
- 关键路径有保障:核心算法迁移错误可通过 pytest 等价性测试捕获,降低 T5.3 B3 "回归不可发现"风险。

**劣势**:
- 双栈维护:同 Option 2,需同时维护 pytest 与 bun:test,CI 矩阵复杂。
- 协调成本:Python 与 TS 实现的接口契约需保持同步,测试数据需在两套栈间共享(可能需 JSON/YAML 中间格式)。
- 覆盖率统计困难:pytest 覆盖 Python 实现,bun:test 覆盖 TS 实现,两者无法合并为统一覆盖率指标,`fail_under=80` 门禁仅在 Python 栈生效。
- 等价性测试设计成本高:需为每个核心算法设计输入/输出对照表,迁移完成后 Python 等价性测试需废弃,一次性投入。
- 与 OpenCode 偏离:核心层测试不采用 `testEffect`/Effect `TestClock`,与 OpenCode 主仓库测试范式分叉。

### Option 4: 重新设计测试体系(不照搬 OpenCode)

引入 vitest / jest 等更成熟的 TS 测试生态,自建覆盖率工具链,不依赖 bun:test 与 OpenCode 自建设施。

**优势**:
- 可引入 vitest/jest 等更成熟生态:vitest 原生支持 coverage(v8/istanbul)、watch 模式、UI、snapshot,生态比 bun:test 完善。
- 可补全覆盖率工具:vitest coverage 支持 `thresholds`(等价 `fail_under`)、`perFile`、`branches`/`functions`/`lines`/`statements` 多维度,可恢复 CodePilot `fail_under=80` 门禁。
- 可引入 `@effect/vitest` 集成(T5.1 T7 缓解措施选项 b):保留 Effect 测试能力(TestClock/TestConsole)但脱离 bun:test。
- 自主可控:测试体系设计可按 CodePilot 实际需求定制,不受 OpenCode 测试基础设施演进约束。

**劣势**:
- 与 OpenCode 偏离:无法复用 `testEffect`/`TestLLMServer`/`createFetch`/`recordedTests` 等自建设施,需重新实现等价 helper。
- 需自研模式:OpenCode 的 `testEffect` 工厂、`TestLLMServer` in-process HTTP、`createEventSource` SSE mock、`recordedTests` cassette runner 等模式需在 vitest/jest 下重新设计。
- 失去复用 OpenCode 测试代码机会:OpenCode ≥494 测试文件中的 helper 与 fixture 无法直接移植。
- 运行时不一致:若生产用 Bun(ADR-022 Option 1/3)、测试用 vitest(基于 Node.js),存在双 runtime 风险(与 T5.1 T6 "Bun vs Node 兼容性"风险叠加);`testRender` 来自 `@opentui/solid`,其 preload 机制绑定 bun:test,迁移到 vitest 需验证兼容性。
- 长期维护成本:与 OpenCode 主仓库测试设施长期分叉,上游测试改进无法直接采纳。

## Consequences

### 短期(0-3 个月)

- **Option 1**:立即可启动测试迁移,复用 OpenCode `testEffect`/`TestLLMServer`/`createFetch` 等设施;但需投入 Effect 测试模式学习(TestClock/TestConsole/Layer),1749 用例逐个迁移工作量与 T5.3 R4 描述一致(高概率 + 中严重度);VCR cassette 需重写(YAML→JSON),19 个 VCR 测试方法（`tests/unit/testing/test_vcr.py`，非 cassette 文件）+ 各 provider cassette 需逐个处理;`fail_under=80` 门禁失效,迁移期间无覆盖率门禁。
- **Option 2**:无需立即迁移全部测试,Python 测试可继续运行;但需同时配置 pytest 与 bun:test 两套 CI,矩阵任务数上涨;跨语言 cassette 无法共享,HTTP 交互需双重录制;迁移期间覆盖率统计分裂(pytest 栈有门禁、bun:test 栈无门禁)。
- **Option 3**:核心算法等价性测试需先设计输入/输出对照表,前置投入大;UI/集成测试可立即用 bun:test;双栈 CI 矩阵同 Option 2;等价性测试为一次性投入,迁移完成后需废弃 Python 部分。
- **Option 4**:需评估 vitest/jest 与 OpenTUI `testRender` 的兼容性(`@opentui/solid/preload` 绑定 bun:test);需自建 `testEffect` 等价 helper;覆盖率工具链可立即恢复(vitest coverage + thresholds),但测试 helper 需从零搭建;与 OpenCode 测试设施完全分叉。

### 长期(6-12 个月)

- **Option 1**:与 OpenCode 主仓库测试设施对齐,可跟随上游测试改进(如 `perf/test-suite.md` 优化假设);Effect 测试能力(TestClock 虚拟时间、TestConsole 输出捕获)持续生效;但覆盖率门禁长期缺失(除非另行引入 c8/istanbul,见"覆盖率门禁策略"小节);VCR cassette 与 OpenCode 上游可共享格式。
- **Option 2**:Python 测试随 Python 实现退役而废弃,废弃前需持续维护;双测试栈技术债长期存在;与 OpenCode 主仓库测试设施长期分叉;CI 矩阵成本长期高于 Option 1。
- **Option 3**:核心算法等价性测试在迁移完成后废弃,投入沉没;长期演化为 Option 1(bun:test 主)或 Option 2(双栈持续);协调成本随模块迁移完成而下降。
- **Option 4**:自主可控但需长期维护自建测试 helper;与 OpenCode 主仓库测试设施长期分叉,上游测试改进无法直接采纳;覆盖率门禁可恢复(vitest thresholds),但失去 OpenCode 测试代码复用机会;若 OpenCode 后续测试设施演进(如引入新 helper),需自行同步。

## VCR 迁移专项分析

> 依据 T1.6 §1.2(VCR 设施)、T2.11 §3.6(HttpRecorder)、T4.6 §3.2(cassette 迁移)。

### 1. 格式差异(vcrpy YAML → @opencode-ai/http-recorder JSON)

| 维度 | CodePilot(vcrpy) | OpenCode(@opencode-ai/http-recorder) |
|-----|------------------|--------------------------------------|
| cassette 格式 | YAML(缩进表示层级) | JSON(大括号 + 引号,体积略大但解析更快) |
| cassette 路径 | CodePilot 项目内(T1.6 未列出具体路径) | `packages/llm/test/fixtures/recordings/{provider}/`(集中管理) |
| body 序列化 | 字符串(`string: '...'`,需二次解析) | 结构化 JSON 对象(无需二次解析) |
| headers 格式 | 列表(`[value1, value2]`) | 单值对象 |
| metadata 位置 | YAML 内嵌于 interactions | 顶层独立 `metadata` 字段 |
| 录制触发 | `@pytest.mark.vcr()` 装饰器 / `with vcr.use_cassette()` context manager | `recordedTests` runner + `HttpRecorderInternal.recordingLayer(cassette, {mode: "record" \| "replay"})` Effect Layer |
| 录制/回放切换 | `record_mode` 参数(`new_episodes` / `none` / `once` / `all`) | `mode: "record" \| "replay"` 选项(二元切换) |
| 回放匹配规则 | `match_on`(默认 `['method', 'scheme', 'host', 'port', 'path', 'query', 'body']`,可配置) | `match` 选项(`recorderOptions?.match`,T2.11 未详述语义) |
| 敏感信息脱敏 | `filter_post_data_parameters` / `filter_headers`(写入时替换) | `HttpRecorderInternal.Redactor.make(recorderOptions?.redact)` |
| SSE 支持 | vcrpy 对 SSE 支持有限 | 原生支持(`recorded-websocket.ts`) |
| 文件分布 | 19 个测试方法（`tests/unit/testing/test_vcr.py`，非 cassette 文件；Python 端实际 cassette 数为 0）+ 各 provider cassette(总数未统计) | 8 子目录 39 cassette(已集中管理) |

### 2. 现有 cassette 的转换路径(选项,非建议)

**选项 a:手工转换**

逐个 YAML cassette 人工改写为 JSON 格式。适用于 cassette 数量较少且交互结构简单的场景。

- 工作量:与 cassette 数量成正比。CodePilot 现有 19 个 VCR 测试方法（`tests/unit/testing/test_vcr.py`，非 cassette 文件；Python 端实际 cassette 数为 0）+ 各 provider 录制 cassette(总数 T1.6 未给出,需先统计)。
- 风险:body 字符串 → JSON 对象的解析需保证语义一致(如嵌套 JSON 字符串需 `JSON.parse` 还原);headers 列表 → 单值对象可能丢失多值 header;`record_mode` 的 4 种模式映射到 `mode` 二元切换存在信息损失(`new_episodes` 与 `all` 的差异无法直接表达)。
- 适用条件:cassette 数量 < 50、交互结构简单、无 SSE/WebSocket 场景。

**选项 b:自动转换脚本**

编写 YAML→JSON 转换脚本,批量处理 cassette。脚本逻辑:解析 vcrpy YAML `interactions` 数组 → 逐条转换 request/response → 输出 http-recorder JSON 结构。

- 工作量:脚本开发约 1-2 人日(需处理 body 字符串解析、headers 列表归一化、metadata 提取);批量转换后需逐 cassette 验证回放一致性。
- 风险:`match_on` 默认 7 字段匹配规则与 http-recorder `match` 选项语义未对齐(T2.11 未详述 `match` 语义),转换后可能出现匹配失败或误匹配;vcrpy `filter_post_data_parameters` 脱敏规则需映射到 `Redactor.make` 配置,脱敏字段名差异需手工对照。
- 适用条件:cassette 数量较多(> 50)、交互结构一致性高、转换脚本可覆盖 majority 场景。

**选项 c:重新录制**

放弃现有 YAML cassette,在 OpenCode 测试框架下重新录制 JSON cassette。录制时通过 `recordedTests` runner 的 `mode: "record"` 触发,真实调用 provider API 并录制交互。

- 工作量:与 provider 数量成正比。OpenCode 现有 8 子目录 39 cassette 覆盖 anthropic/bedrock/cloudflare/gemini/openai 等 provider,CodePilot 需重新录制其测试覆盖的 provider。
- 风险:重新录制需真实 API key 与网络访问,CI 环境可能受限;录制结果可能因 API 响应变化(如模型版本更新)与原 cassette 不一致;录制成本与 provider 数量、测试场景复杂度成正比。
- 适用条件:现有 cassette 老化严重、provider API 已变化、或转换脚本无法覆盖特殊场景。

### 3. 兼容性问题

- **`record_mode` 映射**:vcrpy 支持 4 种 `record_mode`(`once` / `new_episodes` / `none` / `all`),http-recorder 仅支持 `mode: "record" | "replay"` 二元切换。`new_episodes`(仅录制新交互,保留已有)与 `all`(全部重新录制)的语义差异在 http-recorder 中无法直接表达,需通过 `cassetteExists` 检查(`HttpRecorderInternal.hasCassetteSync`)模拟 `once` 行为(参考 `packages/llm/test/recorded-test.ts:63-94`)。
- **`match_on` 语义**:vcrpy 默认匹配 7 字段(method/scheme/host/port/path/query/body),http-recorder `match` 选项的匹配字段与语义 T2.11 未详述,迁移时需逐 cassette 验证回放匹配行为,可能需调整 `match` 配置以避免误匹配或漏匹配。
- **脱敏配置映射**:vcrpy `filter_post_data_parameters`(过滤请求体参数)与 `filter_headers`(过滤 header)需映射到 `HttpRecorderInternal.Redactor.make(redact)` 选项,字段名与脱敏规则需手工对照,敏感信息(如 API key)的脱敏覆盖范围需验证。
- **SSE/WebSocket 场景**:vcrpy 对 SSE 支持有限,CodePilot 现有 SSE 相关测试(若有)需通过 http-recorder 的 `recorded-websocket.ts` 重新录制,无法直接转换。
- **cassette 路径变更**:CodePilot cassette 路径(T1.6 未列出)需迁移至 `packages/llm/test/fixtures/recordings/{provider}/` 集中目录,目录结构变化需在测试代码中同步调整 cassette 引用路径。

## 覆盖率门禁策略

> 依据 T1.6 §1.4(覆盖率配置与实际数值)、T2.11 §四(覆盖率配置)、T4.6 §4.5(覆盖率工具差异)。

### 1. 现状对比

| 维度 | CodePilot | OpenCode |
|-----|-----------|----------|
| 覆盖率工具 | `pytest-cov` + `[tool.coverage.run] source=["src/codepilot"], branch=true` | `bun test --coverage`(命令存在但仓库未启用) |
| 门禁机制 | `fail_under = 80`(`pyproject.toml`) + CI `--cov-fail-under=80` | 无门禁(`bunfig.toml` 无 `[coverage]` 段,`package.json` 无 `--coverage`) |
| 实际覆盖率 | `coverage.json` 快照 22.11%(covered 2182 / 7781 statements) | 无快照(未启用) |
| 分支覆盖 | `branch=true` 已启用,实际 1.18%(26 / 2204 branches) | bun:test 内建 coverage 需单独配置 branch coverage |
| `exclude_lines` | 5 条规则(`pragma: no cover` / `def __repr__` / `raise NotImplementedError` / `if __name__` / `if TYPE_CHECKING`) | 无对应配置入口 |
| CI artifact | `.coverage` 文件(`coverage-report-${{ matrix.os }}`,`if: always()`) | 无覆盖率 artifact |

> 关键事实:CodePilot `coverage.json` 快照显示实际覆盖率 22.11% 与 `fail_under = 80` 门禁存在 **57.89 个百分点**的差距(T4.6 §4.5)。该快照可能源自非完整测试集运行,不代表 CI `test` job 的实际通过状态。门禁与实际覆盖率的张力在迁移到 OpenCode 后将消失(因 OpenCode 无门禁),但同时也失去了覆盖率量化能力。

### 2. 补全选项(选项,非建议)

**选项 a:引入 c8(基于 V8 覆盖率)**

c8 是 Node.js 生态的覆盖率工具,基于 V8 内建覆盖率,支持 ESM。可配置 `check-coverage`、`lines`/`branches`/`functions`/`statements` 阈值、`exclude`/`include` 规则。

- 与 bun:test 集成:需通过 `c8 bun test` 命令包装,或配置 `bunfig.toml`(bun 内建 coverage 基于 c8 实现)。
- 门禁恢复:可配置 `c8 --check-coverage --lines 80` 恢复 `fail_under` 等价门禁。
- `exclude_lines` 等价:c8 支持 `// c8 ignore` 注释与 `exclude` glob,需将 CodePilot 的 5 条 `exclude_lines` 规则映射为 c8 配置。
- 分支覆盖:c8 基于 V8,branch coverage 支持取决于 V8 实现。

**选项 b:引入 istanbul(istanbuljs / nyc)**

istanbul 是 Node.js 生态另一主流覆盖率工具,支持 instrument-based 覆盖率,生态成熟。

- 与 bun:test 集成:istanbul/nyc 与 bun:test 的兼容性需验证(bun:test 内建 coverage 基于 c8,非 istanbul)。
- 门禁恢复:支持 `--check-coverage` + `--branches`/`--lines` 阈值。
- 生态成熟:nyc/istanbuljs 配置生态完善,`exclude_lines` 等价规则可通过 `.nycrc` 配置。

**选项 c:自研覆盖率门禁**

基于 bun:test 内建 coverage 输出(若启用 `bun test --coverage`),自行解析覆盖率报告并实现门禁逻辑。

- 工作量:需解析 bun coverage 输出格式、计算 statements/branches 覆盖率、实现阈值比较与 CI 失败逻辑。
- 灵活性:可按模块/包设置不同阈值,支持渐进式门禁(如迁移期间阈值从 22% 逐步提升至 80%)。
- 风险:bun:test coverage 输出格式可能随版本变化,自研解析逻辑需持续维护;branch coverage 支持取决于 bun 内建实现。

**选项 d:接受覆盖率门禁缺失**

不引入任何覆盖率工具,接受 OpenCode 现状(无门禁、无测量)。

- 与 OpenCode 一致:与上游测试基础设施完全对齐,无额外工具链维护成本。
- 风险:迁移期间与迁移后均无覆盖率量化指标,回归 bug 发现能力依赖测试用例覆盖而非覆盖率指标;CodePilot 现有 22.11% 基线与 80% 门禁的张力消失,但也失去了门禁作为质量回归信号的能力(T5.3 B3 "测试用例不兼容导致回归不可发现"风险,高概率 + 高严重度)。
- 分支覆盖:CodePilot `branch=true` 实际 1.18%(几乎为零),门禁缺失对分支覆盖的影响有限(因现有分支覆盖本就接近零)。

## 关联风险

> 本 ADR 涉及的风险已在 T5.1 / T5.3 中识别,此处引用关联。

- **T5.1 风险 T7(测试基础设施重建风险)**:高概率 + 中严重度。OpenCode 测试基础设施深度绑定 bun:test 与 Effect-TS 测试工具(`testEffect`/`TestLLMServer`/`createFetch`/`recordedTests`),TUI 测试依赖 `testRender`(`@opentui/solid`,需 OpenTUI 原生 dylib)。CodePilot 现有 pytest + coverage 设施需完全重建。缓解措施选项:a) 全盘采用 OpenCode 测试模式;b) 采用 vitest + `@effect/vitest` 集成;c) 仅核心层使用 Effect 测试,UI 层用 Playwright。
- **T5.3 风险 R4(测试用例迁移工作量)**:高概率 + 中严重度。CodePilot 1749 用例需迁移到 bun:test,OpenCode 测试基础设施与 pytest 的 `@pytest.fixture` / `respx` / `vcrpy` / `conftest.py` 工厂无原生等价。覆盖率工具差异(CodePilot `pytest-cov` + `fail_under=80` 实际 22.11% vs OpenCode 无覆盖率配置)。缓解措施选项:a) 全量迁移 1749 用例;b) 仅迁移单元测试 1557 用例(89%),放弃 e2e/bench/test_complex/regression(192 用例,11%);c) 迁移核心模块测试,扩展模块测试重写;d) 接受测试覆盖率下降,迁移期间不设 `fail_under` 门禁。
- **T5.3 风险 B3(测试用例不兼容导致回归不可发现)**:高概率 + 高严重度。迁移期间存在测试覆盖空窗期:pytest 用例已废弃,bun:test 用例未完成。CodePilot 实际覆盖率 22.11%(远低于 80% 门禁),分支覆盖率仅 1.18%,本身已有大量未覆盖路径。OpenCode 未启用覆盖率工具,迁移后无覆盖率门禁。缓解措施选项:a) 双轨测试,迁移期间 pytest 与 bun:test 并行;b) 优先迁移核心模块测试,扩展模块测试延后;c) 接受测试覆盖空窗期,迁移后补测试;d) 仅迁移单元测试(1557 用例),放弃 e2e/bench/test_complex/regression(192 用例)。

## Decision

Option 1: 全盘 bun:test

与 OpenCode 上游一致,bun:test 原生集成 Bun runtime,提供 testRender/Mock 设施/VCR 对应物。1749 pytest 用例迁移。

## References

- [T2.11 测试基础设施分析](file:///d:/Project/编码智能体CLI/docs/migration/sections/T2.11-testing-infrastructure.md)(OpenCode bun:test / createFetch / createEventSource / mock.module / setSystemTime / Effect TestClock / @opencode-ai/http-recorder / TestLLMServer)
- [T1.6 测试与 CI 现状核实](file:///d:/Project/编码智能体CLI/docs/migration/sections/T1.6-testing-ci.md)(CodePilot pytest / 120 文件 / 1749 用例 / 89% 单元 / coverage.json 22.11% / fail_under=80 / VCR 设施)
- [T4.6 存储与测试范式转换分析](file:///d:/Project/编码智能体CLI/docs/migration/sections/T4.6-storage-testing-paradigm.md)(测试框架对比表 §3.1 / VCR 迁移 §3.2 / 覆盖率工具差异 §4.5)
- [T5.1 技术风险识别](file:///d:/Project/编码智能体CLI/docs/migration/sections/T5.1-technical-risks.md)(风险 T7 测试基础设施重建)
- [T5.3 运维/资源/数据/生态/回退风险识别](file:///d:/Project/编码智能体CLI/docs/migration/sections/T5.3-ops-resource-data-eco-rollback-risks.md)(风险 R4 测试用例迁移工作量 / B3 测试用例不兼容导致回归不可发现)
- [ADR-022 运行时选型(Bun vs Node.js vs 双栈)](file:///d:/Project/编码智能体CLI/docs/adr/022-runtime-selection.md)(Bun 运行时关联)
- [ADR-024 服务端架构选型(Effect-TS 全栈 vs 精简 TS)](file:///d:/Project/编码智能体CLI/docs/adr/024-server-architecture.md)(Effect-TS 测试模式关联)
