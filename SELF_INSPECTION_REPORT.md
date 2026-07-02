# CodePilot CLI 全维度自检报告

**日期**: 2026-07-02 | **项目版本**: v0.2.0 | **源码**: ~15,000 行 | **测试**: 2,455 个

---

## 八维评分雷达

```
正确性  ████████░░  3.0/10  ← 覆盖率 21.91%（目标 80%）
可读性  ████████░░  6.0/10  ← 34 个超长函数, 49 个 mypy 错误
架构    ████████░░  8.0/10  ← 层次清晰, 无循环依赖
安全    ████████░░  7.5/10  ← 防纵深强, 依赖 9 个漏洞
性能    ████████░░  7.0/10  ← 无 N+1, 2 处无界增长
CI/CD   ████████░░  7.0/10  ← 无构建缓存是最大缺陷
文档    ████████░░  3.0/10  ← README 完全错误, ADR 全部草案
测试    ████████░░  4.0/10  ← 覆盖率太低, 私有方法测试

综合    ████████░░  5.7/10
```

---

## Critical 问题（必须立即解决）

| ID | 问题 | 位置 | 风险等级 |
|----|------|------|---------|
| C-1 | **README 完全错误**：描述的是 calculator 模块而非 CodePilot CLI | `README.md` | 项目门面损坏 |
| C-2 | **代码覆盖率 21.91%**，远低于 80% 门禁 | 全项目 | 测试保障失效 |
| C-3 | **CI 完全无构建缓存**，每次运行从头安装全部依赖 | `.github/workflows/ci.yml` | 浪费 3-5 分钟/次 |
| C-4 | **9 个已知依赖漏洞**（cryptography, lxml, pyarrow 等） | `uv.lock` | 安全风险 |
| C-5 | **MessageStore._messages 和 LoopDetector._call_hashes 无界增长** | `context/_messages.py`, `agent/loop_detector.py` | 长会话内存溢出 |

---

## High 问题（本轮必须解决）

| ID | 问题 | 位置 | 建议 |
|----|------|------|------|
| H-1 | **34 个函数 > 60 行**，最长的 `run_deep_dry_run` 达 186 行 | `agent/dry_run.py` 等 | 提取子函数 |
| H-2 | **49 个 mypy 错误**集中在 18 个文件 | 全项目 | 补充类型注解 |
| H-3 | **同步 I/O 阻塞事件循环**：3 个工具 + mapper 使用同步 `open()`/`subprocess.run()` | `tools/file_read/write/edit.py`, `repomap/mapper.py` | 包裹 `asyncio.to_thread` |
| H-4 | **熔断器仅保护 LLM provider**，web_fetch 和 MCP 未覆盖 | `resilience.py` | 扩展到所有外部调用 |
| H-5 | **6 个 Pydantic 模型字段未在 `.example` 文件中文档化** | `.codepilot.yml.example` | 补充文档 |
| H-6 | **3 处 `raise ValueError` 违反错误处理策略**（应使用自定义异常） | `mcp/client.py`, `mcp/server.py` | 使用 `CodePilotError` 子类 |
| H-7 | **20 份 ADR 全部处于"草案"状态**，无正式接受标记 | `docs/adr/` | 标记状态 |
| H-8 | **`.benchmarks/` 未加入 `.gitignore`** | `.gitignore` | 添加排除规则 |
| H-9 | **`httpx.AsyncClient` 每次请求新建**，无连接池复用 | `tools/web_fetch.py` | 共享 client + pool_limits |
| H-10 | **`test_agent_compat.py` 大量测试私有方法**（~22 处断言/模拟, ~38 处 patch） | `tests/unit/test_agent_compat.py` | 改为测试公共接口 |

---

## Medium 问题（可后续迭代）

