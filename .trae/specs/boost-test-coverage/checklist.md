# Checklist

## P0: 测试基础设施修复

- [ ] `tests/conftest.py` 包含 `reset_rate_limiter` autouse fixture，每个测试前重置 `llm_rate_limiter` 内部状态
- [ ] 集成测试套件连续运行不再出现"速率限制触发"误报
- [ ] `tests/conftest.py` 包含 `clean_env` autouse fixture，防止环境变量累积
- [ ] 完整测试套件在 Windows 上运行 0 errors（无 `ValueError: environment variable is longer than 32767 characters`）
- [ ] `pyproject.toml` 中注册了 `integration` 自定义 pytest mark
- [ ] `pyproject.toml` 中 `--cov-fail-under` 设置为 80
- [ ] `pyproject.toml` 中配置了 per-file 覆盖率门槛

## P1: 低覆盖率文件（<60%）达到 ≥60%

- [ ] `crypto.py` 覆盖率 ≥60%（当前 0%）
- [ ] `__main__.py` 覆盖率 ≥60%（当前 0%）
- [ ] `metrics.py` 覆盖率 ≥60%（当前 43%）
- [ ] `telemetry.py` 覆盖率 ≥60%（当前 45%）
- [ ] `mcp/client.py` 覆盖率 ≥60%（当前 49%）
- [ ] `audit.py` 覆盖率 ≥60%（当前 54%）
- [ ] `utils.py` 覆盖率 ≥60%（当前 56%）
- [ ] `context/layered_compressor.py` 覆盖率 ≥60%（当前 60%）

## P2: 重要文件达到 ≥90%

- [ ] `agent/loop.py` 覆盖率 ≥90%（当前 60%）
- [ ] `app.py` 覆盖率 ≥90%（当前 67%）
- [ ] `audit.py` 覆盖率 ≥90%（当前 54%）
- [ ] `mcp/client.py` 覆盖率 ≥90%（当前 49%）
- [ ] `telemetry.py` 覆盖率 ≥90%（当前 45%）
- [ ] `metrics.py` 覆盖率 ≥90%（当前 43%）
- [ ] `security/sandbox.py` 覆盖率 ≥90%（当前 83%）
- [ ] `providers/openai_compat.py` 覆盖率 ≥90%（当前 79%）
- [ ] `providers/anthropic.py` 覆盖率 ≥90%（当前 78%）
- [ ] `security/approval.py` 覆盖率 ≥90%（当前 76%）
- [ ] `hooks/builtin.py` 覆盖率 ≥90%（当前 76%）

## P3: 总体覆盖率 ≥80%

- [ ] `context/compressor.py` 覆盖率 ≥80%（当前 69%）
- [ ] `context/manager.py` 覆盖率 ≥80%（当前 70%）
- [ ] `context/token_counter.py` 覆盖率 ≥80%（当前 71%）
- [ ] `tools/file_edit.py` 覆盖率 ≥80%（当前 75%）
- [ ] `tools/list_files.py` 覆盖率 ≥80%（当前 71%）
- [ ] `tools/search_code.py` 覆盖率 ≥80%（当前 72%）
- [ ] `tools/web_fetch.py` 覆盖率 ≥80%（当前 78%）
- [ ] `tools/diagnose.py` 覆盖率 ≥80%（当前 79%）
- [ ] `git/manager.py` 覆盖率 ≥80%（当前 78%）
- [ ] `logging_config.py` 覆盖率 ≥80%（当前 71%）
- [ ] `resilience.py` 覆盖率 ≥85%（当前 80%）
- [ ] `ui/display.py` 覆盖率 ≥85%（当前 82%）
- [ ] `repomap/mapper.py` 覆盖率 ≥85%（当前 84%）
- [ ] `memory/manager.py` 覆盖率 ≥90%（当前 88%）
- [ ] `session/manager.py` 覆盖率 ≥90%（当前 89%）
- [ ] `tools/shell_exec.py` 覆盖率 ≥90%（当前 89%）
- [ ] `cli.py` 覆盖率 ≥90%（当前 87%）
- [ ] 总体覆盖率 ≥80%（当前 76.36%）

## P4: 对抗性测试质量

- [ ] 审计日志哈希链篡改测试存在且通过
- [ ] 路径遍历攻击（含 URL 编码变体）测试存在且通过
- [ ] 命令注入攻击测试存在且通过
- [ ] SSRF 攻击（localhost、内网 IP）测试存在且通过
- [ ] 并发取消竞态测试存在且通过
- [ ] 原子写入中断恢复测试存在且通过
- [ ] schema 迁移失败测试存在且通过
- [ ] 熔断器状态转换测试存在且通过

## P5: 集成测试

- [ ] 完整对话流程集成测试存在且通过
- [ ] 多工具串联执行集成测试存在且通过
- [ ] session 持久化和恢复集成测试存在且通过
- [ ] MCP 工具与内置工具混合调用集成测试存在且通过
- [ ] 沙箱拒绝后 AgentLoop 错误恢复集成测试存在且通过

## 最终验证

- [ ] `python -m pytest tests/ --cov=codepilot --cov-branch --cov-fail-under=80` 退出码为 0
- [ ] 无文件覆盖率低于 60%
- [ ] 重要文件覆盖率均 ≥90%
- [ ] 完整测试套件 0 errors
