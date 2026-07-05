# 生产级全库自检执行计划

> **For agentic workers:** This is a self-review execution plan, not a feature implementation. Each task produces a set of findings (structured issue records) rather than code changes. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 对编码智能体 CLI 项目执行全面的生产级自检，覆盖 7 大维度、6 个关键模块深度检查和基础设施审核，输出结构化的发现报告。

**Architecture:** 自检按 19 个任务分步执行，每个任务对应一个独立的检查维度/模块，每个任务包含具体检查项、执行命令、发现记录模板。最终汇总为完整的发现报告。

**Tech Stack:** Python 3.11+, ruff, mypy, pytest, bandit, import-linter, pre-commit, radon, vulture, pip-audit, pylint

## Global Constraints

- 工作目录: `D:\Project\编码智能体CLI`
- 所有检查项来自 spec 文档: `docs/superpowers/specs/2026-07-03-self-review-design.md`
- 发现记录须使用 `docs/superpowers/plans/2026-07-03-findings.yaml` 统一存储
- 严重性分级: Critical > High > Medium > Low > Info
- 工具分析结果须保留原始输出（重定向到文件），人工审查结果须书面记录

---

### Task 1: Setup & Preparation

**Files:**
- Create: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/` (目录)

**Interfaces:**
- Consumes: 无（这是第一个任务）
- Produces: findings.yaml 文件模板，所有后续任务追加发现到此文件

- [ ] **Step 1: 创建发现记录文件**

```bash
New-Item -ItemType Directory -Path "docs/superpowers/plans/2026-07-03-tool-outputs" -Force
```

- [ ] **Step 2: 创建 findings.yaml 初始模板**

写入 `docs/superpowers/plans/2026-07-03-findings.yaml`:

```yaml
# 编码智能体CLI 生产级全库自检发现记录
# 生成日期: 2026-07-03
# 检查项总数: 133
# 
# 严重性: Critical | High | Medium | Low | Info
# 状态: 待修复 | 修复中 | 已修复 | 已关闭

自检元数据:
  项目: 编码智能体CLI
  版本: 0.2.0
  检查日期: 2026-07-03
  执行者: CodePilot Agent
  检查项总数: 133

发现: []
```

- [ ] **Step 3: 运行自动化工具基线扫描**

```bash
# 收集所有自动化工具的基线数据，用于后续人工检查参考
cd "D:\Project\编码智能体CLI"
ruff check src/ 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/ruff-lint.txt"
ruff format --check src/ 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/ruff-format.txt"
mypy --strict src/ 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/mypy-src.txt"
```

---

### Task 2: Architecture & Design Review (ARCH-01 to ARCH-10)

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml` (追加发现)
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/arch-cyclic-deps.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/arch-import-linter.txt`

**Interfaces:**
- Consumes: Task 1 的 findings.yaml
- Produces: 架构维度发现记录

- [ ] **Step 1: 检查 import-linter 结果**

```bash
cd "D:\Project\编码智能体CLI"
# 运行 import-linter
import-linter 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/arch-import-linter.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/arch-import-linter.txt
```

人工审查: 检查是否有已知违例未被修复，或是否有新的违例。

**ARCH-01 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-01
    严重性: High
    文件: <import-linter 报告中的违例路径>
    描述: 分层依赖违例: <具体描述>
    证据: import-linter 报告显示 <违例详情>
    建议: <修复方案>
    状态: 待修复
```

- [ ] **Step 2: 检查循环依赖**

```bash
cd "D:\Project\编码智能体CLI"
pip install pylint -q 2>$null
pylint --disable=all --enable=cyclic-import src\codepilot 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/arch-cyclic-deps.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/arch-cyclic-deps.txt
```

**ARCH-02 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-02
    严重性: Medium
    文件: <循环依赖文件>
    描述: 循环依赖: <文件A> → <文件B> → <文件A>
    证据: pylint cyclic-import 报告
    建议: 提取共享依赖到独立模块
    状态: 待修复
```

- [ ] **Step 3: 检查 Protocol vs 实现签名一致性**

```bash
cd "D:\Project\编码智能体CLI"
# 查找所有 _protocols.py 文件
Get-ChildItem -Path "src/codepilot" -Recurse -Filter "*_protocols*" | Select-Object FullName
```

对每个找到的 `_protocols.py`：
1. 读取 Protocol 类定义的方法签名
2. 找到对应的 `_impl/` 目录中的实现文件
3. 逐一比对方法名、参数、返回类型

**ARCH-03 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-03
    严重性: High
    文件: <protocol 文件路径> vs <impl 文件路径>
    描述: 接口签名不匹配: <方法名> 在 protocol 中定义为 <签名1>，但在实现中为 <签名2>
    证据: 人工比对
    建议: 对齐签名
    状态: 待修复
```

- [ ] **Step 4: 检查大文件内聚性**

