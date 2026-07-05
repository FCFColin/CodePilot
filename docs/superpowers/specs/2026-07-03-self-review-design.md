# 生产级全库自检方案设计

**Goal:** 为编码智能体 CLI 项目设计一套专业、全面、可执行的生产级自检方案，覆盖代码库的所有方面。

**Architecture:** 自检方案以"检查清单"为核心形式，按[维度→检查项]组织，辅以关键模块深度检查和基础设施审核，形成 5 部分结构。

**Tech Stack:** Python 3.11+, ruff, mypy, pytest, bandit, import-linter, pre-commit, radon, vulture, pip-audit

---

## 整体结构

```
┌─────────────────────────────────────────────────────────────┐
│ Part 1: 执行指南                                            │
│  严重性分级 | 发现记录模板 | 预期工时 | 执行者分工          │
├─────────────────────────────────────────────────────────────┤
│ Part 2: 七大维度核心清单 (78 项)                            │
│  ARCH · ROB · TEST · QUAL · SEC · PERF · DOC               │
├─────────────────────────────────────────────────────────────┤
│ Part 3: 关键模块深度检查 (38 项)                            │
│  Security · Agent · Providers · Context · Config · Tools   │
├─────────────────────────────────────────────────────────────┤
│ Part 4: 基础设施审核 (17 项)                                │
│  CI/CD · 依赖 · 构建/发布 · 可观测性 · DevX               │
├─────────────────────────────────────────────────────────────┤
│ Part 5: 发现管理与报告                                      │
│  发现记录模板 | 汇总矩阵 | 修复建议归类                     │
└─────────────────────────────────────────────────────────────┘
```

---

## Part 1: 执行指南

### 定位

自检的"用户手册"，确保自检过程标准化、可复现。

### 严重性分级

| 级别 | 定义 | 响应时间 |
|------|------|---------|
| **Critical** | 可能导致数据丢失、未授权访问、系统崩溃的漏洞 | 立即修复 |
| **High** | 明显违背架构设计原则、缺失关键测试、性能瓶颈 | 本轮修复 |
| **Medium** | 代码异味、文档过期、轻微设计偏离 | 排期修复 |
| **Low** | 风格不一致、注释过时、次要优化 | 随修复处理 |
| **Info** | 仅供观察，不做强制要求 | 记录即可 |

### 发现记录模板

每项发现记录为一条结构化条目：

```yaml
发现编号: D-YYYYMMDD-NNN
检查项: <ID>
严重性: Critical | High | Medium | Low | Info
文件: <path>:<行号范围>
描述: <问题具体描述>
证据: <如何发现/重现>
建议: <修复方向>
状态: 待修复 | 修复中 | 已修复 | 已关闭
```

### 预期工时

| 部分 | 检查项数 | 单项耗时 | 总工时 |
|------|---------|---------|-------|
| Part 2: 核心维度 | 78 | 3-8 min | 4-10 h |
| Part 3: 模块深度检查 | 38 | 5-15 min | 3-10 h |
| Part 4: 基础设施审核 | 17 | 5-10 min | 1.5-3 h |
| Part 5: 发现整理 | — | — | 1-2 h |
| **总计** | **133** | — | **10-25 h** |

### 执行者分工建议

- **架构检查** (ARCH)：项目架构师或 Tech Lead
- **健壮性/代码质量** (ROB, QUAL)：Senior Engineer
- **测试充分性** (TEST)：QA Engineer 或测试负责人
- **安全审计** (SEC)：Security Engineer 或全栈工程师
- **性能** (PERF)：Performance Engineer
- **文档** (DOC)：Technical Writer 或任意团队成员
- **模块深度检查**：对应模块的负责人/代码作者

---

## Part 2: 七大维度核心清单

### 维度 1: 架构/设计一致性 (ARCH)

