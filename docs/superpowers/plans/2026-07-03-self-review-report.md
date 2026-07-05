# 生产级全库自检报告

**项目:** 编码智能体CLI v0.2.0
**检查日期:** 2026-07-03
**检查项总数:** 133
**发现总数:** 155
**未解决问题:** 135 | **已关闭/合规确认:** 20

## 严重性分布

| 严重性 | 数量 | 占比 |
|--------|------|------|
| Critical | 2 | 1.3% |
| High | 29 | 18.7% |
| Medium | 62 | 40.0% |
| Low | 45 | 29.0% |
| Info | 17 | 11.0% |
| **总计** | **155** | **100%** |

*注：其中 20 项发现已关闭（确认合规或无问题），135 项待修复。*

## 维度分布

| 维度 | 检查项 | 发现数 | Critical | High | Medium | Low |
|------|--------|--------|----------|------|--------|-----|
| **Part 2: 七大维度** | | | | | | |
| 架构/设计 | 10 | 13 | 0 | 7 | 3 | 3 |
| 健壮性 | 12 | 13 | 0 | 2 | 4 | 4 |
| 测试充分性 | 10 | 9 | 1 | 1 | 4 | 3 |
| 代码质量 | 15 | 30 | 0 | 11 | 27 | 24 |
| 安全审计 | 15 | 13 | 0 | 1 | 3 | 4 |
| 性能 | 8 | 3 | 0 | 0 | 1 | 2 |
| 文档 | 8 | 17 | 0 | 2 | 7 | 6 |
| **Part 3: 模块深度检查** | | | | | | |
| Security 深度 | 8 | 7 | 0 | 3 | 1 | 3 |
| Agent 深度 | 6 | 8 | 1 | 1 | 3 | 4 |
| Providers 深度 | 6 | 6 | 0 | 1 | 5 | 0 |
| Context 深度 | 5 | 5 | 0 | 2 | 2 | 0 |
| Config 深度 | 5 | 10 | 0 | 0 | 6 | 4 |
| Tools 深度 | 6 | 12 | 0 | 1 | 4 | 4 |
| **Part 4: 基础设施** | | | | | | |
| CI/CD | 6 | 4 | 0 | 0 | 3 | 0 |
| 依赖管理 | 4 | 1 | 0 | 0 | 1 | 0 |
| 构建/发布/容器 | 4 | 4 | 0 | 0 | 1 | 2 |
| 可观测性/DevX | 7 | 5 | 0 | 0 | 3 | 2 |
| **总计** | **133** | **155** | **2** | **29** | **62** | **45** |

## P0: 立即修复 — Critical 发现

1. **D-20260703-108 (DEEP-AGT-03)** — 提示词注入检测但不阻止。`_sanitize_user_input` 检测到注入模式（如"忽略所有之前指令"）仅记录警告，输入原样传入 LLM。唯一防线是 system prompt 的软性自我保护指令。
   - **文件:** `src/codepilot/agent/loop.py:303-309`
   - **建议:** 实现硬性注入防护：检测到注入时拒绝输入或过滤/转义内容

2. **D-20260703-027 (TEST-01)** — 全局测试覆盖率仅 20.98%，远低于 80% 目标。pipeline/dry_run/mcp/server/tools/_impl 覆盖率为 0%。
   - **文件:** 全库
   - **建议:** 优先为关键路径（安全模块、provider、agent loop）补充单元测试

## P1: 本轮修复 — 关键 High 发现（前 15 项）

### 架构一致性问题

3. **ARCH-03 (7 项匹配)** — Protocol 接口与实现严重偏离：AgentLoopProtocol.run() 返回类型不匹配、ContextManagerProtocol.add_message 签名不匹配、协议方法在实现中不存在等。
   - **文件:** `agent/_protocols.py`, `context/_protocols.py`
   - **建议:** 重新对齐所有 Protocol 与对应实现

4. **ARCH-06** — 硬编码依赖实例化（非 DI 注入）
   - **文件:** `app.py`, `app_factory.py`

5. **ARCH-07** — 子包边界违例：MCP 模块硬编码导入 codepilot 主模块
   - **文件:** `mcp/client.py`, `mcp/plugin.py`

### 安全漏洞

6. **DEEP-SEC-01** — 空字节检测在 URL 解码前执行，`%00` 可绕过路径检查
   - **文件:** `packages/codepilot-security/path_validator.py:88-95`

7. **DEEP-SEC-05 (2 项)** — SSRF 重定向后不重新校验 URL；无 DNS 重绑定防护
   - **文件:** `packages/codepilot-security/ssrf.py:45-72, 24-42`

