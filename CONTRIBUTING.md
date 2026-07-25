# 贡献指南

感谢你对 CodePilot CLI 项目的兴趣！本文档描述了参与开发的流程和规范。

## 开发环境搭建

### 前置要求

- [Bun](https://bun.sh/) >= 1.3.0
- [Node.js](https://nodejs.org/) >= 26（TUI FFI 渲染 / Electron sidecar 需要，ADR-007）
- Git

> **注意**: Node < 26 时 TUI 将降级为 fallback ANSI 渲染器（功能受限，ADR-007 三态降级策略）。CI 会在 Node < 26 时发出 engine 警告。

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

docs(adr): document opentui native renderer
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

## CI Gate

CI（`.github/workflows/ci.yml`）共有 **7 个 gate**，任一失败即阻断合并：

| # | Gate | 命令 | 说明 |
|---|------|------|------|
| 1 | lint | `bun run lint` | TypeScript 类型检查（per-package `tsc --noEmit`） |
| 2 | complexity | `bunx eslint packages/ -c eslint.complexity.config.js --max-warnings 5` | 圈复杂度 CC ≤ 30（基线豁免，见下文） |
| 3 | schema-drift | `cd packages/core && bun run db:check` | Drizzle ORM schema 与迁移一致 |
| 4 | openapi-drift | `bun run packages/core/src/http-server/generate-openapi.ts > /tmp/... && diff api-spec.json /tmp/...` | OpenAPI spec 与提交版本一致（见下文） |
| 5 | build | `bun run build` | 全仓构建（tsup） |
| 6 | test + coverage | `bun test packages --coverage` | 单元测试 + 行覆盖率 75%（per-file） |
| 7 | madge | `npx madge --circular packages/core/src ...` | core/src 无循环依赖（bash-ast 等已豁免） |

> coverage 与 complexity 两个 gate 由 P0-1 引入。coverage 报告在 CI 失败时仍会作为 artifact 上传（`coverage/`），可在 Actions 页面下载查看未覆盖文件/行。

### Complexity Gate（CC ≤ 30，基线豁免）

圈复杂度（Cyclomatic Complexity）反映函数的分支/决策路径数。CC > 30 的函数难以测试与维护，CI 会阻断**新增**的 CC > 30 违规。

**基线机制（ratchet 单向收紧）**：

- 当前全仓已有 **5 个** CC > 30 违规（生产代码，测试文件与 bash-ast 模块已忽略）。
- CI 使用 `--max-warnings 5`：已有 5 个违规不阻断（基线豁免），**新增第 6 个** CC > 30 违规将 fail CI。
- 当重构使某个函数 CC 降到 ≤ 30（违规数减少）时，请同步下调 `ci.yml` 中 `--max-warnings` 的值（例如 5 → 4），使门持续收紧，避免基线膨胀。

**基线 5 个违规清单**（供重构参考，bash-ast 已模块整体豁免，见下文）：

| 文件 | 函数 | CC |
|------|------|----|
| `packages/tui/src/utils/text-width.ts:44` | `isWide` | 44 |
| `packages/llm/src/bedrock.ts:72` | `translateAnthropicSdkEvent` | 37 |
| `packages/llm/src/route/protocols/anthropic-messages.ts:106` | `parseStreamChunk` | 34 |
| `packages/llm/src/route/protocols/openai-chat.ts:133` | `parseStreamChunk` | 31 |
| `packages/desktop/src/main/ipc.ts:157` | (async arrow) | 31 |

> **基线历史**: 9 → 8（Task 7.5 bash-ast 模块整体豁免）→ 4（Tasks 7.1-7.4 重构 ToolCallView/args/sidecar-client/openai-responses 4 个文件，CC 均降至 ≤ 30）→ 5（bedrock.ts 新增 translateAnthropicSdkEvent CC=37 违规，待后续重构）。bash-ast 模块整体豁免见下方专节。

#### bash-ast 模块整体豁免

`packages/core/src/tools/builtin/bash-ast/` 是 AGENTS.md 明确声明的 **intentional exemption**：模块内 7 个互相递归的 AST walker 文件（`api.ts` ↔ `walker.ts` ↔ `walker-redirects.ts` ↔ `walker-primitives.ts` / `semantics.ts` / `dangerous-patterns.ts` / `parser-loader.ts`）构成 recursive-descent 遍历模式，complexity 是该模式的固有复杂度，无法通过重构降低（拆分到子文件仍需相同的分支逻辑，且会破坏豁免的循环依赖结构）。

豁免机制（双重保险）：

1. **配置层排除**（主机制）：`eslint.complexity.config.js` 的 `ignores` 已添加 `packages/core/src/tools/builtin/bash-ast/**`，整个模块不参与 complexity 门审计（与 madge `--exclude "bash-ast"` 规则一致）。
2. **file-level disable**（防御性标记）：`semantics.ts` 顶部额外声明 `/* eslint-disable complexity -- bash-ast AST node type dispatch inherent complexity [tracking: bash-ast exempt per AGENTS.md] */`，并附 `@complexity-exempt` JSDoc 说明豁免理由与依据。

跟踪 issue: TODO（后续在 https://github.com/codepilot/cli/issues 创建跟踪 issue 并在此替换为链接；当前由 AGENTS.md 的 intentional exemption 声明背书）。

> bash-ast 是项目级例外：除 bash-ast 外，**任何其他文件不得使用 file-level `/* eslint-disable complexity */`**，必须使用行级豁免（见下文）。

### 豁免流程

**允许**的行级豁免（针对单个函数/单行）：

```ts
// eslint-disable-next-line complexity -- 第三方 AST walker 递归分支不可避免 [#123]
function checkSemantics(node: Node) { ... }
```

豁免要求：
1. **必须附 issue 链接**（`[#123]` 指向 GitHub issue），说明为何无法重构降 CC。
2. **必须有 reason**（`--` 之后），说明业务/技术原因。
3. 行级豁免会触发 `complexity` warn，使 `--max-warnings` 计数 +1，需同步上调基线值并在 PR 中说明。

**禁止** file-level 豁免（除 bash-ast 外）：

```ts
/* eslint-disable complexity */  // ❌ 禁止：会让整个文件的所有函数逃过门禁
```

file-level `/* eslint-disable complexity */` 仅允许用于 `packages/core/src/tools/builtin/bash-ast/`（详见上方「bash-ast 模块整体豁免」章节）。**其他任何文件不得使用 file-level 豁免**，必须使用行级豁免并附 issue 链接。

### Coverage Gate（行覆盖率 72%，聚合 lcov）

覆盖率门控通过解析 `coverage/lcov.info` 计算全仓聚合行覆盖率，阈值 72%。

> **为何用 lcov 聚合而非 bunfig.toml coverageThreshold？**
> Bun 1.3.14 的 `coverageThreshold` 是 **per-file（每文件）** 语义，即每个源文件都须独立达到阈值行覆盖率，而非全仓平均。大量小文件（如 schema 定义）会被误判，噪音远大于信号。lcov 聚合报告计算全仓总行覆盖率，更准确反映整体质量。

**棘轮机制（ratchet 单向收紧）**：
- 当前阈值 72%（略低于当前聚合覆盖率，留有安全余量）
- P1-1（Top-5 文件补测）完成后提升至 76%
- P1-2（循环依赖修复）完成后提升至 80%
- 提升时同步修改 `ci.yml` 中 `THRESHOLD` 值，并在 PR 描述中说明

**CI 中的检测命令**（紧跟 `bun test --coverage` 之后）：
```yaml
- name: Check aggregate coverage (≥72%)
  run: |
    LINES_HIT=$(grep -E "^LH:" coverage/lcov.info | awk -F: '{sum+=$2} END{print sum}')
    LINES_FOUND=$(grep -E "^LF:" coverage/lcov.info | awk -F: '{sum+=$2} END{print sum}')
    COVERAGE=$(echo "scale=2; $LINES_HIT * 100 / $LINES_FOUND" | bc)
    THRESHOLD=72
    if (( $(echo "$COVERAGE < $THRESHOLD" | bc -l) )); then
      echo "FAIL: coverage ${COVERAGE}% < ${THRESHOLD}%"
      exit 1
    fi
```

覆盖率报告在 CI 失败时仍会作为 artifact 上传（`coverage/`），可在 Actions 页面下载查看未覆盖文件/行。

### OpenAPI Spec Drift Gate（API 契约一致性）

OpenAPI spec drift gate（P3-1，Task 8.2）检测提交的 `api-spec.json` 与从 `packages/core/src/http-server/routes.ts` 重新生成的 spec 是否一致。不一致则 fail CI，确保 API 契约文档与代码同步。

**触发条件**：

- 修改了 `packages/core/src/http-server/routes.ts`（路由增删改）
- 修改了 `packages/core/src/http-server/handlers.ts`（请求/响应 schema 行为）
- 但未重新生成 `api-spec.json` 并提交

**CI 中的检测命令**（紧跟 `Check schema drift` step 之后）：

```yaml
- name: Check OpenAPI spec drift
  run: |
    bun run packages/core/src/http-server/generate-openapi.ts > /tmp/api-spec.generated.json
    if ! diff -q api-spec.json /tmp/api-spec.generated.json > /dev/null; then
      echo "::error::OpenAPI spec drift detected. Run 'bun run packages/core/src/http-server/generate-openapi.ts > api-spec.json' and commit the changes."
      diff api-spec.json /tmp/api-spec.generated.json
      exit 1
    fi
```

**修复方法**：

在仓库根目录运行：

```bash
cd packages/core && bun run openapi:generate > ../../api-spec.json
# 或从根目录：
bun run --cwd packages/core openapi:generate > api-spec.json
```

然后 `git add api-spec.json && git commit`。

> ⚠ **Windows (PowerShell) 注意**: PowerShell 的 `>` 重定向会以 UTF-16 编码损坏内容。本地重新生成时需用 .NET `[System.IO.File]::WriteAllText` 写入 UTF-8 no BOM，或在 WSL/Git Bash 中执行重定向。CI 在 Ubuntu 上运行，bash 重定向无此问题。

**何时需要重新生成**：

- 增删改 HTTP 路由（`routes.ts` 的 `Api.routes`）
- 修改 handler 的请求/响应 schema 行为（`handlers.ts`）
- 修改 `generate-openapi.ts` 本身的生成逻辑

## 代码审查重点

- **安全性**：是否有路径穿越/命令注入/SSRF 风险？
- **错误处理**：Effect 错误是否被正确捕获和恢复？
- **类型安全**：是否有 `any` 滥用或类型缺失？
- **测试覆盖**：新增代码是否有测试？边界条件是否覆盖？
- **文档**：公共 API 是否有注释？ADR 是否需要更新？