| ID | 检查项 | 方法 | 范围 | 严重性潜力 |
|----|--------|------|------|-----------|
| ARCH-01 | **分层依赖违例** — 检查基础设施层导入业务层、UI层导入基础设施层等 | import-linter 结果复审 + grep 交叉检查已知违例 | 全库 | High |
| ARCH-02 | **循环依赖检测** — Python 层面是否存在直接或间接循环导入 | `pylint --disable=all --enable=cyclic-import src/` | src/ | Medium |
| ARCH-03 | **Interface vs Implementation 偏离** — Protocol 定义的接口与实际实现签名是否一致 | 逐一比对 `_protocols.py` 和 `_impl/` 中的方法签名 | 所有含 protocol 的子包 | High |
| ARCH-04 | **模块内聚性** — 检查文件是否承担了超过一个职责的迹象 | 人工审查 >300行的 Python 文件 | src/ 中 >300行文件 | Medium |
| ARCH-05 | **扩展点一致性** — extension.py 注册的事件/钩子是否在 agent 循环中被正确调用 | 搜索 extension 事件的发射点 vs 消费点 | agent/, extension.py | Medium |
| ARCH-06 | **DI 模式一致性** — 是否所有主要依赖都通过构造注入而非硬编码实例化 | 搜索 `ClassName()` 在新 `__init__` 中的出现位置 | src/ | High |
| ARCH-07 | **子包边界** — packages/ 是否被其本应独立的项目意外导入 | grep packages 命名空间在 src/ 中的引用 | src/ → packages/ | High |
| ARCH-08 | **MCP 集成耦合** — MCP 模块是否通过硬导入而非可选导入引用 | 检查 mcp/ 中 `import codepilot` 的使用 | mcp/ | Medium |
| ARCH-09 | **异步边界** — sync 函数是否错误包裹了 async 调用（反之亦然） | 搜索 `asyncio.run()` 在非 `__main__` 中的使用 | src/ | Medium |
| ARCH-10 | **配置传播** — 配置对象是否被不必要地深拷贝到多层调用中 | 检查 config/ → app.py → 各模块的配置流 | app/, config/, agent/ | Low |

### 维度 2: 健壮性与错误处理 (ROB)

| ID | 检查项 | 方法 | 范围 | 严重性潜力 |
|----|--------|------|------|-----------|
| ROB-01 | **异常层级** — 是否有统一的异常基类和异常继承树？异常是具体的还是裸 Exception | 检查 foundation/exceptions.py 和所有 except 语句 | 全库 | High |
| ROB-02 | **except: pass 或裸 except** — 是否有异常被无声吞噬 | `grep -rn "except:" src/` 和 `grep -rn "except Exception:" src/` | src/ | High |
| ROB-03 | **资源泄漏** — 文件句柄、网络连接、临时文件在异常路径中是否正确清理 | 搜索 open()、tempfile、httpx.Client 是否在 try/finally 或 context manager 中 | src/ | High |
| ROB-04 | **重试策略适当性** — tenacity 重试是否区分了可重试/不可重试异常，是否有退避 | 检查所有 `@retry` 装饰器的参数 | src/ | Medium |
| ROB-05 | **熔断器覆盖** — aiobreaker 是否在所有外部调用（HTTP API、文件系统）上正确配置 | 检查 resilience.py + 各模块对熔断器的使用 | src/ | Medium |
| ROB-06 | **超时覆盖** — 所有网络/IO 调用是否有超时参数，超时值是否合理 | 搜索 httpx、asyncio.wait_for 的 timeout 设置 | src/ | Medium |
| ROB-07 | **竞态条件** — 共享状态（session/、memory/）在多协程中是否有锁保护 | 检查 asyncio.Lock、filelock 的使用场景 | session/, memory/ | Medium |
| ROB-08 | **None 安全** — 可选返回值在解引用前是否被检查 | mypy strict 已覆盖，检查 mypy 报告中未处理的 Optional 警告 | 全库 | Medium |
| ROB-09 | **日志 vs 异常** — 错误是在边界处统一处理并记录，还是在下层直接 logging.error 后继续 | 检查关键路径中的异常冒泡模式 | agent/, providers/ | Medium |
| ROB-10 | **取消与中断** — asyncio Task 被取消时的清理路径是否正确 | 搜索 CancelledError 的捕获和处理 | src/ | Low |
| ROB-11 | **输入边界** — 用户输入（命令、路径、工具参数）在被使用前是否被验证 | 检查 commands/、tools/ 中的输入参数 | commands/, tools/ | High |
| ROB-12 | **LLM 响应解析** — LLM 返回的 JSON/Markdown 解析是否会因为格式偏移而崩溃 | 检查 providers/ 中的响应解析逻辑 | providers/ | High |

### 维度 3: 测试充分性 (TEST)