```bash
cd "D:\Project\编码智能体CLI"
# 查找 >300 行的 Python 文件
Get-ChildItem -Path "src/codepilot" -Recurse -Filter "*.py" | Select-Object FullName, @{Name="Lines";Expression={$(Get-Content $_.FullName | Measure-Object -Line).Lines}} | Where-Object { $_.Lines -gt 300 } | Sort-Object Lines -Descending | Format-Table -AutoSize
```

对每个大文件，判断是否承担了多个职责。

**ARCH-04 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-04
    严重性: Medium
    文件: <大文件路径> ({lines} 行)
    描述: 文件可能承担多个职责: <分析>
    证据: 文件包含 <功能A>、<功能B> 等不同职责的代码
    建议: 拆分为多个职责单一的文件
    状态: 待修复
```

- [ ] **Step 5: 检查扩展点一致性**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索 extension.py 中注册的事件
Select-String -Path "src/codepilot/extension.py" -Pattern "emit|register|dispatch|event" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/arch-extension-events.txt"
# 搜索 agent/ 中事件的消费点
Select-String -Path "src/codepilot/agent" -Recurse -Pattern "emit|on_event|handle_event|subscribe" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/arch-agent-events.txt"
```

比对发射点和消费点，检查是否有注册但未消费的事件，或消费但未注册的事件。

**ARCH-05 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-05
    严重性: Medium
    文件: extension.py / agent/
    描述: 扩展事件 <事件名> 已注册但未在 agent 循环中消费
    证据: 发射点存在但消费点缺失
    建议: 添加事件处理或移除未使用的注册
    状态: 待修复
```

- [ ] **Step 6: 检查 DI 模式一致性**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索显式实例化模式（非 DI 注入）
Select-String -Path "src/codepilot" -Recurse -Pattern "def __init__" -Context 0,10 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/arch-init-methods.txt"
```

人工审查 __init__ 方法，检查是否有应该通过注入而非硬编码实例化的依赖。

**ARCH-06 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-06
    严重性: High
    文件: <文件路径>:<行号>
    描述: 硬编码依赖实例化: <类名> 在 __init__ 中直接实例化
    证据: __init__ 中包含 `self.xxx = ClassName()`
    建议: 改为通过构造参数注入，参考 ADR-003
    状态: 待修复
```

- [ ] **Step 7: 检查子包边界**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 src/codepilot 是否直接导入了 packages/ 中的包
Select-String -Path "src/codepilot" -Recurse -Pattern "from codepilot-(foundation|security|tools)|import codepilot-(foundation|security|tools)" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/arch-package-imports.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/arch-package-imports.txt
```

**ARCH-07 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-07
    严重性: High
    文件: <导入路径>
    描述: 子包边界违例: <源文件> 直接导入了 <包名>
    证据: import 语句
    建议: 通过主项目的公共接口访问，而非直接导入子包
    状态: 待修复
```

- [ ] **Step 8: 检查异步边界和配置传播**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 asyncio.run() 在非 __main__ 中的使用
Select-String -Path "src/codepilot" -Recurse -Pattern "asyncio\.run\(" | Where-Object { $_.Filename -ne "__main__.py" }
# 检查 MCP 模块是否硬导入
Select-String -Path "src/codepilot/mcp" -Recurse -Pattern "from codepilot|import codepilot"
```

**ARCH-08/09/10 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ARCH-08
    严重性: Medium
    文件: mcp/<文件>
    描述: MCP 模块包含硬编码导入: <详情>
    证据: import 语句
    建议: 改为可选导入 (try/except ImportError)
    状态: 待修复
```

- [ ] **Step 9: 提交架构维度发现**

将本任务中所有发现整合到 `docs/superpowers/plans/2026-07-03-findings.yaml` 的 `发现:` 数组中。

---

### Task 3: Robustness & Error Handling Review (ROB-01 to ROB-12)

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/rob-except-pass.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/rob-resource-leaks.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/rob-retry-patterns.txt`

- [ ] **Step 1: 检查异常层级**

```bash
cd "D:\Project\编码智能体CLI"
# 检查异常基类定义
Get-Content -Path "packages/codepilot-foundation/src/codepilot_foundation/exceptions.py" 2>$null
# 搜索所有 except 语句
Select-String -Path "src/codepilot" -Recurse -Pattern "except\s+\w*Exception|except\s+\w*Error" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-except-types.txt"
```

人工审查: 异常是否使用具体的自定义异常类型，而非裸 `Exception`。

- [ ] **Step 2: 检查异常吞噬**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索 except: pass 模式
Select-String -Path "src/codepilot" -Recurse -Pattern "except\s*:" -Context 0,3 | Where-Object { $_ -match "pass" } | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-except-pass.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/rob-except-pass.txt
```

**ROB-02 发现模板:**
```yaml
  - 发现编号: D-20260703-{NNN}
    检查项: ROB-02
    严重性: High
    文件: <文件路径>:<行号>
    描述: 异常被无声吞噬: `except: pass`
    证据: grep 结果
    建议: 至少记录异常信息，或明确预期该异常可忽略并注释原因
    状态: 待修复