| ID | 问题 | 位置 | 工作量 |
|----|------|------|--------|
| M-1 | `tools/registry.py` 412 行（接口 + 基类 + 注册表 + 具体工具合并在一个文件） | `tools/registry.py` | 拆分 1-2 人天 |
| M-2 | `agent/loop.py` 419 行含 ~21 个后向兼容委托函数 | `agent/loop.py` | 移至 `_compat.py` |
| M-3 | `DisplayManager` 15 个公共方法，`MCPClientManager` 14 个 | `ui/display.py`, `mcp/client.py` | 评估是否需拆分 |
| M-4 | 107 处 `isinstance` 使用，19 处 `elif isinstance` 链 | `context/_strategies.py`, `token_counter.py`, `rate_guard.py` | 考虑 dispatch 模式 |
| M-5 | `CostTracker`, `TokenCounter`, `AsyncLimiter` 硬编码实例化 | `app.py` | 通过工厂/DI 注入 |
| M-6 | `audit_logger` 模块级单例而非注入 | `audit.py` | 改为依赖注入 |
| M-7 | `--no-approve` 标志允许持久绕过审批 | `approval.py` | 添加确认/限制 |
| M-8 | 审计日志仅截断（256 字符）不做模式脱敏 | `audit.py` | 增加模式脱敏 |
| M-9 | `make audit` 引用了未声明的 `pip-licenses` 和 `radon cc` | `Makefile` | 声明或移除 |
| M-10 | `search_code.py` 目录遍历不重新验证符号链接路径 | `tools/search_code.py` | 逐路径沙箱验证 |
| M-11 | 1 处 `"企业"` 遗留注释 | `security/defaults.py:7` | 清理 |
| M-12 | `EW-AUDIT.md` 空文件占用仓库 | `EW-AUDIT.md` | 填充或删除 |

---

## Low / Nit 问题

| ID | 问题 | 位置 |
|----|------|------|
| L-1 | 8 处未使用导入/变量（F401/F841） | `dry_run.py`, `tool_executor.py`, `mcp/server.py`, `anthropic.py`, `openai_compat.py` |
| L-2 | 1 处冗余 `bool()` 包裹（SIM103） | `agent/dry_run.py:52` |
| L-3 | 3 处 `raise` 缺少 `from`（B904） | `mcp/server.py` |
| L-4 | 47 处 E501 行过长（32 处可修复） | 多文件 |
| L-5 | `undo_tracker` 在单次执行模式之间可能累积状态 | `app.py` 单次执行路径 |
| L-6 | 6 个被跳过测试（`@pytest.mark.skipif`） | `test_repomap.py`, `test_main.py` |
| L-7 | `SlashCommandHandler(self)` 接收整个 `App` 对象（宽接口） | `app.py` |

---

## 与审计基线对比（vs NEW-AUDIT.md 7.9 分）

| 维度 | 审计基线 | 本次自检 | 变化 |
|------|---------|---------|------|
| 架构合理性 | 7.5/10 | 8.0/10 | ↑ +0.5（上帝类已拆分） |
| 代码覆盖率 | 待确认基线 | 3.0/10 | ↓ 极低（21.91%） |
| 安全纵深 | 8/10 | 7.5/10 | ↓ -0.5（依赖漏洞 + 熔断器缺口） |
| 文档完整性 | 6/10 | 3.0/10 | ↓ -3.0（README 失真 + ADR 未决） |
| CI/CD 成熟度 | 7/10 | 7.0/10 | → 持平 |
| 性能健康状况 | 6.5/10 | 7.0/10 | ↑ +0.5 |

**关键变化**: 架构重构取得了实质进展（上帝类已拆解），但文档和测试覆盖率出现了显著倒退。

---

## 行动计划

### Quick Win（<2 小时）

| 优先级 | 任务 | 依赖 |
|--------|------|------|
| P0 | 修复 README 为 CodePilot CLI 描述 | 独立 |
| P0 | 清理 8 处 F401/F841 未使用导入 | `ruff --fix` |
| P0 | 修复 1 处 SIM103 冗余 bool | 独立 |
| P0 | 修复 3 处 B904（`raise ... from err`） | 独立 |
| P0 | `.benchmarks` 加入 `.gitignore` | 独立 |
| P0 | 清理 1 处 `"企业"` 遗留注释 | 独立 |
| P0 | 确认/补充 6 个缺失字段到 `.example` 文件 | 需理解字段用途 |
| P1 | 分析 32 处可修复的 E501 并修复 | 独立 |
| P1 | 标记 20 份 ADR 状态（`Accepted`/`Deprecated`/`Implemented`） | 需回顾每份 ADR |
| P1 | 评估 6 个跳过测试的合理性 | 独立 |

### Sprint 任务（2h - 2 天）

