# 贡献指南

感谢你对 CodePilot CLI 项目的兴趣！本文档描述了参与开发的流程和规范。

## 开发环境搭建

### 前置要求

- Python 3.11+
- Git
- (可选) GitHub CLI

### 步骤

1. **Fork 并克隆仓库**
   ```bash
   git clone https://github.com/your-username/codepilot-cli.git
   cd codepilot-cli
   ```

2. **创建虚拟环境**
   ```bash
   python -m venv .venv
   # Windows
   .venv\Scripts\activate
   # Unix
   source .venv/bin/activate
   ```

3. **安装开发依赖**
   ```bash
   pip install -e ".[dev]"
   ```

4. **安装 pre-commit hooks**
   ```bash
   pre-commit install
   ```

## 代码风格规范

### 工具链

| 工具 | 用途 | 配置文件 |
|------|------|----------|
| ruff | 代码风格检查 + 格式化 | `pyproject.toml` |
| mypy | 静态类型检查（strict 模式） | `pyproject.toml` |
| bandit | 安全漏洞扫描 | `pyproject.toml` |
| detect-secrets | 密钥泄露检测 | `.pre-commit-config.yaml` |

### 运行检查

```bash
# 代码风格
ruff check src/ tests/
ruff format --check src/ tests/

# 类型检查
mypy src/
mypy tests/

# 安全扫描
bandit -r src/

# 测试
pytest tests/unit/ -v --cov=src/codepilot --cov-fail-under=80
pytest tests/integration/ -v
```

### 错误处理速查

| 层次 | 处理方式 | 参见 |
|------|----------|------|
| Provider API 错误（网络/超时/认证） | tenacity 重试（最多 3 次，指数退避）→ aiobreaker 熔断（连续5次失败后等待60s），**不崩溃** | `providers/_impl/`、`resilience.py`、[error-handling-policy.md](docs/error-handling-policy.md) |
| 工具执行错误（文件缺失/命令失败） | 精确捕获异常 → 返回 `ToolResult.fail()`，**不抛异常** | `tools/`、`agent/tool_executor.py` |
| 配置错误（缺 API Key/无效参数） | 启动时 **fail-fast**，`raise ConfigError` → exit(1) + 用户可读信息到 stderr | `config/`、`cli.py` |
| 清理操作失败（会话保存/缓存关闭） | `try/except + logger.warning`，**不中断主流程** | `session/`、`memory/`、`mcp/` |
| 安全校验拒绝（路径越界/命令黑名单） | 拒绝执行 → 返回详细原因（用户看到安全面板），**不通知 LLM 绕过方式** | `security/` |

**原则**：可恢复的错误不崩溃，不可恢复的错误 fail-fast，清理错误不传播。

## Commit Message 规范

本项目遵循 [Conventional Commits](https://www.conventionalcommits.org/) 规范。

### 格式

```
<type>(<scope>): <description>

[optional body]

[optional footer]
```

### Type 列表

| Type | 说明 |
|------|------|
| `feat` | 新功能 |
| `fix` | Bug 修复 |
| `docs` | 文档变更 |
| `style` | 代码风格（不影响功能） |
| `refactor` | 重构（非新功能、非修复） |
| `perf` | 性能优化 |
| `test` | 测试相关 |
| `chore` | 构建/工具链变更 |
| `ci` | CI 配置变更 |
| `security` | 安全修复 |

### 示例

```
feat(tools): add web_fetch tool with SSRF protection

fix(security): prevent path traversal via URL encoding

docs(adr): add ADR-005 for OpenTelemetry integration

security(approval): require confirmation text for YOLO mode
```

## PR 提交规范

### 标题格式

与 commit message 相同：`<type>(<scope>): <description>`

### 描述模板

```markdown
## 变更说明

<!-- 描述这个 PR 做了什么以及为什么 -->

## 变更类型

- [ ] 新功能 (feat)
- [ ] Bug 修复 (fix)
- [ ] 文档 (docs)
- [ ] 重构 (refactor)
- [ ] 安全 (security)
- [ ] 测试 (test)
- [ ] CI/CD (ci)
- [ ] 其他 (chore)

## 检查清单

- [ ] 代码通过 `ruff check` 和 `ruff format --check`
- [ ] 类型检查通过 `mypy src/`
- [ ] 单元测试通过 `pytest tests/unit/`
- [ ] 覆盖率不低于 80%
- [ ] 安全扫描通过 `bandit -r src/`
- [ ] commit message 遵循 Conventional Commits
- [ ] 如有 API 变更，已更新文档

## 关联 Issue

<!-- 关联的 issue 编号，如 Closes #123 -->
```

## 分支保护规则建议

企业团队协作建议配置以下分支保护规则（GitHub Settings → Branches）：

1. **要求 PR review**：至少 1 名 reviewer 批准
2. **要求状态检查通过**：lint、typecheck、test、security 全部通过
3. **要求分支最新**：合并前必须 rebase 到最新
4. **禁止 force push**：保护 main 分支历史
5. **要求签名提交**：防止冒名提交

## 代码审查重点

- **安全性**：是否有路径穿越/命令注入/SSRF 风险？
- **错误处理**：异常是否被正确捕获和包装？
- **类型安全**：是否有 `Any` 滥用或类型缺失？
- **测试覆盖**：新增代码是否有测试？边界条件是否覆盖？
- **文档**：公共 API 是否有 docstring？ADR 是否需要更新？

## Shift-Left Security（安全左移）

### 为什么安全检查在 CI 而非上线后做？

安全修复成本随发现阶段递增（成本递增原则）：

| 阶段 | 修复成本 | 说明 |
|------|----------|------|
| 设计阶段 | $1 | 威胁建模、架构审查 |
| 开发阶段 | $10 | IDE 提示、pre-commit hook |
| CI/CD 阶段 | $100 | bandit、pip-audit、Trivy |
| 测试阶段 | $1,000 | 渗透测试、代码审计 |
| 生产阶段 | $10,000+ | 事故响应、数据泄露通知、合规罚款 |

### CI 中的安全检查

本项目在 CI 流水线中集成了以下安全检查（`.github/workflows/ci.yml`）：

1. **静态安全扫描**（`bandit`）：检测 Python 代码中的安全漏洞模式
   - 配置：`pyproject.toml [tool.bandit]`
   - 跳过规则：B101（assert 使用）、B110（try/pass）、B404/B603（subprocess，已通过沙箱控制）

2. **依赖漏洞扫描**（`pip-audit`）：扫描已知 CVE 的第三方依赖
   - 基于 PyPI Advisory Database

3. **容器镜像扫描**（`Trivy`）：扫描 Docker 镜像中的漏洞
   - 阈值：CRITICAL + HIGH 级别阻断流水线

4. **镜像签名**（`Cosign`）：使用 Sigstore keyless 签名验证镜像来源

### 安全相关文档

- [日志级别策略](docs/logging-policy.md)
- [架构文档](docs/architecture.md)（安全层级说明）

## Deprecation Policy

- 废弃的 API/CLI 参数在移除前至少保留一个主版本
- 使用 `DeprecationWarning` 标记废弃项
- 在 CHANGELOG 的 Deprecated 分类中记录
- 废弃参数在 `--help` 中标注 `[已废弃]`
