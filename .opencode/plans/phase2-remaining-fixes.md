# 未修复问题执行计划（Phase 2）

**基于**: SELF_INSPECTION_REPORT.md | **总预估**: 18-26 人天 | **策略**: Quick Win → Sprint → Epic

---

## Wave 1: Quick Wins（1-2 天）

| 优先级 | ID | 问题 | 具体操作 | 预估 |
|--------|----|------|---------|------|
| P0 | L-4 | E501 行长 49 处 | 32 处可修复的行长修复（长条件拆多行、链式调用换行）；15 处长字符串/正则保留 | 1h |
| P0 | L-5 | 跳过测试 6 个 | 评估 test_repomap.py 和 test_main.py 的 6 个 skipif，判断过时或必要 | 0.5h |
| P0 | L-6 | 单次执行 undo_tracker 状态 | app.py run_single() 入口添加 undo_tracker.clear() | 0.5h |
| P0 | L-7 | SlashCommandHandler 宽接口 | SlashCommandHandler(self) 改为传入具体依赖 | 1h |
| P0 | M-5 | CostTracker/TokenCounter 硬编码 | app.py 硬编码实例化改为工厂/DI 注入 | 1h |
| P0 | M-6 | audit_logger 模块单例 | 改为通过构造器参数注入 | 1h |
| P0 | M-12 | EW-AUDIT.md 空文件 | 删除或填充基本内容 | 0.5h |
| P1 | M-1 | registry.py 412 行 | BaseTool 定义移到 _base.py；SandboxProtocol/ApprovalProtocol 移到 _protocols.py | 2-4h |

---

## Wave 2: C-4 依赖漏洞修复（1-2 天）

| 包 | 当前版本 | 修复版本 | 风险 | 操作 |
|---|---------|---------|------|------|
| cryptography | 46.0.7 | 48.0.1 | major bump | pyproject.toml 放宽 `<49.0`，uv lock，检查 Fernet 兼容 |
| lxml | 5.4.0 | 6.1.0 | major bump | pyproject.toml `<7.0`，检查 XML 解析兼容 |
| pyarrow | 20.0.0 | 23.0.1 | minor | pyproject.toml `<24` |
| pytest | 8.4.2 | 9.0.3 | major | dev 依赖，检查 plugin 兼容 |
| sigstore | 3.6.7 | 4.2.0 | minor | CI 构建依赖 |
| tuf | 6.0.0 | 7.0.0 | major | 间接依赖，先升级 sigstore |
| nltk | 3.9.4 | 无修复 | - | 记录，监控上游 |
| torch | 2.12.0 | 无修复 | - | 记录，监控上游 |

**步骤**: 逐一更新约束 → uv lock → make test → pip-audit 确认

---

## Wave 3: H-4 熔断器扩展（1 天）

### web_fetch.py
- WebFetchTool.__init__ 添加 `self._breaker = make_circuit_breaker(fail_max=3, reset_timeout=30.0)`
- _execute 中 HTTP 请求包裹 `async with self._breaker:`
- 异常捕获 httpx.TimeoutException, httpx.HTTPStatusError(5xx)

### mcp/client.py
- MCPClientManager 添加 `self._breakers: dict[str, Any] = {}`
- _call_tool_impl 中包装 session.call_tool() 调用
- 每个服务器独立熔断器

---

## Wave 4: H-1 超长函数拆分（2-3 天）

| 排名 | 函数 | 行数 | 拆分策略 | 预估 |
|------|------|------|---------|------|
| 1 | agent/dry_run.py:run_deep_dry_run | 185 | 8 阶段拆为 8 个私有方法，run_deep_dry_run 仅编排 | 4h |
| 2 | tools/_impl/shell_exec.py:_execute | 164 | 拆为 _validate_command, _execute_subprocess, _handle_timeout, _handle_result | 3h |
| 3 | tools/_impl/web_fetch.py:_execute | 157 | 拆为 _validate_url, _ssrf_check, _fetch_content, _process_response | 3h |
| 4 | providers/_impl/openai_compat.py:_chat_impl | 117 | 拆为 _prepare_request, _stream_response, _handle_non_stream | 2h |
| 5 | app.py:__init__ | 116 | 组件创建移至 app_factory.py | 2h |
| 6 | security/approval.py:_render_panel | 105 | Rich panel 渲染逻辑提取到 ui/_panels.py | 1h |
| 7 | session/export.py:to_markdown | 103 | 拆为 _format_header, _format_messages, _format_tool_calls | 1h |
| 8 | mcp/client.py:_connect_server | 98 | replace_env 内联函数提取到模块级 | 1h |
| 9-28 | 其余 20 个函数（63-96 行） | 各 ≤ 2h | 逐函数提取子函数 | 15h |