| 优先级 | 任务 | 预估工作量 |
|--------|------|------------|
| P0 | 补充测试覆盖率到 80%（聚焦 0% 和 <30% 模块） | 10-15 人天 |
| P0 | 修复 49 个 mypy 错误（补充类型注解） | 2-3 人天 |
| P0 | CI 添加 pip/uv 构建缓存 | 2-4 小时 |
| P0 | 限定 MessageStore._messages 和 LoopDetector._call_hashes 大小 | 1 天 |
| P0 | 升级/修复 9 个依赖漏洞 | 1-2 天 |
| P1 | 包裹工具层同步 I/O 到 `asyncio.to_thread` | 1 天 |
| P1 | 共享 httpx.AsyncClient + 连接池配置 | 4 小时 |
| P1 | 重构 `test_agent_compat.py` 以测试公共接口 | 1 天 |
| P2 | 熔断器扩展到 web_fetch 和 MCP | 1 天 |

### Epic 任务（2 天以上）

| 优先级 | 任务 | 预估工作量 |
|--------|------|------------|
| P1 | `tools/registry.py` 拆分（接口/基类/注册表/工具切分） | 1-2 人天 |
| P1 | `agent/loop.py` 后向兼容委托迁移到 `_compat.py` | 1 天 |
| P1 | `app.py` 中硬编码实例化（CostTracker 等）改为 DI | 1-2 天 |
| P1 | `audit_logger` 模块单例改为依赖注入 | 1 天 |
| P2 | 评估 `DisplayManager`/`MCPClientManager` 是否需拆分 | 1 天 |
| P2 | 审计日志增加模式脱敏替代纯截断 | 1 天 |
| P2 | `isinstance` 链在 `rate_guard.py` 中改为 dispatch 模式 | 1 天 |

---

## 检查清单汇总

### 正确性
- [ ] ✅ 2,455 个测试全部通过收集
- [ ] ❌ 覆盖率仅 21.91%（目标 80%）
- [ ] ✅ 74 个 `pytest.raises` 覆盖错误路径
- [ ] ✅ 0 个空/假测试
- [ ] ❌ ~22 处测试私有方法（脆弱）

### 可读性
- [ ] ✅ 命名清晰，无坏变量名
- [ ] ❌ 34 个函数 > 60 行
- [ ] ❌ 49 个 mypy 错误
- [ ] ❌ 47 处 E501 行过长
- [ ] ✅ 3 个 `utils.py` 均有良好职责边界

### 架构
- [ ] ✅ 无跨包循环依赖
- [ ] ✅ ADR 合规（ABC vs Protocol 有正当理由）
- [ ] ✅ 层次依赖方向正确
- [ ] ❌ 2 个文件 > 400 行（边界）
- [ ] ❌ 3 处 `raise ValueError` 违反错误处理策略

### 安全
- [ ] ✅ 路径遍历防护健壮
- [ ] ✅ SSRF 带 DNS 固定防护
- [ ] ✅ 无硬编码秘密
- [ ] ❌ 9 个依赖已知漏洞
- [ ] ❌ 熔断器仅保护 LLM provider
- [ ] ✅ 所有连接使用 HTTPS

### 性能
- [ ] ✅ 无 N+1 查询
- [ ] ❌ 2 处无界集合增长
- [ ] ❌ 3 处同步 I/O 阻塞事件循环
- [ ] ❌ httpx client 请求级创建
- [ ] ✅ 无 ReDoS 风险

### CI/CD
- [ ] ✅ 三平台测试矩阵
- [ ] ✅ 覆盖率 80% 门禁已配置
- [ ] ❌ 无构建缓存（每次冷启动）
- [ ] ✅ Docker 多阶段 + 非 root
- [ ] ✅ SBOM + Sigstore 签名 + Cosign 全功能

### 文档
- [ ] ❌ README 完全错误（calculator 描述）
- [ ] ❌ 20 份 ADR 全部草案状态
- [ ] ✅ CHANGELOG 覆盖两个版本
- [ ] ❌ 6 个模型字段未在 .example 中文档化
- [ ] ❌ `EW-AUDIT.md` 空文件

---

*自检完成。共发现 5 个 Critical、10 个 High、12 个 Medium、7 个 Low/Nit 问题。建议优先修复 Critical 和 High 问题后再进行下一轮迭代。*