```

- [ ] **Step 3: 检查资源泄漏**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索 open() 调用，检查是否在 context manager 中
Select-String -Path "src/codepilot" -Recurse -Pattern '\bopen\(' | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-open-calls.txt"
# 搜索 httpx.Client 使用
Select-String -Path "src/codepilot" -Recurse -Pattern "httpx\.(Client|AsyncClient)" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-httpx-clients.txt"
# 搜索 tempfile 使用
Select-String -Path "src/codepilot" -Recurse -Pattern "tempfile\." | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-tempfile.txt"
```

人工审查: 每个 open() 是否在 `with` 块中，httpx client 是否被正确关闭。

- [ ] **Step 4: 检查重试/熔断器/超时策略**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索 @retry 装饰器
Select-String -Path "src/codepilot" -Recurse -Pattern "@retry|from tenacity|from aiobreaker" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-retry-breaker.txt"
# 搜索超时设置
Select-String -Path "src/codepilot" -Recurse -Pattern "timeout|asyncio\.wait_for" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-timeouts.txt"
```

人工审查: 重试是否区分了可重试/不可重试异常；熔断器是否覆盖所有外部调用；超时值是否合理。

- [ ] **Step 5: 检查竞态条件**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索 session/ 和 memory/ 中的共享状态
Select-String -Path "src/codepilot/session" -Recurse -Pattern "asyncio\.Lock|threading\.Lock|filelock" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-race-locks.txt"
Select-String -Path "src/codepilot/memory" -Recurse -Pattern "asyncio\.Lock|threading\.Lock|filelock" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-race-locks2.txt"
```

- [ ] **Step 6: 检查输入边界和 LLM 响应解析**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 commands/ 和 tools/ 中的输入验证
Select-String -Path "src/codepilot/commands" -Recurse -Pattern "def " | Select-String -NotMatch "test_" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-commands.txt"
# 搜索 providers/ 中的解析逻辑
Select-String -Path "src/codepilot/providers" -Recurse -Pattern "json\.loads|\.parse|\.read|response" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/rob-parse-logic.txt"
```

- [ ] **Step 7: 提交健壮性维度发现**

---

### Task 4: Test Adequacy Review (TEST-01 to TEST-10)

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/test-coverage.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/test-boundary.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/test-flaky.txt`

- [ ] **Step 1: 运行覆盖率报告**

```bash
cd "D:\Project\编码智能体CLI"
pytest --cov=src/codepilot --cov-report=term-missing tests/unit/ 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/test-coverage.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/test-coverage.txt
```

识别 <80% 覆盖的模块，记录到发现。

- [ ] **Step 2: 检查边界测试**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 sandbox/command_filter 的测试
Get-ChildItem -Path "tests" -Recurse -Filter "*sandbox*" | Select-Object FullName
Get-ChildItem -Path "tests" -Recurse -Filter "*command_filter*" | Select-Object FullName
Get-ChildItem -Path "tests" -Recurse -Filter "*ssrf*" | Select-Object FullName
# 检查假设 testing
Select-String -Path "tests" -Recurse -Pattern "hypothesis" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/test-hypothesis.txt"
```

人工审查: 安全模块测试是否覆盖了边界情况（空路径、特殊字符、极限值）。

- [ ] **Step 3: 检查集成/E2E 测试**

```bash
cd "D:\Project\编码智能体CLI"
Get-ChildItem -Path "tests/integration" -Recurse -Filter "*.py" | Select-Object FullName
Get-ChildItem -Path "tests/e2e" -Recurse -Filter "*.py" | Select-Object FullName
```

人工审查: 集成测试是否覆盖了 agent→tools→provider 的完整链路。

- [ ] **Step 4: 检查 Mock 合理性和 Flaky 测试**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索 sleep 在测试中
Select-String -Path "tests" -Recurse -Pattern "asyncio\.sleep|time\.sleep" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/test-flaky.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/test-flaky.txt
# 检查 conftest fixture 定义
Get-Content -Path "tests/conftest.py" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/test-conftest.txt"
```

- [ ] **Step 5: 检查异常路径测试**

```bash
cd "D:\Project\编码智能体CLI"
# 统计 pytest.raises 使用频率
Select-String -Path "tests" -Recurse -Pattern "pytest\.raises" | Measure-Object | Select-Object Count
```

- [ ] **Step 6: 提交测试维度发现**

---