| ID | 检查项 | 方法 | 范围 | 严重性潜力 |
|----|--------|------|------|-----------|
| TEST-01 | **覆盖率缺口分析** — 运行覆盖率报告，识别 <80% 覆盖的模块，对低覆盖区域进行人工评估 | `pytest --cov=src/codepilot tests/ --cov-report=html` | 全库 | High |
| TEST-02 | **边界/边缘测试** — 核心功能（路径验证、命令过滤、Token 限制）是否有边界值测试 | 检查 tests/ 中针对 sandbox.py、command_filter.py 的测试 | security/ | High |
| TEST-03 | **集成测试覆盖** — 关键跨模块流程（agent→tools→provider 交互）是否有集成测试 | 检查 tests/integration/ 的内容完整性 | integration/ | Medium |
| TEST-04 | **E2E 测试覆盖** — 端到端 CLI 工作流是否有测试 | 检查 tests/e2e/ 和 `@pytest.mark.e2e` | e2e/ | Medium |
| TEST-05 | **Mock 合理性** — 测试中的 mock 是否过于粗粒度（mock 了不应该 mock 的内部逻辑） | 人工审查关键测试文件中的 mock 使用 | tests/unit/ | Medium |
| TEST-06 | **Flaky 检测** — 是否存在依赖时间、网络、文件状态的非确定性测试 | 搜索 `asyncio.sleep`、`time.sleep` 在测试中 | tests/ | Low |
| TEST-07 | **基于属性的测试** — 安全模块是否有 Hypothesis 测试覆盖边界情况 | `grep hypothesis tests/` | tests/ | Medium |
| TEST-08 | **Fixture 共享隐患** — conftest fixture 是否在测试间产生了状态泄漏 | 检查测试隔离性 | tests/conftest.py | Medium |
| TEST-09 | **异常路径测试** — 错误处理代码是否有对应的异常注入测试 | 检查 `raises` 断言的使用频率 | tests/ | Medium |
| TEST-10 | **基准测试相关性** — 基准测试是否覆盖了关键热点路径 | 检查 tests/bench/ | tests/bench/ | Low |

### 维度 4: 代码质量 (QUAL)

| ID | 检查项 | 方法 | 范围 | 严重性潜力 |
|----|--------|------|------|-----------|
| QUAL-01 | **圈复杂度 > 10 的函数** — 识别需拆分的高复杂度函数 | `radon cc src/ -s` 检查 >10 的函数 | src/ | Medium |
| QUAL-02 | **函数长度 > 50 行** — 过长函数通常暗示缺少职责分离 | `radon raw src/ -s` 配合人工审查 | src/ | Medium |
| QUAL-03 | **死代码检测** — 未被引用的 import、未被调用的函数 | vulture src/ 结果人工复核（排除误报） | src/ | Low |
| QUAL-04 | **魔法数字/字符串** — 散落的字面值常量，缺少命名常量或枚举 | 人工抽查 + grep 可疑字面量 | src/ | Low |
| QUAL-05 | **类型提示完整性** — 函数签名是否缺少返回类型注解或参数注解 | mypy strict 已覆盖，检查报告中 no-untyped-def | src/ | Medium |
| QUAL-06 | **日志一致性** — 日志级别使用是否合理（error vs warn vs info）、上下文是否充足 | 检查 structlog 的使用模式 | src/ | Medium |
| QUAL-07 | **异常类型特异性** — raise Exception 是否被用于业务错误（应使用自定义异常） | `grep -rn "raise Exception" src/` | src/ | Medium |
| QUAL-08 | **NotImplemented vs pass** — 抽象方法是否使用了正确的桩实现 | `grep -rn "def .*:\n\s+pass" src/` 人工审查 | src/ | Low |
| QUAL-09 | **过于宽泛的 except** — except Exception 是否错误地捕获了系统退出信号 | 人工审查所有 except 块 | src/ | Medium |
| QUAL-10 | **布尔参数过多** — 函数是否接受 3+ 个 bool 参数（通常应改用 Enum 或 Options） | radon 报告 + 人工抽查 | src/ | Low |
| QUAL-11 | **副作用隐藏** — 函数名称暗示纯计算，但实际产生了 IO/文件写入 | 人工抽查 getter/setter 命名 | src/ | Medium |
| QUAL-12 | **可空类型处理不一致** — Optional[X] 在部分路径中被假设为非空 | mypy 报告中的 Optional 问题 | src/ | Medium |
| QUAL-13 | **F-string vs 日志格式化** — 日志中是否使用了 f-string 而不是 %s 延迟格式化 | `grep -rn "logging\.\w+(f'" src/` | src/ | Low |
| QUAL-14 | **重复代码模式** — 相同逻辑在多个文件中出现（DRY 违例） | `pylint --disable=all --enable=duplicate-code src/` | src/ | Medium |
| QUAL-15 | **TODO/FIXME/HACK 审计** — 代码中的临时标记是否需要处理 | `grep -rn "TODO\|FIXME\|HACK\|XXX\|WORKAROUND" src/` | src/ | Low |