---

## Wave 5: H-10 test_agent_compat 重构（1 天）

**问题**: 159 行、15 个测试全部 mock 私有属性测试私有 _compat 函数。

**策略**: 替换为集成测试直接调用 AgentLoop 公共方法：

1. 创建 `tests/integration/test_agent_public_api.py`
2. 使用真实组件（非全 mock）验证公共行为
3. 删除 `tests/unit/test_agent_compat.py`
4. 更新 `docs/architecture.md`

---

## Wave 6: C-2 覆盖率提升（10-15 天）

### 6a: test-debt.md 优先级补测试（5-7 天）

| 优先级 | 模块 | 当前 | 目标 | 预估 |
|--------|------|------|------|------|
| P0 | session/export.py | 0% | 80% | JSON/Markdown/Text 三种格式 | 1d |
| P0 | session/manager.py UndoTracker | ~0% | 85% | undo_to_turn 正常/边缘/空 | 1d |
| P1 | tools/_impl/web_fetch.py | 24% | 80% | respx mock HTTP 正常/超时/SSRF | 1.5d |
| P1 | memory/manager.py | ~60% | 85% | 全局记忆 CRUD | 0.5d |
| P2 | context/layered_compressor.py | 低 | 80% | 边界条件递归压缩 | 1d |
| P2 | repomap/mapper.py | ~0% | 60% | 多语言项目集成测试 | 1.5d |
| P3 | ui/diff_view.py | 12% | 80% | 新增/修改/删除 diff | 0.5d |

### 6b: 边缘场景补充（2-3 天）

| 模块 | 当前 | 目标 | 场景 | 预估 |
|------|------|------|------|------|
| security/sandbox.py | ~70% | 90% | 符号链接、Windows 路径 | 1d |
| tools/_impl/shell_exec.py | 30% | 70% | 超时/被拒/交互式检测 | 1d |
| tools/_impl/file_write.py | 32% | 80% | 被禁路径/超大文件 | 0.5d |
| undo.py | 14% | 80% | 撤销/重做完整流程 | 0.5d |

### 6c: 基础设施（2-3 天）

CI 覆盖率报告附件、覆盖率 badge、分支覆盖 `--cov-branch`、bench 基线

---

## Wave 7: Medium 项（3-5 天）

| ID | 操作 | 预估 |
|----|------|------|
| M-2 | loop.py 后向兼容委托标注 @deprecated | 1d |
| M-3 | DisplayManager/MCPClientManager 方法归属评估 | 1d |
| M-4 | isinstance 链在 rate_guard.py 替换为 dispatch 模式 | 1d |
| M-7 | --no-approve 安全门禁 | 0.5d |
| M-8 | audit.py 增加模式脱敏 | 0.5d |
| M-9 | pip-licenses/radon 加入 dev 依赖 | 0.5h |
| M-10 | search_code.py 符号链接校验 | 1h |

---

## Wave 8: 收尾验证（0.5 天）

- [ ] make lint — 无新增错误
- [ ] make typecheck — mypy < 47
- [ ] make test — 全部通过
- [ ] make security — 无新增警告
- [ ] 更新 SELF_INSPECTION_REPORT.md 评分
- [ ] 更新 CHANGELOG.md

---

## 建议执行路径

```
建议顺序: Wave 1 → Wave 2 → Wave 3 → Wave 5 → Wave 4 → Wave 7 → Wave 6 → Wave 8
           QuickWin   依赖修复   熔断器   兼容性   长函数   Medium  覆盖率   验证
           1-2d       1-2d      1d       1d       2-3d    3-5d    10-15d   0.5d
                                                                            
           └── 4-6 天内可完成 ──┘       └── 总 18-26 天 ──────────────────┘
```

**建议优先做 Wave 1-5（4-6 天）**，覆盖 Quick Win + 依赖修复 + 熔断器 + 兼容性重构 + 长函数拆分，这些是高 ROI 安全/维护性改进。覆盖率和 Medium 项可以根据团队时间安排在后续迭代。