### Task 5: Code Quality Review (QUAL-01 to QUAL-15)

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/qual-complexity.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/qual-dead-code.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/qual-todos.txt`

- [ ] **Step 1: 检查圈复杂度**

```bash
cd "D:\Project\编码智能体CLI"
# 使用 radon 检查复杂度
radon cc src/codepilot -s 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-complexity.txt"
# 筛选 >10 的函数
Select-String -Path "docs/superpowers/plans/2026-07-03-tool-outputs/qual-complexity.txt" -Pattern "^[ ]*[A-Z] " | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-complexity-high.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/qual-complexity-high.txt
```

- [ ] **Step 2: 检查死代码**

```bash
cd "D:\Project\编码智能体CLI"
# 使用 vulture 检查死代码
vulture src/codepilot 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-dead-code.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/qual-dead-code.txt
```

- [ ] **Step 3: 检查 TODO/FIXME/HACK 标记**

```bash
cd "D:\Project\编码智能体CLI"
Select-String -Path "src/codepilot" -Recurse -Pattern "TODO|FIXME|HACK|XXX|WORKAROUND" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-todos.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/qual-todos.txt
```

- [ ] **Step 4: 检查异常类型特异性**

```bash
cd "D:\Project\编码智能体CLI"
Select-String -Path "src/codepilot" -Recurse -Pattern "raise Exception" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-raise-exception.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/qual-raise-exception.txt
```

- [ ] **Step 5: 检查重复代码**

```bash
cd "D:\Project\编码智能体CLI"
pip install pylint -q 2>$null
pylint --disable=all --enable=duplicate-code src/codepilot 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-duplicate-code.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/qual-duplicate-code.txt
```

- [ ] **Step 6: 检查日志一致性**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 structlog 使用模式
Select-String -Path "src/codepilot" -Recurse -Pattern "structlog\.(get_logger|\.info|\.error|\.warn|\.debug)" | Select-String -NotMatch "test_" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-structlog.txt"
# 检查 f-string 在日志中
Select-String -Path "src/codepilot" -Recurse -Pattern "logging\.\w+\(f['\"]" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/qual-log-fstring.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/qual-log-fstring.txt
```

- [ ] **Step 7: 提交代码质量维度发现**

---

### Task 6: Security Audit (SEC-01 to SEC-15)

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/sec-bandit.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/sec-pip-audit.txt`
- Create: `docs/superpowers/plans/2026-07-03-tool-outputs/sec-secrets.txt`

- [ ] **Step 1: 运行 bandit 安全扫描**

```bash
cd "D:\Project\编码智能体CLI"
bandit -r src/codepilot -f json 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-bandit.json"
bandit -r src/codepilot 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-bandit.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/sec-bandit.txt
```

- [ ] **Step 2: 运行依赖漏洞扫描**

```bash
cd "D:\Project\编码智能体CLI"
pip-audit 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-pip-audit.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/sec-pip-audit.txt
```

- [ ] **Step 3: 运行密钥泄露检测**

```bash
cd "D:\Project\编码智能体CLI"
detect-secrets scan 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-secrets.json"
# 对比 baseline
$baseline = Get-Content ".secrets.baseline" -Raw | ConvertFrom-Json
$current = Get-Content "docs/superpowers/plans/2026-07-03-tool-outputs/sec-secrets.json" -Raw | ConvertFrom-Json
Write-Host "Baseline 版本: $($baseline.version)"
Write-Host "当前扫描版本: $($current.version)"
```

- [ ] **Step 4: 人工审查安全模块核心逻辑**

```bash
cd "D:\Project\编码智能体CLI"
# 读取沙箱、命令过滤、SSRF 源码供人工审查
Get-Content -Path "src/codepilot/security/sandbox.py" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-sandbox-src.txt"
Get-Content -Path "src/codepilot/security/command_filter.py" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-command-filter-src.txt"
Get-Content -Path "src/codepilot/security/ssrf.py" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-ssrf-src.txt"
Get-Content -Path "src/codepilot/security/approval.py" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-approval-src.txt"
```

**SEC-01 人工审查清单:**
- [ ] 沙箱是否使用 `os.path.realpath` 规范化路径？
- [ ] 是否处理了 `..` 路径遍历？
- [ ] 是否处理了 URL 编码路径？
- [ ] 是否处理了 Windows 和 POSIX 路径格式差异？
- [ ] 符号链接是否被正确解析？

**SEC-02 人工审查清单:**
- [ ] 命令黑名单是否完整（rm -rf, mkfs, dd, shutdown, chmod 等）？
- [ ] 是否拆解了 `&&`、`;`、`|` 链式命令？
- [ ] 是否处理了 `$()` 和反引号命令替换？
- [ ] Whitelist 模式是否有绕过可能？

**SEC-03 人工审查清单:**
- [ ] 是否阻止了私有 IP 范围（10.x, 172.16-31.x, 192.168.x, 127.x）？
- [ ] 是否处理了 IPv6 映射 IPv4 地址？
- [ ] 是否处理了短格式 IP？
- [ ] 是否处理了 DNS rebinding？
- [ ] 是否处理了重定向后的二次请求？

- [ ] **Step 5: 检查 SecretStr 使用完整性**

```bash
cd "D:\Project\编码智能体CLI"
Select-String -Path "src/codepilot/config" -Recurse -Pattern "SecretStr|Secret" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-secretstr.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/sec-secretstr.txt
```

- [ ] **Step 6: 检查 Dockerfile 安全性**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "Dockerfile" 2>$null | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-dockerfile.txt"
Get-Content -Path ".dockerignore" 2>$null | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/sec-dockerignore.txt"
```

- [ ] **Step 7: 提交安全维度发现**

---