### 维度 5: 安全审计 (SEC)

| ID | 检查项 | 方法 | 范围 | 严重性潜力 |
|----|--------|------|------|-----------|
| SEC-01 | **沙箱逃逸路径** — Path Sandbox 是否能通过符号链接、.. 遍历、编码绕过 | 人工审查 + fuzzing | security/sandbox.py | Critical |
| SEC-02 | **命令注入变种** — CommandFilter 是否能拦截 shell metacharacters、编解码、Unicode 变体 | 人工审查 + 命令黑名单完整性 | security/command_filter.py | Critical |
| SEC-03 | **SSRF 覆盖盲区** — web_fetch 工具是否完全防止对内网地址的请求 | 人工审查 SSRF 逻辑 | security/ssrf.py | Critical |
| SEC-04 | **秘密泄露检测** — detect-secrets baseline 是否捕获了所有已知机密模式 | `detect-secrets scan` 对比 baseline | 全库 | High |
| SEC-05 | **输入验证欠缺** — 用户控制的路径/URL 在被使用前是否全部通过了验证 | grep 用户输入 → 工具调用 的数据流 | commands/, tools/ | High |
| SEC-06 | **审批绕过路径** — 是否存在未经过 approval 系统的敏感操作 | 检查 approval.py 的调用覆盖 | security/approval.py | High |
| SEC-07 | **临时文件安全** — tempfile 使用是否设置了安全权限（umask, delete=True） | 搜索 tempfile 使用模式 | src/ | Medium |
| SEC-08 | **YOLO 模式风险** --yes 跳过的审批项是否有风险分级 | 检查 YOLO 模式的批准逻辑 | security/approval.py | Medium |
| SEC-09 | **依赖 CVE 遗漏** — pip-audit 结果中是否有未标记的已知 CVE | pip-audit + 人工复核 | pyproject.toml | High |
| SEC-10 | **审计日志完整性** — 所有敏感操作（文件写入、命令执行、网络请求）是否被记录 | 检查 audit.py 的调用点 | security/audit.py | Medium |
| SEC-11 | **配置秘钥存储** — API key 是否在所有路径（文件、环境变量、日志、调试输出）中被保密 | 搜索 SecretStr 使用完整性 + 日志泄漏 | config/, logging_config.py | High |
| SEC-12 | **SSRF 拦截日志** — SSRF 尝试是否被记录用于安全监控 | 搜索 SSRF 拦截点的日志 | security/ssrf.py | Medium |
| SEC-13 | **容器安全** — Dockerfile 是否遵循最小权限、多阶段构建、固定基础镜像摘要 | 审查 Dockerfile 和 .dockerignore | 根目录 | Medium |
| SEC-14 | **依赖审计** — 所有第三方依赖是否经过许可证合规性和必要性审查 | pip-licenses + 人工审查 | pyproject.toml | Low |
| SEC-15 | **MCP 安全性** — MCP 服务器是否暴露了不必要的功能，是否鉴权 | 审查 MCP 服务器注册的工具 | mcp/ | Medium |

### 维度 6: 性能 (PERF)