8. **DEEP-TLS-02** — ListFilesTool 绕过 `resolve_workspace_path`，不遵守 allowed_dirs 约束
   - **文件:** `packages/codepilot-tools/_impl/list_files.py:115-118`

9. **SEC-04** — `.secrets.baseline` 基线过期（空结果 vs 11 个检测到的疑似密钥）
   - **文件:** `.secrets.baseline`

10. **DEEP-PRV-04** — 无自动 Provider 故障转移，主 provider 熔断后不会切换到备用
    - **文件:** `providers/_impl/anthropic.py`, `openai_compat.py`

### 健壮性

11. **ROB-10** — 全项目无 CancelledError 处理，任务取消会静默中断
    - **文件:** 全库

12. **DEEP-AGT-03 (High)** — Pipeline 中存在与 loop.py 相同的注入检测不阻止问题
    - **文件:** `agent/pipeline.py:39-49`

### 文档过时

13. **DOC-02** — ADR-020 引用已过时的代码路径
    - **文件:** `docs/adr/ADR-020.md`

14. **DOC-08** — test-debt.md 声称覆盖率 80%，实际 20.98%
    - **文件:** `docs/test-debt.md`

15. **DEEP-CTX-01/04 (2 项)** — TokenCounter 对所有模型硬编码 cl100k_base，非 OpenAI 模型 token 计数误差 20-30%
    - **文件:** `context/token_counter.py:55`

## P2: 排期修复 — 关键 Medium 发现

### 健壮性 (ROB)
- 熔断器工厂在两个文件中重复实现
- except Exception: return None 丢失错误信息（多处）
- provider.format_assistant_message() 无 try/except 保护

### 测试 (TEST)
- 仅 2 个 E2E 测试，未覆盖多 provider 切换/会话恢复
- 配置测试因 import 错误无法收集
- conftest.py 全局修改 os.environ 造成测试间干扰
- test_sse_parser.py 含 `await asyncio.sleep(100)` — CI 必然超时

### 安全 (SEC)
- 9 个已知 CVE 影响 8 个依赖
- Bandit 发现硬编码 /tmp socket 路径
- Dockerfile 缺少 HEALTHCHECK 和只读文件系统

### 代码质量 (QUAL)
- 圈复杂度最高：`_sse_parser.py` 的 `iter_stream_openai` (D/29) 和 `iter_stream_anthropic` (D/28)
- 重复代码：hooks/commit.py vs hooks/lint.py (8 组)，providers/anthropic.py vs openai_compat.py (3 组)
- 5 个 `_protocols.py` 文件为虚悬协议

### 基础设施 (INFRA)
- CI 未运行 import-linter
- CI ruff/mypy 配置与 pre-commit 不一致
- CI 仅测试 Python 3.11（声明支持 3.11-3.13）
- 指标系统默认禁用，plugin.py 引用不存在的函数
- 审计日志缺 flush、max_backups、标准化字段

## 体系化建议

根据自检结果，提出以下系统级改进建议：

### 1. 协议治理（短期）
7 个 Protocol 接口与实现偏离是架构层最集中的问题。建议：
- 清理 `_protocols.py`：删除虚悬方法，对齐现有签名
- 建立协议合规 CI 检查：自动检测 `Protocol` 与对应实现的方法签名匹配

### 2. 安全加固（短期-中期）
- 修复 SSRF 重定向/重绑定绕过（Critical 风险）
- 修复提示词注入检测不阻止问题
- 重新生成 `.secrets.baseline`
- 为 ListFilesTool 添加 `resolve_workspace_path` 调用

### 3. 测试覆盖提升（中期）
- 将全局覆盖率从 20.98% 提升至 60%+（中期目标）
- 优先覆盖关键路径：security/sandbox, agent/loop, providers/chat
- 为多 provider 切换添加集成/E2E 测试
- 修复配置测试收集问题

### 4. 架构简化（中期）
- 评估 `5 个 _protocols.py 虚悬协议`：是否需要保留，或简化接口
- 评估 extension.py 扩展系统：是否实际需要使用，否则移除
- 抽取 `_sse_parser.py` 公共 JSON 修复逻辑，降低圈复杂度

### 5. 基础设施一致性（短期）
- 对齐 CI 与 pre-commit 配置（ruff-format, mypy --strict）
- 在 CI 中添加 import-linter 步骤
- 扩展测试矩阵到 Python 3.12/3.13

---

## 文件位置

- 完整发现记录: `docs/superpowers/plans/2026-07-03-findings.yaml`
- 工具输出缓存: `docs/superpowers/plans/2026-07-03-tool-outputs/`
- 自检执行计划: `docs/superpowers/plans/2026-07-03-production-self-review.md`
- 自检方案设计: `docs/superpowers/specs/2026-07-03-self-review-design.md`