### Task 7: Performance Review (PERF-01 to PERF-08)

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`

- [ ] **Step 1: 检查异步模式误用**

```bash
cd "D:\Project\编码智能体CLI"
Select-String -Path "src/codepilot" -Recurse -Pattern "asyncio\.run\(" | Where-Object { $_.Filename -ne "__main__.py" }
```

- [ ] **Step 2: 检查内存泄漏风险**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 context/ 中的全局列表/dict 定义
Select-String -Path "src/codepilot/context" -Recurse -Pattern "^\s+(self\.)?\w+\s*=\s*\[\]|^\s+(self\.)?\w+\s*=\s*\{\}" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/perf-global-collections.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/perf-global-collections.txt
```

- [ ] **Step 3: 检查同步 IO 在 async 函数中**

```bash
cd "D:\Project\编码智能体CLI"
# 搜索 async 函数中的同步 IO
Select-String -Path "src/codepilot" -Recurse -Pattern "async def " -Context 0,20 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/perf-async-funcs.txt"
# 手动检查 async 函数中是否有同步 open()/json.load()/requests.get()
```

- [ ] **Step 4: 检查缓存策略**

```bash
cd "D:\Project\编码智能体CLI"
Select-String -Path "src/codepilot" -Recurse -Pattern "cache|functools\.lru_cache|functools\.cache" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/perf-cache.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/perf-cache.txt
```

- [ ] **Step 5: 提交性能维度发现**

---

### Task 8: Documentation Review (DOC-01 to DOC-08)

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`

- [ ] **Step 1: 架构图 vs 代码一致性**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "docs/architecture.md" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/doc-architecture.txt"
```

人工审查: 检查 architecture.md 中的 mermaid 图是否与 src/codepilot 中的实际目录结构一致。

- [ ] **Step 2: ADR 落地检查**

```bash
cd "D:\Project\编码智能体CLI"
Get-ChildItem -Path "docs/adr" -Filter "*.md" | Select-Object FullName
```

对每个 ADR 文件，提取决策内容，搜索代码中是否对应的实现。特别注意最新 ADR 的决策是否已落地。

- [ ] **Step 3: CLI 参考 vs 实际 CLI**

```bash
cd "D:\Project\编码智能体CLI"
# 提取 CLI 参考文档中的命令列表
Select-String -Path "docs/cli-reference.md" -Pattern "`codepilot" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/doc-cli-docs.txt"
# 提取实际 CLI 定义
Select-String -Path "src/codepilot/cli.py" -Pattern "add_argument|@app\.command" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/doc-cli-code.txt"
```

比对两个文件，检查是否有文档中提及但代码中缺失的命令，或代码中存在但文档未记录的选项。

- [ ] **Step 4: 检查错误处理/日志策略落地**

```bash
cd "D:\Project\编码智能体CLI"
# 抽样检查代码是否遵循 error-handling-policy.md 和 logging-policy.md
Get-Content -Path "docs/error-handling-policy.md" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/doc-error-policy.txt"
Get-Content -Path "docs/logging-policy.md" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/doc-logging-policy.txt"
```

- [ ] **Step 5: 检查 test-debt.md 更新**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "docs/test-debt.md" 2>$null | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/doc-test-debt.txt"
```

逐项验证 test-debt.md 中记录的问题是否仍然存在。

- [ ] **Step 6: 提交文档维度发现**

---

### Task 9: Security Module Deep Dive

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `src/codepilot/security/sandbox.py`
- Read: `src/codepilot/security/command_filter.py`
- Read: `src/codepilot/security/ssrf.py`
- Read: `src/codepilot/security/approval.py`
- Read: `packages/codepilot-security/` (对应实现)

- [ ] **Step 1: 逐行审查 sandbox.py**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "src/codepilot/security/sandbox.py"
```

**DEEP-SEC-01 检查清单:**
- [ ] 所有路径是否统一经过 `Path.resolve()` 或 `os.path.realpath()`
- [ ] Windows 路径 (`C:\`, `\\`) 和 POSIX 路径 (`/`) 分别处理
- [ ] null 字节 (`\0`) 检测
- [ ] URL 编码解码是否在路径检查前执行

**DEEP-SEC-02 检查清单:**
- [ ] 符号链接解析后是否重新检查路径是否在工作区内
- [ ] 是否存在竞争条件（TOCTOU）— 检查后路径被替换为符号链接

- [ ] **Step 2: 逐行审查 command_filter.py**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "src/codepilot/security/command_filter.py"
```

**DEEP-SEC-04 检查清单:**
- [ ] 黑名单是否包含所有已知危险命令
- [ ] 链式命令拆解 (`&&`, `;`, `|`, `\n`) 是否递归进行
- [ ] 命令替换 (`$()`, 反引号) 是否被递归拆解
- [ ] Unicode 同形异义字攻击是否被处理
- [ ] Whitelist 模式是否有绕过风险