| ID | 检查项 | 方法 | 范围 | 严重性潜力 |
|----|--------|------|------|-----------|
| PERF-01 | **异步模式误用** — 是否存在 asyncio.run() 在循环内部被反复调用 | `grep -rn "asyncio\.run" src/` | src/ | Medium |
| PERF-02 | **内存泄漏风险** — 全局列表/dict 是否无限增长（如上下文管理中的 token 历史） | 检查 context/ 中的裁剪/压缩逻辑 | context/ | High |
| PERF-03 | **热点路径** — 每次工具调用循环中的重复计算（如 repomap 每次重新扫描） | 检查 agent/loop.py 中的缓存策略 | agent/ | Medium |
| PERF-04 | **不必要的同步 IO** — 事件循环中是否有文件 IO 阻塞操作 | 搜索同步 open()、json.load() 在 async 函数中 | src/ | Medium |
| PERF-05 | **LLM Token 浪费** — 系统提示/上下文是否有重复或冗余的内容 | 检查 prompts/ 和 context 拼接逻辑 | agent/prompts | Medium |
| PERF-06 | **对象创建开销** — 热点路径中是否反复创建昂贵对象（LLM 客户端、加密器） | 检查 providers/ 中的客户端复用 | providers/ | Low |
| PERF-07 | **树遍历性能** — repomap 生成是否在大仓库中存在性能问题 | 检查 repomap/ 中的文件遍历逻辑 | repomap/ | Medium |
| PERF-08 | **日志 I/O 开销** — 高频路径（每 agent step）是否有不必要的日志写入 | 检查 agent loop 中的日志级别 | agent/ | Low |

### 维度 7: 文档准确性 (DOC)

| ID | 检查项 | 方法 | 范围 | 严重性潜力 |
|----|--------|------|------|-----------|
| DOC-01 | **架构图 vs 代码** — architecture.md 中的 mermaid 图是否反映当前模块结构 | 人工比对各模块存在性 | docs/architecture.md | Medium |
| DOC-02 | **ADR 落地检查** — 每个 ADR 的决策是否在代码中实际可见 | 逐条 ADR → 搜索对应代码 | docs/adr/ | Medium |
| DOC-03 | **CLI 参考 vs 实际 CLI** — cli-reference.md 中的命令/选项是否与 argparse 定义一致 | 对比文档和 cli.py | docs/cli-reference.md | Medium |
| DOC-04 | **README 时效性** — README 中的功能列表、安装方式、示例是否过时 | 人工审查 | README.md | Low |
| DOC-05 | **API 文档缺失** — 公开接口（Protocols）是否缺少 docstring | `grep -rn "class.*Protocol"` → 检查 docstring | src/ | Low |
| DOC-06 | **错误处理政策落地** — error-handling-policy.md 中的规则是否在代码中被遵循 | 抽样检查异常处理是否符合 policy | docs/ + src/ | Medium |
| DOC-07 | **日志策略合规** — logging-policy.md 中的日志结构约定是否在代码中体现 | 抽样检查 structlog 配置 | docs/ + src/ | Low |
| DOC-08 | **测试债务清单更新** — test-debt.md 中记录的问题是否仍然存在/已修复 | 逐项验证 | docs/test-debt.md | Medium |

---

## Part 3: 关键模块深度检查

### 3.1 Security 模块深度检查

**文件范围:**
- `src/codepilot/security/sandbox.py`
- `src/codepilot/security/command_filter.py`
- `src/codepilot/security/ssrf.py`
- `src/codepilot/security/approval.py`
- `src/codepilot/security/audit.py`
- `packages/codepilot-security/` 中的对应实现

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| DEEP-SEC-01 | **沙箱路径规范化** — 所有用户路径是否统一经过 os.path.realpath/Path.resolve 再校验？不同 OS（Win vs POSIX）是否处理了路径格式差异？ | 检查 sandbox.py 中的路径处理逻辑 | Critical |
| DEEP-SEC-02 | **符号链接逃逸** — 工作区内符号链接指向工作区外文件，沙箱是否拦截？ | 人工审查沙箱的 resolve 逻辑 | Critical |
| DEEP-SEC-03 | **沙箱 vs 工具的一致性** — tools/ 中的 read/write/edit_file 是否全部使用统一的路径校验入口而非各自重复实现 | grep 各工具文件中的路径检查 | High |
| DEEP-SEC-04 | **命令链拆解完备性** — command_filter 是否能拆解 `&&`、`;`、`|`、(、)、`$()`、反引号嵌套？Whitelist 模式是否存在 bypass | 审查 command_filter.py | Critical |
| DEEP-SEC-05 | **SSRF 绕过向量** — 是否处理了 DNS rebinding、IPv6 映射 IPv4（`::ffff:10.0.0.1`）、短格式 IP（`2130706433` = 127.0.0.1）、URL 编码重定向 | 审查 ssrf.py 中的 IP 验证 | Critical |
| DEEP-SEC-06 | **审批状态持久化** — approval 的自动批准状态是否跨 session 持久化？YOLO 模式是否在重启后仍然生效 | 审查 approval.py 的状态管理 | Medium |
| DEEP-SEC-07 | **审计日志完整性** — 每项敏感操作的记录是否包含：时间戳、用户、操作、参数、结果、异常信息 | 审查 audit.py 的记录格式 | Medium |
| DEEP-SEC-08 | **双重审核** — audit.py 和 structlog 的日志是否冲突/重叠？审计日志是否被 structlog 无意中排除 | 检查日志配置 | Low |

