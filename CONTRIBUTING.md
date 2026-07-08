# 贡献指南

感谢你对 CodePilot CLI 项目的兴趣！本文档描述了参与开发的流程和规范。

## 开发环境搭建

### 前置要求

- [Bun](https://bun.sh/) >= 1.2.0
- [Node.js](https://nodejs.org/) >= 26（TUI FFI 渲染 / Electron sidecar 需要，ADR-022/023）
- Git

> **注意**: Node < 26 时 TUI 将降级为 fallback ANSI 渲染器（功能受限，ADR-023 三态降级策略）。CI 会在 Node < 26 时发出 engine 警告。

### 步骤

1. **Fork 并克隆仓库**
   ```bash
   git clone https://github.com/your-username/codepilot-cli.git
   cd codepilot-cli
   ```

2. **安装依赖**
   ```bash
   bun install --frozen-lockfile
   ```

3. **验证安装**
   ```bash
   bun run build
   bun run test
   ```

## 代码风格规范

### 工具链

| 工具 | 用途 |
|------|------|
| TypeScript | 类型安全 |
| Bun test | 单元测试 |
| Prettier | 代码格式化 |
| Effect-TS | 函数式效应系统 |

### 常用命令

```bash
# 构建
bun run build

# 测试
bun run test

# Lint
bun run lint

# 开发模式
bun run dev

# 清理
bun run clean
```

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

docs(adr): add ADR-023 for opentui native renderer
```

## PR 提交规范

### 标题格式

与 commit message 相同：`<type>(<scope>): <description>`

### 检查清单

- [ ] 代码通过 `bun run lint`
- [ ] 类型检查通过
- [ ] 单元测试通过 `bun run test`
- [ ] commit message 遵循 Conventional Commits
- [ ] 如有 API 变更，已更新文档

## 分支保护规则建议

1. **要求 PR review**：至少 1 名 reviewer 批准
2. **要求状态检查通过**：lint、build、test 全部通过
3. **要求分支最新**：合并前必须 rebase 到最新
4. **禁止 force push**：保护 main 分支历史

## 代码审查重点

- **安全性**：是否有路径穿越/命令注入/SSRF 风险？
- **错误处理**：Effect 错误是否被正确捕获和恢复？
- **类型安全**：是否有 `any` 滥用或类型缺失？
- **测试覆盖**：新增代码是否有测试？边界条件是否覆盖？
- **文档**：公共 API 是否有注释？ADR 是否需要更新？