- [ ] **Step 3: 逐行审查 ssrf.py**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "src/codepilot/security/ssrf.py"
```

**DEEP-SEC-05 检查清单:**
- [ ] 是否使用 `ipaddress` 模块进行 IP 验证
- [ ] 是否处理了 `::ffff:10.0.0.1` (IPv6 映射)
- [ ] 是否处理了 `2130706433` (十进制整数 IP)
- [ ] 是否处理了 `0x7f000001` (十六进制 IP)
- [ ] 是否处理了 `0177.0.0.1` (八进制 IP)
- [ ] 是否处理了 DNS rebinding (通过二次解析验证)
- [ ] 是否处理了重定向 (跟随重定向后重新检查)

- [ ] **Step 4: 检查沙箱/工具一致性 (DEEP-SEC-03)**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 tools/ 中各工具是否使用统一的路径校验入口
Get-ChildItem -Path "src/codepilot/tools" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.FullName) ==="
    Select-String -Path $_.FullName -Pattern "sandbox|sanitize|validate|resolve|check_path"
}
```

- [ ] **Step 5: 提交安全模块深度检查发现**

---

### Task 10: Agent Module Deep Dive

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `src/codepilot/agent/loop.py`
- Read: `src/codepilot/agent/events.py`
- Read: `src/codepilot/agent/pipeline.py`
- Read: `src/codepilot/agent/prompts/` 目录

- [ ] **Step 1: 审查 agent 循环终止条件**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "src/codepilot/agent/loop.py"
```

**DEEP-AGT-01 检查清单:**
- [ ] 最大循环轮数是否有硬编码上限
- [ ] LLM 响应格式错误时是否有降级路径（而非崩溃）
- [ ] 用户中断（Ctrl+C）是否被优雅处理
- [ ] 连续相同工具调用是否有检测和终止

- [ ] **Step 2: 审查工具执行链路**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "src/codepilot/agent/pipeline.py"
```

**DEEP-AGT-02 检查清单:**
- [ ] 工具选择 → 参数解析 → 权限检查 → 执行的链路是否完整
- [ ] 每一步是否有独立的错误处理
- [ ] 工具返回异常后 agent 是否能继续

- [ ] **Step 3: 审查提示词注入防护**

```bash
cd "D:\Project\编码智能体CLI"
Get-ChildItem -Path "src/codepilot/agent/prompts" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.Name) ==="
    Get-Content $_.FullName
}
```

**DEEP-AGT-03 检查清单:**
- [ ] 用户输入是否被注入到 system prompt 中
- [ ] 用户输入与 system prompt 是否有清晰的边界分隔
- [ ] 是否有特殊标记（如 `[USER_INPUT_END]`）防止注入
- [ ] 工具定义中的用户参数是否被转义

- [ ] **Step 4: 审查事件处理**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "src/codepilot/agent/events.py"
```

- [ ] **Step 5: 提交 agent 模块深度检查发现**

---

### Task 11: Providers Module Deep Dive

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `src/codepilot/providers/` (all files)
- Read: `src/codepilot/resilience.py`

- [ ] **Step 1: 审查 API 错误处理**

```bash
cd "D:\Project\编码智能体CLI"
# 查看 providers 实现
Get-ChildItem -Path "src/codepilot/providers" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.Name) ==="
    Get-Content $_.FullName
}
```

**DEEP-PRV-01 检查清单:**
- [ ] 401 响应是否触发密钥轮换或明确的错误提示
- [ ] 429 响应是否触发退避重试
- [ ] 500/503 响应是否触发熔断器
- [ ] 超时是否触发重试（而非直接崩溃）

- [ ] **Step 2: 审查 Token 管理**

**DEEP-PRV-02 检查清单:**
- [ ] Token 计数是否在发送前和接收后分别计算
- [ ] 超限前是否有截断或压缩
- [ ] 不同模型是否使用正确的 tokenizer
- [ ] Token 计数是否与提供商的计费单位一致

- [ ] **Step 3: 审查日志安全性**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 providers 中的日志输出
Select-String -Path "src/codepilot/providers" -Recurse -Pattern "log\.|logger\.|print" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/deep-prv-logging.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/deep-prv-logging.txt
```

**DEEP-PRV-06 检查清单:**
- [ ] 日志中是否包含请求/响应的完整内容
- [ ] API key 是否在日志中被 SecretStr 保护
- [ ] 调试模式下是否记录了敏感信息

- [ ] **Step 4: 提交 providers 深度检查发现**

---

### Task 12: Context Module Deep Dive

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: 所有 `src/codepilot/context/` 中的文件
- Read: `src/codepilot/cost/`

- [ ] **Step 1: 审查上下文压缩策略**

```bash
cd "D:\Project\编码智能体CLI"
Get-ChildItem -Path "src/codepilot/context" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.Name) ==="
    Get-Content $_.FullName
}
```

**DEEP-CTX-01 检查清单:**
- [ ] 压缩策略是否按优先级丢弃（最早消息 → 系统提示 → 工具结果）
- [ ] 不同 Token 限制的模型是否使用不同的压缩阈值
- [ ] 摘要生成是否影响回答质量

- [ ] **Step 2: 审查记忆泄漏**

```bash
cd "D:\Project\编码智能体CLI"
Get-ChildItem -Path "src/codepilot/memory" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.Name) ==="
    Get-Content $_.FullName
}
```