### 3.2 Agent 模块深度检查

**文件范围:**
- `src/codepilot/agent/loop.py`
- `src/codepilot/agent/events.py`
- `src/codepilot/agent/pipeline.py`
- `src/codepilot/agent/prompts/`

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| DEEP-AGT-01 | **Agent 循环终止条件** — 是否存在无限循环风险？最大轮数、LLM 响应格式错误是否有退出/降级路径 | 审查 loop.py 中的循环控制 | High |
| DEEP-AGT-02 | **工具选择与执行流** — LLM 选择工具 → 参数解析 → 权限检查 → 执行 → 结果返回的完整链路是否正确处理每一步的失败 | 审查 pipeline.py | High |
| DEEP-AGT-03 | **提示词注入防护** — 用户输入是否可能污染 system prompt 导致 bypass 安全限制 | 检查 prompts/ 中的拼接逻辑 | Critical |
| DEEP-AGT-04 | **事件处理顺序** — 事件发射/消费是否有严格顺序保证？是否存在竞态条件 | 审查 events.py 和事件处理 | Medium |
| DEEP-AGT-05 | **错误恢复** — LLM API 调用失败后，agent 循环是否尝试降级而非直接崩溃 | 审查 loop.py 的异常处理 | Medium |
| DEEP-AGT-06 | **会话状态一致性** — 多轮对话中状态是否在每次工具调用后保持一致 | 审查 state 管理 | Medium |

### 3.3 Providers 模块深度检查

**文件范围:**
- `src/codepilot/providers/openai.py`
- `src/codepilot/providers/anthropic.py`
- `src/codepilot/providers/_protocols.py`
- `src/codepilot/providers/_impl/`
- `src/codepilot/resilience.py`

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| DEEP-PRV-01 | **API 错误处理完整性** — 所有 HTTP 状态码（401, 429, 500, 503）是否有区别化的重试/降级策略 | 审查错误处理逻辑 | High |
| DEEP-PRV-02 | **Token 管理** — Token 计数是否在发送前和接收后都正确计算？是否在超限前有预警/截断 | 审查 token 计数实现 | High |
| DEEP-PRV-03 | **流式 vs 非流式** — 流式响应中的错误（stream interruption, partial JSON）是否被正确处理 | 审查流式处理逻辑 | Medium |
| DEEP-PRV-04 | **提供者切换/降级** — OpenAI 失败时是否能自动切换到 Anthropic？切换时上下文是否完整传递 | 审查降级逻辑 | Medium |
| DEEP-PRV-05 | **API Key 轮转** — 是否支持多 Key 负载均衡？Key 耗尽时是否有明确的错误信息 | 审查 key 管理 | Low |
| DEEP-PRV-06 | **请求/响应日志安全** — 日志中是否泄露了请求内容和响应内容（含敏感信息） | 审查日志输出 | High |

### 3.4 Context 模块深度检查

**文件范围:**
- `src/codepilot/context/`（17 个文件）
- `src/codepilot/cost/`

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| DEEP-CTX-01 | **上下文压缩策略** — 压缩策略（截断、摘要、丢弃优先级）是否在不同 Token 限制的模型中表现一致 | 审查压缩策略实现 | High |
| DEEP-CTX-02 | **记忆泄漏** — 跨会话记忆是否可能包含敏感信息（路径、API keys、对话内容） | 审查 memory/ 存储逻辑 | High |
| DEEP-CTX-03 | **上下文窗口溢出** — 当上下文接近模型限制时，系统是否能在崩溃前优雅地压缩或分片 | 审查溢出处理 | Medium |
| DEEP-CTX-04 | **Token 计算准确性** — 不同模型的 tokenizer 是否被正确选择？tiktoken 编码是否匹配模型 | 审查 tokenizer 选择 | Medium |
| DEEP-CTX-05 | **费用跟踪精度** — cost/ 中的计费逻辑是否与 LLM 提供商的定价模型一致（输入/输出分别计费、缓存命中） | 审查计费逻辑 | Low |

