# SDK 版本策略

本文档定义 CodePilot VSCode SDK 与 Python SDK 的独立版本管理策略，
包括 SemVer 独立性、breaking change 检测流程，以及 CI 中的 API schema diff 工作流。

> 关联计划：P3-C-3（SDK 版本策略）。
> OpenAPI spec 生成与客户端代码生成见 [sdk-generation.md](./sdk-generation.md)。

## 1. SemVer 独立于 core 版本

### 版本独立原则

| 包                        | 版本号        | 发布节奏               | 仓库位置              |
| ------------------------- | ------------- | ---------------------- | --------------------- |
| `@codepilot/core`         | 跟随主版本    | 与 CLI 同步           | `packages/core`       |
| `codepilot-vscode` (VSCode SDK) | **独立 SemVer** | 按 API 变更独立发布 | `sdks/vscode`         |
| `codepilot-sdk` (Python SDK)    | **独立 SemVer** | 按 API 变更独立发布 | `packages/sdk-python` |

两个 SDK 的版本号与 `@codepilot/core` **完全解耦**：

- core 发版不强制 SDK 发版（向后兼容的内部重构不需要 SDK 跟版）。
- SDK 发版不强制 core 发版（SDK 可以自行修补客户端 bug、增加便利方法）。
- SDK 的 `version` 字段各自维护在：
  - `sdks/vscode/package.json` 的 `version` 字段
  - `packages/sdk-python/pyproject.toml` 的 `version` 字段

### OpenAPI spec 版本

`openapi.json` 的 `info.version` 字段记录 spec 版本（当前 `1.0.0`）。
该版本独立于 core 与 SDK 版本，仅在 API 契约发生变更时递增：

- 新增端点 / 新增字段 → spec MINOR 递增
- 删除端点 / 字段类型变更 / 必填变更 → spec MAJOR 递增
- 文档/描述修正 → spec PATCH 递增

## 2. Breaking change 检测

### 什么是 breaking change

对 SDK 而言的 breaking change 指任何会导致现有 SDK 调用方代码需要修改才能编译/运行的
API 变更，包括但不限于：

| 类别           | 示例                                                   |
| -------------- | ------------------------------------------------------ |
| 路径变更       | `/api/session/:id` 改为 `/api/sessions/:id`            |
| 方法变更       | `GET` 改为 `POST`                                      |
| 请求体变更     | 新增 `required` 字段、字段类型从 `string` 改为 `number` |
| 响应结构变更   | 删除 `data` 包装层、字段重命名                          |
| 路径参数变更   | `:id` 改名、新增必填路径参数                           |
| 安全方案变更   | 移除 BasicAuth、改为 Bearer                            |

以下变更**不算** breaking change：

- 新增可选请求字段
- 新增响应字段
- 新增端点
- 修正文档/描述
- 新增可选 query 参数

### 检测流程

breaking change 检测基于 OpenAPI spec 的结构化 diff：

1. **生成基线 spec**：每个 SDK 发版时，把当时的 `openapi.json` 存档到
   `packages/sdk-python/api-spec.baseline.json`（或 `sdks/vscode/api-spec.baseline.json`）。
2. **生成当前 spec**：CI 中运行 `bun run --filter @codepilot/core openapi:generate`。
3. **结构化 diff**：对比基线与当前 spec，按以下规则分类：
   - 删除 path / method → **breaking**
   - 新增 `required` 字段 / 删除可选字段变成 required → **breaking**
   - 字段类型从宽松收窄（如 `string|number` → `string`）→ **breaking**
   - 新增 path / method → **non-breaking**（spec MINOR 递增）
   - 新增可选字段 → **non-breaking**
4. **决策**：
   - 若检测到 breaking change 且 SDK 未递增 MAJOR 版本 → CI 失败
   - 若仅有 non-breaking 变更 → CI 通过，提示 SDK 维护者递增 MINOR

## 3. CI 工作流

### GitHub Actions 集成

在 CI 中加入 `sdk-contract-check` job（建议放入 `.github/workflows/sdk-contract.yml`）：

```yaml
name: SDK Contract Check

on:
  pull_request:
    paths:
      - 'packages/core/src/http-server/**'
      - 'packages/sdk-python/**'
      - 'sdks/vscode/**'

jobs:
  openapi-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1

      - name: Generate current OpenAPI spec
        run: bun run --filter @codepilot/core openapi:generate

      - name: Verify spec is committed & up-to-date
        run: |
          git diff --exit-code packages/core/openapi.json || \
            (echo "::error::openapi.json 与 routes 不同步，请运行 'bun run --filter @codepilot/core openapi:generate' 并提交" && exit 1)

      - name: Detect breaking changes (against baseline)
        run: |
          # 基线对比（若存在 baseline）
          if [ -f packages/sdk-python/api-spec.baseline.json ]; then
            bun run scripts/openapi-diff.ts \
              --baseline packages/sdk-python/api-spec.baseline.json \
              --current packages/core/openapi.json \
              --strict
          else
            echo "no baseline; skipping breaking-change detection"
          fi

      - name: Validate JSON
        run: |
          bun -e "JSON.parse(require('fs').readFileSync('packages/core/openapi.json','utf8')); console.log('openapi.json: valid')"
```

### openapi-diff 脚本说明

`scripts/openapi-diff.ts`（建议实现）读取基线与当前 spec，输出结构化变更报告：

- `--strict` 标志：遇到 breaking change 时以非零退出码结束（CI 失败）
- 不带 `--strict`：仅输出报告，不失败 CI（用于信息展示）

脚本应覆盖的检测项：

1. 遍历基线 `paths`，检查每个 path+method 是否仍存在于当前 spec
2. 对比每个 operation 的 `requestBody.schema`（新增 required 字段 = breaking）
3. 对比每个 operation 的 `responses`（删除状态码 = breaking）
4. 对比路径参数（删除/重命名 = breaking）

### 发版检查清单

SDK 发版前，维护者需确认：

- [ ] `bun run --filter @codepilot/core openapi:generate` 已重新运行并提交
- [ ] breaking change（若有）已对应 SDK MAJOR 版本递增
- [ ] non-breaking 变更已对应 SDK MINOR 版本递增
- [ ] `packages/sdk-python/api-spec.baseline.json`（或 `sdks/vscode/api-spec.baseline.json`）已更新为发版 spec
- [ ] SDK 测试通过（`pytest` / `tsc`）

## 4. 当前状态

| 项目            | 当前版本 | baseline 已归档 | breaking-change CI |
| --------------- | -------- | --------------- | ------------------ |
| VSCode SDK      | `0.1.0`  | 否（待首次发版） | 待接入              |
| Python SDK      | `0.1.0`  | 否（待首次发版） | 待接入              |
| OpenAPI spec    | `1.0.0`  | n/a             | 生成脚本已就绪      |

首次 SDK 正式发版（`1.0.0`）时应建立 baseline，并启用 CI 中的 breaking-change 检测。