**DEEP-CTX-02 检查清单:**
- [ ] 跨会话记忆是否包含文件路径、代码内容、API keys
- [ ] 记忆存储是否加密
- [ ] 用户是否可以清除记忆

- [ ] **Step 3: 审查上下文窗口溢出处理**

**DEEP-CTX-03 检查清单:**
- [ ] 接近模型限制时是否有预警
- [ ] 溢出时是否优雅地压缩而非崩溃
- [ ] 是否有多次压缩的降级策略

- [ ] **Step 4: 提交 context 模块深度检查发现**

---

### Task 13: Config Module Deep Dive

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `src/codepilot/config/` 中的所有文件

- [ ] **Step 1: 审查配置默认值安全性**

```bash
cd "D:\Project\编码智能体CLI"
Get-ChildItem -Path "src/codepilot/config" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.Name) ==="
    Get-Content $_.FullName
}
```

**DEEP-CFG-01 检查清单:**
- [ ] 所有默认值是否选择了最安全的选项
- [ ] 文件权限默认值是否最小化
- [ ] 是否默认启用审批/YOLO 模式默认关闭

- [ ] **Step 2: 检查 SecretStr 保护**

**DEEP-CFG-04 检查清单:**
- [ ] API key 字段是否使用 `SecretStr` 而非 `str`
- [ ] 配置导出（JSON/YAML）是否正确保密 SecretStr
- [ ] 配置在日志输出中是否被保密

- [ ] **Step 3: 提交 config 模块深度检查发现**

---

### Task 14: Tools Module Deep Dive

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `src/codepilot/tools/` 中的所有文件
- Read: `packages/codepilot-tools/` 中的文件

- [ ] **Step 1: 审查工具注册和权限模型**

```bash
cd "D:\Project\编码智能体CLI"
Get-ChildItem -Path "src/codepilot/tools" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.Name) ==="
    Get-Content $_.FullName
}
```

**DEEP-TLS-01/02 检查清单:**
- [ ] 所有工具是否在 `registry.py` 中注册
- [ ] 每个工具是否调用了统一的权限检查 (sandbox.validate + approval.require)
- [ ] 写操作工具（write_file, edit_file）是否在执行前确认

- [ ] **Step 2: 检查参数验证和返回格式**

**DEEP-TLS-03/05 检查清单:**
- [ ] 参数验证是否有统一的 Schema 定义
- [ ] 错误返回格式是否统一（所有工具返回相同的错误结构）
- [ ] 成功返回格式是否一致

- [ ] **Step 3: 提交 tools 模块深度检查发现**

---

### Task 15: CI/CD Pipeline Review

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `.github/workflows/ci.yml`
- Read: `.github/workflows/release.yml`

- [ ] **Step 1: 审查 CI 流水线**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path ".github/workflows/ci.yml"
```

**INFRA-CI-01 检查清单:**
- [ ] import-linter 是否在 CI 中运行
- [ ] ruff 和 mypy 的 CI 配置是否与本地 pre-commit 一致
- [ ] 安全扫描步骤是否被配置为 blocking gate

- [ ] **Step 2: 审查安全扫描 gate**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 CI 中安全扫描步骤的失败条件
Select-String -Path ".github/workflows/ci.yml" -Pattern "continue-on-error|failure|threshold|severity" | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/infra-ci-security.txt"
type docs/superpowers/plans/2026-07-03-tool-outputs/infra-ci-security.txt
```

- [ ] **Step 3: 提交 CI/CD 发现**

---

### Task 16: Dependency Management Review

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `pyproject.toml` (依赖部分)
- Read: `uv.lock` (是否存在)

- [ ] **Step 1: 检查依赖必要性**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 pyproject.toml 中的依赖声明
Select-String -Path "pyproject.toml" -Pattern "dependencies" -Context 0,50 | Select-Object -First 1
Get-Content -Path "pyproject.toml" | Select-String -Pattern "\[project\]" -Context 0,100
```

- [ ] **Step 2: 检查许可证合规**

```bash
cd "D:\Project\编码智能体CLI"
pip install pip-licenses -q 2>$null
pip-licenses --format=json 2>&1 | Out-File -FilePath "docs/superpowers/plans/2026-07-03-tool-outputs/infra-licenses.json"
```

- [ ] **Step 3: 提交依赖管理发现**

---

### Task 17: Build/Release/Container Review

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `Dockerfile`
- Read: `.github/workflows/release.yml`

- [ ] **Step 1: 审查 Dockerfile**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path "Dockerfile" 2>$null
Get-Content -Path ".dockerignore" 2>$null
```

**INFRA-BLD-01/02 检查清单:**
- [ ] 多阶段构建是否分离了 builder 和 runtime
- [ ] 基础镜像是否使用固定摘要（`@sha256:...`）
- [ ] 是否使用非 root 用户运行
- [ ] .dockerignore 是否排除了敏感文件

- [ ] **Step 2: 提交构建/发布发现**

---