### 3.5 Config 模块深度检查

**文件范围:**
- `src/codepilot/config/`

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| DEEP-CFG-01 | **默认值安全性** — 所有配置默认值是否选择了最安全的选项（而非最方便） | 审查 config 默认值 | High |
| DEEP-CFG-02 | **配置验证完整性** — Pydantic validator 是否覆盖了所有边界值（空字符串、None、负数、超大值） | 审查 validator 实现 | Medium |
| DEEP-CFG-03 | **环境变量 vs 配置文件优先级** — 混合配置源时是否有清晰的优先级规则，是否有重叠/冲突 | 审查配置加载顺序 | Medium |
| DEEP-CFG-04 | **Secret 保护** — SecretStr 是否应用到了所有应保密的字段？repr/json 导出时是否真正保密 | 审查 SecretStr 使用 | High |
| DEEP-CFG-05 | **配置变更向后兼容** — 新增配置项是否有默认值确保旧配置兼容 | 审查配置模型 | Low |

### 3.6 Tools 模块深度检查

**文件范围:**
- `src/codepilot/tools/`
- `packages/codepilot-tools/`

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| DEEP-TLS-01 | **工具注册完备性** — 10 个工具在 tools/registry.py 和 LLM 工具描述中是否保持一致 | 审查注册表 vs 工具定义 | Medium |
| DEEP-TLS-02 | **工具权限模型** — 每个工具是否遵守了统一的权限检查入口（security/sandbox + approval） | 审查各工具的权限调用 | High |
| DEEP-TLS-03 | **参数验证一致性** — 各工具的参数验证是否有统一的 Schema 或各自实现 | 审查参数验证 | Medium |
| DEEP-TLS-04 | **工具执行超时** — 长时间工具（如命令执行、web fetch）是否有独立超时控制 | 审查超时设置 | Medium |
| DEEP-TLS-05 | **工具返回格式** — 错误返回（工具异常 vs 正常返回含 error 字段）的格式是否统一 | 审查返回格式 | Medium |
| DEEP-TLS-06 | **工具副作用限制** — 写操作工具（edit_file, write_file）是否在执行前确认用户意图 | 审查写操作的确认机制 | High |

---

## Part 4: 基础设施审核

### 4.1 CI/CD 流水线

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| INFRA-CI-01 | **流水线完整性** — CI 中 8 个 job 是否有遗漏的检查（如 import-linter 未在 CI 中运行） | 审查 ci.yml vs 本地工具 | Medium |
| INFRA-CI-02 | **测试矩阵覆盖** — 3 OS 的测试结果是否有显著差异？Windows 特有的路径/编码问题是否被覆盖 | 审查 CI 历史 | Medium |
| INFRA-CI-03 | **缓存策略** — 依赖缓存是否合理？缓存失效策略是否导致缓存膨胀 | 审查 CI 缓存配置 | Low |
| INFRA-CI-04 | **流水线耗时** — 最慢的 job 是否 > 10 分钟？是否有优化空间 | 审查 CI 运行历史 | Low |
| INFRA-CI-05 | **失败通知** — CI 失败是否有通知机制 | 审查 CI 配置 | Medium |
| INFRA-CI-06 | **安全扫描 gate** — 流水线中是否有安全检查被配置为 warning 而非 blocking | 审查 CI 安全步骤配置 | High |

### 4.2 依赖管理

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| INFRA-DEP-01 | **依赖必要性** — 所有依赖是否真正被使用？是否有僵尸依赖 | pipreqs 对比 pyproject.toml | Medium |
| INFRA-DEP-02 | **许可证合规** — 所有直接/传递依赖的许可证是否与 MIT 兼容 | pip-licenses | Medium |
| INFRA-DEP-03 | **依赖版本锁定** — uv.lock 是否被提交？可传递依赖是否精确锁定 | 检查 git 中 lockfile | Low |
| INFRA-DEP-04 | **Python 版本兼容性** — 3.11-3.13 范围在 CI 中是否全部覆盖测试 | 检查 CI 矩阵 | Medium |

