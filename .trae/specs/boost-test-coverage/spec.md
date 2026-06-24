# 测试覆盖率提升与测试质量强化 Spec

## Why

当前总体测试覆盖率为 76.36%，未达到 80% 目标。7 个文件低于 60% 最低线，6 个核心文件（agent/loop.py、app.py、audit.py、mcp/client.py、telemetry.py、metrics.py）覆盖率不足 50%。此外存在预存测试问题（全局 rate_limiter 单例干扰、Windows 环境变量限制、未注册 pytest mark）导致测试不稳定。测试设计偏向"通过"而非"发现问题"，缺乏对抗性边界覆盖。

## What Changes

- 为覆盖率低于 60% 的 7 个文件补充单元测试，使其达到 ≥60%
- 为重要文件（agent/loop.py、app.py、audit.py、mcp/client.py、telemetry.py、metrics.py 等）补充测试，使其达到 ≥90%
- 为其余低于 90% 的文件补充测试，提升总体覆盖率至 ≥80%
- 修复全局 `llm_rate_limiter` 单例导致的测试间干扰问题
- 修复 Windows 环境变量长度限制导致的测试错误
- 注册 `pytest.mark.integration` 自定义标记
- 采用对抗性测试设计：覆盖边界条件、错误路径、竞态条件、注入攻击
- 补充集成测试覆盖端到端路径

## Impact

- Affected code: `tests/unit/`、`tests/integration/`、`tests/conftest.py`、`pyproject.toml`（pytest 配置）
- Affected source: 所有覆盖率不足的源文件可能需要修复发现的 bug
- 预期：总体覆盖率 ≥80%，每文件 ≥60%，重要文件 ≥90%

## ADDED Requirements

### Requirement: 文件级覆盖率最低门槛

系统 SHALL 通过 `pyproject.toml` 中的 coverage 配置强制每文件覆盖率 ≥60%，重要文件 ≥90%。

#### Scenario: 覆盖率不足时构建失败
- **WHEN** 运行 `pytest --cov` 后某文件覆盖率低于 60%
- **THEN** 测试套件以非零退出码失败，报告中明确标注不达标文件

#### Scenario: 重要文件覆盖率不足时构建失败
- **WHEN** `agent/loop.py`、`app.py`、`audit.py`、`mcp/client.py`、`telemetry.py`、`metrics.py`、`security/sandbox.py`、`providers/*.py` 中任一文件覆盖率低于 90%
- **THEN** 测试套件以非零退出码失败

### Requirement: 测试隔离性

系统 SHALL 确保测试之间无状态泄漏，每个测试在独立上下文中运行。

#### Scenario: 全局单例不干扰测试
- **WHEN** 测试 A 消耗了 `llm_rate_limiter` 配额后测试 B 运行
- **THEN** 测试 B 不受影响，rate_limiter 状态被重置

#### Scenario: 环境变量不溢出
- **WHEN** 在 Windows 上运行完整测试套件
- **THEN** 不出现 `ValueError: the environment variable is longer than 32767 characters`

### Requirement: 对抗性测试设计

测试 SHALL 覆盖以下对抗性场景：
- 边界值：空输入、最大长度、off-by-one
- 错误路径：异常传播、超时、中断、资源耗尽
- 注入攻击：路径遍历、命令注入、SSRF、JSON 注入
- 竞态条件：并发取消、并发读写、双重初始化
- 数据完整性：哈希链断裂、原子写入中断、schema 迁移失败

#### Scenario: 路径遍历攻击被拦截
- **WHEN** 攻击者传入 `../../../etc/passwd` 作为文件路径
- **THEN** sandbox 拒绝操作，审计日志记录拦截事件

#### Scenario: 哈希链断裂被检测
- **WHEN** 审计日志文件被篡改（某条记录的 prev_hash 不匹配）
- **THEN** `verify_integrity()` 返回 False 并报告断裂位置

## MODIFIED Requirements

### Requirement: pytest 配置

`pyproject.toml` 中的 pytest 配置 SHALL：
- 注册 `integration` 自定义标记
- 设置 `--cov-fail-under=80` 总体门槛
- 设置 per-file 覆盖率门槛（`--cov-fail-under` + `fail_under` per-file）
- 配置 `asyncio_mode = "auto"`

### Requirement: conftest.py

`tests/conftest.py` SHALL：
- 提供 `reset_rate_limiter` autouse fixture，每个测试前重置全局 rate_limiter
- 提供 `clean_env` autouse fixture，清理可能累积的环境变量
- 注册自定义 pytest mark