### Task 18: Observability & DevX Review

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml`
- Read: `.pre-commit-config.yaml`

- [ ] **Step 1: 审查可观测性**

```bash
cd "D:\Project\编码智能体CLI"
# 检查 telemetry 模块
Get-ChildItem -Path "src/codepilot/telemetry" -Recurse -Filter "*.py" | ForEach-Object {
    Write-Host "=== $($_.Name) ==="
    Get-Content $_.FullName
}
# 检查审计日志
Get-Content -Path "src/codepilot/security/audit.py" 2>$null
```

**INFRA-OBS-02 检查清单:**
- [ ] agent 循环中的每个 try/except 是否有对应的日志记录
- [ ] 错误日志是否包含足够的上下文（堆栈、参数、状态）
- [ ] 是否收集了工具调用延迟、Token 消耗等指标

- [ ] **Step 2: 审查 pre-commit 配置**

```bash
cd "D:\Project\编码智能体CLI"
Get-Content -Path ".pre-commit-config.yaml"
```

**INFRA-DEV-01/02 检查清单:**
- [ ] pre-commit 钩子是否在 CI 中被正确调用
- [ ] SKIP 环境变量是否在 CI 中被设置
- [ ] 每个钩子的运行时间是否合理

- [ ] **Step 3: 提交可观测性和 DevX 发现**

---

### Task 19: Findings Aggregation & Final Report

**Files:**
- Modify: `docs/superpowers/plans/2026-07-03-findings.yaml` (最终整理)
- Create: `docs/superpowers/plans/2026-07-03-self-review-report.md`

- [ ] **Step 1: 汇总所有发现**

```bash
cd "D:\Project\编码智能体CLI"
# 从 findings.yaml 中提取所有发现
$findings = Get-Content -Path "docs/superpowers/plans/2026-07-03-findings.yaml" -Raw | ConvertFrom-Yaml 2>$null
if ($findings -and $findings.发现) {
    Write-Host "发现总数: $($findings.发现.Count)"
    # 按严重性分组
    $critical = $findings.发现 | Where-Object { $_.严重性 -eq "Critical" }
    $high = $findings.发现 | Where-Object { $_.严重性 -eq "High" }
    $medium = $findings.发现 | Where-Object { $_.严重性 -eq "Medium" }
    $low = $findings.发现 | Where-Object { $_.严重性 -eq "Low" }
    Write-Host "Critical: $($critical.Count)"
    Write-Host "High: $($high.Count)"
    Write-Host "Medium: $($medium.Count)"
    Write-Host "Low: $($low.Count)"
}
```

- [ ] **Step 2: 生成自检报告**

创建 `docs/superpowers/plans/2026-07-03-self-review-report.md`:

```markdown
# 生产级全库自检报告

**项目:** 编码智能体CLI v0.2.0
**检查日期:** 2026-07-03
**检查项总数:** 133
**发现总数:** {N}

## 严重性分布

| 严重性 | 数量 | 占比 |
|--------|------|------|
| Critical | {N} | {X}% |
| High | {N} | {X}% |
| Medium | {N} | {X}% |
| Low | {N} | {X}% |
| **总计** | **{N}** | **100%** |

## 维度分布

| 维度 | 检查项 | 发现数 | Critical | High |
|------|--------|--------|----------|------|
| 架构/设计 | 10 | {N} | {N} | {N} |
| 健壮性 | 12 | {N} | {N} | {N} |
| 测试充分性 | 10 | {N} | {N} | {N} |
| 代码质量 | 15 | {N} | {N} | {N} |
| 安全审计 | 15 | {N} | {N} | {N} |
| 性能 | 8 | {N} | {N} | {N} |
| 文档 | 8 | {N} | {N} | {N} |
| 模块深度检查 | 38 | {N} | {N} | {N} |
| 基础设施 | 17 | {N} | {N} | {N} |

## 优先级建议

### P0 (立即修复) — Critical 发现
{列出所有 Critical 发现}

### P1 (本轮修复) — High 发现
{列出所有 High 发现}

### P2 (排期修复) — Medium 发现
{按维度汇总 Medium 发现}

## 详细发现列表

{每个发现的完整记录}
```

- [ ] **Step 3: 最终发现的文件结构确认**

```
docs/superpowers/plans/
├── 2026-07-03-production-self-review.md   # 本执行计划
├── 2026-07-03-findings.yaml               # 所有发现的 YAML 记录
├── 2026-07-03-self-review-report.md       # 汇总报告
└── 2026-07-03-tool-outputs/              # 工具输出缓存
    ├── arch-*.txt
    ├── rob-*.txt
    ├── test-*.txt
    ├── qual-*.txt
    ├── sec-*.txt
    ├── perf-*.txt
    ├── doc-*.txt
    ├── infra-*.txt
    └── deep-*.txt
```

---

## 执行提示

1. 任务按顺序执行，每个任务独立产生发现
2. 每次添加发现时更新 findings.yaml 中的 `发现编号` 计数器
3. 自动化工具有的输出可能需要人工复核（如 vulture 的误报）
4. Critical 发现产生后立即记录，无须等待所有任务完成
5. 所有输出文件统一保存在 `2026-07-03-tool-outputs/` 目录中