# Checklist — 迁移至 TS+OpenTUI+Electron 桌面架构预研

> 本 checklist 用于验证研究产出是否满足 [spec.md](file:///d:/Project/编码智能体CLI/.trae/specs/prepare-ts-opentui-migration/spec.md) 的全部 Requirement。
> 验证方式: 阅读相关文档章节,确认 checkpoint 满足。
> 完成验证后,在 `[ ]` 中打 `[x]`。

---

## 一、源端(CodePilot Python)现状核实

- [ ] **C1.1** 迁移计划文档含"源端现状核实表",覆盖全部 17 个模块
- [ ] **C1.2** 每个模块的核实表包含 6 列(模块名 | 文件数 | LoC | 既有调研陈述 | 实际核实 | 差异说明)
- [ ] **C1.3** "源端依赖版本核实表"覆盖至少 15 个核心依赖(openai/anthropic/pydantic/structlog/tiktoken/tree-sitter/networkx/httpx/markdownify/mcp/aiobreaker/aiolimiter/tenacity 等)
- [ ] **C1.4** "AgentLoop/Provider 接口核实"小节包含实际接口签名引用(非仅描述)
- [ ] **C1.5** "安全与压缩实现核实"小节包含校验链流程图与压缩阈值表
- [ ] **C1.6** "扩展模块核实"小节中每个 extension 模块有实现状态标注(完整/部分/占位)
- [ ] **C1.7** "测试与 CI 现状"小节包含测试统计表(文件数/用例数/覆盖率)与 CI 矩阵描述
- [ ] **C1.8** 所有"差异说明"列不为空(若实际与既有调研一致,标注"一致";若不一致,标注具体差异)

---

## 二、目标端(OpenCode 全栈)深度分析

- [ ] **C2.1** "OpenCode Monorepo 结构"小节包含包依赖关系图与每个包的职责说明(覆盖 packages/{app,cli,client,core,desktop,llm,opencode,plugin,schema,sdk,server,slack,stats,tui,ui,web})
- [ ] **C2.2** "Effect-TS 架构"小节包含 Service/Layer 使用示例与组合根对比
- [ ] **C2.3** "Client-Server 协议"小节包含协议分层图与 Embedded vs Networked 对比表
- [ ] **C2.4** "OpenTUI 渲染管线"小节引用既有 [11-opencode.md](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md) 并标注版本核实结果
- [ ] **C2.5** "Electron 桌面集成"小节包含 OpenCode 桌面端现状(是否已实现)与 Electron vs Tauri 对比表
- [ ] **C2.6** "SQLite+Drizzle 存储"小节包含表结构概要与 JSON→SQLite 迁移影响分析
- [ ] **C2.7** "LLM 集成"小节包含 OpenCode Provider 抽象与 CodePilot BaseProvider 对比表
- [ ] **C2.8** "Plugin 系统"小节包含 Plugin Host 架构图与 CodePilot plugin 占位实现对比
- [ ] **C2.9** "Session V2 Runtime"小节包含 System Context/Context Epoch/Provider Turn/Session Drain 概念图与 CodePilot 现状对比
- [ ] **C2.10** "测试基础设施"小节包含 bun:test 与 pytest 对比表 + mock 策略对比
- [ ] **C2.11** "构建与发布"小节包含 Bun+Turbo+SST+Nix 构建链流程图与 CodePilot pip/Makefile 对比

---

## 三、OpenTUI 原生渲染器风险专项(关键)

- [ ] **C3.1** "OpenTUI 原生渲染器风险专项"章节包含 4 个子节: FFI / Zig / 降级方案 / OpenTUI 路线图
- [ ] **C3.2** FFI 子节说明 Node.js 26.3.0 的当前发布状态(截至 2026-07)与实验性 FFI 的具体含义
- [ ] **C3.3** FFI 子节说明 OpenTUI 对 FFI 的具体依赖(哪些功能需要 native、是否可选)
- [ ] **C3.4** Zig 子节说明版本要求、安装方式、构建产物类型(预编译 vs 源码)
- [ ] **C3.5** Zig 子节说明对 CI/CD 与最终用户安装的影响
- [ ] **C3.6** 降级方案子节说明纯 JS 模式是否可用及性能损失评估
- [ ] **C3.7** 跨平台支持子节覆盖 Linux/macOS/Windows 三平台
- [ ] **C3.8** 已产出 ADR-023 草稿,Options 字段至少 3 个候选方案

---

## 四、模块逐项迁移映射

- [ ] **C4.1** "核心模块迁移映射表"覆盖 6 个核心模块(providers/agent/tools/security/context/config)
- [ ] **C4.2** "扩展模块迁移映射表"覆盖全部 17 个扩展模块
- [ ] **C4.3** 每个映射条目包含 5 字段(源端模块 | 目标端等价物 | 范式差异 | 迁移难度 | 关键风险)
- [ ] **C4.4** "UI 层迁移映射表"包含 Rich/prompt_toolkit → OpenTUI/SolidJS 的元素对照表
- [ ] **C4.5** "无等价物模块分析"小节至少标注 3 个迁移难度为 🔴 的模块
- [ ] **C4.6** 每个无等价物模块含自研成本评估与替代方案分析

---

## 五、范式转换深度分析

- [ ] **C5.1** 覆盖全部 10 个范式转换(asyncio→Effect-TS、Pydantic→Schema、Rich→OpenTUI、组合根→Effect Service、韧性原语、存储/测试等)
- [ ] **C5.2** 每个范式转换包含概念对照表
- [ ] **C5.3** 每个范式转换包含代码片段对比(Python 示例 vs TS 示例)
- [ ] **C5.4** 每个范式转换包含潜在陷阱说明

---

## 六、完整风险登记册

- [ ] **C6.1** 风险登记册覆盖 7 个类别(技术/架构/运维/资源/数据/生态/回退)
- [ ] **C6.2** 每个类别至少 3 个具体风险条目
- [ ] **C6.3** 每个风险条目包含 6 字段(描述/影响范围/发生概率/严重度/缓解措施选项/检测信号)
- [ ] **C6.4** 缓解措施选项列不含"建议",仅列出可选方案
- [ ] **C6.5** 风险登记册按"严重度×概率"排序
- [ ] **C6.6** 需要专属 ADR 的风险已标注关联(如 FFI/Zig → ADR-023)

---

## 七、迁移阶段划分

- [ ] **C7.1** "迁移阶段划分"小节覆盖阶段 0-7
- [ ] **C7.2** 每阶段包含 5 字段(目标/依赖前置/退出条件/决策点/工作规模粒度)
- [ ] **C7.3** 阶段退出条件是可验证的(非主观判断)
- [ ] **C7.4** "阶段依赖关系图"小节包含 mermaid 图
- [ ] **C7.5** 关键路径已标注
- [ ] **C7.6** "决策点与触发条件"小节至少 8 个决策点
- [ ] **C7.7** 每个决策点含 3 字段(触发条件/可选选项/影响范围)

---

## 八、关键决策 ADR

- [ ] **C8.1** `docs/adr/` 下存在 ADR-022 至 ADR-028(至少 7 条)
- [ ] **C8.2** 每条 ADR 遵循既有 ADR 格式(Status/Context/Options/Consequences/Decision)
- [ ] **C8.3** 每条 ADR 的 Status 字段为 "Proposed"(非 Accepted)
- [ ] **C8.4** 每条 ADR 的 Options 字段包含至少 2 个候选方案
- [ ] **C8.5** 每条 ADR 的 Options 字段含优劣势分析
- [ ] **C8.6** 每条 ADR 的 Consequences 字段含短期与长期后果
- [ ] **C8.7** 每条 ADR 的 Decision 字段为空或明确标注"待用户决策"
- [ ] **C8.8** ADR-022(运行时)Options 至少 3 个
- [ ] **C8.9** ADR-023(OpenTUI 渲染器)引用 T2.5 专项分析,Options 至少 3 个
- [ ] **C8.10** ADR-026(桌面端)含 Electron vs Tauri 对比

---

## 九、最终交付物与中立性

- [ ] **C9.1** `docs/migration/ts-opentui-migration-plan.md` 存在且结构完整(9 章节齐全)
- [ ] **C9.2** 主文档目录: 1.执行摘要 2.源端现状 3.目标端架构 4.模块迁移映射 5.范式转换 6.风险登记 7.阶段划分 8.决策点 9.附录
- [ ] **C9.3** 主文档"主次分明": 模块映射/范式转换/风险为详写,源端/目标端现状为略写(引用既有文档)
- [ ] **C9.4** 主文档无 TODO 占位
- [ ] **C9.5** 主文档所有内部引用(ADR、既有 docs/)链接正确
- [ ] **C9.6** 术语统一(如统一使用"Effect-TS"而非混用"EffectTS"/"Effect.TS")
- [ ] **C9.7** 所有 mermaid 图可正常渲染
- [ ] **C9.8** 所有产出文档用中文撰写(代码示例与文件路径保留原文)
- [ ] **C9.9** **中立性**: 全文不含"建议迁移"/"不建议迁移"/"应该"/"推荐"等倾向性表述
- [ ] **C9.10** **中立性**: 所有"缓解措施"列出的均为选项而非建议
- [ ] **C9.11** **中立性**: 所有 ADR 的 Decision 字段为空或"待用户决策"
- [ ] **C9.12** 一致性校验通过: spec.md 的 8 个 Requirement 在主文档中有对应章节

---

## 十、Spec 边界遵守

- [ ] **C10.1** 未创建任何 `.ts`/`.js`/`.tsx`/`.jsx` 代码文件
- [ ] **C10.2** 未修改任何 Python 代码(`src/codepilot/` 未变)
- [ ] **C10.3** 未创建 `package.json`/`tsconfig.json` 等配置文件
- [ ] **C10.4** 未修改既有 `docs/research/` 下文档(仅引用)
- [ ] **C10.5** 未修改 `opencode-temp/repo/` 仓库(仅读取)
- [ ] **C10.6** 未修改既有 `PRD.md`/`ARCHITECTURE.md`/`docs/roadmap.md`
- [ ] **C10.7** 未研究混合方案(Python+TS 双轨)
- [ ] **C10.8** 未研究 OpenCode 直接 fork 方案
- [ ] **C10.9** 未给出具体工时/人月/成本估算
- [ ] **C10.10** 未给出"是否应该迁移"的最终 Go/No-Go 建议