### 4.3 构建/发布/容器

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| INFRA-BLD-01 | **构建可复现性** — Hatchling 构建在 CI 中是否可重复 | 审查构建配置 | Medium |
| INFRA-BLD-02 | **容器镜像大小** — Docker 多阶段构建是否有效减小了最终镜像 | 审查 Dockerfile | Low |
| INFRA-BLD-03 | **SBOM 完整性** — CycloneDX SBOM 是否包含所有依赖 | 审查 SBOM 生成配置 | Medium |
| INFRA-BLD-04 | **版本管理** — Release-please 的版本号变更是否正确反映语义化版本 | 审查 release.yml | Low |

### 4.4 监控与可观测性

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| INFRA-OBS-01 | **Telemetry 配置** — OpenTelemetry 是否在生产路径中生效，而非仅为开发配置 | 审查 telemetry 模块 | Medium |
| INFRA-OBS-02 | **错误监控盲区** — 哪些错误路径未被日志覆盖 | 检查 agent 循环中的 try/except 和对应日志 | High |
| INFRA-OBS-03 | **审计日志可查询性** — JSONL 审计日志是否能被有效检索和聚合 | 审查 audit 日志格式 | Low |
| INFRA-OBS-04 | **关键指标** — 是否收集了工具调用延迟、Token 消耗、错误率等核心指标 | 审查 metrics 收集 | Medium |

### 4.5 Pre-commit 与开发体验

| ID | 检查项 | 方法 | 严重性潜力 |
|----|--------|------|-----------|
| INFRA-DEV-01 | **pre-commit 速度** — 全部钩子运行时间是否 < 30s？是否有不必要的全局扫描 | 运行 pre-commit 计时 | Low |
| INFRA-DEV-02 | **pre-commit 跳过策略** — SKIP 环境变量是否被滥用导致安全检查被跳过 | 审查 CI 中的 pre-commit 配置 | High |
| INFRA-DEV-03 | **IDE 集成** — pyproject.toml 中的配置是否与主流 IDE（VS Code、PyCharm）兼容 | 审查配置 | Low |

---

## Part 5: 发现管理与报告

### 发现记录文件格式

自检结果应保存为结构化文件，每个发现的格式如下：

```yaml
发现编号: D-20260703-001
检查项: DEEP-SEC-05
严重性: High
文件: src/codepilot/security/ssrf.py:67-89
描述: SSRF 防护未覆盖 IPv6 映射 IPv4 地址（::ffff:10.0.0.1）
证据: grep 显示 ssrf.py 中只验证了 IPv4 格式
建议: 在 IP 验证前对地址调用 ipaddress.ip_address() 统一规范化
状态: 待修复
```

### 问题汇总矩阵

```
┌──────────────┬─────────┬──────────┬────────┬───────┬───────┐
│   维度       │ Critical│  High    │ Medium │ Low   │ 总计  │
├──────────────┼─────────┼──────────┼────────┼───────┼───────┤
│ 架构/设计    │    0    │    3     │   5    │   2   │  10   │
│ 健壮性       │    0    │    4     │   5    │   3   │  12   │
│ 测试         │    0    │    2     │   5    │   3   │  10   │
│ 代码质量     │    0    │    0     │   8    │   7   │  15   │
│ 安全         │    3    │    5     │   5    │   2   │  15   │
│ 性能         │    0    │    1     │   5    │   2   │   8   │
│ 文档         │    0    │    0     │   4    │   4   │   8   │
├──────────────┼─────────┼──────────┼────────┼───────┼───────┤
│ 深度检查     │    3    │    10    │   19   │   6   │  38   │
│ 基础设施     │    0    │    3     │   9    │   5   │  17   │
├──────────────┼─────────┼──────────┼────────┼───────┼───────┤
│ 总计         │    6    │    28    │   65   │  34   │ 133   │
└──────────────┴─────────┴──────────┴────────┴───────┴───────┘
```

### 修复建议归类

对每个 High+ 发现，应关联：
- **修复层级**: 可独立修复 / 需跨模块协调 / 需架构决策
- **修复工时估算**: S(<2h) / M(2-8h) / L(8-40h) / XL(>40h)
- **修复优先级**: P0(阻塞后续) / P1(本次迭代) / P2(下个迭代)

---

## 检查总数统计

| 部分 | 检查项数量 |
|------|-----------|
| Part 2: 核心维度（7 维） | 78 项 |
| Part 3: 模块深度检查（6 模块） | 38 项 |
| Part 4: 基础设施审核 | 17 项 |
| **总计** | **133 项** |